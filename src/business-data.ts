import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { parse } from "csv-parse";
import { corporationCatalog, corporationZip } from "./business-sources.ts";
import { save, json } from "./municipal-data.ts";
import { businessPageRows, corporateBucket } from "./business-lookup.ts";

const corporateColumns = [
  "sequenceNumber", "corporateNumber", "process", "correct", "updateDate", "changeDate", "name",
  "nameImageId", "kind", "prefectureName", "cityName", "streetNumber", "addressImageId",
  "prefectureCode", "cityCode", "postCode", "addressOutside", "addressOutsideImageId",
  "closeDate", "closeCause", "successorCorporateNumber", "changeCause", "assignmentDate",
  "latest", "enName", "enPrefectureName", "enCityName", "enAddressOutside", "furigana", "hihyoji",
];
const execute = promisify(execFile);

export async function buildBusinessData(out: string, archivePath?: string) {
  const kind = "corporations";
  const work = await mkdtemp(join(tmpdir(), "neglegere-business-"));
  let reader: ReturnType<typeof spawn> | undefined;
  try {
    const zip = archivePath ?? join(work, "source.zip");
    let lastModified: string | null = null;
    let archiveUrl = corporationCatalog;
    if (!archivePath) {
      const response = await corporationZip();
      archiveUrl = response.url || corporationCatalog;
      lastModified = response.headers.get("last-modified");
      await pipeline(Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]), createWriteStream(zip));
    }
    const result = await execute("python3", ["src/verify-business.py", "name", zip]);
    const filename = result.stdout.trim();
    const date = filename.match(/_(\d{4})(\d{2})(\d{2})\.csv$/i);
    if (date) lastModified = date.slice(1).join("-");
    const hash = createHash("sha256");
    const stream = spawn("python3", ["src/verify-business.py", "stream", zip], { stdio: ["ignore", "pipe", "inherit"] });
    reader = stream;
    const input = stream.stdout;
    const finished = new Promise<number | null>(resolve => {
      stream.once("close", resolve);
    });
    const parser = parse({ bom: true, columns: corporateColumns, skip_empty_lines: true });
    input.on("data", chunk => hash.update(chunk));
    input.on("error", error => parser.destroy(error));
    stream.on("error", error => parser.destroy(error));
    input.pipe(parser);
    const prefix = "v1/" + kind;
    const buckets = new Map<string, Map<string, number[]>>();
    const parts: { path: string; start: number; count: number }[] = [];
    let rows: string[] = [];
    let rowCount = 0;
    async function flush() {
      if (!rows.length) return;
      const path = `${prefix}/pages/${parts.length + 1}.json`;
      const body = "[" + rows.join(",") + "]\n";
      if (Buffer.byteLength(body) > 25 * 1024 * 1024) throw new Error("Business data page exceeds Cloudflare asset limit");
      await save(out, path, body);
      parts.push({ path: "/" + path, start: 0, count: rows.length });
      rows = [];
    }
    for await (const row of parser as AsyncIterable<Record<string, string>>) {
      const number = row.corporateNumber;
      if (!/^\d{13}$/.test(number)) throw new Error("Invalid corporate number in National Tax Agency CSV");
      const bucket = corporateBucket(number);
      const matches = buckets.get(bucket) ?? new Map<string, number[]>();
      buckets.set(bucket, matches);
      const positions = matches.get(number) ?? [];
      positions.push(rowCount);
      matches.set(number, positions);
      const line = JSON.stringify(row);
      if (Buffer.byteLength(line) + 2 > 1024 * 1024) throw new Error("Business data row exceeds API response limit");
      rows.push(line);
      rowCount++;
      if (rows.length === businessPageRows) await flush();
    }
    if (await finished !== 0) throw new Error("Could not read CSV from official archive");
    await flush();
    if (!rowCount) throw new Error("Empty business CSV");
    for (const [bucket, matches] of buckets) {
      const body = JSON.stringify(Object.fromEntries(matches));
      if (Buffer.byteLength(body) > 25 * 1024 * 1024) throw new Error("Business lookup index exceeds Cloudflare asset limit");
      await save(out, `internal/business/${kind}/${bucket}.json`, body);
    }
    buckets.clear();
    await json(out, prefix + ".json", { rowCount, parts });
    const { stdout } = await execute("python3", [
      "src/verify-business.py", "verify", out, kind, zip, JSON.stringify(corporateColumns), String(businessPageRows),
    ]);
    console.log(stdout.trim());
    const source = {
      name: "法人番号公表データ",
      url: corporationCatalog,
      publisher: "国税庁",
      terms: "https://www.houjin-bangou.nta.go.jp/riyokiyaku/",
      lastModified,
      filename,
    };
    await json(out, prefix + "/metadata.json", {
      ...source, sourceUrl: source.url, columns: corporateColumns, rowCount,
      files: [{ filename, url: archiveUrl, columns: corporateColumns, count: rowCount }],
    });
    return { kind, columns: corporateColumns, source, hash: hash.digest("hex"), rowCount };
  } finally {
    if (reader && reader.exitCode === null && reader.signalCode === null) reader.kill();
    await rm(work, { recursive: true, force: true });
  }
}
