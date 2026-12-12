import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import { gzip } from "node:zlib";
import { unzipSync } from "fflate";
import { json } from "./municipal-data.ts";
import { parseExactJson } from "./static-data.ts";

const execute = promisify(execFile);
const compress = promisify(gzip);
const mlit = "https://nlftp.mlit.go.jp";
const terms = "https://creativecommons.org/licenses/by/4.0/deed.ja";
const prefectures = Array.from({ length: 47 }, (_, index) => String(index + 1).padStart(2, "0"));

const datasets = [
  { kind: "railways", model: "N02-2025", edition: "N02-25", name: "全国鉄道・駅", description: "鉄道路線と駅の名称・事業者・位置。", format: "GML", layers: 2, key: "N02_005c" },
  { kind: "bus-stops", model: "P11-2022", edition: "P11-22", name: "全国バス停留所", description: "バス停留所の名称と位置。", format: "SHP", layers: 47 },
  { kind: "highway-bus-stops", model: "P36-2023", edition: "P36-23", name: "全国高速バス停留所", description: "高速バス停留所の名称と位置。", format: "SHP", layers: 47 },
  { kind: "bus-routes", model: "N07-2022", edition: "N07-22", name: "全国バスルート", description: "バス路線の属性と経路。", format: "SHP", layers: 47, regional: true },
  { kind: "station-passengers", model: "S12-2024", edition: "S12-25", name: "駅別乗降客数", description: "駅別の乗降客数（2011年度～2024年度）。", format: "GML", layers: 1, key: "S12_001c" },
  { kind: "roads", model: "N13-2024", edition: "N13-24", name: "全国道路", description: "道路区間の属性と形状。", format: "GEOJSON", layers: 160 },
  { kind: "airports", model: "C28-2021", edition: "C28-21", name: "全国空港", description: "空港の名称・位置・区域と付属レイヤー。", format: "GML", layers: 4, key: "C28_000", terms: `${mlit}/ksj/other/agreement_02.html` },
] as const;

async function fetchOfficial(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(300_000) });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response;
}

async function archiveUrls(dataset: typeof datasets[number], catalog: string) {
  const code = dataset.edition.split("-")[0];
  const directory = `${mlit}/ksj/gml/data/${code}/${dataset.edition}`;
  if ("regional" in dataset) {
    return prefectures.map(code => `${directory}/${dataset.edition}_${code}_SHP.zip`);
  }
  if (dataset.format === "GEOJSON") {
    const html = await (await fetchOfficial(catalog)).text();
    const names = [...new Set(html.match(/N13-24_[0-9]{4}_GEOJSON\.zip/g))].sort();
    if (names.length !== dataset.layers) throw new Error("Unexpected number of nationwide road meshes");
    return names.map(name => `${directory}/${name}`);
  }
  return [`${directory}/${dataset.edition}_${dataset.format}.zip`];
}

async function* downloadArchives(urls: string[]) {
  const batchSize = 6;
  for (let start = 0; start < urls.length; start += batchSize) {
    const batch = await Promise.all(urls.slice(start, start + batchSize).map(async url => {
      const response = await fetchOfficial(url);
      return { url, bytes: new Uint8Array(await response.arrayBuffer()), lastModified: response.headers.get("last-modified") };
    }));
    yield* batch;
  }
}

function* layers(bytes: Uint8Array, parent = ""): Generator<{ member: string; bytes: Uint8Array }> {
  const entries = unzipSync(bytes, {
    filter: ({ name }) => /\.zip$/i.test(name) || (/\.geojson$/i.test(name) && !name.includes("Shift-JIS/")),
  });
  for (const [name, data] of Object.entries(entries)) {
    const member = parent + name;
    if (/\.zip$/i.test(name)) yield* layers(data, member + "!/");
    else yield { member, bytes: data };
  }
}

function featureEnd(text: string, start: number) {
  let depth = 0;
  let quoted = false;
  for (let index = start; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char === "\\") index++;
      else if (char === '"') quoted = false;
    } else if (char === '"') {
      quoted = true;
    } else if (char === "{") {
      depth++;
    } else if (char === "}" && --depth === 0) {
      return index + 1;
    }
  }
  throw new Error("Incomplete GeoJSON feature");
}

function* readFeatures(text: string, start: number) {
  const space = /\s*/y;
  let position = start;
  let separator = false;
  while (position < text.length) {
    space.lastIndex = position;
    space.exec(text);
    position = space.lastIndex;
    if (text[position] === "]") return position;
    if (separator) {
      if (text[position] !== ",") throw new Error("Missing GeoJSON feature separator");
      space.lastIndex = position + 1;
      space.exec(text);
      position = space.lastIndex;
    }
    if (text[position] !== "{") throw new Error("Invalid GeoJSON feature");
    const end = featureEnd(text, position);
    yield parseExactJson(text.slice(position, end));
    position = end;
    separator = true;
  }
  throw new Error("Incomplete GeoJSON feature collection");
}

export async function buildGeoJsonData(out: string) {
  const built = [];
  for (const dataset of datasets) {
    const { kind } = dataset;
    console.log(`Building ${kind} from the official GeoJSON`);
    const url = `${mlit}/ksj/gml/datalist/KsjTmplt-${dataset.model}.html`;
    const source = {
      name: dataset.name, description: dataset.description, url, publisher: "国土交通省",
      terms: "terms" in dataset ? dataset.terms : terms,
      lastModified: null,
      notice: "国土交通省「国土数値情報」を neglegere が加工。フィーチャは layer（メタデータのレイヤー番号）と feature（原本のGeoJSON）で返します。",
    };
    const key = "key" in dataset ? dataset.key : undefined;
    const archives = await archiveUrls(dataset, url);
    const staging = join(out, "v1", kind);
    await mkdir(staging, { recursive: true });
    const files = [];
    const parts: { path: string; start: number; count: number }[] = [];
    const geoLayers: { id: number; file: string; member: string; collection: object; columns: string[]; count: number; start: number }[] = [];
    let rowCount = 0;
    const retrievedAt = new Date().toISOString();
    for await (const { url: archive, bytes, lastModified } of downloadArchives(archives)) {
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      const filename = basename(new URL(archive).pathname);
      await writeFile(join(staging, filename), bytes);
      files.push({ filename, url: archive, sha256, retrievedAt, lastModified, terms: source.terms, columns: [] });
      for (const layer of layers(bytes)) {
        const text = new TextDecoder("utf-8", { fatal: true }).decode(layer.bytes);
        const field = /^\s*"features"\s*:\s*\[/m.exec(text);
        if (!field) throw new Error(`${archive}: missing features array in ${layer.member}`);
        const start = field.index + field[0].length;
        const features = readFeatures(text, start);
        const id = geoLayers.length + 1;
        const columns = new Set<string>();
        let count = 0;
        let rows: object[] = [];
        async function flush() {
          const path = `v1/${kind}/features-${parts.length + 1}.json.gz`;
          await writeFile(join(out, path), await compress(JSON.stringify(rows), { level: 1 }));
          parts.push({ path: "/" + path, start: 0, count: rows.length });
          rows = [];
        }
        let item = features.next();
        while (!item.done) {
          const feature = item.value;
          if (feature.type !== "Feature") throw new Error(`${archive}: invalid feature in ${layer.member}`);
          for (const column of Object.keys(feature.properties ?? {})) columns.add(column);
          rows.push({ layer: id, feature, ...(key ? { [key]: feature.properties?.[key] ?? "" } : {}) });
          count++;
          if (rows.length === 500) await flush();
          item = features.next();
        }
        if (rows.length) await flush();
        const { features: empty, ...collection } = parseExactJson(text.slice(0, start) + text.slice(item.value));
        if (collection.type !== "FeatureCollection" || !Array.isArray(empty)) {
          throw new Error(`${archive}: invalid feature collection ${layer.member}`);
        }
        geoLayers.push({ id, file: filename, member: layer.member, collection, columns: [...columns], count, start: rowCount });
        rowCount += count;
      }
    }
    if (geoLayers.length !== dataset.layers || !rowCount) {
      throw new Error(`${kind}: expected ${dataset.layers} GeoJSON layers, got ${geoLayers.length}`);
    }
    await json(out, `v1/${kind}.json`, { rowCount, parts });
    await json(out, `v1/${kind}/metadata.json`, {
      ...source, sourceUrl: url, sourceEdition: dataset.edition, rowCount, files, geoLayers, ...(key ? { lookupKey: key } : {}),
    });
    built.push({
      kind, source,
      hash: createHash("sha256").update(JSON.stringify(files.map(file => file.sha256))).digest("hex"),
    });
  }
  return built;
}

export async function verifyGeoJsonData(out: string, slug: string) {
  const staging = join(out, "v1", slug);
  const target = join(out, "v1-static", slug);
  const metadata = JSON.parse(await readFile(join(target, "metadata"), "utf8"));
  if (!metadata.geoLayers) return;
  const { stdout } = await execute("python3", ["src/verify-geojson.py", staging, target, metadata.detail?.key ?? ""]);
  console.log(stdout.trim());
  await rm(staging, { recursive: true });
}
