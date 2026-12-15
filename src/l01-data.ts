import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import { gzip } from "node:zlib";
import { unzipSync } from "fflate";
import { parseExactJson } from "./static-data.ts";

const run = promisify(execFile);
const compress = promisify(gzip);
const kind = "land-price-points";
const official = "https://nlftp.mlit.go.jp";
const source = {
  name: "全国地価公示",
  description: "国土数値情報の地価公示。行政区域コードで原本の地点を取得できます。",
  url: official + "/ksj/gml/datalist/KsjTmplt-L01-2026.html",
  terms: official + "/ksj/other/agreement_01.html",
  publisher: "国土交通省",
  notice: "国土交通省の公式原本を加工しています。2018年以前は出典・加工者を明示して商用利用可能、2019年以降はCC BY 4.0です。GMLの元座標と軸順を保持します。",
  lastModified: null,
};
type Archive = { year: number; url: string; sha256: string; format: "GML" | "GeoJSON"; members: string[] };
const key = "行政区域コード";

export async function buildLandPrice(out: string, archiveDirectory: string, sample = false) {
  const entries = JSON.parse(await readFile(join(archiveDirectory, "manifest.json"), "utf8")) as Archive[];
  if (!sample) {
    const { stdout } = await run("python3", ["-c",
      "import json,runpy,sys; from pathlib import Path; m=runpy.run_path('src/l01-archives.py'); print(json.dumps(list(m['inventory'](Path(sys.argv[1]).read_text(encoding='utf-8')))))",
      join(archiveDirectory, "catalog.html")]);
    const expected = JSON.parse(stdout).map(([year, , url]: [number, string, string]) => [year, url]);
    if (JSON.stringify(entries.map(({ year, url }) => [year, url])) !== JSON.stringify(expected)) {
      throw new Error("L01 requires the complete ordered official archive inventory");
    }
  }
  const staging = join(out, "v1", kind);
  await mkdir(staging, { recursive: true });
  const parts = [];
  const geoLayers = [];
  const files = [];
  let rowCount = 0;
  const intermediate = join(out, "l01-intermediate.json");
  for (const entry of entries) {
    const filename = basename(new URL(entry.url).pathname);
    const path = join(archiveDirectory, filename);
    const bytes = await readFile(path);
    if (createHash("sha256").update(bytes).digest("hex") !== entry.sha256) throw new Error(`Wrong archive SHA-256: ${filename}`);
    const memberNames: string[] = [];
    const members = unzipSync(bytes, { filter: item => {
      if (!item.name.endsWith("/")) memberNames.push(item.name);
      return item.name.toLowerCase().endsWith(".geojson");
    } });
    const officialMembers = Object.keys(members).length ? Object.keys(members)
      : memberNames.filter(name => /\.(xml|gml)$/i.test(name) && !basename(name).toUpperCase().startsWith("KS-META"));
    if (entry.format !== (Object.keys(members).length ? "GeoJSON" : "GML")
        || !officialMembers.length || JSON.stringify(officialMembers) !== JSON.stringify(entry.members)) {
      throw new Error(`L01 archive format or member order does not match the inventory: ${filename}`);
    }
    files.push({ ...entry, filename, terms: entry.year >= 2019 ? source.terms : official + "/ksj/other/agreement_02.html" });
    for (const member of entry.members) {
      const id: number = geoLayers.length + 1;
      let rows: object[];
      let collection: object | undefined;
      let columns: string[];
      if (entry.format === "GeoJSON") {
        const parsed = parseExactJson(new TextDecoder("utf-8", { fatal: true }).decode(members[member]));
        if (parsed.type !== "FeatureCollection" || !Array.isArray(parsed.features)) throw new Error(`Invalid GeoJSON: ${member}`);
        const { features, ...rest } = parsed;
        collection = rest;
        columns = [...new Set<string>(features.flatMap((f: { properties: object }) => Object.keys(f.properties)))];
        // The official GeoJSON layout changed twice. Keep all original properties.
        const codeField = entry.year >= 2024 ? "L01_001" : entry.year >= 2022 ? "L01_022" : "L01_021";
        rows = features.map((feature: { properties: Record<string, unknown> }) => ({
          layer: id, [key]: feature.properties[codeField], feature,
        }));
      } else {
        await run("python3", ["src/l01-gml.py", path, member, intermediate]);
        const original = JSON.parse(await readFile(intermediate, "utf8"));
        await unlink(intermediate);
        columns = ["feature", "position", "coordinates", "srsName"];
        rows = original.map((feature: { feature: { children: { name: string; text: string }[] } }) => ({
          layer: id, [key]: feature.feature.children.find(child => /}(administrativeAreaCode|aac)$/.test(child.name))?.text, feature,
        }));
      }
      for (const row of rows as Record<string, unknown>[]) {
        if (typeof row[key] !== "string" || !/^\d{5}$/.test(row[key] as string)) throw new Error(`Invalid official administrative code: ${member}`);
      }
      const count = rows.length;
      geoLayers.push({ id, file: filename, member, year: entry.year, format: entry.format, collection, columns, count, start: rowCount });
      rowCount += count;
      for (let start = 0; start < count; start += 500) {
        const batch = rows.slice(start, start + 500);
        const file: string = `v1/${kind}/part-${parts.length + 1}.json.gz`;
        await writeFile(join(out, file), await compress(JSON.stringify(batch), { level: 1 }));
        parts.push({ path: "/" + file, start: 0, count: batch.length });
      }
    }
  }
  if (!rowCount) throw new Error("L01 has no records");
  await writeFile(join(out, "v1", kind + ".json"), JSON.stringify({ rowCount, parts }));
  await writeFile(join(staging, "metadata.json"), JSON.stringify({ ...source, rowCount, geoLayers, files,
    lookupKey: key, lookupDescription: "原本の5桁の行政区域コード。旧GMLの行政区域コード、2018–2021年GeoJSONのL01_021、2022–2023年のL01_022、2024年以降のL01_001に対応します。" }));
  return { kind, source, hash: createHash("sha256").update(JSON.stringify(entries.map(e => e.sha256))).digest("hex") };
}

export async function verifyLandPrice(out: string, archives: string) {
  const { stdout } = await run("python3", ["src/verify-l01.py", archives, join(out, "v1-static", kind)]);
  process.stdout.write(stdout);
}
