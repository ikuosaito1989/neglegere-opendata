import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFile, copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { Readable } from "node:stream";
import { promisify } from "node:util";
import { parse as parseStream } from "csv-parse";
import { parse } from "csv-parse/sync";
import { unzipSync } from "fflate";

const out = "dist";
const profile = process.env.BUILD_PROFILE ?? "cloudflare";
if (profile !== "cloudflare" && profile !== "self-hosted") throw new Error("Unknown BUILD_PROFILE: " + profile);
const catalog = "https://dataset.address-br.digital.go.jp/";
const terms = "https://www.digital.go.jp/policies/base_registry_address_tos";
const postalItemId = "1098a4f61dab4f52997839d04245132a";
const postalCatalog = catalog + "datasets/" + postalItemId;

type RegionalDataset = "town_pos" | "rsdtdsp_blk" | "rsdtdsp_blk_pos";
type RegistryDataset = "pref" | "pref_pos" | "city" | "city_pos" | "town" | "town_fullset" | RegionalDataset;

async function downloadCsv(kind: RegistryDataset, prefectureCode?: string) {
  const filename = "mt_" + kind + (prefectureCode ? "_pref" + prefectureCode : "_all") + ".csv";
  const directory = "mt_" + kind + (prefectureCode ? "/pref/" : "/");
  const url = "https://data.address-br.digital.go.jp/" + directory + filename + ".zip";
  let response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (response.status === 403) {
    // The distribution hostname returns 403 from GitHub-hosted runners.
    await response.body?.cancel();
    const origin = "https://gov-csv-export-public.s3.ap-northeast-1.amazonaws.com";
    response = await fetch(new URL(new URL(url).pathname, origin), {
      signal: AbortSignal.timeout(60_000),
    });
  }
  if (!response.ok) throw new Error(response.url + " returned " + response.status);
  const entry = unzipSync(new Uint8Array(await response.arrayBuffer()))[filename];
  if (!entry) throw new Error("Missing " + filename);
  return { csv: entry, filename, url, lastModified: response.headers.get("last-modified") };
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

async function download(kind: "pref" | "pref_pos" | "city" | "city_pos") {
  const source = await downloadCsv(kind);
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

type MunicipalDataset = "town" | "town_fullset" | "postal" | RegionalDataset;

async function* downloadMunicipalFiles(kind: MunicipalDataset, prefectureCodes: string[]) {
  if (kind === "postal") {
    yield { ...await downloadPostalCodes(), prefectureCode: undefined };
    return;
  }
  if (kind === "town" || kind === "town_fullset") {
    yield { ...await downloadCsv(kind), prefectureCode: undefined };
    return;
  }
  const concurrency = 4;
  for (let offset = 0; offset < prefectureCodes.length; offset += concurrency) {
    const batch = await Promise.all(prefectureCodes.slice(offset, offset + concurrency).map(async prefectureCode => ({
      ...await downloadCsv(kind, prefectureCode),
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

async function verifyData(...args: string[]) {
  const { stdout } = await execFileAsync("python3", ["src/verify_data.py", out, ...args]);
  console.log(stdout.trim());
}

async function verifyFlatData(
  source: { csv: Uint8Array; filename: string },
  outputs: { path: string; codeDigits?: number }[],
) {
  await withSourceSnapshots(async directory => {
    const sourcePath = join(directory, source.filename);
    await writeFile(sourcePath, source.csv);
    await verifyData("flat", sourcePath, JSON.stringify(outputs));
  });
}

async function buildMunicipalityPages(kind: MunicipalDataset, directory: string, prefectureCodes: string[] = []) {
  return withSourceSnapshots(async snapshotDirectory => {
    const { snapshots, ...result } = await generateMunicipalityPages(kind, directory, prefectureCodes, snapshotDirectory);
    await verifyData("paged", directory, ...snapshots);
    return result;
  });
}

async function generateMunicipalityPages(
  kind: MunicipalDataset, directory: string, prefectureCodes: string[], snapshotDirectory: string,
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
  let batch: string[] = [];
  let rowCount = 0;

  async function saveBatch() {
    if (!batch.length) return;
    let city = cities.get(code);
    if (!city) {
      city = { rowCount: 0, parts: [], page: 1, bytes: 0 };
      cities.set(code, city);
      await mkdir(join(out, directory, code), { recursive: true });
    }
    const content = batch.join(",\n");
    const contentBytes = Buffer.byteLength(content);
    const maxPageBytes = 6 * 1024 * 1024;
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
    city.bytes += contentBytes + 2;
    city.rowCount += batch.length;
    if (cityPart?.path === "/" + path) {
      cityPart.count += batch.length;
    } else {
      city.parts.push({ path: "/" + path, start: 0, count: batch.length });
    }
    const previous = parts.at(-1);
    if (previous?.path === "/" + path) {
      previous.count += batch.length;
    } else {
      parts.push({ path: "/" + path, start, count: batch.length });
    }
    batch = [];
  }

  for await (const { csv, filename, url, lastModified, prefectureCode } of downloadMunicipalFiles(kind, prefectureCodes)) {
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
    const parser = parseStream({ ...options, relax_quotes: kind === "rsdtdsp_blk_pos" });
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
      batch.push(JSON.stringify(row));
      rowCount++;
    }
    if (rowCount === previousRowCount) throw new Error("No rows in " + filename);
    files.push({ url, lastModified });
    hashes.push(createHash("sha256").update(csv).digest("hex"));
  }
  await saveBatch();
  for (const [lgCode, city] of cities) {
    await appendFile(join(out, directory, lgCode, city.page + ".json"), "\n]\n");
    await json(directory + "/" + lgCode + ".json", { rowCount: city.rowCount, parts: city.parts });
  }
  await json(directory + ".json", { rowCount, parts });
  const latest = files.reduce<string | null>((current, file) =>
    file.lastModified && (!current || Date.parse(file.lastModified) > Date.parse(current)) ? file.lastModified : current, null);
  return { columns, url: files[0].url, lastModified: latest, files, rowCount, hashes, snapshots };
}

async function save(path: string, data: string) {
  const file = join(out, path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, data);
}

async function json(path: string, data: unknown) {
  await save(path, JSON.stringify(data, null, 2) + "\n");
}

const textField = (description: string, example: string) => ({ type: "string", description, example });
const prefCode = { ...textField("都道府県コード", "14"), pattern: "^[0-9]{2}$" };
const cityCode = { ...textField("自治体コード（チェックデジットを除く）", "14100"), pattern: "^[0-9]{5}$" };
const lgCode = { ...textField("全国地方公共団体コード（6桁）", "011011"), pattern: "^[0-9]{6}$" };

await rm(out, { recursive: true, force: true });
const [prefSource, prefPositionSource, citySource, cityPositionSource, townSource] = await Promise.all([
  download("pref"),
  download("pref_pos"),
  download("city"),
  download("city_pos"),
  buildMunicipalityPages("town", "v1/towns"),
]);
const townFullsetSource = await buildMunicipalityPages("town_fullset", "v1/towns-fullset");
const prefectureCodes = [...new Set(prefSource.rows.map(row => row.lg_code.slice(0, 2)))].sort();
if (prefectureCodes.length !== 47) throw new Error("Expected 47 prefectures for prefecture-level sources");
const townPositionSource = await buildMunicipalityPages("town_pos", "v1/towns-position", prefectureCodes);
const postalSource = await buildMunicipalityPages("postal", "v1/town-postal-codes");
const blockSource = await buildMunicipalityPages("rsdtdsp_blk", "v1/address-blocks", prefectureCodes);
const blockPositionSource = await buildMunicipalityPages("rsdtdsp_blk_pos", "v1/address-blocks-position", prefectureCodes);

// Document every upstream column, including additions made by the publisher.
function sourceSchema(columns: string[]) {
  return {
    type: "object",
    description: "デジタル庁の CSV の1行。すべての列名と値を保持します。空欄は空文字です。",
    required: columns,
    properties: Object.fromEntries(columns.map(column => [column, { type: "string" }])),
    additionalProperties: false,
  };
}

const schemas = {
  Prefecture: sourceSchema(prefSource.columns),
  PrefecturePosition: sourceSchema(prefPositionSource.columns),
  City: sourceSchema(citySource.columns),
  CityPosition: sourceSchema(cityPositionSource.columns),
  Town: sourceSchema(townSource.columns),
  TownFullset: sourceSchema(townFullsetSource.columns),
  TownPosition: sourceSchema(townPositionSource.columns),
  TownPostalCode: sourceSchema(postalSource.columns),
  AddressBlock: sourceSchema(blockSource.columns),
  AddressBlockPosition: sourceSchema(blockPositionSource.columns),
};

type PathParameter = { name: string; schema: typeof prefCode };
function specPath(summary: string, model: keyof typeof schemas, ...parameters: PathParameter[]) {
  return {
    get: {
      summary,
      ...(parameters.length && { parameters: parameters.map(parameter => ({ ...parameter, in: "path", required: true })) }),
      responses: {
        "200": {
          description: "デジタル庁の CSV から一致する行を、元の順序で返します。",
          content: { "application/json": { schema: { type: "array", items: { $ref: "#/components/schemas/" + model } } } },
        },
        ...(parameters.length && { "404": { description: "指定されたデータがありません" } }),
      },
    },
  };
}

function townIndexPath(summary: string, examplePath: string, parameter?: PathParameter) {
  return {
    get: {
      summary,
      ...(parameter && { parameters: [{ ...parameter, in: "path", required: true }] }),
      description: "parts の順に各 path の JSON を取得し、start（0始まり）から count 件を連結すると、対象の行を元 CSV の順序で取得できます。",
      responses: {
        "200": {
          description: "行数と取得順序",
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["rowCount", "parts"],
                properties: {
                  rowCount: { type: "integer", description: "対象の総行数（見出しを除く）" },
                  parts: {
                    type: "array",
                    items: {
                      type: "object",
                      required: ["path", "start", "count"],
                      properties: {
                        path: { type: "string", example: examplePath },
                        start: { type: "integer", minimum: 0 },
                        count: { type: "integer", minimum: 1 },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  };
}

function municipalPaths(base: string, model: keyof typeof schemas, pageSummary = "町字の行をページ単位で取得", codeExample = lgCode.example) {
  const example = base + "/" + codeExample + "/1.json";
  const municipality = { name: "lgCode", schema: { ...lgCode, example: codeExample } };
  return {
    [base + ".json"]: townIndexPath("全国の取得索引", example),
    [base + "/{lgCode}.json"]: townIndexPath("市区町村別の取得索引", example, municipality),
    [base + "/{lgCode}/{page}.json"]: specPath(pageSummary, model, municipality,
      { name: "page", schema: { ...textField("索引の path に含まれるページ番号", "1"), pattern: "^[1-9][0-9]*$" } }),
  };
}

const datasets = [
  {
    slug: "prefectures",
    title: "都道府県 API",
    description: "デジタル庁の都道府県マスターを全件取得したり、コードで調べたりできます。",
    paths: {
      "/v1/prefectures.json": specPath("都道府県一覧", "Prefecture"),
      "/v1/prefectures/{prefectureCode}.json": specPath("コードに一致する都道府県の行", "Prefecture", { name: "prefectureCode", schema: prefCode }),
    },
  },
  {
    slug: "prefectures-position",
    title: "都道府県マスター位置参照拡張 API",
    description: "デジタル庁の都道府県の代表点を取得できます。都道府県マスターとは6桁の lg_code で結び付けられます。",
    paths: {
      "/v1/prefectures-position.json": specPath("全国の都道府県の位置参照データ", "PrefecturePosition"),
      "/v1/prefectures-position/{lgCode}.json": specPath("コードに一致する都道府県の位置参照データ", "PrefecturePosition",
        { name: "lgCode", schema: { ...lgCode, example: "010006" } }),
    },
  },
  {
    slug: "cities",
    title: "市区町村 API",
    description: "デジタル庁の市区町村マスターを全件取得したり、都道府県別やコードで調べたりできます。",
    paths: {
      "/v1/source/cities.json": specPath("市区町村一覧（全国）", "City"),
      "/v1/prefectures/{prefectureCode}/cities.json": specPath("都道府県別の市区町村一覧", "City", { name: "prefectureCode", schema: prefCode }),
      "/v1/cities/{cityCode}.json": specPath("コードに一致する市区町村の行", "City", { name: "cityCode", schema: cityCode }),
    },
  },
  {
    slug: "cities-position",
    title: "市区町村マスター位置参照拡張 API",
    description: "デジタル庁の市区町村・行政区の代表点を取得できます。市区町村マスターとは6桁の lg_code で結び付けられます。",
    paths: {
      "/v1/cities-position.json": specPath("全国の市区町村の位置参照データ", "CityPosition"),
      "/v1/cities-position/{lgCode}.json": specPath("コードに一致する市区町村の位置参照データ", "CityPosition",
        { name: "lgCode", schema: lgCode }),
    },
  },
  {
    slug: "towns",
    title: "町字 API",
    description: "デジタル庁の町字マスターを、全国の索引や6桁の全国地方公共団体コードで取得できます。",
    paths: municipalPaths("/v1/towns", "Town"),
  },
  {
    slug: "towns-fullset",
    title: "町字マスター（フルセット） API",
    description: "デジタル庁の町字マスター（フルセット）を取得できます。別名や外字関連の列も含みます。",
    paths: municipalPaths("/v1/towns-fullset", "TownFullset"),
  },
  {
    slug: "towns-position",
    title: "町字マスター位置参照拡張 API",
    description: "デジタル庁の町字の代表点などを取得できます。町字マスターとは lg_code と machiaza_id で結び付けられます。",
    paths: municipalPaths("/v1/towns-position", "TownPosition"),
  },
  {
    slug: "town-postal-codes",
    title: "ABR町字・郵便番号変換表 API",
    description: "デジタル庁の町字と郵便番号の対応表を取得できます。町字IDのある行は lg_code と machiaza_id で町字マスターと結び付けられます。",
    paths: municipalPaths("/v1/town-postal-codes", "TownPostalCode", "郵便番号変換表の行をページ単位で取得"),
  },
  {
    slug: "address-blocks",
    title: "住居表示-街区マスター API",
    description: "デジタル庁の住居表示の街区符号を取得できます。町字マスターとは lg_code と machiaza_id で照合できます。",
    paths: municipalPaths("/v1/address-blocks", "AddressBlock", "街区の行をページ単位で取得", "131016"),
  },
  {
    slug: "address-blocks-position",
    title: "住居表示-街区マスター位置参照拡張 API",
    description: "デジタル庁の住居表示の街区の代表点などを取得できます。街区マスターとは lg_code、machiaza_id、blk_id で照合できます。",
    paths: municipalPaths("/v1/address-blocks-position", "AddressBlockPosition", "街区の位置参照データをページ単位で取得", "131016"),
  },
];

async function fingerprint(directory: string) {
  const files = await readdir(directory, { recursive: true, withFileTypes: true });
  const paths = files.filter(file => file.isFile()).map(file => join(file.parentPath, file.name)).sort();
  const assetCount = paths.filter(path => path !== join(directory, "_headers")).length;
  if (profile === "cloudflare" && assetCount > 100_000) throw new Error("Static asset count exceeds 100,000");
  const hash = createHash("sha256");
  for (const path of paths) {
    const bytes = await readFile(path);
    if (profile === "cloudflare" && bytes.length > 25 * 1024 * 1024) throw new Error(path + " exceeds 25 MiB");
    hash.update(JSON.stringify([relative(directory, path), bytes.length]));
    hash.update(bytes);
  }
  return hash.digest("hex");
}

for (const source of [prefSource, prefPositionSource, citySource, cityPositionSource]) {
  if (source.rows.length === 0 || source.rows.some(row => !/^\d{6}$/.test(row.lg_code))) {
    throw new Error("Missing rows or invalid official codes in " + source.url);
  }
}
const prefecturesByCode = Map.groupBy(prefSource.rows, row => row.lg_code.slice(0, 2));
const citiesByPrefecture = Map.groupBy(citySource.rows, row => row.lg_code.slice(0, 2));
const citiesByCode = Map.groupBy(citySource.rows, row => row.lg_code.slice(0, 5));

await json("v1/source/prefectures.json", prefSource.rows);
await json("v1/source/cities.json", citySource.rows);
await json("v1/prefectures.json", prefSource.rows);
for (const [code, rows] of prefecturesByCode) {
  await json("v1/prefectures/" + code + ".json", rows);
}
await json("v1/prefectures-position.json", prefPositionSource.rows);
for (const [code, rows] of Map.groupBy(prefPositionSource.rows, row => row.lg_code)) {
  await json("v1/prefectures-position/" + code + ".json", rows);
}
for (const [code, rows] of citiesByPrefecture) {
  await json("v1/prefectures/" + code + "/cities.json", rows);
}
for (const [code, rows] of citiesByCode) {
  await json("v1/cities/" + code + ".json", rows);
}

await json("v1/cities-position.json", cityPositionSource.rows);
for (const [code, rows] of Map.groupBy(cityPositionSource.rows, row => row.lg_code)) {
  await json("v1/cities-position/" + code + ".json", rows);
}

await Promise.all([
  verifyFlatData(prefSource, [
    { path: "v1/source/prefectures.json" },
    { path: "v1/prefectures.json" },
    { path: "v1/prefectures/{code}.json", codeDigits: 2 },
  ]),
  verifyFlatData(prefPositionSource, [
    { path: "v1/prefectures-position.json" },
    { path: "v1/prefectures-position/{code}.json", codeDigits: 6 },
  ]),
  verifyFlatData(citySource, [
    { path: "v1/source/cities.json" },
    { path: "v1/prefectures/{code}/cities.json", codeDigits: 2 },
    { path: "v1/cities/{code}.json", codeDigits: 5 },
  ]),
  verifyFlatData(cityPositionSource, [
    { path: "v1/cities-position.json" },
    { path: "v1/cities-position/{code}.json", codeDigits: 6 },
  ]),
]);

function page(title: string, content: string, swagger = false) {
  return `<!doctype html>
<html lang="ja">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  ${swagger ? '<link rel="stylesheet" href="/swagger-ui.css">' : ""}
  <link rel="stylesheet" href="/styles.css">
</head>
<body>
  <header><div class="shell"><a class="brand" href="/">neglegere <span>opendata</span></a></div></header>
  <main class="shell">${content}</main>
  <footer class="shell">デジタル庁の<a href="${catalog}">アドレス・ベース・レジストリ</a>を neglegere が加工して作成。 <a href="${terms}">利用規約</a> · <a href="/v1/metadata.json">データの出典と更新情報</a></footer>
</body>
</html>`;
}

await save("index.html", page("オープンデータ API | neglegere", `
  <h1>オープンデータ API</h1>
  <p class="intro">日本の行政マスターデータを JSON で取得できます。登録や API キーは不要です。</p>
  <p><a href="${catalog}">デジタル庁のデータカタログ</a></p>
  <ul class="catalog">
    ${datasets.map(dataset => `<li><a href="/apis/${dataset.slug}/"><h2>${dataset.title}</h2><p>${dataset.description}</p><span>API 仕様を開く</span></a></li>`).join("\n")}
  </ul>`));

for (const dataset of datasets) {
  const base = "apis/" + dataset.slug;
  await save(base + "/index.html", page(dataset.title + " | neglegere", `
    <nav aria-label="パンくず"><a href="/">API 一覧</a></nav>
    <h1>${dataset.title}</h1>
    <p class="intro">${dataset.description}</p>
    <p><a href="openapi.json">OpenAPI JSON</a></p>
    <div id="swagger-ui"></div>
    <script src="/swagger-ui-bundle.js" defer></script>
    <script src="/swagger-init.js" defer></script>`, true));
  await json(base + "/openapi.json", {
    openapi: "3.0.3",
    info: { title: dataset.title, version: "1.0.0", description: "操作を開いて Try it out を選ぶと、このプレビューの API にリクエストできます。" },
    servers: [{ url: "/" }],
    paths: dataset.paths,
    components: { schemas },
  });
}

for (const file of ["styles.css", "swagger-init.js", "_headers"]) {
  await copyFile(join("site", file), join(out, file));
}
for (const file of ["swagger-ui.css", "swagger-ui-bundle.js", "LICENSE", "NOTICE"]) {
  await copyFile(join("node_modules/swagger-ui-dist", file), join(out, file === "LICENSE" || file === "NOTICE" ? "swagger-ui-" + file + ".txt" : file));
}

const sources = [
  { name: "都道府県マスター", url: prefSource.url, lastModified: prefSource.lastModified },
  { name: "都道府県マスター位置参照拡張", url: prefPositionSource.url, lastModified: prefPositionSource.lastModified },
  { name: "市区町村マスター", url: citySource.url, lastModified: citySource.lastModified },
  { name: "市区町村マスター位置参照拡張", url: cityPositionSource.url, lastModified: cityPositionSource.lastModified },
  { name: "町字マスター", url: townSource.url, lastModified: townSource.lastModified },
  { name: "町字マスター（フルセット）", url: townFullsetSource.url, lastModified: townFullsetSource.lastModified },
  { name: "町字マスター位置参照拡張", url: catalog, lastModified: townPositionSource.lastModified, files: townPositionSource.files },
  { name: "ABR町字・郵便番号変換表", url: postalCatalog, lastModified: postalSource.lastModified, files: postalSource.files },
  { name: "住居表示-街区マスター", url: catalog, lastModified: blockSource.lastModified, files: blockSource.files },
  { name: "住居表示-街区マスター位置参照拡張", url: catalog, lastModified: blockPositionSource.lastModified, files: blockPositionSource.files },
];
await json("v1/metadata.json", {
  publisher: "デジタル庁",
  catalog,
  terms,
  license: "PDL 1.0",
  processedBy: "neglegere",
  processing: "JSON はデジタル庁の元 CSV の列名と値を文字列のまま保持し、コード指定時は一致する全行を元の順序で返す。",
  sources,
  dataHash: createHash("sha256")
    .update(JSON.stringify([
      ...[prefSource, prefPositionSource, citySource, cityPositionSource].map(source => createHash("sha256").update(source.csv).digest("hex")),
      ...townSource.hashes,
      ...townFullsetSource.hashes,
      ...townPositionSource.hashes,
      ...postalSource.hashes,
      ...blockSource.hashes,
      ...blockPositionSource.hashes,
    ]))
    .digest("hex"),
});
const hash = await fingerprint(out);
await json("v1/metadata.json", {
  ...JSON.parse(await readFile(join(out, "v1/metadata.json"), "utf8")),
  buildHash: hash,
  generatedAt: new Date().toISOString(),
});
console.log("Built " + prefSource.rows.length + " prefectures, " + prefPositionSource.rows.length + " prefecture positions, " + citySource.rows.length + " municipalities, " + townSource.rowCount + " towns, " + townFullsetSource.rowCount + " fullset rows, " + townPositionSource.rowCount + " town position rows, " + cityPositionSource.rows.length + " city positions, " + postalSource.rowCount + " postal rows, " + blockSource.rowCount + " block rows, " + blockPositionSource.rowCount + " block position rows (" + hash + ")");
