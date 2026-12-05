import type { ParcelKind, ParcelSource } from "./parcel-sources.ts";
import { relatedIndexes } from "./related-indexes.ts";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { gzip, gunzip } from "node:zlib";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { parse as parseStream } from "csv-parse";
import { parse } from "csv-parse/sync";
import { unzipSync } from "fflate";

export const catalog = "https://dataset.address-br.digital.go.jp/";
export const pageByteLimit = Number(process.env.BENCHMARK_PAGE_BYTES ?? 6 * 1024 * 1024);
export const terms = "https://www.digital.go.jp/policies/base_registry_address_tos";
const postalItemId = "1098a4f61dab4f52997839d04245132a";
export const postalCatalog = catalog + "datasets/" + postalItemId;

export function registrySource(name: string, url = new URL("search?q=" + encodeURIComponent(name), catalog).href) {
  return { name, publisher: "デジタル庁", terms, url };
}

type RegionalDataset = "town_pos" | "rsdtdsp_blk" | "rsdtdsp_blk_pos" | "rsdtdsp_rsdt" | "rsdtdsp_rsdt_pos";
type RegistryDataset = "pref" | "pref_pos" | "city" | "city_pos" | "town" | "town_fullset" | RegionalDataset;

async function downloadCsv(kind: RegistryDataset, prefectureCode?: string) {
  const filename = "mt_" + kind + (prefectureCode ? "_pref" + prefectureCode : "_all") + ".csv";
  const directory = "mt_" + kind + (prefectureCode ? "/pref/" : "/");
  const url = "https://data.address-br.digital.go.jp/" + directory + filename + ".zip";
  return downloadArchive(url, filename);
}

async function fetchArchive(url: string) {
  const maxAttempts = 4;
  for (let attempt = 1; ; attempt++) {
    let response: Response | undefined;
    try {
      response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
      if (response.status === 403) {
        // The distribution hostname returns 403 from GitHub-hosted runners.
        await response.body?.cancel();
        const origin = "https://gov-csv-export-public.s3.ap-northeast-1.amazonaws.com";
        response = await fetch(new URL(new URL(url).pathname, origin), {
          signal: AbortSignal.timeout(60_000),
        });
      }
      if (response.ok) {
        return { bytes: new Uint8Array(await response.arrayBuffer()), lastModified: response.headers.get("last-modified") };
      }
    } catch (error) {
      if (attempt === maxAttempts) throw new Error(`Could not download ${url}`, { cause: error });
      await delay(1000 * 2 ** (attempt - 1));
      continue;
    }
    if (attempt === maxAttempts || (response.status !== 429 && response.status < 500)) {
      throw new Error(response.url + " returned " + response.status);
    }
    await response.body?.cancel();
    await delay(1000 * 2 ** (attempt - 1));
  }
}

async function downloadArchive(url: string, filename: string) {
  const { bytes, lastModified } = await fetchArchive(url);
  const entry = unzipSync(bytes)[filename];
  if (!entry) throw new Error("Missing " + filename);
  return { csv: entry, filename, url, lastModified };
}

async function downloadPostalCodes() {
  const itemUrl = "https://www.arcgis.com/sharing/rest/content/items/" + postalItemId;
  const url = itemUrl + "/data";
  const [response, metadata] = await Promise.all([
    fetch(url, { signal: AbortSignal.timeout(60_000) }),
    fetch(itemUrl + "?f=json", { signal: AbortSignal.timeout(60_000) }),
  ]);
  if (!response.ok) throw new Error(url + " returned " + response.status);
  if (!metadata.ok) throw new Error(metadata.url + " returned " + metadata.status);
  const { modified } = await metadata.json() as { modified?: number };
  if (typeof modified !== "number") throw new Error("Missing modification date for postal code data");
  const filename = "abr_post_code.csv";
  const csv = unzipSync(new Uint8Array(await response.arrayBuffer()))[filename];
  if (!csv) throw new Error("Missing " + filename);
  return { csv, filename, url, lastModified: new Date(modified).toISOString() };
}

async function snapshot(name: string, download: () => Promise<{
  csv: Uint8Array; filename: string; url: string; lastModified: string | null;
}>) {
  const directory = process.env.BENCHMARK_SNAPSHOTS;
  if (!directory) return download();
  const path = join(directory, name);
  await mkdir(directory, { recursive: true });
  const metadata = await readFile(path + ".json", "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  if (metadata) {
    const csv = await promisify(gunzip)(await readFile(path + ".gz"));
    return { ...JSON.parse(metadata) as { filename: string; url: string; lastModified: string | null }, csv };
  }
  const { csv, ...source } = await download();
  await writeFile(path + ".gz", await promisify(gzip)(csv, { level: 1 }));
  await writeFile(path + ".json", JSON.stringify(source), { flag: "wx" });
  return { csv, ...source };
}

function csvOptions(filename: string, onColumns: (headers: string[]) => void) {
  return {
    bom: true,
    columns(headers: string[]) {
      if (!headers.includes("lg_code")) throw new Error(filename + " is missing lg_code");
      if (new Set(headers).size !== headers.length || headers.some(header => header === "")) {
        throw new Error(filename + " must have unique, nonempty column names");
      }
      onColumns(headers);
      return headers;
    },
    skip_empty_lines: true,
  };
}

export async function download(kind: "pref" | "pref_pos" | "city" | "city_pos") {
  const source = await snapshot(kind, () => downloadCsv(kind));
  let columns: string[] = [];
  const rows = parse(new TextDecoder("utf-8", { fatal: true }).decode(source.csv),
    csvOptions(source.filename, headers => { columns = headers; })) as Record<string, string>[];
  return { ...source, rows, columns };
}

function* decodeChunks(bytes: Uint8Array) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const chunkSize = 64 * 1024;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    yield decoder.decode(bytes.subarray(offset, offset + chunkSize), { stream: true });
  }
  yield decoder.decode();
}

type MunicipalDataset = ParcelKind | "town" | "town_fullset" | "postal" | RegionalDataset;

async function* downloadMunicipalFiles(kind: MunicipalDataset, prefectureCodes: string[], parcelSources: ParcelSource[]) {
  if (kind === "parcel" || kind === "parcel_pos") {
    for (let offset = 0; offset < parcelSources.length; offset += 4) {
      yield* await Promise.all(parcelSources.slice(offset, offset + 4).map(async source => ({
        ...await snapshot(source.filename, () => downloadArchive(source.url, source.filename)),
        prefectureCode: source.code,
      })));
    }
    return;
  }
  if (kind === "postal") {
    yield { ...await snapshot(kind, downloadPostalCodes), prefectureCode: undefined };
    return;
  }
  if (kind === "town" || kind === "town_fullset") {
    yield { ...await snapshot(kind, () => downloadCsv(kind)), prefectureCode: undefined };
    return;
  }
  const concurrency = 4;
  for (let offset = 0; offset < prefectureCodes.length; offset += concurrency) {
    const batch = await Promise.all(prefectureCodes.slice(offset, offset + concurrency).map(async prefectureCode => ({
      ...await snapshot(kind + "-" + prefectureCode, () => downloadCsv(kind, prefectureCode)),
      prefectureCode,
    })));
    yield* batch;
  }
}

const execFileAsync = promisify(execFile);

async function withSourceSnapshots<T>(work: (directory: string) => Promise<T>) {
  const directory = await mkdtemp(join(tmpdir(), "neglegere-open-data-"));
  try {
    return await work(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function verifyData(out: string, ...args: string[]) {
  const { stdout } = await execFileAsync("python3", ["src/verify_data.py", out, ...args]);
  console.log(stdout.trim());
}

export async function verifyFlatData(
  out: string,
  source: { csv: Uint8Array; filename: string },
  outputs: { path: string; codeDigits?: number; codeSource?: string }[],
) {
  await withSourceSnapshots(async directory => {
    const sourcePath = join(directory, source.filename);
    await writeFile(sourcePath, source.csv);
    await verifyData(out, "flat", sourcePath, JSON.stringify(outputs));
  });
}

const lookupMode = {
  parcel: undefined, parcel_pos: undefined,
  town: "town", town_fullset: "town", town_pos: "town",
  postal: "postal", rsdtdsp_blk: "block", rsdtdsp_blk_pos: "block",
  rsdtdsp_rsdt: undefined, rsdtdsp_rsdt_pos: undefined,
} as const;

export async function buildMunicipalityPages(out: string, kind: MunicipalDataset, directory: string, prefectureCodes: string[] = [], parcelSources: ParcelSource[] = []) {
  return withSourceSnapshots(async snapshotDirectory => {
    const { snapshots, ...result } = await generateMunicipalityPages(out, kind, directory, prefectureCodes, snapshotDirectory, parcelSources);
    await verifyData(out, "paged", directory, lookupMode[kind] ?? "-", String(pageByteLimit), ...snapshots);
    return result;
  });
}

async function generateMunicipalityPages(
  out: string, kind: MunicipalDataset, directory: string, prefectureCodes: string[], snapshotDirectory: string, parcelSources: ParcelSource[],
) {
  const snapshots: string[] = [];
  let columns: string[] = [];
  const files: { url: string; lastModified: string | null }[] = [];
  const hashes: string[] = [];
  await mkdir(join(out, directory), { recursive: true });
  type Part = { path: string; start: number; count: number };
  type CityPages = { rowCount: number; parts: Part[]; page: number; bytes: number };
  const cities = new Map<string, CityPages>();
  const parts: Part[] = [];
  let code = "";
  let batch: Record<string, string>[] = [];
  const mode = lookupMode[kind];
  const related = mode && relatedIndexes(directory, mode, (path, data) => save(out, path, data));
  let rowCount = 0;

  const maxPageBytes = pageByteLimit;
  if (!Number.isSafeInteger(maxPageBytes) || maxPageBytes < 1) throw new Error("Invalid page byte limit");

  async function saveBatch() {
    if (!batch.length) return;
    let chunk: Record<string, string>[] = [];
    let bytes = 0;
    for (const row of batch) {
      const rowBytes = Buffer.byteLength(JSON.stringify(row));
      if (rowBytes + 5 > maxPageBytes) throw new Error(`Source row for ${code} exceeds the ${maxPageBytes}-byte JSON page limit`);
      if (chunk.length && bytes + 2 + rowBytes + 5 > maxPageBytes) {
        await saveChunk(chunk);
        chunk = [];
        bytes = 0;
      }
      bytes += rowBytes + (chunk.length ? 2 : 0);
      chunk.push(row);
    }
    await saveChunk(chunk);
    batch = [];
  }

  async function saveChunk(chunk: Record<string, string>[]) {
    let city = cities.get(code);
    if (!city) {
      city = { rowCount: 0, parts: [], page: 1, bytes: 0 };
      cities.set(code, city);
      await mkdir(join(out, directory, code), { recursive: true });
    }
    const content = chunk.map(row => JSON.stringify(row)).join(",\n");
    const contentBytes = Buffer.byteLength(content);
    if (contentBytes + 5 > maxPageBytes) throw new Error("Town batch exceeds page size");
    if (city.bytes && city.bytes + contentBytes + 5 > maxPageBytes) {
      await appendFile(join(out, directory, code, city.page + ".json"), "\n]\n");
      city.page++;
      city.bytes = 0;
    }
    const path = directory + "/" + code + "/" + city.page + ".json";
    const cityPart = city.parts.at(-1);
    const start = cityPart?.path === "/" + path ? cityPart.count : 0;
    await appendFile(join(out, path), (city.bytes === 0 ? "[\n" : ",\n") + content);
    if (related) chunk.forEach((row, offset) => related.add(row, "/" + path, start + offset));
    city.bytes += contentBytes + 2;
    city.rowCount += chunk.length;
    if (cityPart?.path === "/" + path) {
      cityPart.count += chunk.length;
    } else {
      city.parts.push({ path: "/" + path, start: 0, count: chunk.length });
    }
    const previous = parts.at(-1);
    if (previous?.path === "/" + path) {
      previous.count += chunk.length;
    } else {
      parts.push({ path: "/" + path, start, count: chunk.length });
    }
  }

  for await (const { csv, filename, url, lastModified, prefectureCode } of downloadMunicipalFiles(kind, prefectureCodes, parcelSources)) {
    const snapshot = join(snapshotDirectory, filename);
    await writeFile(snapshot, csv, { flag: "wx" });
    snapshots.push(snapshot);
    const options = csvOptions(filename, headers => {
      if (columns.length && (columns.length !== headers.length || columns.some((column, i) => column !== headers[i]))) {
        throw new Error("Inconsistent columns in " + filename);
      }
      columns = headers;
    });
    // The block position CSV contains literal quotes inside unquoted URL fields.
    const parser = parseStream({ ...options, relax_quotes: kind === "rsdtdsp_blk_pos" || kind === "rsdtdsp_rsdt_pos" });
    const input = Readable.from(decodeChunks(csv));
    input.on("error", error => parser.destroy(error));
    input.pipe(parser);
    const previousRowCount = rowCount;
    for await (const row of parser as AsyncIterable<Record<string, string>>) {
      const nextCode = row.lg_code;
      if (!/^\d{6}$/.test(nextCode) || (prefectureCode && !nextCode.startsWith(prefectureCode))) {
        throw new Error("Invalid lg_code in " + filename);
      }
      if (code !== nextCode || batch.length === 1000) await saveBatch();
      code = nextCode;
      batch.push(row);
      rowCount++;
    }
    if (rowCount === previousRowCount && kind !== "parcel" && kind !== "parcel_pos") throw new Error("No rows in " + filename);
    files.push({ url, lastModified });
    hashes.push(createHash("sha256").update(csv).digest("hex"));
  }
  await saveBatch();
  for (const [lgCode, city] of cities) {
    await appendFile(join(out, directory, lgCode, city.page + ".json"), "\n]\n");
    await json(out, directory + "/" + lgCode + ".json", { rowCount: city.rowCount, parts: city.parts });
  }
  await json(out, directory + ".json", { rowCount, parts });
  await related?.write();
  const latest = files.reduce<string | null>((current, file) =>
    file.lastModified && (!current || Date.parse(file.lastModified) > Date.parse(current)) ? file.lastModified : current, null);
  return { columns, url: files[0].url, lastModified: latest, files, rowCount, hashes, snapshots };
}

export async function save(out: string, path: string, data: string) {
  const file = join(out, path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, data);
}

export async function json(out: string, path: string, data: unknown) {
  await save(out, path, JSON.stringify(data, null, 2) + "\n");
}
