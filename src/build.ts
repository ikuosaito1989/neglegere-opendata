import { catalogListFields, listFields } from "./list-fields.ts";
import { metadataOperation } from "./metadata-openapi.ts";
import { assetPath } from "./api-routes.ts";
import { socialMetadata } from "./social-metadata.ts";
import { buildCatalogData, hazardColumns } from "./catalog-data.ts";
import { buildBusinessData } from "./business-data.ts";
import { orderOperations, withPagination } from "./pagination-openapi.ts";
import { createHash } from "node:crypto";
import { copyFile, readFile, readdir, rm } from "node:fs/promises";
import { join, relative } from "node:path";
import { buildMunicipalityPages, catalog, download, json as writeJson, postalCatalog, registrySource, save as writeAsset, terms, verifyFlatData } from "./municipal-data.ts";
import { residenceDatasets } from "./residence-datasets.ts";

const out = process.env.BENCHMARK_OUTPUT ?? "dist";
const json = (path: string, data: unknown) => writeJson(out, path, data);
const save = (path: string, data: string) => writeAsset(out, path, data);

const textField = (description: string, example: string) => ({ type: "string", description, example });
const selfHosted = process.env.BUILD_PROFILE === "self-hosted";
if (process.env.BUILD_PROFILE && !["cloudflare", "self-hosted"].includes(process.env.BUILD_PROFILE)) {
  throw new Error("Unknown BUILD_PROFILE: " + process.env.BUILD_PROFILE);
}
const lgCode = { ...textField("全国地方公共団体コード（6桁）", "011011"), pattern: "^[0-9]{6}$" };

await rm(out, { recursive: true, force: true });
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

const catalogSources = await Promise.all([
  buildCatalogData(out, "leading-business-cycle-series"),
  buildCatalogData(out, "coincident-business-cycle-series"),
  buildCatalogData(out, "foreign-exchange-interventions"),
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

// Document every upstream column, including additions made by the publisher.
function sourceSchema(columns: readonly string[], publisher = "デジタル庁") {
  return {
    type: "object",
    description: publisher + "の CSV の1行。すべての列名と値を保持します。空欄は空文字です。",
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

type PathParameter = { name: string; schema: object; description?: string };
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

const traversalExample = "都道府県一覧 /v1/prefectures の lg_code 140007 → /v1/prefectures/140007 と /v1/prefectures/140007/cities → 市区町村一覧の lg_code 141003 → /v1/cities/141003。";

function municipalPaths(base: string, model: keyof typeof schemas, codeExample = lgCode.example) {
  const municipality = { name: "lg_code", schema: { ...lgCode, example: codeExample } };
  const rows = { type: "array", items: { $ref: "#/components/schemas/" + model } };
  const query = (name: string, required: boolean) => ({ name, in: "query", required, schema: { type: "string" } });
  return {
    [base]: officialDataOperation("全国の行を取得", rows),
    [base + "/{lg_code}"]: officialDataOperation("市区町村別の行を取得", rows, [{ ...municipality, in: "path", required: true }]),
    [base + "/related/{lg_code}"]: officialDataOperation("町字コードで関連行を取得", rows, [
      { ...municipality, in: "path", required: true }, query("machiaza_id", true),
      ...((model === "AddressBlock" || model === "AddressBlockPosition") ? [query("blk_id", false)] : []),
    ]),
    ...(model === "TownPostalCode" ? {
      [base + "/related/post-code"]: officialDataOperation("郵便番号から関連行を取得", rows, [query("post_code", true)]),
    } : {}),
  };
}

const prefectureParameter = { name: "lg_code", schema: {
  ...lgCode, example: "140007", pattern: "^[0-9]{6}$",
  description: "都道府県一覧の lg_code（6桁）。",
} };
const cityParameter = { name: "lg_code", schema: {
  ...lgCode, example: "141003", pattern: "^[0-9]{6}$",
  description: "市区町村一覧の lg_code（6桁）。",
} };

const datasets = [
  {
    slug: "prefectures",
    source: registrySource("都道府県マスター", prefSource.url),
    title: "都道府県 API",
    description: "デジタル庁の都道府県マスターを全件取得したり、コードで調べたりできます。",
    paths: {
      "/v1/prefectures.json": specPath("都道府県一覧", "Prefecture"),
      "/v1/prefectures/{lg_code}.json": specPath("コードに一致する都道府県の行", "Prefecture", prefectureParameter),
    },
  },
  {
    slug: "prefectures-position",
    source: registrySource("都道府県マスター位置参照拡張", prefPositionSource.url),
    title: "都道府県マスター位置参照拡張 API",
    description: "デジタル庁の都道府県の代表点を取得できます。都道府県マスターとは6桁の lg_code で結び付けられます。",
    paths: {
      "/v1/prefectures-position.json": specPath("全国の都道府県の位置参照データ", "PrefecturePosition"),
      "/v1/prefectures-position/{lg_code}.json": specPath("コードに一致する都道府県の位置参照データ", "PrefecturePosition",
        { name: "lg_code", schema: { ...lgCode, example: "010006" } }),
    },
  },
  {
    slug: "cities",
    source: registrySource("市区町村マスター", citySource.url),
    title: "市区町村 API",
    description: "デジタル庁の市区町村マスターを全件取得したり、都道府県別やコードで調べたりできます。",
    paths: {
      "/v1/source/cities.json": specPath("市区町村一覧（全国）", "City"),
      "/v1/prefectures/{lg_code}/cities.json": specPath("都道府県別の市区町村一覧", "City", prefectureParameter),
      "/v1/cities/{lg_code}.json": specPath("コードに一致する市区町村の行", "City", cityParameter),
    },
  },
  {
    slug: "cities-position",
    source: registrySource("市区町村マスター位置参照拡張", cityPositionSource.url),
    title: "市区町村マスター位置参照拡張 API",
    description: "デジタル庁の市区町村・行政区の代表点を取得できます。市区町村マスターとは6桁の lg_code で結び付けられます。",
    paths: {
      "/v1/cities-position.json": specPath("全国の市区町村の位置参照データ", "CityPosition"),
      "/v1/cities-position/{lg_code}.json": specPath("コードに一致する市区町村の位置参照データ", "CityPosition",
        { name: "lg_code", schema: lgCode }),
    },
  },
  {
    slug: "towns",
    source: registrySource("町字マスター", townSource.url),
    title: "町字 API",
    description: "デジタル庁の町字マスターを、全国分または6桁の全国地方公共団体コードで取得できます。",
    paths: municipalPaths("/v1/towns", "Town"),
  },
  {
    slug: "towns-fullset",
    source: registrySource("町字マスター（フルセット）", townFullsetSource.url),
    title: "町字マスター（フルセット） API",
    description: "デジタル庁の町字マスター（フルセット）を取得できます。別名や外字関連の列も含みます。",
    paths: municipalPaths("/v1/towns-fullset", "TownFullset"),
  },
  {
    slug: "towns-position",
    source: registrySource("町字マスター位置参照拡張"),
    title: "町字マスター位置参照拡張 API",
    description: "デジタル庁の町字の代表点などを取得できます。町字マスターとは lg_code と machiaza_id で結び付けられます。",
    paths: municipalPaths("/v1/towns-position", "TownPosition"),
  },
  {
    slug: "town-postal-codes",
    source: registrySource("ABR町字・郵便番号変換表", postalCatalog),
    title: "ABR町字・郵便番号変換表 API",
    description: "デジタル庁の町字と郵便番号の対応表を取得できます。町字IDのある行は lg_code と machiaza_id で町字マスターと結び付けられます。",
    paths: municipalPaths("/v1/town-postal-codes", "TownPostalCode"),
  },
  {
    slug: "address-blocks",
    source: registrySource("住居表示-街区マスター"),
    title: "住居表示-街区マスター API",
    description: "デジタル庁の住居表示の街区符号を取得できます。町字マスターとは lg_code と machiaza_id で照合できます。",
    paths: municipalPaths("/v1/address-blocks", "AddressBlock", "131016"),
  },
  {
    slug: "address-blocks-position",
    source: registrySource("住居表示-街区マスター位置参照拡張"),
    title: "住居表示-街区マスター位置参照拡張 API",
    description: "デジタル庁の住居表示の街区の代表点などを取得できます。街区マスターとは lg_code、machiaza_id、blk_id で照合できます。",
    paths: municipalPaths("/v1/address-blocks-position", "AddressBlockPosition", "131016"),
  },
] as const;

function officialDataOperation(summary: string, schema: object, parameters: object[] = [], description?: string) {
  return {
    get: {
      summary, parameters, description,
      responses: { "200": { description: "公式配布データ", content: { "application/json": { schema } } } },
    },
  };
}

const businessDatasets = businessSources.map(({ kind, columns, source }) => {
  const numberField = "corporateNumber";
  const base = "/v1/" + kind;
  const model = sourceSchema(columns, source.publisher);
  const title = source.name + " API";
  const description = "国税庁の法人番号・法人名・所在地などを取得できます。";
  const rows = { type: "array", items: model };
  return {
    slug: kind, title, description, source,
    paths: {
      [base]: officialDataOperation("データを取得", rows),
      [base + "/{" + numberField + "}.json"]: officialDataOperation("法人番号に一致する行を取得", rows, [
        { name: numberField, in: "path", required: true, schema: { type: "string", pattern: "^[0-9]{13}$" } },
      ], `一覧から取得した行の ${numberField} を指定します。`),
    },
  };
});

const catalogDatasets = catalogSources.map(({ kind, columns, source, key }) => {
  const base = "/v1/" + kind;
  const models = [...new Map(columns.map(header => [JSON.stringify(header), sourceSchema(header, source.publisher)])).values()];
  const strings = { type: "array", items: { type: "string" } };
  const id = { type: "integer", minimum: 1 };
  const childcare = kind === "childcare-facilities";
  const table = !key;
  const example = "example" in source ? source.example : "";
  const model = table ? strings : childcare ? {
    type: "object", required: ["file", "事業所番号", "values"], additionalProperties: false,
    properties: { file: id, 事業所番号: { type: "string" }, values: strings },
  } : models.length === 1 ? models[0] : { oneOf: models };
  const rows = { type: "array", items: model };
  const detailRows = childcare ? {
    type: "array", items: {
      type: "object", additionalProperties: false,
      required: ["file", "事業所番号", "columns", "values"],
      properties: { file: id, 事業所番号: { type: "string" }, columns: strings, values: strings },
    },
  } : rows;
  const parameter = (name: string, example: string) => ({ name, in: "path", required: true, schema: { type: "string" }, example });
  return {
    slug: kind,
    title: source.name + " API",
    description: source.description,
    source,
    paths: {
      [base]: officialDataOperation("データを取得", rows),
      ...(table ? {} : {
        [base + "/lookup/{" + key + "}.json"]: officialDataOperation(key + "に一致する行を取得", detailRows, [
          parameter(key, example),
        ], `一覧から取得した行の「${key}」の値を指定します。`),
        [base + "/lookup"]: officialDataOperation(key + "に一致する行を取得", detailRows, [
          { ...parameter(key, example), in: "query", allowEmptyValue: true },
        ], `一覧の「${key}」をそのまま指定します。空文字列も指定でき、該当行の全列を原本順に返します。`),
      }),
      ...(kind === "emergency-evacuation-sites" ? {
        [base + "/disasters/{disaster}.json"]: officialDataOperation(
          "災害種別別の行を取得", rows, [{
            in: "path", required: true,
            name: "disaster",
            schema: { type: "integer", enum: hazardColumns.map((_, i) => i + 1) },
            description: hazardColumns.map((column, i) => `${i + 1}＝${column}`).join("、"),
          }],
        ),
      } : {}),
      ...(childcare ? {
        [base + "/municipalities/{施設の所在地 都道府県}/{施設の所在地 市区町村}.json"]: officialDataOperation("所在地の都道府県・市区町村別の行を取得", rows, [
          parameter("施設の所在地 都道府県", "山口県"), parameter("施設の所在地 市区町村", "宇部市"),
        ]),
        [base + "/facility-types/{施設類型}.json"]: officialDataOperation("施設類型別の行を取得", rows, [parameter("施設類型", "保育所")]),
      } : {}),
      [base + "/metadata.json"]: officialDataOperation(table ? "原本の配布元と行数を取得" : "公式CSVのファイル名と列名を取得", {
        type: "object",
        properties: {
          jsonFiles: {
            type: "array",
            description: "全列を含む変換済みJSONのダウンロードURLを原本順に返します。",
            items: { type: "object", required: ["url", "offset", "rowCount"], properties: {
              url: { type: "string" }, offset: { type: "integer" }, rowCount: { type: "integer" },
            } },
          },
          ...(key ? { lookupKey: { type: "string" } } : {}),
          ...("notice" in source ? { notice: { type: "string" } } : {}),
          ...(childcare ? { schemas: { type: "array", items: { type: "object", properties: { id, columns: strings } } } } : {}),
          files: {
            type: "array",
            items: {
              type: "object",
              properties: {
                filename: { type: "string" }, url: { type: "string" },
                ...(childcare ? { id, schema: id } : { columns: strings }),
                preamble: { type: "array", items: strings },
                start: { type: "integer", minimum: 0 }, count: { type: "integer", minimum: 1 },
              },
            },
          },
        },
      }),
    },
  };
});

async function fingerprint(directory: string) {
  const files = await readdir(directory, { recursive: true, withFileTypes: true });
  const paths = files.filter(file => file.isFile()).map(file => join(file.parentPath, file.name)).sort();
  const assetCount = paths.filter(path => path !== join(directory, "_headers")).length;
  if (!selfHosted && !process.env.BENCHMARK_OUTPUT && assetCount > 100_000) throw new Error("Static asset count exceeds 100,000");
  const hash = createHash("sha256");
  for (const path of paths) {
    const bytes = await readFile(path);
    if (!selfHosted && bytes.length > 25 * 1024 * 1024) throw new Error(path + " exceeds 25 MiB");
    hash.update(JSON.stringify([relative(directory, path), bytes.length]));
    hash.update(bytes);
  }
  console.log(`Validated ${assetCount.toLocaleString()} static assets.`);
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

await save("about/index.html", page(
  "このサイトのメリット | neglegere opendata",
  "行政オープンデータを、原本に忠実なJSONやAPIで手軽に利用できます。",
  "/about/",
  `<nav aria-label="パンくず"><a href="/">API 一覧</a></nav>
  <h1>このサイトのメリット</h1>
  <p class="intro">行政オープンデータを、アプリや分析などに手軽に活用できます。</p>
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

const portalDatasets = [...datasets, ...businessDatasets, ...catalogDatasets, ...residenceDatasets];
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
  tables: { slug: string; sourceUrl: string; csvSha256: string; rowCount: number; httpPageRequests: number; verifiedAt?: string; buildHash?: string }[];
};
const verificationDateFormat = new Intl.DateTimeFormat("ja-JP", {
  dateStyle: "long", timeStyle: "short", timeZone: "Asia/Tokyo",
});
const verificationEntries = await Promise.all(portalDatasets.map(async dataset => {
  const delegate = "binding" in dataset;
  const indexPath = dataset.slug === "cities" ? "/v1/source/cities" : `/v1/${dataset.slug}`;
  const built = catalogSources.find(candidate => candidate.kind === dataset.slug);
  const record = verification.tables.find(candidate => candidate.slug === dataset.slug);
  const sourceHash = record && createHash("sha256").update(JSON.stringify([record.csvSha256])).digest("hex");
  const csvUrl = built && record
    ? (JSON.parse(await readFile(join(out, "v1", dataset.slug, "metadata.json"), "utf8")) as { files: { url: string }[] })
        .files.find(file => file.url === record.sourceUrl)?.url
    : undefined;
  const current = !!record && !!built && record.sourceUrl === csvUrl && sourceHash === built.hash;
  const index = delegate ? null : JSON.parse(await readFile(join(out, assetPath(indexPath)), "utf8"));
  const rowCount = Array.isArray(index) ? index.length : index?.rowCount ?? null;
  const verifiedAt = new Date(record?.verifiedAt ?? verification.verifiedAt);
  const verifiedDate = verificationDateFormat.format(verifiedAt);
  return { dataset, indexPath, delegate, rowCount, record, current, verifiedAt, verifiedDate };
}));

await save("verification/index.html", page(
  "データの検証結果 | neglegere",
  "全APIの原本照合と、本番APIから全件を取得した検証記録を確認できます。",
  "/verification/", `
  <nav aria-label="パンくず"><a href="/">API 一覧</a></nav>
  <h1>データの検証結果</h1>
  <p class="intro">全${verificationEntries.length}件のAPIについて、公開用JSONと公式原本の照合状況を掲載しています。本番APIから全件を取得して照合した記録がある場合は、行数と実施日時も確認できます。</p>
  <p><a href="/verification/coverage">全APIの検証状況（JSON）</a> · <a href="/verification/result">本番全件照合の記録（JSON）</a> · <a href="https://github.com/ikuosaito1989/neglegere-opendata/blob/main/scripts/verify-published-tables.py">本番照合スクリプト</a></p>
  <ul class="verification-list">
    ${verificationEntries.map(({ record, dataset, current, rowCount, indexPath, delegate, verifiedAt, verifiedDate }) => `<li id="${dataset.slug}">
      <h2><a href="/apis/${dataset.slug}/">${dataset.title}</a></h2>
      <p><strong>ビルド時の原本照合</strong> ${delegate
        ? `配信Workerで照合済み · <a href="/v1/${dataset.slug}/metadata">行数・データハッシュ・生成日時</a>`
        : `照合済み${rowCount === null ? "" : `（${rowCount.toLocaleString("ja-JP")}行）`}`}</p>
      <p><strong>本番APIからの全件取得・照合</strong> ${record
        ? `全${record.rowCount.toLocaleString("ja-JP")}行の全セル・行順が一致 · <time datetime="${verifiedAt.toISOString()}">${verifiedDate}（日本時間）</time>`
        : "公開記録なし"}</p>
      ${record ? `<p>${current ? "検証時と現在の公開版で原本CSVのSHA-256が一致" : "過去の公開版の検証記録です。"}</p>` : ""}
      <p><a href="${indexPath}">本番APIのデータ</a> · <a href="${dataset.source.url}">公式配布元</a>${record ? ` · <a href="${record.sourceUrl}">照合した公式CSV</a>` : ""}</p>
      ${record ? `<details><summary>検証時の公式CSVの SHA-256</summary><code>${record.csvSha256}</code></details>` : ""}
    </li>`).join("\n")}
  </ul>`));
await json("verification/coverage", verificationEntries.map(({ dataset, indexPath, rowCount, record, current }) => ({
  slug: dataset.slug,
  sourceUrl: dataset.source.url,
  indexPath,
  buildVerification: {
    rowCount,
    metadataPath: `/v1/${dataset.slug}/metadata`,
  },
  productionVerification: record ? { ...record, verifiedAt: record.verifiedAt ?? verification.verifiedAt, buildHash: record.buildHash ?? verification.buildHash, currentSource: current } : null,
})));
await copyFile("site/verification.json", join(out, "verification/result"));

const listProjections = new Map<string, { source: string; fields: readonly string[]; required: readonly string[] }>();
for (const dataset of datasets) {
  const source = dataset.slug === "cities" ? "/v1/source/cities.json" : `/v1/${dataset.slug}.json`;
  const fields = listFields[dataset.slug];
  if (fields) listProjections.set(dataset.slug, { source, fields, required: fields });
}
for (const { kind, key, columns } of catalogSources) {
  const fields = kind === "childcare-facilities" ? [key, ...listFields[kind]] : catalogListFields(kind, key, columns);
  if (fields.length) {
    const required = kind === "childcare-facilities" ? [key, "施設類型"]
      : fields.filter(field => columns.every(header => header.includes(field)));
    listProjections.set(kind, { source: `/v1/${kind}.json`, fields, required });
  }
}
for (const { kind } of businessSources) {
  listProjections.set(kind, { source: `/v1/${kind}.json`, fields: listFields[kind], required: listFields[kind] });
}
await json("internal/business/list-fields.json", Object.fromEntries(
  [...listProjections.values()].map(({ source, fields }) => [source.slice(0, -5), fields]),
));

// The dedicated dataset Workers each publish a nationwide list, municipal list and metadata.
const apiPaths = new Set(residenceDatasets.flatMap(({ slug }) =>
  ["", "/{lg_code}", "/metadata"].map(suffix => `/v1/${slug}${suffix}`),
));
for (const dataset of portalDatasets) {
  if (selfHosted && "binding" in dataset) continue;
  const base = "apis/" + dataset.slug;
  const projection = listProjections.get(dataset.slug);
  const notice = "notice" in dataset.source ? dataset.source.notice : "";
  const filesUrl = `/v1/${dataset.slug}/metadata`;
  await save(base + "/index.html", page(dataset.title + " | neglegere", dataset.description, "/" + base + "/", `
    <nav aria-label="パンくず"><a href="/">API 一覧</a></nav>
    <h1>${dataset.title}</h1>
    <p class="intro">${dataset.description}</p>
    ${dataset.slug === "community-gathering-places" ? '<p><a href="/v1/source/cities">市区町村一覧 API</a> の <code>lg_code</code> を、市区町村コードとして指定します。</p>' : ""}
    <p>出典 <a data-official-source href="${dataset.source.url}">${dataset.source.publisher} ${dataset.source.name}</a> · <a href="${dataset.source.terms}">利用規約</a> · <a href="${filesUrl}">出典・更新情報・全件 JSON</a></p>
    ${notice ? `<p>${notice}</p>` : ""}
    <p>${projection
      ? `<a href="${projection.source.slice(0, -5)}">主な項目の一覧</a> · 原本の全項目は詳細 API で取得できます。`
      : "全件取得で原本の全項目を取得できます。"} </p>
    <p><a href="openapi">OpenAPI JSON</a> · <a href="/verification/#${dataset.slug}">データの検証結果</a></p>
    <div id="swagger-ui"${"binding" in dataset ? " data-dataset-worker" : ""}></div>
    <script src="/swagger-ui-bundle.js" defer></script>
    <script src="/swagger-init.js" defer></script>`, true));
  if (!("paths" in dataset)) continue;
  await readFile(join(out, assetPath(filesUrl)));
  let listExample: Record<string, string>[] | undefined;
  if (projection) {
    const index = JSON.parse(await readFile(join(out, projection.source), "utf8"));
    const first = index.parts?.[0] as { path: string; start: number } | undefined;
    const row = first ? JSON.parse(await readFile(join(out, first.path), "utf8"))[first.start] : index[0];
    let record = row as Record<string, string>;
    if (dataset.slug === "childcare-facilities") {
      const meta = JSON.parse(await readFile(join(out, "v1/childcare-facilities/metadata.json"), "utf8")) as {
        files: { id: number; schema: number }[];
        schemas: { id: number; columns: string[] }[];
      };
      const file = meta.files.find(item => item.id === row.file);
      const schema = meta.schemas.find(item => item.id === file?.schema);
      if (!schema) throw new Error("Missing childcare list example schema");
      record = Object.fromEntries(schema.columns.map((column, index) => [column, row.values[index]]));
    }
    const required = projection.required;
    if (!required.every(field => typeof record[field] === "string")) throw new Error(`Missing list column for ${dataset.slug}`);
    listExample = [Object.fromEntries(projection.fields.filter(field => Object.hasOwn(record, field)).map(field => [field, record[field]]))];
  }
  const paths = withPagination(orderOperations({
      [filesUrl + ".json"]: metadataOperation(),
      ...Object.fromEntries(Object.entries(dataset.paths).filter(([path]) => !projection || assetPath(path) !== projection.source)),
      ...(projection && {
        [projection.source.slice(0, -5)]: officialDataOperation(
          "識別子と主要項目の一覧を取得",
          { type: "array", example: listExample, items: {
            ...sourceSchema(projection.fields),
            description: "原本の識別子と表示に必要な項目。",
            required: projection.required,
          } },
          [],
          "原本順に一覧を返します。複数の原本形式がある場合は、各行の原本に含まれる項目を返します。詳しい項目は一覧のキーを詳細 API に指定して取得できます。",
        ),
      }),
    }, dataset.slug === "cities" ? "/v1/source/cities" : `/v1/${dataset.slug}`, !!projection));
  for (const path of Object.keys(paths)) apiPaths.add(path);
  await json(base + "/openapi", {
    openapi: "3.0.3",
    info: { title: dataset.title, version: "1.0.0", description: "操作を開いて Try it out を選ぶと現在のホストにリクエストできます。" + (notice || traversalExample) },
    externalDocs: { description: "公式データ配布元", url: dataset.source.url },
    servers: [{ url: "/" }],
    paths,
    components: { schemas },
  });
}

const generatedAt = new Date().toISOString();
const updatedDate = new Intl.DateTimeFormat("ja-JP", { dateStyle: "long", timeZone: "Asia/Tokyo" })
  .format(new Date(generatedAt));
await save("index.html", page("オープンデータ API | neglegere",
  "日本の行政オープンデータを、登録や API キー不要で JSON として取得できます。", "/", `
  <h1>オープンデータ API</h1>
  <p class="intro">日本の行政マスターデータを JSON で取得できます。登録や API キーは不要です。</p>
  <p>API化したデータセット <strong>${portalDatasets.length.toLocaleString("ja-JP")}件</strong> · APIエンドポイント <strong>${apiPaths.size.toLocaleString("ja-JP")}件</strong> · 最終更新日 <time datetime="${generatedAt}">${updatedDate}</time></p>
  <p><a href="/about/">このサイトのメリット</a> · <a href="${catalog}">デジタル庁のデータカタログ</a> · <a href="/verification/">データの検証結果</a></p>
  ${[...publisherGroups].map(([publisher, group]) => `<section class="catalog-group">
    <h2>${publisher}</h2>
    <a href="${publisherUrls[publisher] ?? group[0].source.url}">${publisher}の公式サイト</a>
    <ul class="catalog">
      ${group.map(dataset => `<li><h3><a href="/apis/${dataset.slug}/">${dataset.title}</a></h3><p>${dataset.description}</p><a class="catalog-source" href="${dataset.source.url}">公式データ配布元</a></li>`).join("\n")}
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
  processing: "JSON はデジタル庁の元 CSV の列名と値を文字列のまま保持し、コード指定時は一致する全行を元の順序で返す。",
  sources: [...sources, ...businessSources.map(dataset => dataset.source), ...catalogSources.map(dataset => dataset.source)],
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
      ...catalogSources.map(dataset => dataset.hash),
    ]))
    .digest("hex"),
});
const hash = await fingerprint(out);
await json("v1/metadata.json", {
  ...JSON.parse(await readFile(join(out, "v1/metadata.json"), "utf8")),
  buildHash: hash,
  generatedAt,
});
console.log("Built " + prefSource.rows.length + " prefectures, " + prefPositionSource.rows.length + " prefecture positions, " + citySource.rows.length + " municipalities, " + townSource.rowCount + " towns, " + townFullsetSource.rowCount + " fullset rows, " + townPositionSource.rowCount + " town position rows, " + cityPositionSource.rows.length + " city positions, " + postalSource.rowCount + " postal rows, " + blockSource.rowCount + " block rows, " + blockPositionSource.rowCount + " block position rows (" + hash + ")");
