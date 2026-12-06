import { assetPath, indexDescription, municipalityRangeFields, rangeFields } from "./api-routes.ts";
import { socialMetadata } from "./social-metadata.ts";
import { accidentKey } from "./business-lookup.ts";
import { buildCatalogData, hazardColumns } from "./catalog-data.ts";
import { buildBusinessData } from "./business-data.ts";
import { withPagination } from "./pagination-openapi.ts";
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
  buildCatalogData(out, "traffic-accidents"),
  buildCatalogData(out, "surface-water-radiation"),
  buildCatalogData(out, "groundwater-radiation"),
]);

// Document every upstream column, including additions made by the publisher.
function sourceSchema(columns: string[], publisher = "デジタル庁") {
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

function townIndexPath(summary: string, pageRoute: string, parameter?: PathParameter) {
  const fields = pageRoute.includes("{lg_code}") ? municipalityRangeFields : rangeFields;
  return {
    get: {
      summary,
      ...(parameter && { parameters: [{ ...parameter, in: "path", required: true }] }),
      description: indexDescription(pageRoute),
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
                      required: Object.keys(fields),
                      properties: fields,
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

const traversalExample = "都道府県一覧 /v1/prefectures の lg_code 140007 → /v1/prefectures/140007 と /v1/prefectures/140007/cities → 市区町村一覧の lg_code 141003 → /v1/cities/141003。";

const ranges = { type: "array", items: {
  type: "object", required: Object.keys(municipalityRangeFields),
  properties: municipalityRangeFields,
} };
const rangesByIdentifier = { type: "object", additionalProperties: ranges };
const lookupInstructions = "各配列の順に lg_code と page を市区町村別のページ取得APIに渡し、0始まりの start から count 件を読み取ります。キーがなければ該当行はありません。";
function lookupPath(summary: string, description: string, schema: object, parameter?: PathParameter) {
  return { get: { summary, description,
    ...(parameter && { parameters: [{ ...parameter, in: "path", required: true }] }),
    responses: {
      "200": { description: "原本の行を指す取得索引", content: { "application/json": { schema } } },
      ...(parameter && { "404": { description: "指定された索引がありません" } }),
    },
  } };
}

function municipalPaths(base: string, model: keyof typeof schemas, pageSummary = "町字の行をページ単位で取得", codeExample = lgCode.example) {
  const pageRoute = base + "/{lg_code}/{page}";
  const municipality = { name: "lg_code", schema: { ...lgCode, example: codeExample } };
  const block = model === "AddressBlock" || model === "AddressBlockPosition";
  const related = base + "/related";
  const postalPaths = model === "TownPostalCode" ? {
    [related + "/post-code.json"]: lookupPath("郵便番号の逆引き索引",
      "元データの post_code を文字列のまま、first と last の範囲に含む項目の shard を取得範囲APIに渡します。空文字もそのまま指定できます。",
      { type: "object", properties: { shards: { type: "array", items: {
        type: "object", properties: { first: { type: "string" }, last: { type: "string" }, shard: { type: "integer", minimum: 1 } },
      } } } }),
    [related + "/post-code/{shard}.json"]: lookupPath("郵便番号に対応する取得範囲",
      "逆引き索引の shard を指定し、元の post_code（例 1000001）に対応する配列を参照します。" + lookupInstructions,
      rangesByIdentifier, { name: "shard", schema: { ...textField("逆引き索引の shard", "1"), pattern: "^[1-9][0-9]*$" } }),
  } : {};
  return {
    ...postalPaths,
    [related + "/{lg_code}.json"]: lookupPath("原本の識別子で関連行を探す",
      "市区町村一覧または元の行から取得した lg_code を指定し、machiaza_id オブジェクトのキーに元の machiaza_id を使います。"
      + (block ? '街区を絞る場合は blk_id[machiaza_id][blk_id] を参照します。' : "")
      + lookupInstructions,
      { type: "object", properties: {
        machiaza_id: rangesByIdentifier, ...(block && { blk_id: { type: "object", additionalProperties: rangesByIdentifier } }),
      } }, municipality),
    [base + ".json"]: townIndexPath("全国の取得索引", pageRoute),
    [base + "/{lg_code}.json"]: townIndexPath("市区町村別の取得索引", pageRoute, municipality),
    [base + "/{lg_code}/{page}.json"]: specPath(pageSummary, model, municipality,
      { name: "page", schema: { ...textField("最新の索引に含まれる page。分割の変更により収録範囲が変わる場合があります。", "1"), pattern: "^[1-9][0-9]*$" } }),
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
    description: "デジタル庁の町字マスターを、全国の索引や6桁の全国地方公共団体コードで取得できます。",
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
    paths: municipalPaths("/v1/town-postal-codes", "TownPostalCode", "郵便番号変換表の行をページ単位で取得"),
  },
  {
    slug: "address-blocks",
    source: registrySource("住居表示-街区マスター"),
    title: "住居表示-街区マスター API",
    description: "デジタル庁の住居表示の街区符号を取得できます。町字マスターとは lg_code と machiaza_id で照合できます。",
    paths: municipalPaths("/v1/address-blocks", "AddressBlock", "街区の行をページ単位で取得", "131016"),
  },
  {
    slug: "address-blocks-position",
    source: registrySource("住居表示-街区マスター位置参照拡張"),
    title: "住居表示-街区マスター位置参照拡張 API",
    description: "デジタル庁の住居表示の街区の代表点などを取得できます。街区マスターとは lg_code、machiaza_id、blk_id で照合できます。",
    paths: municipalPaths("/v1/address-blocks-position", "AddressBlockPosition", "街区の位置参照データをページ単位で取得", "131016"),
  },
];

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
      [base + ".json"]: townIndexPath("全国の取得索引", base + "/pages/{page}"),
      [base + "/pages/{page}.json"]: officialDataOperation("元データをページ単位で取得", rows, [
        { name: "page", in: "path", required: true, schema: { type: "integer", minimum: 1 } },
      ]),
      [base + "/{" + numberField + "}.json"]: officialDataOperation("法人番号に一致する行を取得", rows, [
        { name: numberField, in: "path", required: true, schema: { type: "string", pattern: "^[0-9]{13}$" } },
      ], `全国索引から取得した行の ${numberField} を指定します。`),
    },
  };
});

const catalogDatasets = catalogSources.map(({ kind, columns, source, key }) => {
  const base = "/v1/" + kind;
  const models = [...new Map(columns.map(header => [JSON.stringify(header), sourceSchema(header, source.publisher)])).values()];
  const strings = { type: "array", items: { type: "string" } };
  const id = { type: "integer", minimum: 1 };
  const childcare = kind === "childcare-facilities";
  const traffic = kind === "traffic-accidents";
  const table = "tableCsv" in source;
  const model = table ? strings : childcare ? {
    type: "object", required: ["file", "values"], additionalProperties: false,
    properties: { file: id, values: strings },
  } : models.length === 1 ? models[0] : { oneOf: models };
  const rows = { type: "array", items: model };
  const parameter = (name: string, example: string) => ({ name, in: "path", required: true, schema: { type: "string" }, example });
  return {
    slug: kind,
    title: source.name + " API",
    description: source.description,
    source,
    paths: {
      [base + ".json"]: townIndexPath("全国の取得索引", base + "/pages/{page}"),
      [base + "/pages/{page}.json"]: officialDataOperation("元データをページ単位で取得", rows, [
        { name: "page", in: "path", required: true, schema: { type: "integer", minimum: 1 } },
      ]),
      ...(table ? {} : traffic ? {
        [base + "/lookup/" + accidentKey.map(name => "{" + name + "}").join("/") + ".json"]: officialDataOperation(
          "同じ事故の本票・補充票・高速票を取得", rows,
          accidentKey.map((name, i) => parameter(name, ["10", "059", "0001"][i])),
          "公開年版内で、原本の都道府県コード・警察署等コード・本票番号が一致する行を取得します。",
        ),
        [base + "/prefectures/{都道府県コード}.json"]: townIndexPath("都道府県別の取得索引", base + "/pages/{page}", {
          name: "都道府県コード", schema: { type: "string", example: "10" },
        }),
        [base + "/accident-types/{事故類型}.json"]: townIndexPath("事故類型別の取得索引", base + "/pages/{page}", {
          name: "事故類型", schema: { type: "string", example: "21" },
          description: "原本に事故類型列がある本票・高速票が対象です。",
        }),
      } : {
        [base + "/lookup/{" + key + "}.json"]: officialDataOperation(key + "に一致する行を取得", rows, [
          parameter(key, source.example),
        ], `全国索引から取得した行の「${key}」の値を指定します。`),
      }),
      ...(kind === "emergency-evacuation-sites" ? {
        [base + "/disasters/{disaster}.json"]: townIndexPath(
          "災害種別で絞り込んだ取得索引", base + "/pages/{page}", {
            name: "disaster",
            schema: { type: "integer", enum: hazardColumns.map((_, i) => i + 1) },
            description: hazardColumns.map((column, i) => `${i + 1}＝${column}`).join("、"),
          },
        ),
      } : {}),
      ...(childcare ? {
        [base + "/municipalities/{施設の所在地 都道府県}/{施設の所在地 市区町村}.json"]: {
          get: { ...townIndexPath("所在地の都道府県・市区町村別の取得索引", base + "/pages/{page}").get,
            parameters: [parameter("施設の所在地 都道府県", "山口県"), parameter("施設の所在地 市区町村", "宇部市")] },
        },
        [base + "/facility-types/{施設類型}.json"]: townIndexPath("施設類型別の取得索引", base + "/pages/{page}", {
          name: "施設類型", schema: { type: "string", example: "保育所" },
        }),
      } : {}),
      [base + "/metadata.json"]: officialDataOperation(table ? "公式CSVの配布元と行数を取得" : "公式CSVのファイル名と列名を取得", {
        type: "object",
        properties: {
          ...("notice" in source ? { notice: { type: "string" } } : {}),
          ...(traffic || "radiationColumn" in source ? { year: { type: "string" } } : {}),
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
  <header><div class="shell"><a class="brand" href="/">neglegere <span>opendata</span></a></div></header>
  <main class="shell">${content}</main>
  <footer class="shell">デジタル庁の<a href="${catalog}">アドレス・ベース・レジストリ</a>を neglegere が加工して作成。 <a href="/terms/">利用規約</a> · <a href="/privacy/">プライバシーポリシー</a> · <a href="${contactUrl}">お問い合わせフォーム</a> · <a href="/v1/metadata">データの出典と更新情報</a> · <a href="https://profile-frontend.ikuosaito1989.workers.dev">運営者情報</a></footer>
</body>
</html>`;
}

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

const portalDatasets = [...datasets, ...businessDatasets, ...catalogDatasets, ...residenceDatasets];

const verification = JSON.parse(await readFile("site/verification.json", "utf8")) as {
  verifiedAt: string;
  buildHash: string;
  tables: { slug: string; sourceUrl: string; csvSha256: string; rowCount: number; httpPageRequests: number }[];
};
const verifiedAt = new Date(verification.verifiedAt);
const verifiedDate = new Intl.DateTimeFormat("ja-JP", {
  dateStyle: "long", timeStyle: "short", timeZone: "Asia/Tokyo",
}).format(verifiedAt);
const verificationEntries = await Promise.all(portalDatasets.map(async dataset => {
  const delegate = "binding" in dataset;
  const indexPath = dataset.slug === "cities" ? "/v1/source/cities" : `/v1/${dataset.slug}`;
  const built = catalogSources.find(candidate => candidate.kind === dataset.slug);
  const record = verification.tables.find(candidate => candidate.slug === dataset.slug);
  const sourceHash = record && createHash("sha256").update(JSON.stringify([record.csvSha256])).digest("hex");
  const csvUrl = built && ("tableCsv" in built.source ? built.source.tableCsv
    : "observationCsv" in built.source ? built.source.observationCsv : undefined);
  const current = !!record && !!built && record.sourceUrl === csvUrl && sourceHash === built.hash;
  const index = delegate ? null : JSON.parse(await readFile(join(out, assetPath(indexPath)), "utf8"));
  const rowCount = Array.isArray(index) ? index.length : index?.rowCount ?? null;
  return { dataset, indexPath, delegate, rowCount, record, current };
}));

await save("verification/index.html", page(
  "データの検証結果 | neglegere",
  "全APIの原本照合と、本番APIから全件を取得した検証記録を確認できます。",
  "/verification/", `
  <nav aria-label="パンくず"><a href="/">API 一覧</a></nav>
  <h1>データの検証結果</h1>
  <p class="intro">全${verificationEntries.length}件のAPIについて、公開用JSONと公式CSVの照合状況を掲載しています。本番APIから全件を取得して照合した記録がある場合は、行数と実施日時も確認できます。</p>
  <p><a href="/verification/coverage.json">全APIの検証状況（JSON）</a> · <a href="/verification/result.json">本番全件照合の記録（JSON）</a> · <a href="https://github.com/ikuosaito1989/neglegere-opendata/blob/main/scripts/verify-published-tables.py">本番照合スクリプト</a></p>
  <ul class="verification-list">
    ${verificationEntries.map(({ record, dataset, current, rowCount, indexPath, delegate }) => `<li id="${dataset.slug}">
      <h2><a href="/apis/${dataset.slug}/">${dataset.title}</a></h2>
      <p><strong>ビルド時の原本照合</strong> ${delegate
        ? `配信Workerで照合済み · <a href="/v1/${dataset.slug}/metadata">行数・データハッシュ・生成日時</a>`
        : `照合済み${rowCount === null ? "" : `（${rowCount.toLocaleString("ja-JP")}行）`}`}</p>
      <p><strong>本番APIからの全件取得・照合</strong> ${record
        ? `全${record.rowCount.toLocaleString("ja-JP")}行の全セル・行順が一致 · <time datetime="${verifiedAt.toISOString()}">${verifiedDate}（日本時間）</time>`
        : "公開記録なし"}</p>
      ${record ? `<p>${current ? "検証時と現在の公開版で原本CSVのSHA-256が一致" : "過去の公開版の検証記録です。"}</p>` : ""}
      <p><a href="${indexPath}">本番APIのデータ・取得索引</a> · <a href="${dataset.source.url}">公式配布元</a>${record ? ` · <a href="${record.sourceUrl}">照合した公式CSV</a>` : ""}</p>
      ${record ? `<details><summary>検証時の公式CSVの SHA-256</summary><code>${record.csvSha256}</code></details>` : ""}
    </li>`).join("\n")}
  </ul>`));
await json("verification/coverage.json", verificationEntries.map(({ dataset, indexPath, delegate, rowCount, record, current }) => ({
  slug: dataset.slug,
  sourceUrl: dataset.source.url,
  indexPath,
  buildVerification: {
    rowCount,
    metadataPath: delegate ? `/v1/${dataset.slug}/metadata` : "/v1/metadata",
  },
  productionVerification: record ? { ...record, verifiedAt: verification.verifiedAt, currentSource: current } : null,
})));
await copyFile("site/verification.json", join(out, "verification/result.json"));

await save("index.html", page("オープンデータ API | neglegere",
  "日本の行政オープンデータを、登録や API キー不要で JSON として取得できます。", "/", `
  <h1>オープンデータ API</h1>
  <p class="intro">日本の行政マスターデータを JSON で取得できます。登録や API キーは不要です。</p>
  <p><a href="${catalog}">デジタル庁のデータカタログ</a> · <a href="/verification/">データの検証結果</a></p>
  <ul class="catalog">
    ${portalDatasets.map(dataset => `<li><h2><a href="/apis/${dataset.slug}/">${dataset.title}</a></h2><p>${dataset.description}</p><a class="catalog-source" href="${dataset.source.url}">公式データ配布元</a></li>`).join("\n")}
  </ul>`));

for (const dataset of portalDatasets) {
  if (selfHosted && "binding" in dataset) continue;
  const base = "apis/" + dataset.slug;
  const notice = "notice" in dataset.source ? dataset.source.notice : "";
  const filesUrl = "binding" in dataset || catalogDatasets.some(entry => entry.slug === dataset.slug)
    ? `/v1/${dataset.slug}/metadata` : "";
  await save(base + "/index.html", page(dataset.title + " | neglegere", dataset.description, "/" + base + "/", `
    <nav aria-label="パンくず"><a href="/">API 一覧</a></nav>
    <h1>${dataset.title}</h1>
    <p class="intro">${dataset.description}</p>
    <p>出典 <a data-official-source href="${dataset.source.url}">${dataset.source.publisher} ${dataset.source.name}</a> · <a href="${dataset.source.terms}">利用規約</a>${filesUrl ? ` · <a href="${filesUrl}">原本ファイル一覧</a>` : ""}</p>
    ${notice ? `<p>${notice}</p>` : ""}
    <p><a href="openapi.json">OpenAPI JSON</a> · <a href="/verification/#${dataset.slug}">データの検証結果</a></p>
    <div id="swagger-ui"${"binding" in dataset ? " data-dataset-worker" : ""}></div>
    <script src="/swagger-ui-bundle.js" defer></script>
    <script src="/swagger-init.js" defer></script>`, true));
  if (!("paths" in dataset)) continue;
  await json(base + "/openapi.json", {
    openapi: "3.0.3",
    info: { title: dataset.title, version: "1.0.0", description: "操作を開いて Try it out を選ぶと現在のホストにリクエストできます。" + (notice || traversalExample) },
    externalDocs: { description: "公式データ配布元", url: dataset.source.url },
    servers: [{ url: "/" }],
    paths: withPagination(dataset.paths),
    components: { schemas },
  });
}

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
  generatedAt: new Date().toISOString(),
});
console.log("Built " + prefSource.rows.length + " prefectures, " + prefPositionSource.rows.length + " prefecture positions, " + citySource.rows.length + " municipalities, " + townSource.rowCount + " towns, " + townFullsetSource.rowCount + " fullset rows, " + townPositionSource.rowCount + " town position rows, " + cityPositionSource.rows.length + " city positions, " + postalSource.rowCount + " postal rows, " + blockSource.rowCount + " block rows, " + blockPositionSource.rowCount + " block position rows (" + hash + ")");
