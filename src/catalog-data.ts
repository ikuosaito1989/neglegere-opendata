import { namedTableRows, uniqueFieldNames } from "./table-records.ts";
import { detectSchoolCsvEncoding, type SchoolCsvEncoding } from "./school-csv-encoding.ts";
import { childcareCatalog, downloadChildcare } from "./childcare-source.ts";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { parse } from "csv-parse";
import { businessPageRows, catalogBucket, childcarePageRows } from "./business-lookup.ts";
import { json } from "./municipal-data.ts";

const officePostalColumns = [
  "大口事業所の所在地のJISコード", "大口事業所名（カナ）", "大口事業所名（漢字）",
  "都道府県名", "市区町村名", "町域名", "小字名、丁目、番地等",
  "大口事業所個別番号", "旧郵便番号", "取扱局", "個別番号の種別の表示", "複数番号の有無", "修正コード",
];
const execute = promisify(execFile);
const evacuationCatalog = "https://hinanmap.gsi.go.jp/hinanjocp/hinanbasho/koukaidate.html";
export const evacuationNotice = "市町村長が災害対策基本法に基づいて指定し、各市町村が登録した情報です。未掲載や更新前の情報があるため、最新の状況は市町村に確認してください。指定緊急避難場所は災害の危険から命を守るために災害種別ごとに指定され、指定避難所は被災者が一定期間滞在するための施設です。原本は随時更新されます。";
export const hazardColumns = ["洪水", "崖崩れ、土石流及び地滑り", "高潮", "地震", "津波", "大規模な火事", "内水氾濫", "火山現象"];
const evacuationSource = {
  url: evacuationCatalog,
  publisher: "国土地理院",
  terms: "https://hinanmap.gsi.go.jp/index.html",
  key: "共通ID",
  preambleRows: 0,
  notice: evacuationNotice,
};

const careSource = {
  publisher: "厚生労働省",
  terms: "https://creativecommons.org/licenses/by/4.0/deed.ja",
  preambleRows: 0,
  notice: "厚生労働省「介護サービス情報公表システム」から抽出されたデータを neglegere がJSONに変換して提供しています。",
};

const estatClassification = {
  publisher: "総務省（e-Stat）",
  terms: "https://www.e-stat.go.jp/terms-of-use",
  key: "分類コード",
  preambleRows: 1,
};

const jmaObservation = {
  url: "https://www.data.jma.go.jp/stats/data/mdrr/docs/csv_dl_readme.html",
  publisher: "気象庁",
  terms: "https://www.jma.go.jp/jma/kishou/info/coment.html",
  key: "観測所番号",
  preambleRows: 0,
  example: "11001",
  notice: "気象庁の公開CSVを neglegere がJSONに変換しています。収録時点は各行の現在時刻欄で確認できます。リアルタイムの値は気象庁を参照してください。CSVの一部の列名は観測日によって変わります。",
};

const covidHistory = {
  url: "https://www.mhlw.go.jp/stf/covid-19/open-data.html",
  publisher: "厚生労働省",
  terms: "https://www.mhlw.go.jp/chosakuken/index.html",
  key: "Date",
  preambleRows: 0,
  notice: "厚生労働省の公開CSVを neglegere がJSONに変換しています。このCSVの収録は2023年5月までです。",
};

const balanceOfPayments = {
  url: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bpnet.htm",
  publisher: "財務省",
  terms: "https://www.mof.go.jp/about_mof/notice/index.html",
  key: "",
  preambleRows: 0,
  notice: "財務省の公開CSVを neglegere がJSONに変換しています。見出し、注記、空欄を含め、各行を名前付きフィールドで返します。",
};

const customsTradeSeries = {
  url: "https://www.customs.go.jp/toukei/suii/html/time.htm",
  publisher: "財務省税関",
  terms: "https://www.customs.go.jp/kyotsu/rules.htm",
  key: "",
  preambleRows: 0,
  notice: "財務省税関の公開CSVを neglegere がJSONに変換しています。見出し、注記、空欄を含む原本の見出しに対応する名前付きフィールドで返します。",
};

const liquorTaxSource = {
  url: "https://www.nta.go.jp/taxes/sake/shiori-gaikyo/shiori/01.htm",
  terms: "https://www.nta.go.jp/chuijiko/copy.htm",
  publisher: "国税庁",
  key: "",
  preambleRows: 0,
  notice: "国税庁「酒のしおり」の各公開版のExcel（XLSX）時系列表を neglegere がJSONに変換しています。見出し、注記、空欄を含むセルの値をシートの順に返します。",
};
const pollutionCatalog = "https://data.e-gov.go.jp/data/dataset/bc543687-e1d5-4461-8776-5dd971cee55b";
const radiationCatalog = "https://data.e-gov.go.jp/data/dataset/env_20140904_0079";

const seaLevelSource = {
  publisher: "気象庁",
  terms: "https://www.jma.go.jp/jma/kishou/info/coment.html",
  url: "https://www.data.jma.go.jp/kaiyou/shindan/a_1/sl_trend/sl_trend.html",
  preambleRows: 0,
  notice: "気象庁の公開CSVを neglegere がJSONに変換しています。",
};

const businessCycleSource = {
  publisher: "内閣府",
  terms: "https://www.cao.go.jp/notice/rule.html",
  url: "https://www.esri.cao.go.jp/jp/stat/di/di.html",
  key: "",
  preambleRows: 0,
  notice: "内閣府の景気動向指数の公表用Excelを neglegere がJSONに変換しています。見出しと空欄を保持し、名前付きフィールドで返します。",
};

const catalogs = {
  "leading-business-cycle-series": {
    ...businessCycleSource,
    name: "景気動向指数の個別系列（先行系列）",
    description: "景気動向指数の先行系列を構成する各指標の時系列です。",
    workbookLink: /href="([0-9]+ci1\.xlsx)"/i,
  },
  "coincident-business-cycle-series": {
    ...businessCycleSource,
    name: "景気動向指数の個別系列（一致系列）",
    description: "景気動向指数の一致系列を構成する各指標の時系列です。",
    workbookLink: /href="([0-9]+ci2\.xlsx)"/i,
  },
  "foreign-exchange-interventions": {
    url: "https://www.mof.go.jp/policy/international_policy/reference/feio/data/index.html",
    publisher: "財務省",
    terms: "https://www.mof.go.jp/about_mof/notice/index.html",
    key: "",
    preambleRows: 0,
    name: "外国為替平衡操作の実施状況",
    description: "1991年4月以降に公表された外国為替介入実績の全データです。",
    notice: "財務省の公開CSVを neglegere がJSONに変換しています。",
    tableCsv: "https://www.mof.go.jp/policy/international_policy/reference/feio/foreign_exchange_intervention_operations.csv",
  },
  "annual-us-exports-by-commodity": {
    ...customsTradeSeries,
    name: "主要商品別の米国向け輸出額（年別）",
    description: "日本から米国への輸出額を主要商品別・年別に取得できます。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d52ca001.csv",
  },
  "annual-eu-exports-by-commodity": {
    ...customsTradeSeries,
    name: "主要商品別のEU向け輸出額（年別）",
    description: "日本からEUへの輸出額を主要商品別・年別に取得できます。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d52ca002.csv",
  },
  "annual-asia-exports-by-commodity": {
    ...customsTradeSeries,
    name: "主要商品別のアジア向け輸出額（年別）",
    description: "日本からアジアへの輸出額を主要商品別・年別に取得できます。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d52ca003.csv",
  },
  "annual-china-exports-by-commodity": {
    ...customsTradeSeries,
    name: "主要商品別の中国向け輸出額（年別）",
    description: "日本から中国への輸出額を主要商品別・年別に取得できます。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d52ca004.csv",
  },
  "annual-south-korea-exports-by-commodity": {
    ...customsTradeSeries,
    name: "主要商品別の韓国向け輸出額（年別）",
    description: "日本から韓国への輸出額を主要商品別・年別に取得できます。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d52ca005.csv",
  },
  "annual-us-imports-by-commodity": {
    ...customsTradeSeries,
    name: "主要商品別の米国からの輸入額（年別）",
    description: "米国から日本への輸入額を主要商品別・年別に取得できます。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d62ca001.csv",
  },
  "annual-eu-imports-by-commodity": {
    ...customsTradeSeries,
    name: "主要商品別のEUからの輸入額（年別）",
    description: "EUから日本への輸入額を主要商品別・年別に取得できます。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d62ca002.csv",
  },
  "annual-asia-imports-by-commodity": {
    ...customsTradeSeries,
    name: "主要商品別のアジアからの輸入額（年別）",
    description: "アジアから日本への輸入額を主要商品別・年別に取得できます。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d62ca003.csv",
  },
  "annual-china-imports-by-commodity": {
    ...customsTradeSeries,
    name: "主要商品別の中国からの輸入額（年別）",
    description: "中国から日本への輸入額を主要商品別・年別に取得できます。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d62ca004.csv",
  },
  "annual-south-korea-imports-by-commodity": {
    ...customsTradeSeries,
    name: "主要商品別の韓国からの輸入額（年別）",
    description: "韓国から日本への輸入額を主要商品別・年別に取得できます。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d62ca005.csv",
  },
  "monthly-us-exports-by-commodity": {
    ...customsTradeSeries,
    name: "主要商品別の米国向け輸出額（月別）",
    description: "日本から米国への輸出額を主要商品別・月別に取得できます。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d52ma001.csv",
  },
  "monthly-eu-exports-by-commodity": {
    ...customsTradeSeries,
    name: "主要商品別のEU向け輸出額（月別）",
    description: "日本からEUへの輸出額を主要商品別・月別に取得できます。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d52ma002.csv",
  },
  "monthly-asia-exports-by-commodity": {
    ...customsTradeSeries,
    name: "主要商品別のアジア向け輸出額（月別）",
    description: "日本からアジアへの輸出額を主要商品別・月別に取得できます。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d52ma003.csv",
  },
  "monthly-china-exports-by-commodity": {
    ...customsTradeSeries,
    name: "主要商品別の中国向け輸出額（月別）",
    description: "日本から中国への輸出額を主要商品別・月別に取得できます。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d52ma004.csv",
  },
  "monthly-south-korea-exports-by-commodity": {
    ...customsTradeSeries,
    name: "主要商品別の韓国向け輸出額（月別）",
    description: "日本から韓国への輸出額を主要商品別・月別に取得できます。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d52ma005.csv",
  },
  "monthly-world-exports-by-commodity": {
    ...customsTradeSeries,
    name: "主要商品別の世界向け輸出額（月別）",
    description: "日本の世界向け輸出額を主要商品別・月別に取得できます。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d51ma.csv",
  },
  "monthly-world-imports-by-commodity": {
    ...customsTradeSeries,
    name: "主要商品別の世界からの輸入額（月別）",
    description: "日本の世界からの輸入額を主要商品別・月別に取得できます。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d61ma.csv",
  },
  "liquor-sales-volumes": {
    ...liquorTaxSource,
    name: "酒類販売（消費）数量の推移表",
    description: "酒類の販売（消費）数量を品目別、年度別に取得できます。",
    tableWorkbook: "酒類販売（消費）数量の推移表",
  },
  "special-designation-sake-production": {
    ...liquorTaxSource,
    name: "特定名称酒のタイプ別製成数量の推移表",
    description: "特定名称酒の製成数量をタイプ別、酒造年度別に取得できます。",
    tableWorkbook: "特定名称酒のタイプ別製成数量の推移表",
  },
  "coastal-station-unadjusted-sea-level-anomalies": {
    ...seaLevelSource,
    name: "沿岸13地点の年平均海面水位偏差（補正前）",
    description: "地盤の上下変動を補正する前の、沿岸13地点の年平均海面水位偏差を取得できます。",
    publishedCsv: "https://www.data.jma.go.jp/kaiyou/data/shindan/a_1/sl_trend/13tideorg.csv",
    key: "Year",
    example: "2004",
  },
  "global-sea-surface-temperature-anomalies": {
    ...seaLevelSource,
    url: "https://www.data.jma.go.jp/kaiyou/data/shindan/a_1/glb_warm/glb_warm.html",
    name: "世界の年平均海面水温偏差",
    description: "世界の年平均海面水温偏差を原本の行順で取得できます。",
    notice: "気象庁が公開するテキスト原本を neglegere がJSONに変換しています。各行に原本の年と偏差が含まれます。",
    key: "",
    tableCsv: "https://www.data.jma.go.jp/kaiyou/data/shindan/a_1/glb_warm/global.txt",
  },

  "japan-sea-level-anomalies": {
    ...seaLevelSource,
    name: "日本沿岸の年平均海面水位偏差",
    description: "日本沿岸の年平均海面水位偏差と5年移動平均を取得できます。",
    tableCsv: "https://www.data.jma.go.jp/kaiyou/data/shindan/a_1/sl_trend/sl.csv",
    key: "",
  },
  "coastal-station-sea-level-anomalies": {
    ...seaLevelSource,
    name: "沿岸13地点の年平均海面水位偏差",
    description: "地盤の上下変動を補正した、沿岸13地点の年平均海面水位偏差を取得できます。",
    publishedCsv: "https://www.data.jma.go.jp/kaiyou/data/shindan/a_1/sl_trend/13tide.csv",
    key: "Year",
    example: "2004",
  },
  "disease-classification": {
    ...estatClassification,
    url: "https://www.e-stat.go.jp/classifications/terms/50",
    name: "疾病分類",
    description: "政府統計の疾病分類を収録しています。",
    estatCategory: "50",
    estatInfo3: "",
    example: "01000",
  },
  "cause-of-death-classification": {
    ...estatClassification,
    url: "https://www.e-stat.go.jp/classifications/terms/60",
    name: "死因分類",
    description: "政府統計の死因分類を収録しています。",
    estatCategory: "60",
    estatInfo3: "",
    example: "01000",
  },
  "annual-world-exports-by-commodity": {
    ...customsTradeSeries,
    name: "主要商品別の世界向け輸出額（年別）",
    description: "日本の世界向け輸出額を主要商品別・年別に取得できます。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d51ca.csv",
  },
  "monthly-asean-imports-by-commodity": {
    ...customsTradeSeries,
    name: "主要商品別のASEANからの輸入額（月別）",
    description: "日本のASEANからの輸入額を主要商品別・月別に取得できます。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d62ma006.csv",
  },
  "monthly-middle-east-imports-by-commodity": {
    ...customsTradeSeries,
    name: "主要商品別の中東からの輸入額（月別）",
    description: "日本の中東からの輸入額を主要商品別・月別に取得できます。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d62ma007.csv",
  },
  "monthly-russia-imports-by-commodity": {
    ...customsTradeSeries,
    name: "主要商品別のロシアからの輸入額（月別）",
    description: "日本のロシアからの輸入額を主要商品別・月別に取得できます。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d62ma008.csv",
  },
  "annual-world-imports-by-commodity": {
    ...customsTradeSeries,
    name: "主要商品別の世界からの輸入額（年別）",
    description: "日本の世界からの輸入額を主要商品別・年別に取得できます。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d61ca.csv",
  },
  "liquor-domestic-taxable-volumes": {
    ...liquorTaxSource,
    name: "酒類課税数量の推移表（国税局分）",
    description: "国税局分の酒類課税数量を品目別に取得できます。",
    tableWorkbook: "酒類課税数量の推移表（国税局分）",
  },
  "liquor-domestic-tax-amounts": {
    ...liquorTaxSource,
    name: "酒税課税額の推移表（国税局分）",
    description: "国税局分の酒税課税額を品目別に取得できます。",
    tableWorkbook: "酒税課税額の推移表（国税局分）",
  },

  "liquor-taxable-volumes": {
    ...liquorTaxSource,
    name: "酒類課税数量の推移表",
    description: "国税局分と税関分を合計した、酒類の課税数量の推移表です。",
    tableWorkbook: "酒類課税数量の推移表（国税局分及び税関分の合計）",
  },
  "special-designation-sake-taxable-volumes": {
    ...liquorTaxSource,
    name: "特定名称酒のタイプ別課税移出数量の推移表",
    description: "国税局分の特定名称酒について、タイプ別の課税移出数量の推移を取得できます。",
    tableWorkbook: "特定名称酒のタイプ別課税移出数量",
  },
  "liquor-tax-amounts": {
    ...liquorTaxSource,
    name: "酒税課税額の推移表",
    description: "国税局分と税関分を合計した、酒税課税額の推移表です。",
    tableWorkbook: "酒税課税額の推移表（国税局分及び税関分の合計）",
  },
  "pollution-compensation-certified-patients": {
    name: "公害健康被害補償制度 現存被認定者数",
    description: "公害健康被害補償制度の現存被認定者数を、政府データカタログの公開年度分まとめて取得できます。",
    url: pollutionCatalog,
    terms: "https://data.e-gov.go.jp/info/terms",
    publisher: "環境省",
    key: "全国地方公共団体コード",
    preambleRows: 0,
    csvPackage: "bc543687-e1d5-4461-8776-5dd971cee55b",
    example: "121002",
    notice: "環境省の公開CSVを neglegere がJSONに変換しています。年度別原本の行範囲はメタデータで確認できます。",
  },
  "environmental-radiation-daily-summary": {
    name: "環境放射線の一日の最小値・最大値・平均値",
    description: "環境放射線等モニタリングの全国観測地点について、公開されている直近7日分の日別集計です。",
    url: radiationCatalog,
    terms: "https://www.env.go.jp/mail.html",
    publisher: "環境省",
    key: "",
    preambleRows: 0,
    csvPackage: "env_20140904_0079",
    notice: "環境省の公開CSVを neglegere がJSONに変換しています。観測日は原本の各表の先頭行にあります。",
  },

  "occupation-classification": {
    ...estatClassification,
    url: "https://www.e-stat.go.jp/classifications/terms/20",
    name: "日本標準職業分類",
    estatCategory: "20",
    estatInfo3: "",
    description: "日本標準職業分類の項目名・説明・事例・不適合事例を収録しています。",
    example: "011",
  },
  "product-classification": {
    ...estatClassification,
    url: "https://www.e-stat.go.jp/classifications/terms/30",
    name: "日本標準商品分類",
    estatCategory: "30",
    estatInfo3: "1",
    description: "日本標準商品分類の項目名と本籍を取得できます。",
    notice: "e-Statの公開CSVを neglegere がJSONに変換して提供しています。",
    example: "011",
  },
  "household-income-expenditure-classification": {
    ...estatClassification,
    url: "https://www.e-stat.go.jp/classifications/terms/70",
    name: "家計調査収支項目分類",
    estatCategory: "70",
    estatInfo3: "",
    description: "家計調査収支項目分類の項目名と符号を取得できます。",
    notice: "e-Statの公開CSVを neglegere がJSONに変換して提供しています。",
    example: "-",
  },
  "economic-census-classification": {
    ...estatClassification,
    url: "https://www.e-stat.go.jp/classifications/terms/80",
    name: "経済センサス産業分類",
    estatCategory: "80",
    estatInfo3: "",
    description: "平成26年経済センサス－基礎調査の分類項目と説明を収録しています。",
    notice: "e-Statの公開CSVを neglegere がJSONに変換して提供しています。",
    example: "01",
  },
  "national-holidays": {
    url: "https://www8.cao.go.jp/chosei/shukujitsu/gaiyou.html",
    name: "国民の祝日・休日",
    publisher: "内閣府",
    terms: "https://www.cao.go.jp/notice/rule.html",
    key: "国民の祝日・休日月日",
    preambleRows: 0,
    description: "内閣府が公開する国民の祝日・休日を収録しています。",
    notice: "内閣府の公開CSVを neglegere がJSONに変換して提供しています。",
    example: "1955/1/1",
  },
  "weather-maximum-temperature": {
    ...jmaObservation,
    name: "全国の最高気温（気象庁）",
    description: "気象庁が発表した全国の最高気温と観測時刻を収録しています。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/tem_rct/alltable/mxtemsadext00_rct.csv",
  },
  "weather-maximum-wind": {
    ...jmaObservation,
    name: "全国の最大風速（気象庁）",
    description: "気象庁が発表した全国の最大風速と風向を収録しています。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/wind_rct/alltable/mxwsp00_rct.csv",
  },
  "weather-minimum-temperature": {
    ...jmaObservation,
    name: "全国の最低気温（気象庁）",
    description: "気象庁が発表した全国の最低気温と観測時刻を収録しています。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/tem_rct/alltable/mntemsadext00_rct.csv",
  },
  "weather-maximum-wind-gust": {
    ...jmaObservation,
    name: "全国の最大瞬間風速（気象庁）",
    description: "気象庁が発表した全国の最大瞬間風速と風向を収録しています。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/wind_rct/alltable/gust00_rct.csv",
  },
  "weather-precipitation": {
    ...jmaObservation,
    name: "全国の降水量（気象庁）",
    description: "1時間から72時間までの降水量と品質情報を収録しています。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/pre_rct/alltable/preall00_rct.csv",
  },
  "weather-snow-depth": {
    ...jmaObservation,
    name: "全国の積雪の深さ（気象庁）",
    description: "積雪の深さと平年比を収録しています。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/snc_rct/alltable/snc00_rct.csv",
    example: "11016",
  },
  "weather-maximum-snow-depth": {
    ...jmaObservation,
    name: "全国の最深積雪（気象庁）",
    description: "観測日中の積雪の深さの最大値と観測時刻を収録しています。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/snc_rct/alltable/mxsnc00_rct.csv",
    example: "11016",
  },
  "weather-24-hour-snowfall": {
    ...jmaObservation,
    name: "全国の24時間降雪量（気象庁）",
    description: "24時間降雪量と品質情報を収録しています。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/snc_rct/alltable/snd24h00_rct.csv",
    example: "11016",
  },
  "weather-6-hour-snowfall": {
    ...jmaObservation,
    name: "全国の6時間降雪量（気象庁）",
    description: "6時間降雪量と品質情報を収録しています。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/snc_rct/alltable/snd6h00_rct.csv",
    example: "11016",
  },
  "weather-48-hour-snowfall": {
    ...jmaObservation,
    name: "全国の48時間降雪量（気象庁）",
    description: "48時間降雪量と品質情報を収録しています。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/snc_rct/alltable/snd48h00_rct.csv",
    example: "11016",
  },
  "weather-12-hour-snowfall": {
    ...jmaObservation,
    name: "全国の12時間降雪量（気象庁）",
    description: "12時間降雪量と品質情報を収録しています。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/snc_rct/alltable/snd12h00_rct.csv",
    example: "11016",
  },
  "weather-72-hour-snowfall": {
    ...jmaObservation,
    name: "全国の72時間降雪量（気象庁）",
    description: "72時間降雪量と品質情報を収録しています。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/snc_rct/alltable/snd72h00_rct.csv",
    example: "11016",
  },
  "weather-3-hour-snowfall": {
    ...jmaObservation,
    name: "全国の3時間降雪量（気象庁）",
    description: "3時間降雪量と品質情報を収録しています。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/snc_rct/alltable/snd3h00_rct.csv",
    example: "11016",
  },
  "weather-daily-precipitation": {
    ...jmaObservation,
    name: "全国の日降水量（気象庁）",
    description: "観測日の日降水量、品質情報、月平年値を収録しています。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/pre_rct/alltable/predaily00_rct.csv",
  },
  "weather-1-hour-precipitation": {
    ...jmaObservation,
    name: "全国の1時間降水量（気象庁）",
    description: "1時間降水量、観測日の日最大値、観測史上1位の記録を収録しています。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/pre_rct/alltable/pre1h00_rct.csv",
  },
  "weather-24-hour-precipitation": {
    ...jmaObservation,
    name: "全国の24時間降水量（気象庁）",
    description: "24時間降水量、観測日の日最大値、観測史上1位の記録を収録しています。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/pre_rct/alltable/pre24h00_rct.csv",
  },
  "weather-3-hour-precipitation": {
    ...jmaObservation,
    name: "全国の3時間降水量（気象庁）",
    description: "3時間降水量、観測日の日最大値、観測史上1位の記録を収録しています。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/pre_rct/alltable/pre3h00_rct.csv",
  },
  "weather-6-hour-precipitation": {
    ...jmaObservation,
    name: "全国の6時間降水量（気象庁）",
    description: "6時間降水量、観測日の日最大値、観測史上1位の記録を収録しています。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/pre_rct/alltable/pre6h00_rct.csv",
  },
  "weather-12-hour-precipitation": {
    ...jmaObservation,
    name: "全国の12時間降水量（気象庁）",
    description: "12時間降水量、観測日の日最大値、観測史上1位の記録を収録しています。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/pre_rct/alltable/pre12h00_rct.csv",
  },
  "weather-48-hour-precipitation": {
    ...jmaObservation,
    name: "全国の48時間降水量（気象庁）",
    description: "48時間降水量、観測日の日最大値、観測史上1位の記録を収録しています。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/pre_rct/alltable/pre48h00_rct.csv",
  },
  "weather-72-hour-precipitation": {
    ...jmaObservation,
    name: "全国の72時間降水量（気象庁）",
    description: "72時間降水量、観測日の日最大値、観測史上1位の記録を収録しています。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/pre_rct/alltable/pre72h00_rct.csv",
  },
  "government-bond-interest-rates": {
    url: "https://www.mof.go.jp/jgbs/reference/interest_rate/index.htm",
    name: "国債金利情報（財務省）",
    publisher: "財務省",
    terms: "https://www.mof.go.jp/about_mof/notice/index.html",
    key: "基準日",
    preambleRows: 1,
    description: "1974年以降の国債金利を、原本の基準日で取得できます。",
    notice: "財務省の公開CSVを neglegere がJSONに変換しています。単位はパーセントです。",
    example: "S49.9.24",
  },
  "covid-19-confirmed-cases": {
    ...covidHistory,
    name: "新型コロナウイルス感染症の新規陽性者数（日別）",
    description: "全国・都道府県別の新規陽性者数を収録しています。",
    publishedCsv: "https://covid19.mhlw.go.jp/public/opendata/newly_confirmed_cases_daily.csv",
    example: "2020/1/16",
  },
  "covid-19-cumulative-deaths": {
    ...covidHistory,
    name: "新型コロナウイルス感染症の死亡者数（累積）",
    description: "全国・都道府県別の累積死亡者数を収録しています。",
    publishedCsv: "https://covid19.mhlw.go.jp/public/opendata/deaths_cumulative_daily.csv",
    example: "2020/5/9",
  },
  "covid-19-inpatient-care": {
    ...covidHistory,
    name: "新型コロナウイルス感染症の入院治療等を要する者等の推移",
    description: "全国・都道府県別の入院治療等を要する者、退院等、確認中の人数を収録しています。",
    publishedCsv: "https://covid19.mhlw.go.jp/public/opendata/requiring_inpatient_care_etc_daily.csv",
    example: "2020/5/9",
  },
  "covid-19-severe-cases": {
    ...covidHistory,
    name: "新型コロナウイルス感染症の重症者数の推移",
    description: "全国・都道府県別の重症者数を収録しています。",
    publishedCsv: "https://covid19.mhlw.go.jp/public/opendata/severe_cases_daily.csv",
    example: "2020/5/9",
  },
  "covid-19-pcr-tested-persons": {
    ...covidHistory,
    name: "新型コロナウイルス感染症のPCR検査実施人数",
    key: "日付",
    description: "全国の日別PCR検査実施人数を収録しています。",
    publishedCsv: "https://www.mhlw.go.jp/content/001060467.csv",
    example: "2020/2/5",
  },
  "covid-19-pcr-test-counts": {
    ...covidHistory,
    name: "新型コロナウイルス感染症のPCR検査実施件数",
    key: "日付",
    description: "全国の日別PCR検査実施件数を収録しています。",
    publishedCsv: "https://www.mhlw.go.jp/content/pcr_case_daily.csv",
    example: "2020/2/18",
  },
  "employment-adjustment-subsidy": {
    ...covidHistory,
    name: "雇用調整助成金",
    key: "日付",
    description: "週別の支給申請件数、支給決定件数、支給決定額とそれぞれの累計を収録しています。",
    notice: "厚生労働省が新型コロナウイルス感染症のオープンデータとして公表したCSVを neglegere がJSONに変換しています。同じ期間表記が複数行にある場合は、原本の順序で返します。",
    publishedCsv: "https://www.mhlw.go.jp/content/employment_subsidy_week.csv",
    example: "4/18~4/24",
  },
  "emergency-small-loans": {
    ...covidHistory,
    name: "緊急小口資金等の特例貸付",
    key: "日付",
    description: "貸付申請件数、貸付決定件数、貸付決定額とそれぞれの累計を収録しています。",
    notice: "厚生労働省の公開CSVを neglegere がJSONに変換しています。日付欄の「9/18~9/124」も原本どおりです。",
    publishedCsv: "https://www.mhlw.go.jp/content/life_welfare_small_fund.csv",
    example: "3/25~9/17",
  },
  "monthly-balance-of-payments": {
    ...balanceOfPayments,
    name: "国際収支総括表（月次）",
    description: "1996年以降の日本の月次国際収支総括表です。",
    tableCsv: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bp_trend/bpnet/sbp/s-1/6s-1-4.csv",
  },
  "monthly-balance-of-services": {
    ...balanceOfPayments,
    name: "サービス収支（月次）",
    description: "1996年以降の日本の月次サービス収支です。",
    tableCsv: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bp_trend/bpnet/sbp/s-2/6s-2-4.csv",
  },
  "monthly-primary-income-balance": {
    ...balanceOfPayments,
    name: "第一次所得収支（月次）",
    description: "1996年以降の日本の月次第一次所得収支です。",
    tableCsv: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bp_trend/bpnet/sbp/s-3/6s-3-4.csv",
  },
  "monthly-financial-account": {
    ...balanceOfPayments,
    name: "金融収支（月次）",
    description: "1996年以降の日本の月次金融収支です。",
    tableCsv: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bp_trend/bpnet/sbp/s-4/6s-4-4.csv",
  },
  "quarterly-balance-of-payments": {
    ...balanceOfPayments,
    name: "国際収支総括表（四半期）",
    description: "1996年第1四半期以降の日本の四半期国際収支総括表です。",
    tableCsv: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bp_trend/bpnet/sbp/s-1/6s-1-3.csv",
  },
  "quarterly-balance-of-services": {
    ...balanceOfPayments,
    name: "サービス収支（四半期）",
    description: "1996年第1四半期以降の日本の四半期サービス収支です。",
    tableCsv: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bp_trend/bpnet/sbp/s-2/6s-2-3.csv",
  },
  "quarterly-primary-income-balance": {
    ...balanceOfPayments,
    name: "第一次所得収支（四半期）",
    description: "1996年第1四半期以降の日本の四半期第一次所得収支です。",
    tableCsv: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bp_trend/bpnet/sbp/s-3/6s-3-3.csv",
  },
  "quarterly-financial-account": {
    ...balanceOfPayments,
    name: "金融収支（四半期）",
    description: "1996年第1四半期以降の日本の四半期金融収支です。",
    tableCsv: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bp_trend/bpnet/sbp/s-4/6s-4-3.csv",
  },
  "annual-balance-of-payments": {
    ...balanceOfPayments,
    name: "国際収支総括表（暦年・半期）",
    description: "1996年以降の日本の暦年・半期別国際収支総括表です。",
    tableCsv: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bp_trend/bpnet/sbp/s-1/6s-1-1.csv",
  },
  "annual-balance-of-services": {
    ...balanceOfPayments,
    name: "サービス収支（暦年・半期）",
    description: "1996年以降の日本の暦年・半期別サービス収支です。",
    tableCsv: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bp_trend/bpnet/sbp/s-2/6s-2-1.csv",
  },
  "annual-primary-income-balance": {
    ...balanceOfPayments,
    name: "第一次所得収支（暦年・半期）",
    description: "1996年以降の日本の暦年・半期別第一次所得収支です。",
    tableCsv: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bp_trend/bpnet/sbp/s-3/6s-3-1.csv",
  },
  "annual-financial-account": {
    ...balanceOfPayments,
    name: "金融収支（暦年・半期）",
    description: "1996年以降の日本の暦年・半期別金融収支です。",
    tableCsv: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bp_trend/bpnet/sbp/s-4/6s-4-1.csv",
  },
  "fiscal-year-balance-of-payments": {
    ...balanceOfPayments,
    name: "国際収支総括表（年度・半期）",
    description: "1996年度以降の日本の年度・半期別国際収支総括表です。年度は4月始まりです。",
    tableCsv: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bp_trend/bpnet/sbp/s-1/6s-1-2.csv",
  },
  "fiscal-year-balance-of-services": {
    ...balanceOfPayments,
    name: "サービス収支（年度・半期）",
    description: "1996年度以降の日本の年度・半期別サービス収支です。年度は4月始まりです。",
    tableCsv: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bp_trend/bpnet/sbp/s-2/6s-2-2.csv",
  },
  "fiscal-year-primary-income-balance": {
    ...balanceOfPayments,
    name: "第一次所得収支（年度・半期）",
    description: "1996年度以降の日本の年度・半期別第一次所得収支です。年度は4月始まりです。",
    tableCsv: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bp_trend/bpnet/sbp/s-3/6s-3-2.csv",
  },
  "fiscal-year-financial-account": {
    ...balanceOfPayments,
    name: "金融収支（年度・半期）",
    description: "1996年度以降の日本の年度・半期別金融収支です。年度は4月始まりです。",
    tableCsv: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bp_trend/bpnet/sbp/s-4/6s-4-2.csv",
  },
  "monthly-outward-direct-investment": {
    ...balanceOfPayments,
    url: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bpfdi.htm",
    name: "対外直接投資（月次）",
    description: "1996年以降の対外直接投資の月次集計です。",
    tableCsv: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bp_trend/bpfdi/fdi/6d-0-4.csv",
  },
  "monthly-inward-direct-investment": {
    ...balanceOfPayments,
    url: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bpfdi.htm",
    name: "対内直接投資（月次）",
    description: "1996年以降の対内直接投資の月次集計です。",
    tableCsv: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bp_trend/bpfdi/fdi/6d-1-4.csv",
  },
  "monthly-outward-direct-investment-by-region": {
    ...balanceOfPayments,
    url: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bpfdi.htm",
    name: "対外直接投資（地域別・月次）",
    description: "2014年以降の対外直接投資の相手地域別月次集計です。",
    tableCsv: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bp_trend/bpfdi/fdi/6d-2.csv",
  },
  "monthly-inward-direct-investment-by-region": {
    ...balanceOfPayments,
    url: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bpfdi.htm",
    name: "対内直接投資（地域別・月次）",
    description: "2014年以降の対内直接投資の相手地域別月次集計です。",
    tableCsv: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bp_trend/bpfdi/fdi/6d-3.csv",
  },
  "quarterly-outward-direct-investment": {
    ...balanceOfPayments,
    url: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bpfdi.htm",
    name: "対外直接投資（四半期）",
    description: "1996年以降の対外直接投資の四半期別集計です。",
    tableCsv: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bp_trend/bpfdi/fdi/6d-0-3.csv",
  },
  "quarterly-inward-direct-investment": {
    ...balanceOfPayments,
    url: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bpfdi.htm",
    name: "対内直接投資（四半期）",
    description: "1996年以降の対内直接投資の四半期別集計です。",
    tableCsv: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bp_trend/bpfdi/fdi/6d-1-3.csv",
  },
  "annual-outward-direct-investment": {
    ...balanceOfPayments,
    url: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bpfdi.htm",
    name: "対外直接投資（暦年）",
    description: "1996年以降の対外直接投資の暦年別集計です。",
    tableCsv: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bp_trend/bpfdi/fdi/6d-0-1.csv",
  },
  "annual-inward-direct-investment": {
    ...balanceOfPayments,
    url: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bpfdi.htm",
    name: "対内直接投資（暦年）",
    description: "1996年以降の対内直接投資の暦年別集計です。",
    tableCsv: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bp_trend/bpfdi/fdi/6d-1-1.csv",
  },
  "fiscal-year-outward-direct-investment": {
    ...balanceOfPayments,
    url: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bpfdi.htm",
    name: "対外直接投資（年度）",
    description: "1996年度以降の対外直接投資の年度別集計です。年度は4月始まりです。",
    tableCsv: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bp_trend/bpfdi/fdi/6d-0-2.csv",
  },
  "fiscal-year-inward-direct-investment": {
    ...balanceOfPayments,
    url: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bpfdi.htm",
    name: "対内直接投資（年度）",
    description: "1996年度以降の対内直接投資の年度別集計です。年度は4月始まりです。",
    tableCsv: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bp_trend/bpfdi/fdi/6d-1-2.csv",
  },
  "quarterly-seasonally-adjusted-balance-of-payments": {
    ...balanceOfPayments,
    url: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bpnet.htm",
    name: "季節調整済国際収支推移（四半期）",
    description: "1996年第1四半期以降の季節調整済み国際収支の推移です。",
    tableCsv: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bp_trend/bpnet/sbp/s-a/6s-a-1.csv",
  },
  "monthly-seasonally-adjusted-balance-of-payments": {
    ...balanceOfPayments,
    url: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bpnet.htm",
    name: "季節調整済国際収支推移（月次）",
    description: "1996年1月以降の季節調整済み国際収支の推移です。",
    tableCsv: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bp_trend/bpnet/sbp/s-a/6s-a-2.csv",
  },
  "japan-annual-temperature-anomaly": {
    url: "https://www.data.jma.go.jp/cpdinfo/temp/list/an_jpn.html",
    name: "日本の年平均気温偏差",
    publisher: "気象庁",
    terms: "https://www.jma.go.jp/jma/kishou/info/coment.html",
    key: "年",
    preambleRows: 0,
    example: "2025",
    description: "1991〜2020年の平均を収録しています。",
    notice: "気象庁の公開CSVを neglegere がJSONに変換しています。",
    observationCsv: "https://www.data.jma.go.jp/cpdinfo/temp/list/csv/an_jpn.csv",
  },
  "global-annual-temperature-anomaly": {
    url: "https://www.data.jma.go.jp/cpdinfo/temp/list/an_wld.html",
    name: "世界の年平均気温偏差",
    publisher: "気象庁",
    terms: "https://www.jma.go.jp/jma/kishou/info/coment.html",
    key: "年",
    preambleRows: 0,
    example: "2025",
    description: "1991〜2020年の平均を収録しています。",
    notice: "気象庁の公開CSVを neglegere がJSONに変換しています。",
    observationCsv: "https://www.data.jma.go.jp/cpdinfo/temp/list/csv/an_wld.csv",
  },
  "japan-monthly-temperature-anomaly": {
    url: "https://www.data.jma.go.jp/cpdinfo/temp/list/mon_jpn.html",
    name: "日本の月平均気温偏差",
    publisher: "気象庁",
    terms: "https://www.jma.go.jp/jma/kishou/info/coment.html",
    key: "年",
    preambleRows: 0,
    example: "2025",
    description: "1991〜2020年の平均を収録しています。",
    notice: "気象庁の公開CSVを neglegere がJSONに変換しています。",
    observationCsv: "https://www.data.jma.go.jp/cpdinfo/temp/list/csv/mon_jpn.csv",
  },
  "global-monthly-temperature-anomaly": {
    url: "https://www.data.jma.go.jp/cpdinfo/temp/list/mon_wld.html",
    name: "世界の月平均気温偏差",
    publisher: "気象庁",
    terms: "https://www.jma.go.jp/jma/kishou/info/coment.html",
    key: "年",
    preambleRows: 0,
    example: "2025",
    description: "1991〜2020年の平均を収録しています。",
    notice: "気象庁の公開CSVを neglegere がJSONに変換しています。",
    observationCsv: "https://www.data.jma.go.jp/cpdinfo/temp/list/csv/mon_wld.csv",
  },
  "japan-seasonal-temperature-anomaly": {
    url: "https://www.data.jma.go.jp/cpdinfo/temp/list/ssn_jpn.html",
    name: "日本の季節平均気温偏差",
    publisher: "気象庁",
    terms: "https://www.jma.go.jp/jma/kishou/info/coment.html",
    key: "年",
    preambleRows: 0,
    example: "2025",
    description: "気象庁が公表する日本の季節平均気温偏差を収録しています。",
    notice: "気象庁の公開CSVを neglegere がJSONに変換しています。",
    observationCsv: "https://www.data.jma.go.jp/cpdinfo/temp/list/csv/ssn_jpn.csv",
  },
  "global-seasonal-temperature-anomaly": {
    url: "https://www.data.jma.go.jp/cpdinfo/temp/list/ssn_wld.html",
    name: "世界の季節平均気温偏差",
    publisher: "気象庁",
    terms: "https://www.jma.go.jp/jma/kishou/info/coment.html",
    key: "年",
    preambleRows: 0,
    example: "2025",
    description: "気象庁が公表する世界の季節平均気温偏差を収録しています。",
    notice: "気象庁の公開CSVを neglegere がJSONに変換しています。",
    observationCsv: "https://www.data.jma.go.jp/cpdinfo/temp/list/csv/ssn_wld.csv",
  },
  "japan-annual-precipitation-anomaly": {
    url: "https://www.data.jma.go.jp/cpdinfo/temp/list/an_jpn_r.html",
    name: "日本の年平均降水量偏差",
    publisher: "気象庁",
    terms: "https://www.jma.go.jp/jma/kishou/info/coment.html",
    key: "年",
    preambleRows: 0,
    example: "2025",
    description: "気象庁が公表する日本の年平均降水量偏差を収録しています。",
    notice: "気象庁の公開CSVを neglegere がJSONに変換しています。",
    observationCsv: "https://www.data.jma.go.jp/cpdinfo/temp/list/csv/an_jpn_r.csv",
  },
  "global-annual-precipitation-anomaly": {
    url: "https://www.data.jma.go.jp/cpdinfo/temp/list/an_wld_r.html",
    name: "世界の年平均降水量偏差",
    publisher: "気象庁",
    terms: "https://www.jma.go.jp/jma/kishou/info/coment.html",
    key: "年",
    preambleRows: 0,
    example: "2025",
    description: "気象庁が公表する世界の年平均降水量偏差を収録しています。",
    notice: "気象庁の公開CSVを neglegere がJSONに変換しています。",
    observationCsv: "https://www.data.jma.go.jp/cpdinfo/temp/list/csv/an_wld_r.csv",
  },
  "typhoon-formation-counts": {
    name: "台風の発生数",
    description: "気象庁が公表する台風の発生数を月別・年別に収録しています。",
    publisher: "気象庁",
    terms: "https://www.jma.go.jp/jma/kishou/info/coment.html",
    url: "https://www.data.jma.go.jp/typhoon/statistics/generation/generation.html",
    observationCsv: "https://www.data.jma.go.jp/typhoon/statistics/generation/generation.csv",
    key: "年",
    example: "2025",
    preambleRows: 0,
  },
  "typhoon-landfall-counts": {
    name: "台風の上陸数",
    description: "気象庁が公表する台風の上陸数を月別・年別に収録しています。",
    publisher: "気象庁",
    terms: "https://www.jma.go.jp/jma/kishou/info/coment.html",
    url: "https://www.data.jma.go.jp/typhoon/statistics/landing/landing.html",
    observationCsv: "https://www.data.jma.go.jp/typhoon/statistics/landing/landing.csv",
    key: "年",
    example: "2025",
    preambleRows: 0,
  },
  "weather-period-average-temperature": {
    ...jmaObservation,
    url: "https://www.data.jma.go.jp/stats/data/mdrr/tenkou/alltable/tem00.html",
    name: "期間平均気温（気象庁）",
    description: "全国の期間平均気温と品質情報を収録しています。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/tenkou/alltable/tem00.csv",
  },
  "weather-period-total-precipitation": {
    ...jmaObservation,
    url: "https://www.data.jma.go.jp/stats/data/mdrr/tenkou/alltable/pre00.html",
    name: "期間合計降水量（気象庁）",
    description: "全国の期間合計降水量と品質情報を収録しています。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/tenkou/alltable/pre00.csv",
  },
  "weather-period-total-sunshine": {
    ...jmaObservation,
    url: "https://www.data.jma.go.jp/stats/data/mdrr/tenkou/alltable/sun00.html",
    name: "期間合計日照時間（気象庁）",
    description: "全国の期間合計日照時間と品質情報を収録しています。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/tenkou/alltable/sun00.csv",
  },
  "weather-period-total-snowfall": {
    ...jmaObservation,
    url: "https://www.data.jma.go.jp/stats/data/mdrr/tenkou/alltable/snc00.html",
    name: "期間合計降雪量（気象庁）",
    description: "全国の期間合計降雪量と品質情報を収録しています。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/tenkou/alltable/snc00.csv",
  },
  "annual-world-trade": {
    url: "https://www.customs.go.jp/toukei/suii/html/time.htm",
    name: "世界向け輸出入額（年別）",
    publisher: "財務省税関",
    terms: "https://www.customs.go.jp/kyotsu/rules.htm",
    key: "",
    preambleRows: 0,
    description: "財務省税関が公表する世界向け輸出入額（年別）の時系列です。",
    notice: "財務省税関の公開CSVを neglegere がJSONに変換しています。見出し、注記、空欄を含む原本の見出しに対応する名前付きフィールドで返します。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d41ca.csv",
  },
  "monthly-world-trade": {
    url: "https://www.customs.go.jp/toukei/suii/html/time.htm",
    name: "世界向け輸出入額（月別）",
    publisher: "財務省税関",
    terms: "https://www.customs.go.jp/kyotsu/rules.htm",
    key: "",
    preambleRows: 0,
    description: "財務省税関が公表する世界向け輸出入額（月別）の時系列です。",
    notice: "財務省税関の公開CSVを neglegere がJSONに変換しています。見出し、注記、空欄を含む原本の見出しに対応する名前付きフィールドで返します。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d41ma.csv",
  },
  "annual-asia-trade": {
    url: "https://www.customs.go.jp/toukei/suii/html/time.htm",
    name: "アジアとの輸出入額（年別）",
    publisher: "財務省税関",
    terms: "https://www.customs.go.jp/kyotsu/rules.htm",
    key: "",
    preambleRows: 0,
    description: "財務省税関が公表するアジアとの輸出入額（年別）の時系列です。",
    notice: "財務省税関の公開CSVを neglegere がJSONに変換しています。見出し、注記、空欄を含む原本の見出しに対応する名前付きフィールドで返します。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d42ca001.csv",
  },
  "monthly-asia-trade": {
    url: "https://www.customs.go.jp/toukei/suii/html/time.htm",
    name: "アジアとの輸出入額（月別）",
    publisher: "財務省税関",
    terms: "https://www.customs.go.jp/kyotsu/rules.htm",
    key: "",
    preambleRows: 0,
    description: "財務省税関が公表するアジアとの輸出入額（月別）の時系列です。",
    notice: "財務省税関の公開CSVを neglegere がJSONに変換しています。見出し、注記、空欄を含む原本の見出しに対応する名前付きフィールドで返します。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d42ma001.csv",
  },
  "export-currency-share": {
    url: "https://www.customs.go.jp/toukei/shinbun/tuukahappyou.html",
    name: "輸出の貿易取引通貨別比率",
    publisher: "財務省税関",
    terms: "https://www.customs.go.jp/kyotsu/rules.htm",
    key: "",
    preambleRows: 0,
    description: "財務省税関が公表する輸出の貿易取引通貨別比率の時系列です。",
    notice: "財務省税関の公開CSVを neglegere がJSONに変換しています。見出し、注記、空欄を含む原本の見出しに対応する名前付きフィールドで返します。",
    tableCsv: "https://www.customs.go.jp/toukei/shinbun/tuuka/timeseriesSCT_e.csv",
  },
  "import-currency-share": {
    url: "https://www.customs.go.jp/toukei/shinbun/tuukahappyou.html",
    name: "輸入の貿易取引通貨別比率",
    publisher: "財務省税関",
    terms: "https://www.customs.go.jp/kyotsu/rules.htm",
    key: "",
    preambleRows: 0,
    description: "財務省税関が公表する輸入の貿易取引通貨別比率の時系列です。",
    notice: "財務省税関の公開CSVを neglegere がJSONに変換しています。見出し、注記、空欄を含む原本の見出しに対応する名前付きフィールドで返します。",
    tableCsv: "https://www.customs.go.jp/toukei/shinbun/tuuka/timeseriesSCT_i.csv",
  },
  "annual-oceania-trade": {
    ...customsTradeSeries,
    name: "大洋州との輸出入額（年別）",
    description: "日本全国の税関で集計した大洋州との輸出入額（年別）の時系列です。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d42ca002.csv",
  },
  "monthly-oceania-trade": {
    ...customsTradeSeries,
    name: "大洋州との輸出入額（月別）",
    description: "日本全国の税関で集計した大洋州との輸出入額（月別）の時系列です。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d42ma002.csv",
  },
  "annual-north-america-trade": {
    ...customsTradeSeries,
    name: "北米との輸出入額（年別）",
    description: "日本全国の税関で集計した北米との輸出入額（年別）の時系列です。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d42ca003.csv",
  },
  "monthly-north-america-trade": {
    ...customsTradeSeries,
    name: "北米との輸出入額（月別）",
    description: "日本全国の税関で集計した北米との輸出入額（月別）の時系列です。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d42ma003.csv",
  },
  "annual-latin-america-trade": {
    ...customsTradeSeries,
    name: "中南米との輸出入額（年別）",
    description: "日本全国の税関で集計した中南米との輸出入額（年別）の時系列です。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d42ca004.csv",
  },
  "monthly-latin-america-trade": {
    ...customsTradeSeries,
    name: "中南米との輸出入額（月別）",
    description: "日本全国の税関で集計した中南米との輸出入額（月別）の時系列です。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d42ma004.csv",
  },
  "annual-western-europe-trade": {
    ...customsTradeSeries,
    name: "西欧との輸出入額（年別）",
    description: "日本全国の税関で集計した西欧との輸出入額（年別）の時系列です。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d42ca005.csv",
  },
  "monthly-western-europe-trade": {
    ...customsTradeSeries,
    name: "西欧との輸出入額（月別）",
    description: "日本全国の税関で集計した西欧との輸出入額（月別）の時系列です。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d42ma005.csv",
  },
  "annual-africa-trade": {
    ...customsTradeSeries,
    name: "アフリカとの輸出入額（年別）",
    description: "日本全国の税関で集計したアフリカとの輸出入額（年別）の時系列です。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d42ca008.csv",
  },
  "monthly-africa-trade": {
    ...customsTradeSeries,
    name: "アフリカとの輸出入額（月別）",
    description: "日本全国の税関で集計したアフリカとの輸出入額（月別）の時系列です。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d42ma008.csv",
  },
  "annual-central-eastern-europe-russia-trade": {
    ...customsTradeSeries,
    name: "中東欧・ロシア等との輸出入額（年別）",
    description: "日本全国の税関で集計した中東欧・ロシア等との輸出入額（年別）の時系列です。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d42ca006.csv",
  },
  "monthly-central-eastern-europe-russia-trade": {
    ...customsTradeSeries,
    name: "中東欧・ロシア等との輸出入額（月別）",
    description: "日本全国の税関で集計した中東欧・ロシア等との輸出入額（月別）の時系列です。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d42ma006.csv",
  },
  "annual-middle-east-trade": {
    ...customsTradeSeries,
    name: "中東との輸出入額（年別）",
    description: "日本全国の税関で集計した中東との輸出入額（年別）の時系列です。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d42ca007.csv",
  },
  "monthly-middle-east-trade": {
    ...customsTradeSeries,
    name: "中東との輸出入額（月別）",
    description: "日本全国の税関で集計した中東との輸出入額（月別）の時系列です。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d42ma007.csv",
  },
  "annual-special-area-trade": {
    ...customsTradeSeries,
    name: "特殊地域との輸出入額（年別）",
    description: "日本全国の税関で集計した特殊地域との輸出入額（年別）の時系列です。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d42ca009.csv",
  },
  "monthly-special-area-trade": {
    ...customsTradeSeries,
    name: "特殊地域との輸出入額（月別）",
    description: "日本全国の税関で集計した特殊地域との輸出入額（月別）の時系列です。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d42ma009.csv",
  },
  "annual-eu-trade": {
    ...customsTradeSeries,
    name: "EUとの輸出入額（年別）",
    description: "日本全国の税関で集計したEUとの輸出入額（年別）の時系列です。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d42ca010.csv",
  },
  "monthly-eu-trade": {
    ...customsTradeSeries,
    name: "EUとの輸出入額（月別）",
    description: "日本全国の税関で集計したEUとの輸出入額（月別）の時系列です。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d42ma010.csv",
  },
  "annual-asean-trade": {
    ...customsTradeSeries,
    name: "ASEANとの輸出入額（年別）",
    description: "日本全国の税関で集計したASEANとの輸出入額（年別）の時系列です。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d42ca012.csv",
  },
  "monthly-asean-trade": {
    ...customsTradeSeries,
    name: "ASEANとの輸出入額（月別）",
    description: "日本全国の税関で集計したASEANとの輸出入額（月別）の時系列です。",
    tableCsv: "https://www.customs.go.jp/toukei/suii/html/data/d42ma012.csv",
  },
  "business-office-postcodes": {
    url: "https://www.post.japanpost.jp/service/search/zipcode/download/office/index-zip.html",
    name: "事業所の個別郵便番号",
    publisher: "日本郵便株式会社",
    terms: "https://www.post.japanpost.jp/zipcode/dl/jigyosyo/readme.html",
    key: "大口事業所個別番号",
    preambleRows: 0,
    description: "全国の大口事業所・私書箱利用事業所の個別郵便番号と所在地を取得できます。",
    notice: "日本郵便株式会社の大口事業所個別番号データを使用。列名は公式の項目説明に基づきます。",
    officeArchive: "https://www.post.japanpost.jp/service/search/zipcode/download/office/zip/jigyosyo.zip",
  },
  "police-facility-directory": {
    name: "全国警察施設名称位置等",
    description: "警察本部・警察署・交番・駐在所の公式名簿です。原本の全国地方公共団体コードで施設の住所や連絡先を確認できます。",
    url: "https://www.npa.go.jp/about/overview/index.html",
    terms: "https://www.npa.go.jp/rules/index.html",
    publisher: "警察庁",
    notice: "警察庁の「全国警察施設名称位置等」をneglegereがJSONに変換しています（公共データ利用規約1.0）。",
    key: "全国地方公共団体コード",
    preambleRows: 0,
    sourceCsvPatterns: [/href="([^"]+_honbu\.csv)"/, /href="([^"]+_keisatusyo\.csv)"/, /href="([^"]+_kouban\.csv)"/],
  },
  "standard-food-composition": {
    url: "https://www.mext.go.jp/a_menu/syokuhinseibun/mext_00001.html",
    name: "日本食品標準成分表（本表）",
    publisher: "文部科学省",
    terms: "https://www.mext.go.jp/b_menu/1351168.htm",
    key: "食品番号",
    preambleRows: 12,
    description: "八訂増補2023年の本表を収録します。全体表と食品群別の原本シートを収録し、食品番号で取得できます。",
    foodWorkbook: /href="([^"]+\.xlsx)">・第2章（データ）/,
  },
  "drug-price-list": {
    url: "https://www.mhlw.go.jp/topics/2026/04/tp20260401-01.html",
    name: "薬価基準収載品目リスト",
    publisher: "厚生労働省",
    terms: "https://www.mhlw.go.jp/chosakuken/index.html",
    key: "薬価基準収載医薬品コード",
    preambleRows: 0,
    description: "現行の薬価基準に収載された内用薬、注射薬、外用薬、歯科用薬剤の品目一覧です。",
    workbookLinks: [
      "/topics/2026/04/xls/tp20261215-01_01.xlsx",
      "/topics/2026/04/xls/tp20261215-01_02.xlsx",
      "/topics/2026/04/xls/tp20261204-01_03.xlsx",
      "/topics/2026/04/xls/tp20260401-01_04.xlsx",
    ],
  },
  "municipal-population-households": {
    url: "https://www.e-stat.go.jp/stat-search/files?layout=dataset&stat_infid=000040479049",
    name: "市区町村別人口・人口動態・世帯数（総計）",
    publisher: "総務省",
    terms: "https://www.e-stat.go.jp/terms-of-use",
    key: "団体コード",
    preambleRows: 0,
    description: "2013年から2026年までの住民基本台帳に基づく人口・人口動態・世帯数の総計です。",
    populationEditions: [
      ["000022057229", 4],
      ["000025711034", 4],
      ["000030438568", 4],
      ["000031430150", 4],
      ["000031598538", 4],
      ["000031736913", 4],
      ["000031843908", 4],
      ["000031971203", 4],
      ["000040306659", 6],
      ["000032224636", 6],
      ["000040306647", 6],
      ["000040306672", 6],
      ["000040306653", 6],
      ["000040479049", 6],
    ] as const,
  },
  isil: {
    url: "https://www.ndl.go.jp/library/isil",
    name: "図書館・博物館等の施設識別子（ISIL）",
    publisher: "国立国会図書館",
    terms: "https://www.ndl.go.jp/library/isil",
    key: "ISIL",
    preambleRows: 0,
    description: "図書館・博物館・公文書館などの情報をISILで取得できます。",
    example: "JP-1000001",
    notice: "国立国会図書館がパブリックドメインとして公開したデータです。廃止・欠番一覧も含みます。",
  },
  "emergency-evacuation-sites": {
    ...evacuationSource,
    name: "指定緊急避難場所",
    description: "指定緊急避難場所の共通IDや、対応する災害種別を収録しています。",
    example: "E0110000001202",
    filename: "mergeFromCity_2.csv",
  },
  "designated-shelters": {
    ...evacuationSource,
    name: "指定避難所",
    description: "被災者が一定期間滞在する指定避難所を収録しています。",
    example: "E0110000001111",
    filename: "mergeFromCity_1.csv",
  },
  "childcare-facilities": {
    url: childcareCatalog,
    name: "ここdeサーチの教育・保育施設",
    publisher: "福祉医療機構",
    terms: "https://www.wam.go.jp/content/wamnet/pcpub/jidou/kdmsyspub/public/kd003.html",
    key: "事業所番号",
    preambleRows: 0,
    description: "全国の教育・保育施設の事業所番号、所在地、施設類型などを収録しています。",
    example: "3520251000174",
    notice: "出典は子ども・子育て支援情報公表システム「ここdeサーチ」です。列名の重複や列順を保持するため、行の values は原本の列順の配列で返します。file は metadata.json 内のファイル番号です。",
  },
  "municipal-open-data": {
    url: "https://www.digital.go.jp/resources/data_local_governments",
    name: "オープンデータ取組済自治体一覧",
    publisher: "デジタル庁",
    terms: "https://www.digital.go.jp/copyright-policy",
    key: "団体コード",
    preambleRows: 0,
    description: "自治体のオープンデータ掲載先や取組情報を収録しています。",
    example: "010006",
  },
  "care-providers": {
    ...careSource,
    name: "介護サービス事業所",
    url: "https://www.mhlw.go.jp/stf/kaigo-kouhyou_opendata.html",
    key: "No",
    description: "介護保険事業所番号（原本のNo列）で、公表されている介護サービス事業所の行を取得できます。",
    example: "0170101950",
  },
  "community-gathering-places": {
    ...careSource,
    name: "通いの場",
    url: "https://www.mhlw.go.jp/stf/kayoinoba_opendata_00002.html",
    key: "市区町村コード",
    description: "住民が集まる介護予防・交流の場を収録しています。",
    example: "012033",
  },
  medical: {
    name: "医療機関・薬局情報",
    url: "https://www.mhlw.go.jp/stf/seisakunitsuite/bunya/kenkou_iryou/iryou/newpage_43373.html",
    publisher: "厚生労働省",
    terms: "https://www.digital.go.jp/resources/open_data/public_data_license_v1.0",
    key: "ID",
    preambleRows: 0,
    description: "病院、診療所、歯科診療所、助産所、薬局の情報を収録しています。",
    example: "0111010000010",
  },
  "renewable-energy-potential": {
    name: "再生可能エネルギー導入ポテンシャル",
    url: "https://repos.env.go.jp/web/data/mounted_data#anchor-2",
    publishedCsv: "https://repos.env.go.jp/web/potential_download/getintropotential",
    publisher: "環境省",
    terms: "https://repos.env.go.jp/web/help/question#anchor-3",
    key: "市町村CD",
    preambleRows: 0,
    description: "全国の市町村別に、太陽光・風力・水力・地熱などの導入ポテンシャルを取得できます。",
    example: "01100",
  },
  "municipal-renewable-energy": {
    name: "自治体再エネ情報カルテ",
    url: "https://repos.env.go.jp/web/data/mounted_data#anchor-4",
    publishedCsv: "https://repos.env.go.jp/web/potential_download/getkarte",
    publisher: "環境省",
    terms: "https://repos.env.go.jp/web/help/question#anchor-3",
    key: "市町村コード",
    preambleRows: 0,
    description: "全国の市町村別に再エネの導入ポテンシャル・導入実績・エネルギー需要を掲載したカルテです。",
    example: "01100",
  },
  "hands-free-travel-counters": {
    name: "手ぶら観光カウンター情報",
    url: "https://www.mlit.go.jp/seisakutokatsu/freight/seisakutokatsu_freight_tk1_000141.html",
    publisher: "国土交通省",
    terms: "https://www.mlit.go.jp/common/001257323.pdf",
    key: "カウンターID",
    preambleRows: 0,
    description: "全国の手ぶら観光カウンターの荷物預かり・配送情報です。廃止済みのカウンターも含みます。",
    example: "0000000001",
  },
  schools: {
    name: "学校コード",
    url: "https://www.mext.go.jp/b_menu/toukei/mext_01087.html",
    publisher: "文部科学省",
    terms: "https://www.mext.go.jp/b_menu/1351168.htm",
    key: "学校コード",
    preambleRows: 1,
    description: "全国の学校を収録しています。",
    example: "A101110000012",
  },
  fertilizers: {
    name: "肥料登録銘柄",
    url: "https://fertilizer-search.maff.go.jp/FertilizerRegistrationSearch",
    publisher: "農林水産省",
    terms: "https://www.maff.go.jp/j/use/link.html",
    key: "登録番号",
    preambleRows: 0,
    description: "肥料の登録情報を収録しています。",
    example: "生第158号",
  },
};

class OfficialDownloadError extends Error {
  readonly status: number;
  readonly url: string;

  constructor(status: number, url: string) {
    super(`Official download returned ${status}: ${url}`);
    this.status = status;
    this.url = url;
  }
}

async function checkedFetch(url: string, require200 = false) {
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (require200 ? response.status !== 200 : !response.ok) throw new OfficialDownloadError(response.status, url);
  return response;
}

// The e-Stat product CSV export can stall while generating the full table.
// Retry that same export once, including a timeout while reading its body.
async function readOfficial<T>(url: string, read: (response: Response) => Promise<T>, require200 = false): Promise<T> {
  const source = new URL(url);
  const retries = source.origin === "https://www.e-stat.go.jp"
    && source.pathname === "/term/download" && source.searchParams.get("bKbn") === "30" ? 1 : 0;
  for (let attempt = 0; ; attempt++) {
    const started = performance.now();
    try {
      return await read(await checkedFetch(url, require200));
    } catch (error) {
      if (error instanceof OfficialDownloadError) throw error;
      const elapsed = Math.round(performance.now() - started);
      const name = error instanceof Error ? error.name : "UnknownError";
      if (name !== "TimeoutError" || attempt >= retries) {
        throw new Error(`Official download failed: ${url} (${name}, ${elapsed} ms)`, { cause: error });
      }
      console.warn(`Retrying official download: ${url} (${name}, ${elapsed} ms)`);
      await delay(1_000);
    }
  }
}

async function loadLiquorEditionPages() {
  const archive = await readOfficial(liquorTaxSource.url, response => response.text(), true);
  const editions = [...new Set(Array.from(archive.matchAll(
    /href="(\/taxes\/sake\/shiori-gaikyo\/shiori\/\d{4}\/[^"]+\.htm)"/gi),
    match => match[1]))].sort();
  const pages: { editionUrl: URL; html: string }[] = [];
  for (const edition of editions) {
    const editionUrl = new URL(edition, liquorTaxSource.url);
    const bytes = await readOfficial(editionUrl.href, response => response.arrayBuffer(), true);
    pages.push({ editionUrl, html: new TextDecoder("shift_jis").decode(bytes) });
  }
  return pages;
}

let liquorEditions: ReturnType<typeof loadLiquorEditionPages> | undefined;
function liquorEditionPages() {
  return liquorEditions ??= loadLiquorEditionPages();
}

type Input = { headerDepth?: number; sourceSha256?: string; sourceEncoding?: SchoolCsvEncoding; url: string; filename: string; path: string; lastModified: string | null };

async function downloadCsv(url: string, work: string, i: number, require200 = false): Promise<Input> {
  const path = join(work, `source-${i}.csv`);
  return readOfficial(url, async response => {
    if (!response.body) throw new Error("Empty download");
    await pipeline(Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]), createWriteStream(path));
    const filename = new URL(url).pathname.split("/").at(-1)!;
    return { url, filename, path, lastModified: response.headers.get("last-modified") };
  }, require200);
}

async function downloadArchive(url: string, work: string, i: number): Promise<Input> {
  const zip = join(work, `source-${i}.zip`);
  const response = await checkedFetch(url);
  if (!response.body) throw new Error(`Empty download: ${url}`);
  await pipeline(Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]), createWriteStream(zip));
  const path = join(work, `source-${i}.csv`);
  const { stdout } = await execute("python3", ["src/verify-catalog.py", "extract", zip, path]);
  const [filename, lastModified] = JSON.parse(stdout) as [string, string];
  await rm(zip);
  return { url, filename, path, lastModified };
}

async function* decode(path: string, encoding: string, hash: ReturnType<typeof createHash>) {
  const decoder = new TextDecoder(encoding, { fatal: true });
  for await (const chunk of createReadStream(path) as AsyncIterable<Buffer>) {
    hash.update(chunk);
    yield decoder.decode(chunk, { stream: true });
  }
  yield decoder.decode();
}

async function reusePublishedLiquor(out: string, kind: keyof typeof catalogs, status: number) {
  const catalog = catalogs[kind];
  const origin = "https://opendata.neglegere.com";
  const prefix = `/v1/${kind}`;
  const metadataUrl = origin + prefix + "/metadata";
  const snapshot = await (await checkedFetch(metadataUrl)).text();
  const metadata = JSON.parse(snapshot);
  if (metadata.sourceUrl !== catalog.url || !Array.isArray(metadata.files) || !metadata.files.length ||
      !Array.isArray(metadata.jsonFiles) || !metadata.jsonFiles.length ||
      !Number.isSafeInteger(metadata.rowCount) || metadata.rowCount < 1) {
    throw new Error(`${kind}: invalid published metadata`);
  }
  const rows: string[][] = [];
  const hash = createHash("sha256");
  for (const [index, file] of metadata.jsonFiles.entries()) {
    const expected = [`/download/${index + 1}`, `/files/${index + 1}`];
    if (metadata.jsonFiles.length === 1) expected.push("/all");
    if (!expected.some(path => file.url === origin + prefix + path)) {
      throw new Error(`${kind}: unexpected published JSON URL`);
    }
    const response = await checkedFetch(file.url);
    if (response.url !== file.url) throw new Error(`${kind}: unexpected published JSON redirect`);
    const body = await response.text();
    const values = JSON.parse(body);
    if (!Array.isArray(values) || values.length !== file.rowCount) {
      throw new Error(`${kind}: published JSON does not match its manifest`);
    }
    hash.update(body);
    for (const value of values) {
      const source = metadata.files.find((entry: { start: number; count: number }) =>
        rows.length >= entry.start && rows.length < entry.start + entry.count);
      let cells: unknown[] | undefined;
      if (Array.isArray(value)) {
        cells = value;
      } else if (Array.isArray(source?.fieldNames) && value?.rowNumber === rows.length - source.start + 1) {
        const present = source.fieldNames.filter((name: string) => Object.hasOwn(value, name));
        if (present.every((name: string, index: number) => name === source.fieldNames[index])) {
          cells = present.map((name: string) => value[name]);
        }
      }
      if (!cells || !cells.every((cell: unknown) => typeof cell === "string")) {
        throw new Error(`${kind}: invalid cells in published fallback`);
      }
      rows.push(cells as string[]);
    }
  }
  if (rows.length !== metadata.rowCount || await (await checkedFetch(metadataUrl)).text() !== snapshot) {
    throw new Error(`${kind}: published data changed during reuse or has inconsistent row counts`);
  }
  const publishedSha256 = hash.digest("hex");
  const retainedPublication = { metadataUrl, reason: `official-source-http-${status}`, httpStatus: status, publishedSha256 };
  delete metadata.allRowsUrl;
  delete metadata.jsonFiles;
  let start = 0;
  const output = [];
  for (const file of metadata.files) {
    if (file.start !== start || !Number.isSafeInteger(file.count) || file.count < 1) throw new Error(`${kind}: invalid published source ranges`);
    const named = namedTableRows(kind, rows.slice(start, start + file.count));
    Object.assign(file, { fieldNames: named.fieldNames, headerRows: named.headerRows });
    for (const row of named.rows) output.push(row);
    start += file.count;
  }
  if (start !== rows.length) throw new Error(`${kind}: incomplete published source ranges`);
  await json(out, prefix.slice(1) + ".json", output);
  await json(out, prefix.slice(1) + "/metadata.json", { ...metadata, retainedPublication });
  console.log(`${kind}: retained ${rows.length} rows from the published version (official source HTTP ${status})`);
  return {
    kind, key: catalog.key, columns: [], hash: publishedSha256, retainedPublication,
    source: { ...catalog, lastModified: metadata.lastModified as string | null },
  };
}

const foodErrata = {
  url: "https://www.mext.go.jp/content/20260327-mxt_kagsei-mext-000029402_16.xlsx",
  version: "2026-03-27",
  sha256: "fb61037c7f66af0db1fb0729977913a629bc17097bc3ff7bf75217f9110acabb",
  workbookSha256: "0d5a77077dd6cd91cbc2e6e317b8b218a38728c409eed452f1c10635a0d3099c",
  differences: [{
    foodNumber: "11316", field: "備考",
    workbookValue: "ばらベーコンに含まれている油で調理",
    correctedValue: "ばらベーコンに含まれている脂で調理",
  }],
};

export async function buildCatalogData(out: string, kind: keyof typeof catalogs) {
  const catalog = catalogs[kind];
  const html = "populationEditions" in catalog || "officeArchive" in catalog || "filename" in catalog || "observationCsv" in catalog || "publishedCsv" in catalog || "tableCsv" in catalog || "tableWorkbook" in catalog || "csvPackage" in catalog || kind === "childcare-facilities" ? "" : await readOfficial(catalog.url, response => response.text()).catch(error => {
    throw new Error(`${kind}: could not read official catalog`, { cause: error });
  });
  const work = await mkdtemp(join(tmpdir(), "open-data-catalog-"));
  try {
    let inputs: Input[];
    let officialErrata: typeof foodErrata | undefined;
    const positional = kind === "childcare-facilities";
    if ("officeArchive" in catalog) {
      inputs = [await downloadArchive(catalog.officeArchive, work, 0)];
    } else if (positional) {
      inputs = await downloadChildcare(work);
    } else if ("populationEditions" in catalog) {
      inputs = [];
      for (const [index, [id, headerDepth]] of catalog.populationEditions.entries()) {
        const url = `https://www.e-stat.go.jp/stat-search/file-download?statInfId=${id}&fileKind=0`;
        const workbook = await downloadCsv(url, work, index);
        const path = join(work, `population-${index}.utf8.csv`);
        await execute("python3", ["src/extract-population-workbook.py", workbook.path, path]);
        const sourceSha256 = createHash("sha256").update(await readFile(workbook.path)).digest("hex");
        inputs.push({ ...workbook, path, headerDepth, sourceSha256, filename: `population-${2013 + index}` });
      }
    } else if ("foodWorkbook" in catalog) {
      const link = html.match(catalog.foodWorkbook)?.[1];
      if (!link) throw new Error("Missing official food composition workbook");
      const workbook = await downloadCsv(new URL(link, catalog.url).href, work, 0);
      const sourceSha256 = createHash("sha256").update(await readFile(workbook.path)).digest("hex");
      if (!html.includes(`href="${new URL(foodErrata.url).pathname}"`)) throw new Error("Official food errata link changed");
      const errata = await downloadCsv(foodErrata.url, work, 19);
      const errataHash = createHash("sha256").update(await readFile(errata.path)).digest("hex");
      if (sourceSha256 !== foodErrata.workbookSha256 || errataHash !== foodErrata.sha256) {
        throw new Error("Food workbook or official errata edition changed; verify the correction notice before publishing");
      }
      officialErrata = foodErrata;
      inputs = [];
      for (let sheet = 1; sheet <= 19; sheet++) {
        const path = join(work, `food-${sheet}.utf8.csv`);
        const { stdout } = await execute("python3", ["src/extract-statistical-sheet.py", workbook.path, path, String(sheet)]);
        inputs.push({ ...workbook, path, sourceSha256, filename: `${workbook.filename} / ${stdout.trim()}` });
      }
    } else if ("workbookLinks" in catalog) {
      inputs = await Promise.all(catalog.workbookLinks.map(async (link, index) => {
        if (!html.includes(`href="${link}"`)) throw new Error(`Official workbook link missing: ${link}`);
        const workbook = await downloadCsv(new URL(link, catalog.url).href, work, index);
        const path = join(work, `worksheet-${index}.utf8.csv`);
        await execute("python3", ["src/extract-statistical-sheet.py", workbook.path, path]);
        return { ...workbook, path };
      }));
    } else if ("workbookLink" in catalog) {
      const link = html.match(catalog.workbookLink)?.[1];
      if (!link) throw new Error(`No workbook link: ${catalog.url}`);
      const workbook = await downloadCsv(new URL(link, catalog.url).href, work, 0);
      const path = join(work, "worksheet.utf8.csv");
      await execute("python3", ["src/extract-statistical-sheet.py", workbook.path, path]);
      inputs = [{ ...workbook, path }];
    } else if ("tableWorkbook" in catalog) {
      const urls = (await liquorEditionPages()).flatMap(({ editionUrl, html }) =>
        html.split(/\r?\n/).filter(line =>
          line.replaceAll("(", "（").replaceAll(")", "）").includes(catalog.tableWorkbook))
          .flatMap(line => Array.from(line.matchAll(/href="([^"]+\.xlsx)"/gi),
            match => new URL(match[1], editionUrl).href)));
      if (!urls.length) throw new Error(`No matching official XLSX tables: ${kind}`);
      inputs = await Promise.all([...new Set(urls)].map(async (url, i) => {
        const workbook = await downloadCsv(url, work, i, true);
        const path = join(work, `worksheet-${i}.utf8.csv`);
        await execute("python3", ["src/extract-statistical-sheet.py", workbook.path, path]);
        return { ...workbook, path, filename: `${new URL(url).pathname.split("/").at(-3)}/${workbook.filename}` };
      }));
    } else if ("sourceCsvPatterns" in catalog) {
      inputs = await Promise.all(catalog.sourceCsvPatterns.map(async (pattern, index) => {
        const link = html.match(pattern)?.[1];
        if (!link) throw new Error(`Official police directory CSV link missing: ${pattern}`);
        const url = new URL(link, catalog.url);
        if (url.origin !== new URL(catalog.url).origin) throw new Error(`Unexpected directory source: ${url}`);
        const source = await downloadCsv(url.href, work, index);
        return { ...source, sourceSha256: createHash("sha256").update(await readFile(source.path)).digest("hex") };
      }));
    } else if ("csvPackage" in catalog) {
      const api = new URL("https://data.e-gov.go.jp/data/api/3/action/package_show");
      api.searchParams.set("id", catalog.csvPackage);
      const listing = await (await checkedFetch(api.href)).json() as {
        success: boolean;
        result: { resources: { format: string; url: string }[] };
      };
      const urls = (listing.success ? listing.result.resources : []).filter(resource => resource.format.toUpperCase() === "CSV")
        .map(resource => resource.url);
      if (!listing.success || !urls.length || new Set(urls).size !== urls.length) {
        throw new Error(`Invalid official CSV catalog: ${catalog.url}`);
      }
      inputs = await Promise.all(urls.map((url, i) => downloadCsv(url, work, i)));
    } else if ("tableCsv" in catalog) {
      inputs = [await downloadCsv(catalog.tableCsv, work, 0)];
    } else if ("publishedCsv" in catalog) {
      inputs = [await downloadCsv(catalog.publishedCsv, work, 0)];
    } else if ("observationCsv" in catalog) {
      inputs = [await downloadCsv(catalog.observationCsv, work, 0)];
    } else if (kind === "government-bond-interest-rates") {
      const link = html.match(/href="(data\/jgbcm_all\.csv)"/)?.[1];
      if (!link) throw new Error("Could not find the official government bond interest rates CSV");
      inputs = [await downloadCsv(new URL(link, catalog.url).href, work, 0)];
    } else if (kind === "national-holidays") {
      const link = html.match(/href="(syukujitsu\.csv)"/)?.[1];
      if (!link) throw new Error("Could not find the official holiday CSV");
      inputs = [await downloadCsv(new URL(link, catalog.url).href, work, 0)];
    } else if ("estatCategory" in catalog) {
      const revision = html.match(/var kaiteiCode = "(\d+)";/)?.[1];
      if (!revision) throw new Error("Could not identify the official e-Stat classification revision");
      const url = new URL("/term/download", catalog.url);
      // Use the public 「すべて表示」 CSV export to include every classification level.
      url.search = new URLSearchParams({
        bKbn: catalog.estatCategory, kaiteiCode: revision, charset: "UTF-8", bom: "1", searchMethod: "keyword",
        searchWord: "", komokuSearchFlg: "1", info1SearchFlg: "1", info2SearchFlg: "1",
        info3SearchFlg: catalog.estatInfo3, info4SearchFlg: "", info5SearchFlg: "", info6SearchFlg: "",
      }).toString();
      const file = await downloadCsv(url.href, work, 0);
      inputs = [{ ...file, filename: `${kind}-${revision}.csv` }];
    } else if (kind === "isil") {
      const links = Array.from(html.matchAll(/href="(\/file\/library\/isil\/isil_(libraries_public|libraries|museums|archives|deleted)_(\d{8})_J\.csv)"/g));
      const date = links.map(link => link[3]).sort().at(-1);
      const files = [...new Map(links.filter(link => link[3] === date).map(link => [link[2], link[1]])).values()];
      if (!date || files.length !== 5) throw new Error("Latest ISIL release does not contain all five official lists");
      inputs = await Promise.all(files.map(async (link, i) => ({
        ...await downloadCsv(new URL(link, catalog.url).href, work, i),
        lastModified: date.replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3"),
      })));
    } else if (kind === "municipal-open-data") {
      const links = [...new Set(Array.from(html.matchAll(/href="(\/assets\/[^"<>]+_lg_list_[^"<>]+\.csv)"/gi), match => match[1]))];
      if (links.length !== 1) throw new Error("Could not uniquely identify the official full municipality list");
      const input = await downloadCsv(new URL(links[0], catalog.url).href, work, 0);
      const date = input.filename.match(/^(\d{4})(\d{2})(\d{2})_/);
      inputs = [{ ...input, lastModified: date ? date.slice(1).join("-") : input.lastModified }];
    } else if ("filename" in catalog) {
      const url = new URL("../defaultFtpData/csv/" + catalog.filename, catalog.url).href;
      inputs = [await downloadCsv(url, work, 0)];
    } else if (kind === "care-providers") {
      const releases = Array.from(html.matchAll(/href="(\/content\/\d+\/jigyosho_(\d+)_all_(\d{8})\d{6}\.(?:csv|zip))"/g),
        ([, link, service, date]) => ({ link, service, date }));
      const latest = releases.map(release => release.date).sort().at(-1);
      const files = releases.filter(release => release.date === latest);
      if (!latest || files.length < 2 || new Set(files.map(file => file.service)).size !== files.length) {
        throw new Error("Could not identify the latest nationwide care-provider files");
      }
      inputs = [];
      for (const [i, { link }] of files.entries()) {
        const url = new URL(link, catalog.url).href;
        const input = await (link.endsWith(".zip") ? downloadArchive : downloadCsv)(url, work, i);
        inputs.push({ ...input, lastModified: latest.replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3") });
      }
    } else if (kind === "community-gathering-places") {
      const file = html.match(/href="(\/content\/\d+\/[^"<>]+\.(?:csv|zip))"[^>]*>\s*(\d{4})年([0-9０-９]{1,2})月末/);
      if (!file) throw new Error("Could not locate the latest nationwide gathering-place file");
      const [, link, year, month] = file;
      const url = new URL(link, catalog.url).href;
      const input = await (link.endsWith(".zip") ? downloadArchive : downloadCsv)(url, work, 0);
      const lastModified = new Date(Date.UTC(Number(year), Number(month.normalize("NFKC")), 0)).toISOString().slice(0, 10);
      inputs = [{ ...input, lastModified }];
    } else if (kind === "hands-free-travel-counters") {
      const link = html.match(/href="([^"]*OD_\d{8}\.csv)"/i)?.[1];
      if (!link) throw new Error("Could not find the official hands-free travel counter CSV");
      inputs = [await downloadCsv(new URL(link, catalog.url).href, work, 0)];
    } else if (kind === "schools") {
      const current = html.split("過去の学校コード一覧");
      if (current.length < 2) throw new Error("Could not distinguish the current school-code release");
      const links = [...new Set(Array.from(current[0].matchAll(/href="(\/content\/[^"<>]+\.csv)"/gi), match => match[1]))];
      if (links.length < 3) throw new Error("School-code release lacks nationwide CSV files");
      inputs = await Promise.all(links.map(async (link, i) => {
        const url = new URL(link, catalog.url).href;
        const response = await checkedFetch(url);
        const filename = link.split("/").at(-1)!;
        const date = filename.match(/^(\d{4})(\d{2})(\d{2})-/);
        const path = join(work, `school-${i}.csv`);
        const bytes = Buffer.from(await response.arrayBuffer());
        const sourceEncoding = detectSchoolCsvEncoding(bytes);
        await writeFile(path, bytes);
        return {
          url, filename, path, sourceEncoding, sourceSha256: createHash("sha256").update(bytes).digest("hex"),
          lastModified: date ? date.slice(1).join("-") : response.headers.get("last-modified"),
        };
      }));
    } else if (kind === "fertilizers") {
      const link = html.match(/fileDownload\('([^']+)'\)[^<]+>&#12539;&#20840;&#20214;<\/a>/)?.[1];
      if (!link) throw new Error("Could not locate the official all-records fertilizer archive");
      const url = new URL(link.replaceAll("&amp;", "&"));
      if (url.origin !== "https://hiryotouroku.my.salesforce.com") throw new Error("Unexpected fertilizer download host");
      inputs = [{ ...await downloadArchive(url.href, work, 0), url: catalog.url }];
    } else {
      const links = [...new Set(Array.from(html.matchAll(/href="(\/content\/\d+\/\d{2}(?:-\d)?_[a-z_]+_(\d{8})(?:\.csv)?\.zip)"/g), match => match[1]))];
      const dates = links.map(link => link.match(/_(\d{8})(?:\.csv)?\.zip$/)![1]);
      const latest = dates.sort().at(-1);
      const files = links.filter(link => link.includes("_" + latest));
      const required = ["01-1", "01-2", "02-1", "02-2", "03-1", "03-2", "04", "05"];
      if (!latest || !required.every(code => files.some(link => link.split("/").at(-1)!.startsWith(code + "_")))) {
        throw new Error("Latest medical release lacks published CSV tables");
      }
      inputs = [];
      for (const [i, link] of files.entries()) {
        const input = await downloadArchive(new URL(link, catalog.url).href, work, i);
        inputs.push({ ...input, lastModified: latest.replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3") });
      }
    }

    const prefix = `v1/${kind}`;
    const table = !catalog.key;
    const pageSize = positional ? childcarePageRows : businessPageRows;
    const parts: { path: string; start: number; count: number }[] = [];
    const files: { filename: string; url: string; sourceEncoding?: SchoolCsvEncoding; preamble: string[][]; columns: string[]; fieldNames?: string[]; headerRows?: number[]; start: number; count: number }[] = [];
    const hazards = kind === "emergency-evacuation-sites"
      ? hazardColumns.map(column => ({ column, parts: [] as typeof parts, rowCount: 0 }))
      : [];
    const snapshots: string[] = [];
    const buckets = new Map<number, Map<string, number[]>>();
    type Row = Record<string, string | number>;
    const classifications = new Map<string, typeof parts>();
    let rows: Row[] = [];
    let rowCount = 0;
    async function flush() {
      const path = `${prefix}/pages/${parts.length + 1}.json`;
      await json(out, path, rows);
      parts.push({ path: "/" + path, start: 0, count: rows.length });
      for (const hazard of hazards) {
        let range: (typeof parts)[number] | undefined;
        for (const [start, row] of rows.entries()) {
          if ((row as Record<string, string>)[hazard.column] !== "1") {
            range = undefined;
            continue;
          }
          if (range) range.count++;
          else {
            range = { path: "/" + path, start, count: 1 };
            hazard.parts.push(range);
          }
          hazard.rowCount++;
        }
      }
      rows = [];
    }
    const hashes: string[] = [];
    const indexClassification = (selection: string[], start: number) => {
      const key = JSON.stringify(selection);
      const path = `/${prefix}/pages/${parts.length + 1}.json`;
      const ranges = classifications.get(key) ?? [];
      const previous = ranges.at(-1);
      if (previous?.path === path && previous.start + previous.count === start) previous.count++;
      else ranges.push({ path, start, count: 1 });
      classifications.set(key, ranges);
    };
    for (const { url, filename, path, sourceSha256, sourceEncoding, headerDepth } of inputs) {
      const hash = createHash("sha256");
      const input = Readable.from(decode(path, sourceEncoding ? (sourceEncoding === "cp932" ? "shift_jis" : "utf-8") : path.endsWith(".utf8.csv") || kind === "japan-sea-level-anomalies" ? "utf-8" : "officeArchive" in catalog || table || "csvPackage" in catalog || "sourceCsvPatterns" in catalog || positional || kind === "hands-free-travel-counters" || kind === "municipal-renewable-energy" || kind === "renewable-energy-potential" || kind === "national-holidays" || kind === "government-bond-interest-rates" || "observationCsv" in catalog ? "shift_jis" : "utf-8", hash));
      const parser = parse({
        skip_empty_lines: !table,
        relax_column_count: table || catalog.preambleRows > 0,
        ...(kind === "japan-sea-level-anomalies" ? {
          record_delimiter: ["\r\n", "\n"],
          raw: true,
          on_record: (value: unknown) => {
            const { record, raw } = value as { record: string[]; raw: string };
            return /^[\r\n]*$/.test(raw) ? [] : record;
          },
        } : {}),
      });
      input.on("error", error => parser.destroy(error));
      const records = input.pipe(parser) as AsyncIterable<string[]>;
      const preamble: string[][] = [];
      let columns: string[] | undefined = table ? [] : "officeArchive" in catalog ? officePostalColumns : undefined;
      let key = columns?.indexOf(catalog.key) ?? -1;
      let classificationColumns: number[] = [];
      let fieldNames: string[] | undefined;
      let headerRows: number[] | undefined;
      const rawTable: string[][] = [];
      const start = rowCount;
      for await (const record of records) {
        if (preamble.length < (headerDepth ?? catalog.preambleRows)) {
          preamble.push(record);
          if (headerDepth && preamble.length === headerDepth) {
            if (!preamble.some(row => row[0] === catalog.key)) throw new Error("Missing population identifier");
            let category = "";
            const categoryRow = preamble[headerDepth - (headerDepth === 4 ? 2 : 3)];
            columns = uniqueFieldNames(record.map((_, index) => {
              category = categoryRow[index] || category;
              return [catalog.key, "都道府県名", "市区町村名"][index]
                ?? [...new Set([category, ...preamble.slice(1).map(row => row[index])].filter(Boolean))].join("／");
            }));
            key = 0;
          }
          if ("foodWorkbook" in catalog && preamble.length === catalog.preambleRows) {
            if (preamble[1]?.[1]?.replace(/\s/g, "") !== catalog.key) throw new Error("Missing official food identifier");
            columns = uniqueFieldNames(record.map((code, index) => ["食品群", "食品番号", "索引番号", "食品名"][index] ?? code));
            key = 1;
          }
          continue;
        }
        if (table) {
          rawTable.push(record);
          continue;
        }
        if (!columns) {
          columns = record;
          key = columns.indexOf(catalog.key);
          if (key < 0 || (!positional && kind !== "drug-price-list" && kind !== "police-facility-directory" && (new Set(columns).size !== columns.length || columns.some(column => !column)))) {
            throw new Error(`Unexpected CSV header: ${filename}`);
          }
          if (kind === "drug-price-list" || kind === "police-facility-directory") fieldNames = uniqueFieldNames(columns);
          if (positional) {
            fieldNames = uniqueFieldNames(columns);
            classificationColumns = ["施設の所在地 都道府県", "施設の所在地 市区町村", "施設類型"].map(column => columns!.indexOf(column));
            if (classificationColumns.includes(-1)) throw new Error(`Missing childcare classification columns: ${filename}`);
          }
          continue;
        }
        if (!table && record.length !== columns.length) throw new Error(`Unexpected CSV row width: ${filename}`);
        const row = Object.fromEntries((fieldNames ?? columns).map((column, i) => [column, record[i]]));
        if (positional) {
          const [prefecture, municipality, type] = classificationColumns.map(i => record[i]);
          indexClassification([prefecture, municipality], rows.length);
          indexClassification([type], rows.length);
        }
        const identifier = record[key];
        if (key >= 0) {
          const bucket = catalogBucket(identifier);
          const matches = buckets.get(bucket) ?? new Map<string, number[]>();
          buckets.set(bucket, matches);
          const positions = matches.get(identifier) ?? [];
          positions.push(rowCount);
          matches.set(identifier, positions);
        }
        rows.push(row);
        rowCount++;
        if (rows.length === pageSize) await flush();
      }
      if (table) {
        const named = namedTableRows(kind, rawTable);
        fieldNames = named.fieldNames;
        headerRows = named.headerRows;
        for (const row of named.rows) {
          rows.push(row);
          rowCount++;
          if (rows.length === pageSize) await flush();
        }
      }
      if (!columns || (!positional && rowCount === start)) throw new Error(`Empty CSV: ${filename}`);
      const csvSha256 = hash.digest("hex");
      files.push({ filename, url, preamble, columns, ...(sourceEncoding ? { sourceEncoding } : {}), ...(sourceSha256 ? { sha256: sourceSha256 } : {}), ...("officeArchive" in catalog ? { csvSha256 } : {}), ...(fieldNames ? { fieldNames } : {}), ...(headerRows ? { headerRows } : {}), start, count: rowCount - start });
      snapshots.push(path);
      hashes.push(csvSha256);
    }
    if (rows.length) await flush();
    for (const [bucket, matches] of buckets) {
      await json(out, `internal/business/${kind}/${bucket}.json`, Object.fromEntries(matches));
    }
    await json(out, prefix + ".json", { rowCount, parts });
    for (const [i, { column, ...index }] of hazards.entries()) {
      await json(out, `${prefix}/disasters/${i + 1}.json`, { hazard: column, ...index });
    }
    const schemaIds = new Map<string, number>();
    const schemas: { id: number; columns: string[] }[] = [];
    const descriptions = positional ? files.map(({ columns, ...file }, i) => {
      const key = JSON.stringify(columns);
      let schema = schemaIds.get(key);
      if (schema === undefined) {
        schema = schemas.length + 1;
        schemas.push({ id: schema, columns });
        schemaIds.set(key, schema);
      }
      return { ...file, id: i + 1, schema };
    }) : files;
    if (positional) {
      const buckets = new Map<number, Record<string, typeof parts>>();
      for (const [key, parts] of classifications) {
        const bucket = catalogBucket(key);
        const indexes = buckets.get(bucket) ?? {};
        indexes[key] = parts;
        buckets.set(bucket, indexes);
      }
      for (const [bucket, indexes] of buckets) {
        await json(out, `internal/business/${kind}/filters/${bucket}.json`, indexes);
      }
    }
    const dates = inputs.map(input => input.lastModified).filter((date): date is string => date !== null);
    const lastModified = dates.sort().at(-1) ?? null;
    await json(out, prefix + "/metadata.json", {
      publisher: catalog.publisher, sourceUrl: catalog.url, terms: catalog.terms, rowCount, lastModified,
      files: descriptions, ...(catalog.key ? { lookupKey: catalog.key } : {}), ...(positional ? { schemas } : {}),
      ...("notice" in catalog ? { notice: catalog.notice } : {}),
      ...(officialErrata ? { officialErrata } : {}),
    });
    const { stdout } = await execute("python3", [
      "src/verify-catalog.py", "verify", out, kind, catalog.key, String(catalog.preambleRows), String(pageSize), ...snapshots,
    ]);
    console.log(stdout.trim());
    return {
      kind, key: catalog.key, columns: positional ? [] : files.map(file => file.columns),
      source: { ...catalog, lastModified },
      hash: createHash("sha256").update(JSON.stringify(hashes)).digest("hex"),
    };
  } catch (error) {
    if (process.env.ALLOW_PUBLISHED_LIQUOR_FALLBACK === "1" && "tableWorkbook" in catalog &&
        error instanceof OfficialDownloadError && error.status !== 200 &&
        error.url.startsWith("https://www.nta.go.jp/taxes/sake/shiori-gaikyo/shiori/")) {
      return await reusePublishedLiquor(out, kind, error.status);
    }
    throw new Error(`${kind}: catalog build failed`, { cause: error });
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
