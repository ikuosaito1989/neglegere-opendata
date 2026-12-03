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

const { sources, dataHash } = JSON.parse(await readFile("dist/v1/metadata.json", "utf8")) as {
  sources: { name: string; lastModified: string | null }[];
  dataHash: string;
};
const lines = sources.map(({ name, lastModified }) => {
  const date = lastModified ? new Date(lastModified).toISOString().slice(0, 10) : "配布元に記載なし";
  return "- " + name + " — " + date;
});
const section = [startMarker, ...lines, "", "<!-- data-sha256: " + dataHash + " -->", endMarker].join("\n");
const updated = readme.slice(0, start) + section + readme.slice(end + endMarker.length);
if (updated !== readme) await writeFile(readmePath, updated);
