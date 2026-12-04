import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";

const readmePath = "README.md";
const startMarker = "<!-- open-data-updates:start -->";
const endMarker = "<!-- open-data-updates:end -->";
const readme = await readFile(readmePath, "utf8");
const start = readme.indexOf(startMarker);
const end = readme.indexOf(endMarker);
if (start === -1 || end < start || readme.lastIndexOf(startMarker) !== start ||
  readme.lastIndexOf(endMarker) !== end) {
  throw new Error("Expected exactly one README update section");
}

const paths = process.argv.slice(2);
if (!paths.length) {
  paths.push("dist/v1/metadata.json", "dist-residences/v1/metadata.json", "dist-residences-position/v1/metadata.json",
    "dist-parcels/v1/metadata.json", "dist-parcels-position/v1/metadata.json");
}
const metadata = await Promise.all(paths.map(async path => JSON.parse(await readFile(path, "utf8")) as {
  sources: { name: string; lastModified: string | null }[];
  dataHash: string;
}));
const sources = metadata.flatMap(dataset => dataset.sources);
const dataHash = createHash("sha256").update(JSON.stringify(metadata.map(dataset => dataset.dataHash))).digest("hex");
const lines = sources.map(({ name, lastModified }) => {
  const date = lastModified ? new Date(lastModified).toISOString().slice(0, 10) : "配布元に記載なし";
  return "- " + name + " — " + date;
});
const section = [startMarker, ...lines, "", "<!-- data-sha256: " + dataHash + " -->", endMarker].join("\n");
const updated = readme.slice(0, start) + section + readme.slice(end + endMarker.length);
if (updated !== readme) await writeFile(readmePath, updated);
