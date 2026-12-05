import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { parse } from "csv-parse/sync";
import { businessPageRows, catalogBucket } from "./business-lookup.ts";
import { json } from "./municipal-data.ts";

const execute = promisify(execFile);
const catalogs = {
  schools: {
    name: "学校コード",
    url: "https://www.mext.go.jp/b_menu/toukei/mext_01087.html",
    publisher: "文部科学省",
    terms: "https://www.mext.go.jp/b_menu/1351168.htm",
    key: "学校コード",
    preambleRows: 1,
  },
  fertilizers: {
    name: "肥料登録銘柄",
    url: "https://fertilizer-search.maff.go.jp/FertilizerRegistrationSearch",
    publisher: "農林水産省",
    terms: "https://www.maff.go.jp/j/use/link.html",
    key: "登録番号",
    preambleRows: 0,
  },
};

async function checkedFetch(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`Official download returned ${response.status}: ${url}`);
  return response;
}

export async function buildCatalogData(out: string, kind: keyof typeof catalogs) {
  const catalog = catalogs[kind];
  const html = await (await checkedFetch(catalog.url)).text();
  const work = await mkdtemp(join(tmpdir(), "open-data-catalog-"));
  try {
    let inputs: { url: string; filename: string; bytes: Buffer; lastModified: string | null }[];
    if (kind === "schools") {
      const current = html.split("過去の学校コード一覧");
      if (current.length < 2) throw new Error("Could not distinguish the current school-code release");
      const links = [...new Set(Array.from(current[0].matchAll(/href="(\/content\/[^"<>]+\.csv)"/gi), match => match[1]))];
      if (links.length < 3) throw new Error("School-code release lacks nationwide CSV files");
      inputs = await Promise.all(links.map(async link => {
        const url = new URL(link, catalog.url).href;
        const response = await checkedFetch(url);
        const filename = link.split("/").at(-1)!;
        const date = filename.match(/^(\d{4})(\d{2})(\d{2})-/);
        return {
          url, filename, bytes: Buffer.from(await response.arrayBuffer()),
          lastModified: date ? date.slice(1).join("-") : response.headers.get("last-modified"),
        };
      }));
    } else {
      const link = html.match(/fileDownload\('([^']+)'\)[^<]+>&#12539;&#20840;&#20214;<\/a>/)?.[1];
      if (!link) throw new Error("Could not locate the official all-records fertilizer archive");
      const url = new URL(link.replaceAll("&amp;", "&"));
      if (url.origin !== "https://hiryotouroku.my.salesforce.com") throw new Error("Unexpected fertilizer download host");
      const response = await checkedFetch(url.href);
      const zip = join(work, "source.zip");
      await writeFile(zip, Buffer.from(await response.arrayBuffer()));
      const extracted = join(work, "fertilizers.csv");
      const { stdout } = await execute("python3", ["src/verify-catalog.py", "extract", zip, extracted]);
      const [filename, lastModified] = JSON.parse(stdout) as [string, string];
      inputs = [{ url: catalog.url, filename, bytes: await readFile(extracted), lastModified }];
    }

    const prefix = `v1/${kind}`;
    const parts: { path: string; start: number; count: number }[] = [];
    const files: { filename: string; url: string; preamble: string[][]; columns: string[]; start: number; count: number }[] = [];
    const snapshots: string[] = [];
    const buckets = new Map<number, Map<string, number[]>>();
    let rows: Record<string, string>[] = [];
    let rowCount = 0;
    async function flush() {
      const path = `${prefix}/pages/${parts.length + 1}.json`;
      await json(out, path, rows);
      parts.push({ path: "/" + path, start: 0, count: rows.length });
      rows = [];
    }
    for (const { url, filename, bytes } of inputs) {
      const records = parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes), {
        skip_empty_lines: true,
      }) as string[][];
      const preamble = records.splice(0, catalog.preambleRows);
      const columns = records.shift();
      const key = columns?.indexOf(catalog.key) ?? -1;
      if (!columns || key < 0 || new Set(columns).size !== columns.length || columns.some(column => !column) || !records.length) {
        throw new Error(`Unexpected CSV structure: ${filename}`);
      }
      files.push({ filename, url, preamble, columns, start: rowCount, count: records.length });
      const snapshot = join(work, `original-${snapshots.length}.csv`);
      await writeFile(snapshot, bytes);
      snapshots.push(snapshot);
      for (const record of records) {
        const row = Object.fromEntries(columns.map((column, i) => [column, record[i]]));
        if (Buffer.byteLength(JSON.stringify(row)) + 2 > 1024 * 1024) throw new Error("CSV row exceeds API response limit");
        const identifier = record[key];
        if (identifier) {
          const bucket = catalogBucket(identifier);
          const matches = buckets.get(bucket) ?? new Map<string, number[]>();
          buckets.set(bucket, matches);
          const positions = matches.get(identifier) ?? [];
          positions.push(rowCount);
          matches.set(identifier, positions);
        }
        rows.push(row);
        rowCount++;
        if (rows.length === businessPageRows) await flush();
      }
    }
    if (rows.length) await flush();
    for (const [bucket, matches] of buckets) {
      await json(out, `internal/business/${kind}/${bucket}.json`, Object.fromEntries(matches));
    }
    await json(out, prefix + ".json", { rowCount, parts });
    await json(out, prefix + "/metadata.json", { files });
    const { stdout } = await execute("python3", [
      "src/verify-catalog.py", "verify", out, kind, catalog.key, String(catalog.preambleRows), String(businessPageRows), ...snapshots,
    ]);
    console.log(stdout.trim());
    const dates = inputs.map(input => input.lastModified).filter((date): date is string => date !== null);
    return {
      kind, key: catalog.key, columns: files.map(file => file.columns),
      source: { ...catalog, lastModified: dates.sort().at(-1) ?? null },
      hash: createHash("sha256").update(JSON.stringify(inputs.map(input =>
        createHash("sha256").update(input.bytes).digest("hex"),
      ))).digest("hex"),
    };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
