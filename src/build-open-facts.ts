import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { copyFile, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { createGunzip } from "node:zlib";
import { fileURLToPath } from "node:url";
import { staticDataSpec, validateStaticAssets, publicDataOrigin } from "./static-data.ts";
import { openFactsDataset } from "./open-facts-dataset.ts";

const slug = openFactsDataset.slug;
export const openFactsDirectory = "dist-open-facts";
const rawDirectory = ".open-facts-build";
type Source = { id: string; name: string; url: string; download: string };
type SourceFile = { source: string; url: string; filename: string; columns: string[]; count: number; start: number; sha256: string; example: string; japaneseJanRowCount: number; japanSalesAdditionalRowCount: number };
export type Manifest = {
  rowCount: number; distinctJanCount: number; distinctBarcodeCount: number; distinctJapaneseJanCount: number; distinctJapanSalesAdditionalCount: number; buildHash: string;
  detail: { key: string; urlTemplate: string; example: string; description?: string };
  files: SourceFile[];
  jsonFiles: { url: string; rowCount: number; sha256: string }[];
  allRowsUrl?: string;
};
const configs = JSON.parse(await readFile("data/open-facts-sources.json", "utf8")) as Source[];
const digest = (text: Buffer) => createHash("sha256").update(text).digest("hex");
const run = (command: string, args: string[]) => new Promise<void>((ok, fail) => {
  const child = spawn(command, args, { stdio: "inherit" });
  child.on("error", fail);
  child.on("close", code => code === 0 ? ok() : fail(new Error(`${command} exited ${code}`)));
});
export type OpenFactsProof = {
  slug: string; sourceUrl: string; sourceFiles: { url: string; sha256: string; filename: string }[];
  rowCount: number; httpPageRequests: number; verifiedAt: string; buildHash: string;
  publicationCommit: string; publicationRunUrl: string;
};

export async function readPublishedOpenFacts() {
  const base = "https://opendata.neglegere.com/v1/" + slug;
  const get = async (url: string) => {
    const response = await fetch(url + "?check=" + Date.now(), { signal: AbortSignal.timeout(60_000) });
    if (!response.ok) throw new Error(`${url}: published Open Facts returned ${response.status}`);
    return response.json();
  };
  const metadata = await get(base + "/metadata") as Manifest;
  const proof = await get(base + "/verification") as OpenFactsProof;
  if (proof.slug !== slug || proof.rowCount !== metadata.rowCount || proof.buildHash !== metadata.buildHash ||
      !Array.isArray(proof.sourceFiles) || proof.sourceFiles.length !== configs.length ||
      !Array.isArray(metadata.files) || metadata.files.length !== configs.length ||
      !metadata.files.every((file, i) => file.url === configs[i].download &&
        file.url === proof.sourceFiles[i].url && file.sha256 === proof.sourceFiles[i].sha256 &&
        file.filename === proof.sourceFiles[i].filename)) {
    throw new Error("Open Facts published metadata and post-deployment proof refer to different snapshots");
  }
  return { metadata, proof };
}

export async function readOpenFactsMetadata(directory = openFactsDirectory): Promise<Manifest> {
  return JSON.parse(await readFile(join(directory, "v1", slug, "metadata"), "utf8"));
}

// Independent verification: the builder uses Python's delimiter parser.
// Read physical source lines in Node, isolate the exact first field, and
// compare every selected original cell to the emitted JSON object.
export async function verifyOpenFacts(directory: string, raw: string) {
  const metadata = await readOpenFactsMetadata(directory);
  if (metadata.files.length !== configs.length) throw new Error("Open Facts source count mismatch");
  const pathOf = (url: string) => join(directory, new URL(url, "https://opendata.neglegere.com").pathname.slice(1));
  let part = 0, offset = 0, count = 0;
  let rows: Record<string, string>[] = [];
  const barcodes = new Set<string>();
  const japaneseJan = new Set<string>();
  async function next() {
    if (offset === rows.length) {
      if (part >= metadata.jsonFiles.length) throw new Error("Unexpected additional source row");
      const file = metadata.jsonFiles[part++];
      const bytes = await readFile(pathOf(file.url));
      if (digest(bytes) !== file.sha256) throw new Error("Open Facts full JSON hash mismatch");
      rows = JSON.parse(bytes.toString("utf8"));
      if (!Array.isArray(rows) || rows.length !== file.rowCount) throw new Error("Open Facts full JSON count mismatch");
      offset = 0;
    }
    return rows[offset++];
  }
  for (let n = 0; n < configs.length; n++) {
    const config = configs[n], file = metadata.files[n];
    if (file.source !== config.id || file.url !== config.download || file.filename !== config.download.split("/").at(-1) || file.start !== count)
      throw new Error("Open Facts source manifest mismatch");
    const path = join(raw, config.id + ".gz");
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(path)) hash.update(chunk);
    if (hash.digest("hex") !== file.sha256) throw new Error("Open Facts source hash mismatch");
    const start = count;
    const stream = createReadStream(path).pipe(createGunzip());
    // Propagate decompression errors through the readline iterator.
    const lineReader = createInterface({ input: stream, crlfDelay: Infinity });
    let first = true, countryIndex = -1, japaneseRows = 0;
    for await (const line of lineReader) {
      if (first) {
        const fields = line.replace(/^\uFEFF/, "").split("\t");
        if (JSON.stringify(fields) !== JSON.stringify(file.columns)) throw new Error("Open Facts column mismatch");
        countryIndex = fields.indexOf("countries_tags");
        if (countryIndex < 0) throw new Error("Open Facts missing countries_tags");
        first = false;
        continue;
      }
      const tab = line.indexOf("\t");
      const code = tab < 0 ? line : line.slice(0, tab);
      const isJapaneseJan = /^(45|49)([0-9]{6}|[0-9]{11})$/.test(code);
      if (!isJapaneseJan && !line.includes("en:japan")) continue;
      if (!/^(?:[0-9]{8}|[0-9]{12,14})$/.test(code)) continue;
      let weighted = 0;
      for (let i = 0; i < code.length; i++) weighted += Number(code[i]) * (i % 2 === code.length % 2 ? 3 : 1);
      if (weighted % 10 !== 0) continue;
      const cells = line.split("\t");
      if (!isJapaneseJan && !(cells[countryIndex] ?? "").split(",").includes("en:japan")) continue;
      if (cells.length !== file.columns.length) throw new Error(`${config.id}: invalid selected row ${code}`);
      const actual = await next();
      if (actual._source !== config.id || Object.keys(actual).length !== cells.length + 1 ||
          file.columns.some((column, i) => actual[column] !== cells[i])) {
        throw new Error(`${config.id}: source mismatch at row ${count} (${code})`);
      }
      count++;
      barcodes.add(code);
      if (isJapaneseJan) { japaneseRows++; japaneseJan.add(code); }
    }
    if (first || count - start !== file.count || japaneseRows !== file.japaneseJanRowCount || count - start - japaneseRows !== file.japanSalesAdditionalRowCount) throw new Error(`${config.id}: source row count mismatch`);
    console.log(`${config.id}: independently verified ${count-start} rows`);
  }
  if (part !== metadata.jsonFiles.length || offset !== rows.length || count !== metadata.rowCount || barcodes.size !== metadata.distinctJanCount || barcodes.size !== metadata.distinctBarcodeCount ||
      japaneseJan.size !== metadata.distinctJapaneseJanCount || barcodes.size - japaneseJan.size !== metadata.distinctJapanSalesAdditionalCount)
    throw new Error("Open Facts full dataset coverage mismatch");
  const keys = await readdir(join(directory, "v1", slug, "by-key"));
  if (keys.length !== barcodes.size || keys.some(key => !barcodes.has(key))) throw new Error("Open Facts detail file coverage mismatch");
  await run("python3", ["tests/check_detail_assets.py", directory]);
  await validateStaticAssets(directory);
  return metadata;
}

export async function buildOpenFacts({ staged = false, raw = rawDirectory, directory = openFactsDirectory, reuseRaw = false } = {}) {
  if (!staged) {
    if (!reuseRaw) await rm(raw, { recursive: true, force: true });
    await run("python3", ["src/build-open-facts.py", directory, raw, publicDataOrigin(), ...(reuseRaw ? ["--reuse-raw"] : [])]);
    await copyFile("site/_headers", join(directory, "_headers"));
  }
  const metadata = await verifyOpenFacts(directory, raw);
  const api = join(directory, "apis", slug);
  await mkdir(api, { recursive: true });
  const fields = [...new Set(["_source", ...metadata.files.flatMap(file => file.columns)])];
  const spec = staticDataSpec(slug, publicDataOrigin(), openFactsDataset.title, openFactsDataset.source.url,
    !!metadata.allRowsUrl, metadata.detail, false, fields);
  await writeFile(join(api, "openapi"), JSON.stringify(spec));
  await writeFile(join(directory, "v1", "metadata"), JSON.stringify({ sources: [openFactsDataset.source], rowCount: metadata.rowCount, buildHash: metadata.buildHash }));
  await validateStaticAssets(directory);
  return metadata;
}
export async function cleanOpenFactsRaw() {
  await rm(rawDirectory, { recursive: true, force: true });
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await buildOpenFacts();
}
