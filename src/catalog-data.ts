import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { parse } from "csv-parse";
import { businessPageRows, catalogBucket } from "./business-lookup.ts";
import { json } from "./municipal-data.ts";

const execute = promisify(execFile);
const catalogs = {
  medical: {
    name: "医療機関・薬局情報",
    url: "https://www.mhlw.go.jp/stf/seisakunitsuite/bunya/kenkou_iryou/iryou/newpage_43373.html",
    publisher: "厚生労働省",
    terms: "https://www.digital.go.jp/resources/open_data/public_data_license_v1.0",
    key: "ID",
    preambleRows: 0,
    description: "病院、診療所、歯科診療所、助産所、薬局の情報を施設IDで取得できます。",
    example: "0111010000010",
  },
  pesticides: {
    name: "農薬登録情報",
    url: "https://www.acis.famic.go.jp/ddata/index2.htm",
    publisher: "農林水産消費安全技術センター（FAMIC）",
    terms: "https://www.acis.famic.go.jp/ddownload/DLyoushiki.htm",
    key: "登録番号",
    preambleRows: 0,
    description: "農薬の基本情報と適用情報を登録番号で取得できます。",
    example: "52",
  },
  schools: {
    name: "学校コード",
    url: "https://www.mext.go.jp/b_menu/toukei/mext_01087.html",
    publisher: "文部科学省",
    terms: "https://www.mext.go.jp/b_menu/1351168.htm",
    key: "学校コード",
    preambleRows: 1,
    description: "全国の学校を学校コードで取得できます。",
    example: "A101110000012",
  },
  fertilizers: {
    name: "肥料登録銘柄",
    url: "https://fertilizer-search.maff.go.jp/FertilizerRegistrationSearch",
    publisher: "農林水産省",
    terms: "https://www.maff.go.jp/j/use/link.html",
    key: "登録番号",
    preambleRows: 0,
    description: "肥料の登録情報を登録番号で取得できます。",
    example: "生第158号",
  },
};

async function checkedFetch(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`Official download returned ${response.status}: ${url}`);
  return response;
}

export const pesticideAttribution = "農薬登録情報は、独立行政法人農林水産消費安全技術センター（FAMIC）の配布データを neglegere がJSONに変換して提供しています。FAMICは、neglegere による当該情報の利用により二次利用者その他の第三者に生じた損害について責任を負いません。";

type Input = { url: string; filename: string; path: string; lastModified: string | null };

async function downloadArchive(url: string, work: string, i: number): Promise<Input> {
  const zip = join(work, `source-${i}.zip`);
  const response = await checkedFetch(url);
  if (!response.body) throw new Error(`Empty download: ${url}`);
  await pipeline(Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]), createWriteStream(zip));
  const path = join(work, `source-${i}.csv`);
  const { stdout } = await execute("python3", ["src/verify-catalog.py", "extract", zip, path]);
  const [filename, lastModified] = JSON.parse(stdout) as [string, string];
  await rm(zip);
  return { url, filename, path, lastModified };
}

async function* decode(path: string, encoding: string, hash: ReturnType<typeof createHash>) {
  const decoder = new TextDecoder(encoding, { fatal: true });
  for await (const chunk of createReadStream(path) as AsyncIterable<Buffer>) {
    hash.update(chunk);
    yield decoder.decode(chunk, { stream: true });
  }
  yield decoder.decode();
}

export async function buildCatalogData(out: string, kind: keyof typeof catalogs) {
  const catalog = catalogs[kind];
  const html = await (await checkedFetch(catalog.url)).text();
  const work = await mkdtemp(join(tmpdir(), "open-data-catalog-"));
  try {
    let inputs: Input[];
    if (kind === "schools") {
      const current = html.split("過去の学校コード一覧");
      if (current.length < 2) throw new Error("Could not distinguish the current school-code release");
      const links = [...new Set(Array.from(current[0].matchAll(/href="(\/content\/[^"<>]+\.csv)"/gi), match => match[1]))];
      if (links.length < 3) throw new Error("School-code release lacks nationwide CSV files");
      inputs = await Promise.all(links.map(async (link, i) => {
        const url = new URL(link, catalog.url).href;
        const response = await checkedFetch(url);
        const filename = link.split("/").at(-1)!;
        const date = filename.match(/^(\d{4})(\d{2})(\d{2})-/);
        const path = join(work, `school-${i}.csv`);
        await writeFile(path, Buffer.from(await response.arrayBuffer()));
        return {
          url, filename, path,
          lastModified: date ? date.slice(1).join("-") : response.headers.get("last-modified"),
        };
      }));
    } else if (kind === "fertilizers") {
      const link = html.match(/fileDownload\('([^']+)'\)[^<]+>&#12539;&#20840;&#20214;<\/a>/)?.[1];
      if (!link) throw new Error("Could not locate the official all-records fertilizer archive");
      const url = new URL(link.replaceAll("&amp;", "&"));
      if (url.origin !== "https://hiryotouroku.my.salesforce.com") throw new Error("Unexpected fertilizer download host");
      inputs = [{ ...await downloadArchive(url.href, work, 0), url: catalog.url }];
    } else if (kind === "medical") {
      const links = [...new Set(Array.from(html.matchAll(/href="(\/content\/\d+\/\d{2}(?:-\d)?_[a-z_]+_(\d{8})(?:\.csv)?\.zip)"/g), match => match[1]))];
      const dates = links.map(link => link.match(/_(\d{8})(?:\.csv)?\.zip$/)![1]);
      const latest = dates.sort().at(-1);
      const files = links.filter(link => link.includes("_" + latest));
      const required = ["01-1", "01-2", "02-1", "02-2", "03-1", "03-2", "04", "05"];
      if (!latest || !required.every(code => files.some(link => link.split("/").at(-1)!.startsWith(code + "_")))) {
        throw new Error("Latest medical release lacks published CSV tables");
      }
      inputs = [];
      for (const [i, link] of files.entries()) {
        const input = await downloadArchive(new URL(link, catalog.url).href, work, i);
        inputs.push({ ...input, lastModified: latest.replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3") });
      }
    } else {
      const links = [...new Set(Array.from(html.matchAll(/href="(datacsv\/[^"<>]+\.zip)"/gi), match => match[1]))];
      if (links.length < 3) throw new Error("Pesticide release lacks registration or application files");
      inputs = await Promise.all(links.map((link, i) => downloadArchive(new URL(link, catalog.url).href, work, i)));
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
    const hashes: string[] = [];
    const encoding = kind === "pesticides" ? "shift_jis" : "utf-8";
    for (const { url, filename, path } of inputs) {
      const hash = createHash("sha256");
      const input = Readable.from(decode(path, encoding, hash));
      const parser = parse({ skip_empty_lines: true });
      input.on("error", error => parser.destroy(error));
      const records = input.pipe(parser) as AsyncIterable<string[]>;
      const preamble: string[][] = [];
      let columns: string[] | undefined;
      let key = -1;
      const start = rowCount;
      for await (const record of records) {
        if (preamble.length < catalog.preambleRows) {
          preamble.push(record);
          continue;
        }
        if (!columns) {
          columns = record;
          key = columns.indexOf(catalog.key);
          if (key < 0 || new Set(columns).size !== columns.length || columns.some(column => !column)) {
            throw new Error(`Unexpected CSV header: ${filename}`);
          }
          continue;
        }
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
      if (!columns || rowCount === start) throw new Error(`Empty CSV: ${filename}`);
      files.push({ filename, url, preamble, columns, start, count: rowCount - start });
      snapshots.push(path);
      hashes.push(hash.digest("hex"));
    }
    if (rows.length) await flush();
    for (const [bucket, matches] of buckets) {
      await json(out, `internal/business/${kind}/${bucket}.json`, Object.fromEntries(matches));
    }
    await json(out, prefix + ".json", { rowCount, parts });
    await json(out, prefix + "/metadata.json", {
      files,
      ...(kind === "pesticides" ? { attribution: pesticideAttribution } : {}),
    });
    const { stdout } = await execute("python3", [
      "src/verify-catalog.py", "verify", out, kind, catalog.key, String(catalog.preambleRows), String(businessPageRows), kind === "pesticides" ? "cp932" : "utf-8-sig", ...snapshots,
    ]);
    console.log(stdout.trim());
    const dates = inputs.map(input => input.lastModified).filter((date): date is string => date !== null);
    return {
      kind, key: catalog.key, columns: files.map(file => file.columns),
      source: { ...catalog, lastModified: dates.sort().at(-1) ?? null },
      hash: createHash("sha256").update(JSON.stringify(hashes)).digest("hex"),
    };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
