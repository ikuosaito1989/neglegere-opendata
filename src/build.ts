import { buildLandPrice, verifyLandPrice } from "./l01-data.ts";
import { socialMetadata } from "./social-metadata.ts";
import { buildGeoJsonData, verifyGeoJsonData } from "./geojson-data.ts";
import { buildCatalogData } from "./catalog-data.ts";
import { buildBusinessData } from "./business-data.ts";
import { finishStaticData, maxStaticAssetBytes, publicDataOrigin, publishStaticDataset, staticDataSpec, validateStaticAssets } from "./static-data.ts";
import { createHash } from "node:crypto";
import { copyFile, cp, readFile, readdir, rm } from "node:fs/promises";
import { join, relative } from "node:path";
import { buildMunicipalityPages, catalog, download, json as writeJson, postalCatalog, registrySource, save as writeAsset, terms, verifyFlatData } from "./municipal-data.ts";
import { residenceDatasets } from "./residence-datasets.ts";
import { buildOpenFacts, cleanOpenFactsRaw, openFactsDirectory, readPublishedOpenFacts } from "./build-open-facts.ts";
import { openFactsDataset } from "./open-facts-dataset.ts";
import { asPortalDataset, buildSupplementalJan, readPublishedSupplemental, readLocalSupplemental, supplementalDirectory, supplementalSpec } from "./build-supplemental-jan.ts";

const out = process.env.BENCHMARK_OUTPUT ?? "dist";
const json = (path: string, data: unknown) => writeJson(out, path, data);
const save = (path: string, data: string) => writeAsset(out, path, data);

const selfHosted = process.env.BUILD_PROFILE === "self-hosted";
if (process.env.BUILD_PROFILE && !["cloudflare", "self-hosted"].includes(process.env.BUILD_PROFILE)) {
  throw new Error("Unknown BUILD_PROFILE: " + process.env.BUILD_PROFILE);
}

const l01SourceDirectory = process.env.L01_SOURCE_DIR;
if (!l01SourceDirectory) throw new Error("L01_SOURCE_DIR is required; run scripts/stage-l01-inputs.py first");

// Portal-only publication consumes the independently verified dedicated release.
const publishedOpenFacts = !selfHosted && process.env.OPEN_FACTS_USE_PUBLISHED === "1" ? await readPublishedOpenFacts() : null;
const openFactsMetadata = publishedOpenFacts?.metadata ?? await buildOpenFacts();
if (!publishedOpenFacts) await cleanOpenFactsRaw();
const supplemental = publishedOpenFacts ? await readPublishedSupplemental() :
  process.env.SUPPLEMENTAL_JAN_USE_LOCAL === "1" ? await readLocalSupplemental() : await buildSupplementalJan(selfHosted);
const supplementalBySlug = new Map(supplemental.map(snapshot => [snapshot.metadata.slug,snapshot]));
const supplementalDatasets = supplemental.map(asPortalDataset);

await rm(out, { recursive: true, force: true });
await rm(out + "-details", { recursive: true, force: true });
const [prefSource, prefPositionSource, citySource, cityPositionSource, townSource] = await Promise.all([
  download("pref"),
  download("pref_pos"),
  download("city"),
  download("city_pos"),
  buildMunicipalityPages(out, "town", "v1/towns"),
]);
const townFullsetSource = await buildMunicipalityPages(out, "town_fullset", "v1/towns-fullset");
const prefectureCodes = [...new Set(prefSource.rows.map(row => row.lg_code.slice(0, 2)))].sort();
if (prefectureCodes.length !== 47) throw new Error("Expected 47 prefectures for prefecture-level sources");
const townPositionSource = await buildMunicipalityPages(out, "town_pos", "v1/towns-position", prefectureCodes);
const postalSource = await buildMunicipalityPages(out, "postal", "v1/town-postal-codes");
const blockSource = await buildMunicipalityPages(out, "rsdtdsp_blk", "v1/address-blocks", prefectureCodes);
const blockPositionSource = await buildMunicipalityPages(out, "rsdtdsp_blk_pos", "v1/address-blocks-position", prefectureCodes);

const businessSources = [];
if (process.env.ENABLE_CORPORATIONS !== "0") {
  businessSources.push(await buildBusinessData(out, process.env.CORPORATIONS_ZIP));
}

const geoSources = await buildGeoJsonData(out);
const landPriceSources = [await buildLandPrice(out, l01SourceDirectory)];
const geographicSources = [...geoSources, ...landPriceSources];
const catalogSources = await Promise.all([
  buildCatalogData(out, "police-facility-directory"),
  buildCatalogData(out, "leading-business-cycle-series"),
  buildCatalogData(out, "coincident-business-cycle-series"),
  buildCatalogData(out, "foreign-exchange-interventions"),
  buildCatalogData(out, "annual-us-exports-by-commodity"),
  buildCatalogData(out, "annual-eu-exports-by-commodity"),
  buildCatalogData(out, "annual-asia-exports-by-commodity"),
  buildCatalogData(out, "annual-china-exports-by-commodity"),
  buildCatalogData(out, "annual-south-korea-exports-by-commodity"),
  buildCatalogData(out, "annual-us-imports-by-commodity"),
  buildCatalogData(out, "annual-eu-imports-by-commodity"),
  buildCatalogData(out, "annual-asia-imports-by-commodity"),
  buildCatalogData(out, "annual-china-imports-by-commodity"),
  buildCatalogData(out, "annual-south-korea-imports-by-commodity"),
  buildCatalogData(out, "monthly-us-exports-by-commodity"),
  buildCatalogData(out, "monthly-eu-exports-by-commodity"),
  buildCatalogData(out, "monthly-asia-exports-by-commodity"),
  buildCatalogData(out, "monthly-china-exports-by-commodity"),
  buildCatalogData(out, "monthly-south-korea-exports-by-commodity"),
  buildCatalogData(out, "monthly-world-exports-by-commodity"),
  buildCatalogData(out, "monthly-world-imports-by-commodity"),
  buildCatalogData(out, "liquor-sales-volumes"),
  buildCatalogData(out, "special-designation-sake-production"),
  buildCatalogData(out, "coastal-station-unadjusted-sea-level-anomalies"),
  buildCatalogData(out, "global-sea-surface-temperature-anomalies"),
  buildCatalogData(out, "japan-sea-level-anomalies"),
  buildCatalogData(out, "coastal-station-sea-level-anomalies"),
  buildCatalogData(out, "disease-classification"),
  buildCatalogData(out, "cause-of-death-classification"),
  buildCatalogData(out, "annual-world-exports-by-commodity"),
  buildCatalogData(out, "monthly-asean-imports-by-commodity"),
  buildCatalogData(out, "monthly-middle-east-imports-by-commodity"),
  buildCatalogData(out, "monthly-russia-imports-by-commodity"),
  buildCatalogData(out, "annual-world-imports-by-commodity"),
  buildCatalogData(out, "liquor-domestic-taxable-volumes"),
  buildCatalogData(out, "liquor-domestic-tax-amounts"),
  buildCatalogData(out, "liquor-taxable-volumes"),
  buildCatalogData(out, "special-designation-sake-taxable-volumes"),
  buildCatalogData(out, "liquor-tax-amounts"),
  buildCatalogData(out, "pollution-compensation-certified-patients"),
  buildCatalogData(out, "environmental-radiation-daily-summary"),
  buildCatalogData(out, "renewable-energy-potential"),
  buildCatalogData(out, "municipal-renewable-energy"),
  buildCatalogData(out, "hands-free-travel-counters"),
  buildCatalogData(out, "schools"),
  buildCatalogData(out, "fertilizers"),
  buildCatalogData(out, "medical"),
  buildCatalogData(out, "emergency-evacuation-sites"),
  buildCatalogData(out, "designated-shelters"),
  buildCatalogData(out, "care-providers"),
  buildCatalogData(out, "community-gathering-places"),
  buildCatalogData(out, "childcare-facilities"),
  buildCatalogData(out, "municipal-open-data"),
  buildCatalogData(out, "isil"),
  buildCatalogData(out, "business-office-postcodes"),
  buildCatalogData(out, "standard-food-composition"),
  buildCatalogData(out, "municipal-population-households"),
  buildCatalogData(out, "drug-price-list"),
  buildCatalogData(out, "occupation-classification"),
  buildCatalogData(out, "economic-census-classification"),
  buildCatalogData(out, "national-holidays"),
  buildCatalogData(out, "weather-maximum-temperature"),
  buildCatalogData(out, "weather-maximum-wind"),
  buildCatalogData(out, "weather-minimum-temperature"),
  buildCatalogData(out, "weather-maximum-wind-gust"),
  buildCatalogData(out, "weather-precipitation"),
  buildCatalogData(out, "weather-snow-depth"),
  buildCatalogData(out, "weather-maximum-snow-depth"),
  buildCatalogData(out, "weather-24-hour-snowfall"),
  buildCatalogData(out, "weather-6-hour-snowfall"),
  buildCatalogData(out, "weather-48-hour-snowfall"),
  buildCatalogData(out, "weather-12-hour-snowfall"),
  buildCatalogData(out, "weather-72-hour-snowfall"),
  buildCatalogData(out, "weather-3-hour-snowfall"),
  buildCatalogData(out, "weather-daily-precipitation"),
  buildCatalogData(out, "weather-1-hour-precipitation"),
  buildCatalogData(out, "weather-24-hour-precipitation"),
  buildCatalogData(out, "weather-3-hour-precipitation"),
  buildCatalogData(out, "weather-6-hour-precipitation"),
  buildCatalogData(out, "weather-12-hour-precipitation"),
  buildCatalogData(out, "weather-48-hour-precipitation"),
  buildCatalogData(out, "weather-72-hour-precipitation"),
  buildCatalogData(out, "government-bond-interest-rates"),
  buildCatalogData(out, "monthly-balance-of-payments"),
  buildCatalogData(out, "monthly-balance-of-services"),
  buildCatalogData(out, "monthly-primary-income-balance"),
  buildCatalogData(out, "monthly-financial-account"),
  buildCatalogData(out, "quarterly-balance-of-payments"),
  buildCatalogData(out, "quarterly-balance-of-services"),
  buildCatalogData(out, "quarterly-primary-income-balance"),
  buildCatalogData(out, "quarterly-financial-account"),
  buildCatalogData(out, "annual-balance-of-payments"),
  buildCatalogData(out, "annual-balance-of-services"),
  buildCatalogData(out, "annual-primary-income-balance"),
  buildCatalogData(out, "annual-financial-account"),
  buildCatalogData(out, "fiscal-year-balance-of-payments"),
  buildCatalogData(out, "fiscal-year-balance-of-services"),
  buildCatalogData(out, "fiscal-year-primary-income-balance"),
  buildCatalogData(out, "fiscal-year-financial-account"),
  buildCatalogData(out, "monthly-outward-direct-investment"),
  buildCatalogData(out, "monthly-inward-direct-investment"),
  buildCatalogData(out, "monthly-outward-direct-investment-by-region"),
  buildCatalogData(out, "monthly-inward-direct-investment-by-region"),
  buildCatalogData(out, "quarterly-outward-direct-investment"),
  buildCatalogData(out, "quarterly-inward-direct-investment"),
  buildCatalogData(out, "annual-outward-direct-investment"),
  buildCatalogData(out, "annual-inward-direct-investment"),
  buildCatalogData(out, "fiscal-year-outward-direct-investment"),
  buildCatalogData(out, "fiscal-year-inward-direct-investment"),
  buildCatalogData(out, "quarterly-seasonally-adjusted-balance-of-payments"),
  buildCatalogData(out, "monthly-seasonally-adjusted-balance-of-payments"),
  buildCatalogData(out, "japan-annual-temperature-anomaly"),
  buildCatalogData(out, "global-annual-temperature-anomaly"),
  buildCatalogData(out, "japan-monthly-temperature-anomaly"),
  buildCatalogData(out, "global-monthly-temperature-anomaly"),
  buildCatalogData(out, "japan-seasonal-temperature-anomaly"),
  buildCatalogData(out, "global-seasonal-temperature-anomaly"),
  buildCatalogData(out, "japan-annual-precipitation-anomaly"),
  buildCatalogData(out, "global-annual-precipitation-anomaly"),
  buildCatalogData(out, "typhoon-formation-counts"),
  buildCatalogData(out, "typhoon-landfall-counts"),
  buildCatalogData(out, "weather-period-average-temperature"),
  buildCatalogData(out, "weather-period-total-precipitation"),
  buildCatalogData(out, "weather-period-total-sunshine"),
  buildCatalogData(out, "weather-period-total-snowfall"),
  buildCatalogData(out, "annual-world-trade"),
  buildCatalogData(out, "monthly-world-trade"),
  buildCatalogData(out, "annual-asia-trade"),
  buildCatalogData(out, "monthly-asia-trade"),
  buildCatalogData(out, "export-currency-share"),
  buildCatalogData(out, "import-currency-share"),
  buildCatalogData(out, "annual-oceania-trade"),
  buildCatalogData(out, "monthly-oceania-trade"),
  buildCatalogData(out, "annual-north-america-trade"),
  buildCatalogData(out, "monthly-north-america-trade"),
  buildCatalogData(out, "annual-latin-america-trade"),
  buildCatalogData(out, "monthly-latin-america-trade"),
  buildCatalogData(out, "annual-western-europe-trade"),
  buildCatalogData(out, "monthly-western-europe-trade"),
  buildCatalogData(out, "annual-africa-trade"),
  buildCatalogData(out, "monthly-africa-trade"),
  buildCatalogData(out, "annual-central-eastern-europe-russia-trade"),
  buildCatalogData(out, "monthly-central-eastern-europe-russia-trade"),
  buildCatalogData(out, "annual-middle-east-trade"),
  buildCatalogData(out, "monthly-middle-east-trade"),
  buildCatalogData(out, "annual-special-area-trade"),
  buildCatalogData(out, "monthly-special-area-trade"),
  buildCatalogData(out, "annual-eu-trade"),
  buildCatalogData(out, "monthly-eu-trade"),
  buildCatalogData(out, "annual-asean-trade"),
  buildCatalogData(out, "monthly-asean-trade"),
  buildCatalogData(out, "covid-19-confirmed-cases"),
  buildCatalogData(out, "covid-19-cumulative-deaths"),
  buildCatalogData(out, "covid-19-inpatient-care"),
  buildCatalogData(out, "covid-19-severe-cases"),
  buildCatalogData(out, "covid-19-pcr-tested-persons"),
  buildCatalogData(out, "covid-19-pcr-test-counts"),
  buildCatalogData(out, "employment-adjustment-subsidy"),
  buildCatalogData(out, "emergency-small-loans"),
  buildCatalogData(out, "product-classification"),
  buildCatalogData(out, "household-income-expenditure-classification"),
]);

const datasets = [
  {
    slug: "prefectures",
    source: registrySource("都道府県マスター", prefSource.url),
    title: "都道府県 API",
    description: "デジタル庁の都道府県マスターを全件取得できます。",
  },
  {
    slug: "prefectures-position",
    source: registrySource("都道府県マスター位置参照拡張", prefPositionSource.url),
    title: "都道府県マスター位置参照拡張 API",
    description: "デジタル庁の都道府県の代表点を取得できます。都道府県マスターとは6桁の lg_code で結び付けられます。",
  },
  {
    slug: "cities",
    source: registrySource("市区町村マスター", citySource.url),
    title: "市区町村 API",
    description: "デジタル庁の市区町村マスターを全件取得できます。",
  },
  {
    slug: "cities-position",
    source: registrySource("市区町村マスター位置参照拡張", cityPositionSource.url),
    title: "市区町村マスター位置参照拡張 API",
    description: "デジタル庁の市区町村・行政区の代表点を取得できます。市区町村マスターとは6桁の lg_code で結び付けられます。",
  },
  {
    slug: "towns",
    source: registrySource("町字マスター", townSource.url),
    title: "町字 API",
    description: "デジタル庁の町字マスターの全国データを取得できます。",
  },
  {
    slug: "towns-fullset",
    source: registrySource("町字マスター（フルセット）", townFullsetSource.url),
    title: "町字マスター（フルセット） API",
    description: "デジタル庁の町字マスター（フルセット）を取得できます。別名や外字関連の列も含みます。",
  },
  {
    slug: "towns-position",
    source: registrySource("町字マスター位置参照拡張"),
    title: "町字マスター位置参照拡張 API",
    description: "デジタル庁の町字の代表点などを取得できます。町字マスターとは lg_code と machiaza_id で結び付けられます。",
  },
  {
    slug: "town-postal-codes",
    source: registrySource("ABR町字・郵便番号変換表", postalCatalog),
    title: "ABR町字・郵便番号変換表 API",
    description: "デジタル庁の町字と郵便番号の対応表を取得できます。町字IDのある行は lg_code と machiaza_id で町字マスターと結び付けられます。",
  },
  {
    slug: "address-blocks",
    source: registrySource("住居表示-街区マスター"),
    title: "住居表示-街区マスター API",
    description: "デジタル庁の住居表示の街区符号を取得できます。町字マスターとは lg_code と machiaza_id で照合できます。",
  },
  {
    slug: "address-blocks-position",
    source: registrySource("住居表示-街区マスター位置参照拡張"),
    title: "住居表示-街区マスター位置参照拡張 API",
    description: "デジタル庁の住居表示の街区の代表点などを取得できます。街区マスターとは lg_code、machiaza_id、blk_id で照合できます。",
  },
] as const;

const businessDatasets = businessSources.map(({ kind, source }) => ({
  slug: kind, title: source.name + " API",
  description: "国税庁の法人番号公表データを全件取得できます。",
  source,
}));
const catalogDatasets = [...catalogSources, ...geographicSources].map(({ kind, source }) => ({
  slug: kind, title: source.name + " API", description: source.description, source,
}));

async function fingerprint(directory: string) {
  const files = await readdir(directory, { recursive: true, withFileTypes: true });
  const paths = files.filter(file => file.isFile()).map(file => join(file.parentPath, file.name)).sort();
  const hash = createHash("sha256");
  for (const path of paths) {
    const bytes = await readFile(path);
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
const citiesByPrefecture = Map.groupBy(citySource.rows, row => row.lg_code.slice(0, 2));

await json("v1/source/cities.json", citySource.rows);
await json("v1/prefectures.json", prefSource.rows);
await json("v1/prefectures-position.json", prefPositionSource.rows);
for (const [code, rows] of Map.groupBy(prefPositionSource.rows, row => row.lg_code)) {
  await json("v1/prefectures-position/" + code + ".json", rows);
}

for (const [code, rows] of Map.groupBy(prefSource.rows, row => row.lg_code)) {
  await json("v1/prefectures/" + code + ".json", rows);
  await json("v1/prefectures/" + code + "/cities.json", citiesByPrefecture.get(code.slice(0, 2)) ?? []);
}
for (const [code, rows] of Map.groupBy(citySource.rows, row => row.lg_code)) {
  await json("v1/cities/" + code + ".json", rows);
}

await json("v1/cities-position.json", cityPositionSource.rows);
for (const [code, rows] of Map.groupBy(cityPositionSource.rows, row => row.lg_code)) {
  await json("v1/cities-position/" + code + ".json", rows);
}

await Promise.all([
  verifyFlatData(out, prefSource, [
    { path: "v1/prefectures.json" },
    { path: "v1/prefectures/{code}.json", codeDigits: 6 },
  ]),
  verifyFlatData(out, prefPositionSource, [
    { path: "v1/prefectures-position.json" },
    { path: "v1/prefectures-position/{code}.json", codeDigits: 6 },
  ]),
  verifyFlatData(out, citySource, [
    { path: "v1/source/cities.json" },
    { path: "v1/cities/{code}.json", codeDigits: 6 },
    { path: "v1/prefectures/{code}/cities.json", codeDigits: 2, codeSource: "prefectures.json" },
  ]),
  verifyFlatData(out, cityPositionSource, [
    { path: "v1/cities-position.json" },
    { path: "v1/cities-position/{code}.json", codeDigits: 6 },
  ]),
]);

const contactUrl = "https://neglegere.com/contact";

function page(title: string, description: string, path: string, content: string, swagger = false) {
  return `<!doctype html>
<html lang="ja">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  ${socialMetadata(title, description, path)}
  ${swagger ? '<link rel="stylesheet" href="/swagger-ui.css">' : ""}
  <link rel="stylesheet" href="/styles.css">
</head>
<body>
  <header><div class="shell"><a class="brand" href="/">neglegere</a></div></header>
  <main class="shell">${content}</main>
  <footer class="shell">デジタル庁の<a href="${catalog}">アドレス・ベース・レジストリ</a>を neglegere が加工して作成。 <a href="/terms/">利用規約</a> · <a href="/privacy/">プライバシーポリシー</a> · <a href="${contactUrl}">お問い合わせフォーム</a> · <a href="/v1/metadata">データの出典と更新情報</a> · <a href="https://profile-frontend.ikuosaito1989.workers.dev">運営者情報</a></footer>
</body>
</html>`;
}

await save("api-guide/index.html", page(
  "API利用ガイド | neglegere opendata",
  "メタデータの項目と、全件JSON・詳細データの取得方法を説明します。",
  "/api-guide/",
  `<nav aria-label="パンくず"><a href="/">API 一覧</a></nav>
  <article class="api-guide">
    <h1>API利用ガイド</h1>
    <p class="intro">データセットのメタデータを開くと、公式原本と公開JSONの取得先が分かります。</p>
    <h2 id="metadata">メタデータの読み方</h2>
    <p>都道府県APIのレスポンス例（抜粋）。<a href="/v1/prefectures/metadata">実際のメタデータ</a></p>
<pre><code>{
  "lastModified": "Tue, 12 Mar 2024 07:09:33 GMT",
  "rowCount": 47,
  "jsonFiles": [
    { "url": "https://opendata.neglegere.com/v1/prefectures/all", "rowCount": 47 }
  ],
  "allRowsUrl": "https://opendata.neglegere.com/v1/prefectures/all"
}</code></pre>
    <dl>
      <dt><code>publisher</code>・<code>sourceUrl</code>・<code>terms</code></dt>
      <dd>公式配布元、出典URL、データの利用条件です。</dd>
      <dt><code>files</code></dt>
      <dd>取り込んだ原本ファイルです。<code>url</code> は公式のダウンロード先です。<code>start</code> と <code>count</code> がある場合は、配信データ内の開始行（0始まり）と行数を表します。</dd>
      <dt><code>lastModified</code>・<code>generatedAt</code></dt>
      <dd><code>lastModified</code> は配布元が示す原本の更新日時です。<code>generatedAt</code> は、返される場合、公開用データの生成日時です。配布元がその後に更新すると、公式サイトの最新値と差が出ることがあります。</dd>
      <dt><code>columnSchemas</code></dt>
      <dd><code>columns</code> は原本の列名を原本順に並べたものです。<code>files</code> に記載があれば、適用される原本ファイルを示します。<code>columns: null</code> は単一の列見出しがない表です。列の意味は、各APIページにある公式配布元のリンクから、配布元の項目定義が掲載されている場合に確認できます。</dd>
      <dt><code>rowCount</code>・<code>jsonFiles</code>・<code>allRowsUrl</code></dt>
      <dd><code>rowCount</code> は総行数です。<code>jsonFiles</code> には配信用JSONのURLとファイルごとの行数が並びます。<code>allRowsUrl</code> がある場合は1回のリクエストで全行を取得できます。</dd>
      <dt><code>detail</code></dt>
      <dd>詳細APIがある場合、<code>key</code> に原本キー、<code>urlTemplate</code> にURLの組み立て方が入ります。</dd>
      <dt><code>retainedPublication</code></dt>
      <dd>この項目がある場合は、公式取得先のHTTPエラーにより、検証済みの公開版を引き継いでいます。</dd>
    </dl>
    <h2 id="download">全件を取得する</h2>
    <p>各レコードは項目名と値を持つJSONオブジェクトです。複数段の見出しがある表では、<code>files[].fieldNames</code> を原本列の順に掲載します。<code>rowType</code> がある表では、実績値を読むときは <code>data</code> を選びます。原本の見出し・注記・空行も <code>rowNumber</code> とともに収録します。教育・保育施設の項目は施設レコードから直接読めます。</p>
    <p><code>allRowsUrl</code> を開くか、<code>jsonFiles</code> のURLを掲載順に取得し、JSON配列を連結します。</p>
<pre><code>curl -fsS https://opendata.neglegere.com/v1/prefectures/metadata
curl -fsS https://opendata.neglegere.com/v1/prefectures/all</code></pre>
    <h2 id="detail">キーから詳細を取得する</h2>
    <p>都道府県APIでは、原本キー <code>lg_code</code> をそのまま指定します。先頭のゼロを保つため、コードは文字列として扱います。</p>
<pre><code>curl -fsS https://opendata.neglegere.com/v1/prefectures/140007</code></pre>
    <p>気象庁の観測所別データでは、全件JSONの「観測所番号」をそのまま <code>/by-station/{観測所番号}</code> に指定します。</p>
    <p>全件JSONの原本キーを、メタデータの <code>detail.urlTemplate</code> に指定します。日付のスラッシュや日本語などはURLのパス成分としてエンコードします。分割詳細が <code>jsonFiles</code> を返したら、取得先を掲載順に読み込みます。</p>
    <p>各APIページの Swagger UI で操作を開き、<code>Try it out</code> から試せます。</p>
  </article>`,
));

await save("about/index.html", page(
  "このサイトのメリット | neglegere opendata",
  "行政・商品オープンデータを、原本に忠実なJSONやAPIで手軽に利用できます。",
  "/about/",
  `<nav aria-label="パンくず"><a href="/">API 一覧</a></nav>
  <h1>このサイトのメリット</h1>
  <p class="intro">行政・商品オープンデータを、アプリや分析などに手軽に活用できます。</p>
  <ul class="benefits">
    <li><strong>すぐに使える：</strong>無料で、登録やAPIキーなしで利用できます。</li>
    <li><strong>原本に忠実：</strong>元データの列・行・値を保持し、公開用データと原本を照合しています。<a href="/verification/">検証結果を見る</a></li>
    <li><strong>好きな方法で使える：</strong>APIで必要なデータを取得でき、各データのメタデータから全件JSONのダウンロード先や公式原本の出典も確認できます。</li>
    <li><strong>仕様を試せる：</strong>各APIページのSwagger UIで、取得方法を確認して実行できます。</li>
    <li><strong>自分で運用できる：</strong>ソースコードを<a href="https://github.com/ikuosaito1989/neglegere-opendata">公開</a>しており、自分の環境でも利用できます。</li>
  </ul>
  <p>データの利用や再配布の際は、各データの公式配布元の利用条件をご確認ください。</p>
  <p><a href="/">API一覧を見る</a></p>`,
));

await save("terms/index.html", page(
  "利用規約 | neglegere opendata",
  "neglegere opendata のサイトおよび公開APIの利用条件と免責事項です。",
  "/terms/",
  `<h1>利用規約</h1>
  <p>この規約は、neglegere opendata が提供するウェブサイト、公開APIおよび配信データの利用に適用されます。</p>
  <h2>免責事項</h2>
  <p><strong>本サービスは現状有姿で提供します。法令で認められる範囲で、運営者は、本サービスの利用または利用できなかったことにより生じた損害について責任を負いません。</strong></p>
  <p>運営者は、データの正確性、完全性、最新性、特定目的への適合性およびサービスの継続提供を保証しません。データの誤りや欠落、更新の遅延、APIの変更や停止に起因する損害も、この免責の対象となります。重要な判断に利用する際は、公式配布元の最新情報をご確認ください。</p>
  <p>運営者の故意または重大な過失による損害や、その他法令上免責できない責任には、上記の免責は適用されません。</p>
  <h2>データの利用条件</h2>
  <p>各データセットの利用、加工、再配布には、個別ページに記載した公式配布元の利用条件が適用されます。出典表示など、配布元が定める条件に従ってください。<a href="${terms}">デジタル庁のアドレス・ベース・レジストリ利用規約</a></p>
  <h2>サービスの変更と停止</h2>
  <p>運営者は、保守や配布元の変更などにより、本サービスの内容を変更し、または提供を停止することがあります。</p>
  <p><a href="${contactUrl}">お問い合わせフォーム</a></p>`,
));

await save("privacy/index.html", page(
  "プライバシーポリシー | neglegere opendata",
  "neglegere opendata のサイトおよび公開APIにおける情報の取り扱いです。",
  "/privacy/",
  `<h1>プライバシーポリシー</h1>
  <h2>サイトおよびAPIへのアクセス</h2>
  <p>公開APIの利用にはアカウント登録やAPIキーは不要です。サイトおよびAPIの配信に利用するCloudflareは、IPアドレス、リクエスト先、アクセス日時、ブラウザー情報などを、配信やセキュリティ対策のために処理する場合があります。<a href="https://www.cloudflare.com/privacypolicy/">Cloudflareのプライバシーポリシー</a></p>
  <h2>お問い合わせ</h2>
  <p>お問い合わせフォームから送信された連絡先や内容は、お問い合わせへの回答と対応に必要な連絡に利用します。個人情報の取り扱いに関するご質問も同じフォームで受け付けます。</p>
  <p><a href="${contactUrl}">お問い合わせフォーム</a></p>`,
));

const registryMetadataSources = {
  prefectures: prefSource,
  "prefectures-position": prefPositionSource,
  cities: citySource,
  "cities-position": cityPositionSource,
  towns: townSource,
  "towns-fullset": townFullsetSource,
  "towns-position": townPositionSource,
  "town-postal-codes": postalSource,
  "address-blocks": blockSource,
  "address-blocks-position": blockPositionSource,
};
for (const dataset of datasets) {
  const source = registryMetadataSources[dataset.slug];
  const rowCount = "rows" in source ? source.rows.length : source.rowCount;
  const files = "files" in source ? source.files : [
    { url: source.url, filename: source.filename, lastModified: source.lastModified, columns: source.columns, count: rowCount },
  ];
  await json(`v1/${dataset.slug}/metadata.json`, {
    ...dataset.source, sourceUrl: dataset.source.url, lastModified: source.lastModified, columns: source.columns, rowCount, files,
  });
}

const portalDatasets = [...datasets, ...businessDatasets, ...catalogDatasets, ...residenceDatasets, openFactsDataset, ...supplementalDatasets];
const publisherUrls: Record<string, string> = {
  "デジタル庁": "https://www.digital.go.jp/",
  "国税庁": "https://www.nta.go.jp/",
  "内閣府": "https://www.cao.go.jp/",
  "厚生労働省": "https://www.mhlw.go.jp/",
  "国土交通省": "https://www.mlit.go.jp/",
  "国土地理院": "https://www.gsi.go.jp/",
  "国立国会図書館": "https://www.ndl.go.jp/",
  "文部科学省": "https://www.mext.go.jp/",
  "気象庁": "https://www.jma.go.jp/",
  "環境省": "https://www.env.go.jp/",
  "福祉医療機構": "https://www.wam.go.jp/",
  "総務省（e-Stat）": "https://www.e-stat.go.jp/",
  "財務省": "https://www.mof.go.jp/",
  "財務省税関": "https://www.customs.go.jp/",
  "農林水産省": "https://www.maff.go.jp/",
};
const publisherGroups = new Map<string, typeof portalDatasets>();
for (const dataset of portalDatasets) {
  const publisher = dataset.source.publisher;
  const group = publisherGroups.get(publisher) ?? [];
  group.push(dataset);
  publisherGroups.set(publisher, group);
}

const verification = JSON.parse(await readFile("site/verification.json", "utf8")) as {
  verifiedAt: string;
  buildHash: string;
  tables: { slug: string; sourceUrl: string; csvSha256?: string; sourceFiles?: { url: string; sha256: string; filename?: string }[]; publicationCommit?: string; publicationRunUrl?: string; rowCount: number; httpPageRequests: number; verifiedAt?: string; buildHash?: string }[];
  geojson?: { slug: string; sourceFiles: { url: string; sha256: string }[]; rowCount: number; layerCount: number; verifiedAt: string; buildHash: string; publicationCommit: string; publicationRunUrl: string }[];
};
if (publishedOpenFacts) {
  verification.tables = verification.tables.filter(record => record.slug !== openFactsDataset.slug);
  verification.tables.push(publishedOpenFacts.proof);
}
for(const snapshot of supplemental) if(snapshot.proof){
  verification.tables=verification.tables.filter(record=>record.slug!==snapshot.metadata.slug);
  verification.tables.push(snapshot.proof);
}
const verificationDateFormat = new Intl.DateTimeFormat("ja-JP", {
  dateStyle: "long", timeStyle: "short", timeZone: "Asia/Tokyo",
});
const verificationEntries = await Promise.all(portalDatasets.filter(dataset => !geographicSources.some(source => source.kind === dataset.slug)).map(async dataset => {
  const delegate = "binding" in dataset;
  const legacyIndexPath = dataset.slug === "cities" ? "v1/source/cities.json" : `v1/${dataset.slug}.json`;
  const metadataUrl = `${delegate ? publicDataOrigin() : ""}/v1/${dataset.slug}/metadata`;
  const built = catalogSources.find(candidate => candidate.kind === dataset.slug);
  const product = dataset.slug === openFactsDataset.slug;
  const extra = supplementalBySlug.get(dataset.slug);
  const record = verification.tables.find(candidate => candidate.slug === dataset.slug);
  const sourceHash = record?.csvSha256 && createHash("sha256").update(JSON.stringify([record.csvSha256])).digest("hex");
  const sourceFiles = product ? openFactsMetadata.files : extra ? extra.metadata.files : built && record
    ? (JSON.parse(await readFile(join(out, "v1", dataset.slug, "metadata.json"), "utf8")) as {
        files: { url: string; sha256?: string; filename?: string }[];
      }).files
    : [];
  const recordedFiles = record?.sourceFiles;
  const sourcesMatch = !!recordedFiles && recordedFiles.length === sourceFiles.length
    && recordedFiles.every((file, index) => file.url === sourceFiles[index].url
      && file.sha256 === sourceFiles[index].sha256 && file.filename === sourceFiles[index].filename);
  const current = recordedFiles ? sourcesMatch : !!record && !!built && sourceHash === built.hash
    && sourceFiles.some(file => file.url === record.sourceUrl);
  const index = delegate ? null : JSON.parse(await readFile(join(out, legacyIndexPath), "utf8"));
  const rowCount = product ? openFactsMetadata.rowCount : extra ? extra.metadata.rowCount : Array.isArray(index) ? index.length : index?.rowCount ?? null;
  const verifiedAt = new Date(record?.verifiedAt ?? verification.verifiedAt);
  const verifiedDate = verificationDateFormat.format(verifiedAt);
  return { dataset, retainedPublication: built && "retainedPublication" in built ? built.retainedPublication : undefined, indexPath: metadataUrl, delegate, rowCount, record, current, verifiedAt, verifiedDate };
}));
const geoVerificationEntries = await Promise.all(geographicSources.map(async built => {
  const metadataPath = `v1/${built.kind}/metadata`;
  const metadata = JSON.parse(await readFile(join(out, `${metadataPath}.json`), "utf8")) as {
    rowCount: number;
    geoLayers: unknown[];
    files: { url: string; sha256: string }[];
  };
  const record = verification.geojson?.find(candidate => candidate.slug === built.kind);
  const current = !!record && record.rowCount === metadata.rowCount
    && record.layerCount === metadata.geoLayers.length
    && record.sourceFiles.length === metadata.files.length
    && record.sourceFiles.every((file, index) => file.url === metadata.files[index].url && file.sha256 === metadata.files[index].sha256);
  const verifiedAt = record ? new Date(record.verifiedAt) : undefined;
  const verifiedDate = verifiedAt ? verificationDateFormat.format(verifiedAt) : "";
  return {
    slug: built.kind,
    title: built.source.name + " API",
    source: built.source,
    indexPath: `/${metadataPath}`,
    rowCount: metadata.rowCount,
    layerCount: metadata.geoLayers.length,
    record,
    current,
    verifiedAt,
    verifiedDate,
  };
}));

await save("verification/index.html", page(
  "データの検証結果 | neglegere",
  "全APIの原本照合と、本番APIから全件を取得した検証記録を確認できます。",
  "/verification/", `
  <nav aria-label="パンくず"><a href="/">API 一覧</a></nav>
  <h1>データの検証結果</h1>
  <p class="intro">全${verificationEntries.length + geoVerificationEntries.length}件のAPIについて、公開用JSONと公式原本の照合状況を掲載しています。本番APIから全件を取得して照合した記録がある場合は、行数と実施日時も確認できます。</p>
  <p><a href="/verification/coverage">全APIの検証状況（JSON）</a> · <a href="/verification/result">本番全件照合の記録（JSON）</a> · <a href="https://github.com/ikuosaito1989/neglegere-opendata/blob/main/scripts/verify-published-tables.py">本番照合スクリプト</a> · <a href="https://github.com/ikuosaito1989/neglegere-opendata/blob/main/scripts/verify-published-open-facts.py">商品データ照合スクリプト</a></p>
  <ul class="verification-list">
    ${geoVerificationEntries.map(({ slug, title, source, indexPath, rowCount, layerCount, record, current, verifiedAt, verifiedDate }) => `<li id="${slug}">
      <h2><a href="/apis/${slug}/">${title}</a></h2>
      <p><strong>ビルド時の原本照合</strong> 照合済み（${rowCount.toLocaleString("ja-JP")}件・${layerCount}レイヤー）</p>
      <p><strong>本番APIからの全件取得・照合</strong> ${record && verifiedAt
        ? `全${record.rowCount.toLocaleString("ja-JP")}件の属性・ジオメトリ・CRS・順序が一致 · <time datetime="${verifiedAt.toISOString()}">${verifiedDate}（日本時間）</time>`
        : "公開記録なし"}</p>
      ${record ? `<p>${current ? "検証時と現在の公開版で公式アーカイブの SHA-256 が一致" : "過去の公開版の検証記録です。"}</p>
      <p>検証した公開ビルド <code>${record.buildHash}</code> · コミット <a href="https://github.com/ikuosaito1989/neglegere-opendata/commit/${record.publicationCommit}"><code>${record.publicationCommit.slice(0, 12)}</code></a> · <a href="${record.publicationRunUrl}">デプロイ実行</a></p>` : ""}
      <p><a href="${indexPath}">全件メタデータ</a> · <a href="${source.url}">公式配布ページ</a></p>
      ${record ? `<details><summary>照合した公式アーカイブと SHA-256</summary><ul>${record.sourceFiles.map(file => `<li><a href="${file.url}">${file.url}</a><br><code>${file.sha256}</code></li>`).join("")}</ul></details>` : ""}
    </li>`).join("\n")}
    ${verificationEntries.map(({ record, dataset, current, rowCount, indexPath, delegate, verifiedAt, verifiedDate, retainedPublication }) => `<li id="${dataset.slug}">
      <h2><a href="/apis/${dataset.slug}/">${dataset.title}</a></h2>
      <p><strong>ビルド時の原本照合</strong> ${delegate
        ? `配信Workerで照合済み · <a href="${indexPath}">行数・データハッシュ・生成日時</a>`
        : retainedPublication ? `公開済みの前回版を引き継ぎ（原本配布元が HTTP ${retainedPublication.httpStatus}）`
        : `照合済み${rowCount === null ? "" : `（${rowCount.toLocaleString("ja-JP")}行）`}`}</p>
      <p><strong>本番APIからの全件取得・照合</strong> ${record
        ? `全${record.rowCount.toLocaleString("ja-JP")}行の全セル・行順が一致 · <time datetime="${verifiedAt.toISOString()}">${verifiedDate}（日本時間）</time>`
        : "公開記録なし"}</p>
      ${dataset.slug === openFactsDataset.slug && !selfHosted
        ? `<p>商品Workerは独立して毎日更新されます。<a href="/v1/open-facts-jan/verification">最新の本番全件照合記録</a>（下記はポータルの公開時点の記録）</p>`
        : supplementalBySlug.has(dataset.slug) && !selfHosted ? `<p><a href="/v1/${dataset.slug}/verification">最新の本番全件照合記録</a>（下記はポータルの公開時点の記録）</p>`
        : record ? `<p>${current ? "検証時と現在の公開版で原本のSHA-256が一致" : "記録が対象とする公開版は検証時のものです。"}</p>` : ""}
      <p><a href="${indexPath}">全件JSONの取得先</a> · <a href="${dataset.source.url}">公式配布元</a>${record ? ` · <a href="${record.sourceUrl}">照合した原本の配布元</a>` : ""}</p>
      ${record?.sourceFiles ? `<details><summary>検証時の公式原本と SHA-256</summary><ul>${record.sourceFiles.map(file => `<li><a href="${file.url}">${file.filename ?? file.url}</a><br><code>${file.sha256}</code></li>`).join("")}</ul></details>`
        : record?.csvSha256 ? `<details><summary>検証時の公式CSVの SHA-256</summary><code>${record.csvSha256}</code></details>` : ""}
      ${record?.publicationRunUrl ? `<p>検証した公開ビルド <code>${record.buildHash}</code> · コミット <code>${record.publicationCommit}</code> · <a href="${record.publicationRunUrl}">デプロイ実行</a></p>` : ""}
    </li>`).join("\n")}
  </ul>`));
await json("verification/coverage", [...verificationEntries.map(({ dataset, indexPath, rowCount, record, current, retainedPublication }) => ({
  slug: dataset.slug,
  sourceUrl: dataset.source.url,
  indexPath,
  buildVerification: {
    rowCount,
    metadataPath: indexPath,
    retainedPublication,
  },
  productionVerification: record ? { ...record, verifiedAt: record.verifiedAt ?? verification.verifiedAt, buildHash: record.buildHash ?? verification.buildHash,
    currentSource: dataset.slug === openFactsDataset.slug ? undefined : current } : null,
  ...((dataset.slug === openFactsDataset.slug || supplementalBySlug.has(dataset.slug)) && !selfHosted ? { latestProductionVerificationUrl: `/v1/${dataset.slug}/verification` } : {}),
})), ...geoVerificationEntries.map(({ slug, source, indexPath, rowCount, layerCount, record, current }) => ({
  slug,
  sourceUrl: source.url,
  indexPath,
  buildVerification: { rowCount, layerCount, metadataPath: indexPath },
  productionVerification: record ? { ...record, currentSource: current } : null,
}))]);
await json("verification/result", verification);

const apiPaths = new Set<string>();
for (const dataset of portalDatasets) {
  const dedicated = "binding" in dataset;
  const product = dataset.slug === openFactsDataset.slug;
  const extra = supplementalBySlug.get(dataset.slug);
  const origin = publicDataOrigin();
  const base = "apis/" + dataset.slug;
  const isGeoJson = geographicSources.some(source => source.kind === dataset.slug);
  let hasSingleFile = !dedicated && await publishStaticDataset(
    out, dataset.slug, origin, maxStaticAssetBytes(), undefined,
    dataset.slug in registryMetadataSources ? "lg_code" : undefined,
    dataset.slug === "land-price-points"
      ? () => verifyLandPrice(out, l01SourceDirectory)
      : isGeoJson ? () => verifyGeoJsonData(out, dataset.slug) : undefined,
  );
  const metadataPath = `v1/${dataset.slug}/metadata`;
  let detail;
  let fields: string[] = [];
  let table = false;
  let officialErrata: { url: string; version: string; sha256: string; differences: {
    foodNumber: string; field: string; workbookValue: string; correctedValue: string;
  }[] } | undefined;
  if (!dedicated) {
    const metadata = JSON.parse(await readFile(join(out, "v1-static", dataset.slug, "metadata"), "utf8"));
    detail = metadata.detail;
    officialErrata = metadata.officialErrata;
    const sources = metadata.files ?? [];
    table = sources.some((source: { headerRows?: number[] }) => source.headerRows);
    fields = [...new Set<string>(sources.flatMap((source: { fieldNames?: string[] }) => source.fieldNames ?? []))];
  } else if (product) {
    hasSingleFile = Boolean(openFactsMetadata.allRowsUrl);
    detail = openFactsMetadata.detail;
    fields = [...new Set(["_source", ...openFactsMetadata.files.flatMap(source => source.columns)])];
  } else if (extra) {
    hasSingleFile = Boolean(extra.metadata.allRowsUrl);
    detail = extra.metadata.detail;
    fields = extra.metadata.fields;
  } else if (!selfHosted) {
    const response = await fetch(`${publicDataOrigin(dataset.slug)}/${metadataPath}`, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`${dataset.slug}: published metadata returned ${response.status}`);
    const metadata = await response.json();
    hasSingleFile = Boolean(metadata.allRowsUrl);
    detail = metadata.detail;
  }
  const spec = extra ? supplementalSpec(extra.metadata,origin) : staticDataSpec(dataset.slug, dedicated ? origin : "", dataset.title, dataset.source.url, hasSingleFile, detail, isGeoJson, fields, table);
  for (const path of Object.keys(spec.paths)) apiPaths.add(path);
  if (selfHosted && dedicated && !product && !extra) continue;
  const notice = "notice" in dataset.source ? dataset.source.notice : "";
  await save(base + "/index.html", page(dataset.title + " | neglegere", dataset.description, "/" + base + "/", `
    <nav aria-label="パンくず"><a href="/">API 一覧</a></nav>
    <h1>${dataset.title}</h1>
    <p class="intro">${dataset.description}</p>
    <p>出典 <a data-official-source href="${dataset.source.url}">${dataset.source.publisher} ${dataset.source.name}</a> · <a href="${dataset.source.terms}">利用規約</a>${"license" in dataset.source ? ` · 利用条件 ${dataset.source.license}` : ""}</p>
    ${notice ? `<p>${notice}</p>` : ""}
    ${officialErrata ? `<section><h2>公式正誤表</h2>
      <p><a href="${officialErrata.url}">${officialErrata.version}付の正誤表</a> · SHA-256 <code>${officialErrata.sha256}</code></p>
      <p>全件JSONは取得した公式Excelのセル値を保持しています。</p>
      <ul>${officialErrata.differences.map(item => `<li>食品番号 ${item.foodNumber}（${item.field}）<br>公式Excel「${item.workbookValue}」<br>公式正誤表「${item.correctedValue}」</li>`).join("")}</ul>
    </section>` : ""}
    <p><a href="${dedicated ? origin : ""}/v1/${dataset.slug}/metadata">出典・更新情報・全件 JSON</a> · <a href="openapi">OpenAPI JSON</a> · <a href="/verification/#${dataset.slug}">データの検証結果</a></p>
    <p><a href="/api-guide/#metadata">メタデータの読み方</a> · <a href="${dataset.source.url}">原本の配布ページ</a> · <a href="#swagger-ui">Swaggerで試す</a></p>
    <div id="swagger-ui"></div>
    <script src="/swagger-ui-bundle.js" defer></script>
    <script src="/swagger-init.js" defer></script>`, true));
  await json(base + "/openapi", spec);
}

const generatedAt = new Date().toISOString();
const updatedDate = new Intl.DateTimeFormat("ja-JP", { dateStyle: "long", timeZone: "Asia/Tokyo" })
  .format(new Date(generatedAt));
await save("index.html", page("オープンデータ API | neglegere",
  "日本の行政・商品オープンデータを、登録や API キー不要で JSON として取得できます。", "/", `
  <h1>オープンデータ API</h1>
  <p class="intro">日本の行政・商品マスターデータを JSON で取得できます。登録や API キーは不要です。</p>
  <p>API化したデータセット <strong>${portalDatasets.length.toLocaleString("ja-JP")}件</strong> · APIエンドポイント <strong>${apiPaths.size.toLocaleString("ja-JP")}件</strong> · 最終更新日 <time datetime="${generatedAt}">${updatedDate}</time></p>
  <p><a href="/api-guide/">API利用ガイド</a> · <a href="/about/">このサイトのメリット</a> · <a href="${catalog}">デジタル庁のデータカタログ</a> · <a href="/verification/">データの検証結果</a></p>
  ${[...publisherGroups].map(([publisher, group]) => `<section class="catalog-group">
    <h2>${publisher}</h2>
    <a href="${publisherUrls[publisher] ?? group[0].source.url}">${publisher}の公式サイト</a>
    <ul class="catalog">
      ${group.map(dataset => `<li><h3><a href="/apis/${dataset.slug}/">${dataset.title}</a></h3><p>${dataset.description}</p>${"license" in dataset.source ? `<p>利用条件 ${dataset.source.license}</p>` : ""}<a class="catalog-source" href="${dataset.source.url}">公式データ配布元</a></li>`).join("\n")}
    </ul>
  </section>`).join("\n")}`));

for (const file of ["styles.css", "swagger-init.js", "_headers", "ogp.png"]) {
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
  { ...registrySource("町字マスター位置参照拡張"), lastModified: townPositionSource.lastModified, files: townPositionSource.files },
  { name: "ABR町字・郵便番号変換表", url: postalCatalog, lastModified: postalSource.lastModified, files: postalSource.files },
  { ...registrySource("住居表示-街区マスター"), lastModified: blockSource.lastModified, files: blockSource.files },
  { ...registrySource("住居表示-街区マスター位置参照拡張"), lastModified: blockPositionSource.lastModified, files: blockPositionSource.files },
];
await json("v1/metadata.json", {
  publisher: "デジタル庁",
  catalog,
  terms,
  license: "PDL 1.0",
  processedBy: "neglegere",
  processing: "JSON はデジタル庁の元データの列名と値を保持し、全行を原本順で静的配信する。",
  sources: [...sources, ...businessSources.map(dataset => dataset.source), ...[...catalogSources, ...geographicSources].map(dataset => dataset.source), openFactsDataset.source, ...supplementalDatasets.map(dataset=>dataset.source)],
  dataHash: createHash("sha256")
    .update(JSON.stringify([
      ...[prefSource, prefPositionSource, citySource, cityPositionSource].map(source => createHash("sha256").update(source.csv).digest("hex")),
      ...townSource.hashes,
      ...townFullsetSource.hashes,
      ...townPositionSource.hashes,
      ...postalSource.hashes,
      ...blockSource.hashes,
      ...blockPositionSource.hashes,
      ...businessSources.map(dataset => dataset.hash),
      ...[...catalogSources, ...geographicSources].map(dataset => dataset.hash),
      openFactsMetadata.buildHash,
      ...supplemental.map(snapshot=>snapshot.metadata.buildHash),
    ]))
    .digest("hex"),
});
await finishStaticData(out);
if (selfHosted) {
  await cp(join(openFactsDirectory, "v1", openFactsDataset.slug), join(out, "v1", openFactsDataset.slug), { recursive: true });
  for(const snapshot of supplemental) await cp(join(supplementalDirectory,"self-hosted","v1",snapshot.metadata.slug),join(out,"v1",snapshot.metadata.slug),{recursive:true});
}
const hash = await fingerprint(out);
await json("v1/metadata", {
  ...JSON.parse(await readFile(join(out, "v1/metadata"), "utf8")),
  buildHash: hash,
  generatedAt,
});
await validateStaticAssets(out);
if (landPriceSources.length && !selfHosted) {
  const directory = out + "-details";
  const folders = await readdir(directory, { withFileTypes: true });
  let plannedRoutes = 0;
  for (const folder of folders.filter(entry => entry.isDirectory())) {
    const shards = JSON.parse(await readFile(join(directory, folder.name, "shards.json"), "utf8")) as { prefixes: string[] }[];
    plannedRoutes += shards.reduce((sum, shard) => sum + shard.prefixes.length, 0);
  }
  if (plannedRoutes > 1_000) throw new Error(`Static detail route limit exceeded: ${plannedRoutes}`);
  console.log(`Measured ${plannedRoutes} generated detail routes; deploy preflight checks remaining zone capacity.`);
}
console.log("Built " + prefSource.rows.length + " prefectures, " + prefPositionSource.rows.length + " prefecture positions, " + citySource.rows.length + " municipalities, " + townSource.rowCount + " towns, " + townFullsetSource.rowCount + " fullset rows, " + townPositionSource.rowCount + " town position rows, " + cityPositionSource.rows.length + " city positions, " + postalSource.rowCount + " postal rows, " + blockSource.rowCount + " block rows, " + blockPositionSource.rowCount + " block position rows (" + hash + ")");
