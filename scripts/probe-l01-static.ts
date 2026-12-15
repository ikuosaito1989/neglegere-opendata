// Non-production probe for the mixed legacy and current L01 representation.
import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import { unzipSync } from "fflate";
import { parseExactJson, publishStaticDataset, validateStaticAssets } from "../src/static-data.ts";

const run = promisify(execFile);
const [out, legacyZip, currentZip, limit] = process.argv.slice(2);
if (!out || !legacyZip || !currentZip) throw new Error("Usage: probe-l01-static <output> <legacy ZIP> <current ZIP> [max bytes]");
const year = (path: string) => {
  const code = /^L01-(\d{2})(?:_|\.)/.exec(basename(path))?.[1];
  if (!code) throw new Error(`Use the official archive filename: ${path}`);
  return Number(code) + (Number(code) >= 83 ? 1900 : 2000);
};
const slug = "land-price-points";
const directory = join(out, "v1", slug);
await mkdir(directory, { recursive: true });
const legacy = unzipSync(await readFile(legacyZip));
const current = unzipSync(await readFile(currentZip));
const legacyMember = Object.keys(legacy).find(name => /-g\.xml$/.test(name));
const currentMember = Object.keys(current).find(name => /\.geojson$/.test(name));
if (!legacyMember || !currentMember) throw new Error("Probe requires legacy GML and current GeoJSON");
const verified = join(out, "legacy-verified.json");
await run("python3", ["src/l01-gml.py", legacyZip, legacyMember, verified]);
const legacyRows = JSON.parse(await readFile(verified, "utf8")) as object[];
const { features, ...collection } = parseExactJson(new TextDecoder("utf-8", { fatal: true }).decode(current[currentMember]));
if (!Array.isArray(features)) throw new Error("Expected an official feature collection");
const layers = [
  { name: basename(legacyZip), member: legacyMember, year: year(legacyZip) },
  { name: basename(currentZip), member: currentMember, year: year(currentZip), collection },
];
const parts = [];
for (const [index, rows] of [legacyRows, features].entries()) {
  const path = `v1/${slug}/probe-${index + 1}.json`;
  await writeFile(join(out, path), JSON.stringify(rows.map(feature => ({ layer: index + 1, feature }))));
  parts.push({ path: "/" + path, start: 0, count: rows.length });
}
const rowCount = legacyRows.length + features.length;
await writeFile(join(out, "v1", slug + ".json"), JSON.stringify({ rowCount, parts }));
await writeFile(join(directory, "metadata.json"), JSON.stringify({ rowCount, layers, columns: ["layer", "feature"] }));
const maxBytes = limit === undefined ? undefined : Number(limit);
if (maxBytes !== undefined && (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 25 * 1024 * 1024)) {
  throw new Error("Probe byte limit must be between 1 and 25 MiB");
}
await publishStaticDataset(out, slug, "https://opendata.neglegere.com", maxBytes);
await validateStaticAssets(join(out, "v1-static"));
const { stdout } = await run("python3", ["scripts/check-l01-probe.py", out, verified, currentZip, currentMember]);
process.stdout.write(stdout);
