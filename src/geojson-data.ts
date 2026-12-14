import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { gzip } from "node:zlib";
import { unzipSync } from "fflate";
import { json } from "./municipal-data.ts";
import { parseExactJson } from "./static-data.ts";

const execute = promisify(execFile);
const compress = promisify(gzip);
const mlit = "https://nlftp.mlit.go.jp";
const terms = "https://creativecommons.org/licenses/by/4.0/deed.ja";
const prefectures = Array.from({ length: 47 }, (_, index) => String(index + 1).padStart(2, "0"));

// P04 is intentionally excluded: it has no facility identifier suitable for the required direct Static Assets detail URL.
// P04_003 (address) has nulls and slash-prefix collisions; P04_004 is not an identifier and is mostly duplicated/null.
const datasets = [
  { kind: "historic-landscape-priority-areas", model: "A44", edition: "A44-18", name: "歴史的風致維持向上計画の重点地区", description: "全国の歴史的風致維持向上計画の重点地区の名称、計画期間、区域。地域の景観計画を地図で確認できます。", format: "GML", layers: 1, key: "A44_003", terms: `${mlit}/ksj/other/agreement_01.html`, license: "CC BY 4.0", dataAsOf: "2018年", encoding: "shift_jis", lookupDescription: "A44_003 は原本の市区町村コードです。" },
  { kind: "municipal-public-facilities", model: "P05-2022", edition: "P05-22", name: "市町村役場等及び公的集会施設", description: "全国の市町村役場・支所と、公民館・集会所等の位置・名称・所在地。", format: "GML", layers: 47, key: "P05_001", terms: `${mlit}/ksj/other/agreement_01.html`, license: "CC BY 4.0", dataAsOf: "2022年", lookupDescription: "P05_001 は市町村コードです。同じ市町村コードに属する施設の全行を返します。" },
  { kind: "school-facilities-geodata", model: "P29-2023", edition: "P29-23", name: "学校（国土数値情報）", description: "全国の学校コード、名称、所在地、位置。", format: "GML", layers: 1, key: "P29_002", terms: `${mlit}/ksj/other/agreement_01.html`, license: "CC BY 4.0", dataAsOf: "2023年度", lookupDescription: "P29_002 は原本の学校コードです。" },
  { kind: "railways", model: "N02-2025", edition: "N02-25", name: "全国鉄道・駅", description: "鉄道路線と駅の名称・事業者・位置。", format: "GML", layers: 2, key: "N02_005c" },
  { kind: "bus-stops", model: "P11-2022", edition: "P11-22", name: "全国バス停留所", description: "バス停留所の名称と位置。", format: "SHP", layers: 47 },
  { kind: "highway-bus-stops", model: "P36-2023", edition: "P36-23", name: "全国高速バス停留所", description: "高速バス停留所の名称と位置。", format: "SHP", layers: 47 },
  { kind: "bus-routes", model: "N07-2022", edition: "N07-22", name: "全国バスルート", description: "バス路線の属性と経路。", format: "SHP", layers: 47, regional: true },
  { kind: "station-passengers", model: "S12-2024", edition: "S12-25", name: "駅別乗降客数", description: "駅別の乗降客数（2011年度～2024年度）。", format: "GML", layers: 1, key: "S12_001c" },
  { kind: "roads", model: "N13-2024", edition: "N13-24", name: "全国道路", description: "道路区間の属性と形状。", format: "GEOJSON", layers: 160 },
  { kind: "airports", model: "C28-2021", edition: "C28-21", name: "全国空港", description: "空港の名称・位置・区域と付属レイヤー。", format: "GML", layers: 4, key: "C28_000", terms: `${mlit}/ksj/other/agreement_02.html` },
] as const;

async function fetchOfficial(url: string) {
  let response = await fetch(url, { signal: AbortSignal.timeout(300_000) });
  for (const waitMs of [1_000, 3_000, 9_000]) {
    if (![502, 503, 504].includes(response.status)) break;
    console.warn(`${url}: HTTP ${response.status}, retrying the official source`);
    await response.body?.cancel();
    await delay(waitMs);
    response = await fetch(url, { signal: AbortSignal.timeout(300_000) });
  }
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

function* lines(bytes: Uint8Array, encoding: string) {
  const decoder = new TextDecoder(encoding, { fatal: true });
  const chunkBytes = 1024 * 1024;
  let pending = "";
  for (let start = 0; start < bytes.length; start += chunkBytes) {
    pending += decoder.decode(bytes.subarray(start, start + chunkBytes), { stream: true });
    const pieces = pending.split("\n");
    pending = pieces.pop()!;
    yield* pieces;
  }
  pending += decoder.decode();
  if (pending) yield pending;
}

function* readFeatures(bytes: Uint8Array, encoding: string) {
  const input = lines(bytes, encoding);
  const header: string[] = [];
  for (let item = input.next(); !item.done; item = input.next()) {
    header.push(item.value);
    if (/^\s*"features"\s*:\s*\[\s*$/.test(item.value)) break;
  }
  let comma: boolean | undefined;
  for (const line of input) {
    const text = line.trim();
    if (!text) continue;
    if (/^\]\s*,?$/.test(text)) {
      if (comma) throw new Error("Unexpected trailing GeoJSON feature separator");
      const { features, ...collection } = parseExactJson([...header, line, ...input].join("\n"));
      if (collection.type !== "FeatureCollection" || !Array.isArray(features) || features.length !== 0) {
        throw new Error("Invalid GeoJSON feature collection");
      }
      return collection;
    }
    if (comma === false) throw new Error("Missing GeoJSON feature separator");
    comma = text.endsWith(",");
    const raw = comma ? text.slice(0, -1) : text;
    const feature = JSON.parse(raw);
    if (feature.type !== "Feature") throw new Error("Invalid GeoJSON feature");
    yield { feature, raw };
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
      ...( "license" in dataset ? { license: dataset.license } : {}),
      ...( "dataAsOf" in dataset ? { dataAsOf: dataset.dataAsOf } : {}),
      lastModified: null,
      notice: "国土交通省「国土数値情報」の公式GeoJSONを使用。全件APIは原本のGeoJSONフィーチャ、プロパティ、geometry、CRSを保持します。詳細APIは指定した原本項目値に一致する全フィーチャを返します。",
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
        const features = readFeatures(layer.bytes, "encoding" in dataset ? dataset.encoding : "utf-8");
        const id = geoLayers.length + 1;
        const columns = new Set<string>();
        let count = 0;
        let rows: string[] = [];
        async function flush() {
          const path = `v1/${kind}/features-${parts.length + 1}.json.gz`;
          await writeFile(join(out, path), await compress("[" + rows.join(",") + "]", { level: 1 }));
          parts.push({ path: "/" + path, start: 0, count: rows.length });
          rows = [];
        }
        let item = features.next();
        while (!item.done) {
          const { feature, raw } = item.value;
          for (const column of Object.keys(feature.properties ?? {})) columns.add(column);
          const lookup = key ? "," + JSON.stringify(key) + ":" + JSON.stringify(feature.properties?.[key] ?? "") : "";
          rows.push(`{"layer":${id},"feature":${raw}${lookup}}`);
          count++;
          if (rows.length === 500) await flush();
          item = features.next();
        }
        if (rows.length) await flush();
        geoLayers.push({
          id, file: filename, member: layer.member, collection: item.value,
          columns: [...columns], count, start: rowCount,
        });
        rowCount += count;
      }
    }
    if (geoLayers.length !== dataset.layers || !rowCount) {
      throw new Error(`${kind}: expected ${dataset.layers} GeoJSON layers, got ${geoLayers.length}`);
    }
    await json(out, `v1/${kind}.json`, { rowCount, parts });
    await json(out, `v1/${kind}/metadata.json`, {
      ...source, sourceUrl: url, sourceEdition: dataset.edition, rowCount, files, geoLayers,
      ...("encoding" in dataset ? { geoJsonEncoding: dataset.encoding } : {}),
      ...(key ? { lookupKey: key, lookupDescription: "lookupDescription" in dataset ? dataset.lookupDescription : "" } : {}),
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
