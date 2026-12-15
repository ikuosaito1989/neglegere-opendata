// Non-production probe for the mixed legacy and current L01 representation.
import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import { unzipSync } from "fflate";
import { parseExactJson, publishStaticDataset, validateStaticAssets } from "../src/static-data.ts";

const run = promisify(execFile);
const [out, legacyZip, currentZip] = process.argv.slice(2);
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
  { name: basename(legacyZip), member: legacyMember, year: 1983 },
  { name: basename(currentZip), member: currentMember, year: 2026, collection },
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
await publishStaticDataset(out, slug, "https://opendata.neglegere.com");
await validateStaticAssets(join(out, "v1-static"));
const { stdout } = await run("python3", ["scripts/check-l01-probe.py", out, verified, currentZip, currentMember]);
process.stdout.write(stdout);
