import { childcareCatalog, downloadChildcare } from "./childcare-source.ts";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { parse } from "csv-parse";
import { accidentKey, businessPageRows, catalogBucket, childcarePageRows } from "./business-lookup.ts";
import { json } from "./municipal-data.ts";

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

const radiationSource = {
  url: "https://www.env.go.jp/air/rmcm/result/moe_water_ex-results.html",
  publisher: "環境省",
  terms: "https://www.env.go.jp/kanbo/koho/opendata.html",
  key: "No",
  preambleRows: 0,
  example: "1",
  notice: "最新の確定値CSVを収録しています。Noはこのデータセットの収録年度内の番号です。検出下限値未満などの表記、単位、備考は原本どおりです。",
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
  notice: "財務省の公開CSVを neglegere がJSONに変換しています。見出し、注記、空欄を含め、各行を元の順序のセル配列で返します。",
};

const customsTradeSeries = {
  url: "https://www.customs.go.jp/toukei/suii/html/time.htm",
  publisher: "財務省税関",
  terms: "https://www.customs.go.jp/kyotsu/rules.htm",
  key: "",
  preambleRows: 0,
  notice: "財務省税関の公開CSVを neglegere がJSONに変換しています。見出し、注記、空欄を含む原本のセル配列を返します。",
};

const catalogs = {
  "surface-water-radiation": {
    ...radiationSource,
    name: "公共用水域・周辺土壌の放射性物質モニタリング確定値",
    description: "河川、湖沼、沿岸域の水質や周辺土壌などの測定確定値を、原本のNoで取得できます。",
    radiationColumn: "公共用水域",
  },
  "groundwater-radiation": {
    ...radiationSource,
    name: "地下水の放射性物質モニタリング確定値",
    description: "地下水の放射性物質モニタリング確定値を、原本のNoで取得できます。",
    radiationColumn: "地下水",
  },
  "occupation-classification": {
    ...estatClassification,
    url: "https://www.e-stat.go.jp/classifications/terms/20",
    name: "日本標準職業分類",
    estatCategory: "20",
    estatInfo3: "",
    description: "日本標準職業分類の項目名・説明・事例・不適合事例を分類コードで取得できます。",
    example: "011",
  },
  "product-classification": {
    ...estatClassification,
    url: "https://www.e-stat.go.jp/classifications/terms/30",
    name: "日本標準商品分類",
    estatCategory: "30",
    estatInfo3: "1",
    description: "原本の分類コードで、日本標準商品分類の項目名と本籍を取得できます。",
    notice: "e-Statの公開CSVを neglegere がJSONに変換して提供しています。",
    example: "011",
  },
  "household-income-expenditure-classification": {
    ...estatClassification,
    url: "https://www.e-stat.go.jp/classifications/terms/70",
    name: "家計調査収支項目分類",
    estatCategory: "70",
    estatInfo3: "",
    description: "原本の分類コードで、家計調査収支項目分類の項目名と符号を取得できます。",
    notice: "e-Statの公開CSVを neglegere がJSONに変換して提供しています。",
    example: "-",
  },
  "economic-census-classification": {
    ...estatClassification,
    url: "https://www.e-stat.go.jp/classifications/terms/80",
    name: "経済センサス産業分類",
    estatCategory: "80",
    estatInfo3: "",
    description: "平成26年経済センサス－基礎調査の分類項目と説明を、原本の分類コードで取得できます。",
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
    description: "内閣府が公開する国民の祝日・休日を、原本の日付で取得できます。",
    notice: "内閣府の公開CSVを neglegere がJSONに変換して提供しています。",
    example: "1955/1/1",
  },
  "weather-maximum-temperature": {
    ...jmaObservation,
    name: "全国の最高気温（気象庁）",
    description: "気象庁が発表した全国の最高気温と観測時刻を、原本の観測所番号で取得できます。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/tem_rct/alltable/mxtemsadext00_rct.csv",
  },
  "weather-maximum-wind": {
    ...jmaObservation,
    name: "全国の最大風速（気象庁）",
    description: "気象庁が発表した全国の最大風速と風向を、原本の観測所番号で取得できます。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/wind_rct/alltable/mxwsp00_rct.csv",
  },
  "weather-minimum-temperature": {
    ...jmaObservation,
    name: "全国の最低気温（気象庁）",
    description: "気象庁が発表した全国の最低気温と観測時刻を、原本の観測所番号で取得できます。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/tem_rct/alltable/mntemsadext00_rct.csv",
  },
  "weather-maximum-wind-gust": {
    ...jmaObservation,
    name: "全国の最大瞬間風速（気象庁）",
    description: "気象庁が発表した全国の最大瞬間風速と風向を、原本の観測所番号で取得できます。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/wind_rct/alltable/gust00_rct.csv",
  },
  "weather-precipitation": {
    ...jmaObservation,
    name: "全国の降水量（気象庁）",
    description: "1時間から72時間までの降水量と品質情報を、原本の観測所番号で取得できます。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/pre_rct/alltable/preall00_rct.csv",
  },
  "weather-snow-depth": {
    ...jmaObservation,
    name: "全国の積雪の深さ（気象庁）",
    description: "積雪の深さと平年比を、原本の観測所番号で取得できます。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/snc_rct/alltable/snc00_rct.csv",
    example: "11016",
  },
  "weather-maximum-snow-depth": {
    ...jmaObservation,
    name: "全国の最深積雪（気象庁）",
    description: "観測日中の積雪の深さの最大値と観測時刻を、原本の観測所番号で取得できます。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/snc_rct/alltable/mxsnc00_rct.csv",
    example: "11016",
  },
  "weather-24-hour-snowfall": {
    ...jmaObservation,
    name: "全国の24時間降雪量（気象庁）",
    description: "24時間降雪量と品質情報を、原本の観測所番号で取得できます。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/snc_rct/alltable/snd24h00_rct.csv",
    example: "11016",
  },
  "weather-6-hour-snowfall": {
    ...jmaObservation,
    name: "全国の6時間降雪量（気象庁）",
    description: "6時間降雪量と品質情報を、原本の観測所番号で取得できます。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/snc_rct/alltable/snd6h00_rct.csv",
    example: "11016",
  },
  "weather-48-hour-snowfall": {
    ...jmaObservation,
    name: "全国の48時間降雪量（気象庁）",
    description: "48時間降雪量と品質情報を、原本の観測所番号で取得できます。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/snc_rct/alltable/snd48h00_rct.csv",
    example: "11016",
  },
  "weather-12-hour-snowfall": {
    ...jmaObservation,
    name: "全国の12時間降雪量（気象庁）",
    description: "12時間降雪量と品質情報を、原本の観測所番号で取得できます。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/snc_rct/alltable/snd12h00_rct.csv",
    example: "11016",
  },
  "weather-72-hour-snowfall": {
    ...jmaObservation,
    name: "全国の72時間降雪量（気象庁）",
    description: "72時間降雪量と品質情報を、原本の観測所番号で取得できます。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/snc_rct/alltable/snd72h00_rct.csv",
    example: "11016",
  },
  "weather-3-hour-snowfall": {
    ...jmaObservation,
    name: "全国の3時間降雪量（気象庁）",
    description: "3時間降雪量と品質情報を、原本の観測所番号で取得できます。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/snc_rct/alltable/snd3h00_rct.csv",
    example: "11016",
  },
  "weather-daily-precipitation": {
    ...jmaObservation,
    name: "全国の日降水量（気象庁）",
    description: "観測日の日降水量、品質情報、月平年値を、原本の観測所番号で取得できます。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/pre_rct/alltable/predaily00_rct.csv",
  },
  "weather-1-hour-precipitation": {
    ...jmaObservation,
    name: "全国の1時間降水量（気象庁）",
    description: "1時間降水量、観測日の日最大値、観測史上1位の記録を、原本の観測所番号で取得できます。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/pre_rct/alltable/pre1h00_rct.csv",
  },
  "weather-24-hour-precipitation": {
    ...jmaObservation,
    name: "全国の24時間降水量（気象庁）",
    description: "24時間降水量、観測日の日最大値、観測史上1位の記録を、原本の観測所番号で取得できます。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/pre_rct/alltable/pre24h00_rct.csv",
  },
  "weather-3-hour-precipitation": {
    ...jmaObservation,
    name: "全国の3時間降水量（気象庁）",
    description: "3時間降水量、観測日の日最大値、観測史上1位の記録を、原本の観測所番号で取得できます。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/pre_rct/alltable/pre3h00_rct.csv",
  },
  "weather-6-hour-precipitation": {
    ...jmaObservation,
    name: "全国の6時間降水量（気象庁）",
    description: "6時間降水量、観測日の日最大値、観測史上1位の記録を、原本の観測所番号で取得できます。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/pre_rct/alltable/pre6h00_rct.csv",
  },
  "weather-12-hour-precipitation": {
    ...jmaObservation,
    name: "全国の12時間降水量（気象庁）",
    description: "12時間降水量、観測日の日最大値、観測史上1位の記録を、原本の観測所番号で取得できます。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/pre_rct/alltable/pre12h00_rct.csv",
  },
  "weather-48-hour-precipitation": {
    ...jmaObservation,
    name: "全国の48時間降水量（気象庁）",
    description: "48時間降水量、観測日の日最大値、観測史上1位の記録を、原本の観測所番号で取得できます。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/pre_rct/alltable/pre48h00_rct.csv",
  },
  "weather-72-hour-precipitation": {
    ...jmaObservation,
    name: "全国の72時間降水量（気象庁）",
    description: "72時間降水量、観測日の日最大値、観測史上1位の記録を、原本の観測所番号で取得できます。",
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
    description: "全国・都道府県別の新規陽性者数を、原本のDateで取得できます。",
    publishedCsv: "https://covid19.mhlw.go.jp/public/opendata/newly_confirmed_cases_daily.csv",
    example: "2020/1/16",
  },
  "covid-19-cumulative-deaths": {
    ...covidHistory,
    name: "新型コロナウイルス感染症の死亡者数（累積）",
    description: "全国・都道府県別の累積死亡者数を、原本のDateで取得できます。",
    publishedCsv: "https://covid19.mhlw.go.jp/public/opendata/deaths_cumulative_daily.csv",
    example: "2020/5/9",
  },
  "covid-19-inpatient-care": {
    ...covidHistory,
    name: "新型コロナウイルス感染症の入院治療等を要する者等の推移",
    description: "全国・都道府県別の入院治療等を要する者、退院等、確認中の人数を、原本のDateで取得できます。",
    publishedCsv: "https://covid19.mhlw.go.jp/public/opendata/requiring_inpatient_care_etc_daily.csv",
    example: "2020/5/9",
  },
  "covid-19-severe-cases": {
    ...covidHistory,
    name: "新型コロナウイルス感染症の重症者数の推移",
    description: "全国・都道府県別の重症者数を、原本のDateで取得できます。",
    publishedCsv: "https://covid19.mhlw.go.jp/public/opendata/severe_cases_daily.csv",
    example: "2020/5/9",
  },
  "covid-19-pcr-tested-persons": {
    ...covidHistory,
    name: "新型コロナウイルス感染症のPCR検査実施人数",
    key: "日付",
    description: "全国の日別PCR検査実施人数を、原本の日付で取得できます。",
    publishedCsv: "https://www.mhlw.go.jp/content/001060467.csv",
    example: "2020/2/5",
  },
  "covid-19-pcr-test-counts": {
    ...covidHistory,
    name: "新型コロナウイルス感染症のPCR検査実施件数",
    key: "日付",
    description: "全国の日別PCR検査実施件数を、検査機関の区分別に原本の日付で取得できます。",
    publishedCsv: "https://www.mhlw.go.jp/content/pcr_case_daily.csv",
    example: "2020/2/18",
  },
  "employment-adjustment-subsidy": {
    ...covidHistory,
    name: "雇用調整助成金",
    key: "日付",
    description: "週別の支給申請件数、支給決定件数、支給決定額とそれぞれの累計を、原本の日付で取得できます。",
    notice: "厚生労働省が新型コロナウイルス感染症のオープンデータとして公表したCSVを neglegere がJSONに変換しています。同じ期間表記が複数行にある場合は、原本の順序で返します。",
    publishedCsv: "https://www.mhlw.go.jp/content/employment_subsidy_week.csv",
    example: "4/18~4/24",
  },
  "emergency-small-loans": {
    ...covidHistory,
    name: "緊急小口資金等の特例貸付",
    key: "日付",
    description: "貸付申請件数、貸付決定件数、貸付決定額とそれぞれの累計を、原本の日付で取得できます。",
    notice: "厚生労働省の公開CSVを neglegere がJSONに変換しています。日付欄の「9/18~9/124」も原本どおりです。",
    publishedCsv: "https://www.mhlw.go.jp/content/life_welfare_small_fund.csv",
    example: "3/25~9/17",
  },
  "monthly-balance-of-payments": {
    ...balanceOfPayments,
    name: "国際収支総括表（月次）",
    description: "1996年以降の日本の月次国際収支総括表です。取得索引を順にたどると原本の全行を取得できます。",
    tableCsv: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bp_trend/bpnet/sbp/s-1/6s-1-4.csv",
  },
  "monthly-balance-of-services": {
    ...balanceOfPayments,
    name: "サービス収支（月次）",
    description: "1996年以降の日本の月次サービス収支です。取得索引を順にたどると原本の全行を取得できます。",
    tableCsv: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bp_trend/bpnet/sbp/s-2/6s-2-4.csv",
  },
  "monthly-primary-income-balance": {
    ...balanceOfPayments,
    name: "第一次所得収支（月次）",
    description: "1996年以降の日本の月次第一次所得収支です。取得索引を順にたどると原本の全行を取得できます。",
    tableCsv: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bp_trend/bpnet/sbp/s-3/6s-3-4.csv",
  },
  "monthly-financial-account": {
    ...balanceOfPayments,
    name: "金融収支（月次）",
    description: "1996年以降の日本の月次金融収支です。取得索引を順にたどると原本の全行を取得できます。",
    tableCsv: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bp_trend/bpnet/sbp/s-4/6s-4-4.csv",
  },
  "quarterly-balance-of-payments": {
    ...balanceOfPayments,
    name: "国際収支総括表（四半期）",
    description: "1996年第1四半期以降の日本の四半期国際収支総括表です。取得索引を順にたどると原本の全行を取得できます。",
    tableCsv: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bp_trend/bpnet/sbp/s-1/6s-1-3.csv",
  },
  "quarterly-balance-of-services": {
    ...balanceOfPayments,
    name: "サービス収支（四半期）",
    description: "1996年第1四半期以降の日本の四半期サービス収支です。取得索引を順にたどると原本の全行を取得できます。",
    tableCsv: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bp_trend/bpnet/sbp/s-2/6s-2-3.csv",
  },
  "quarterly-primary-income-balance": {
    ...balanceOfPayments,
    name: "第一次所得収支（四半期）",
    description: "1996年第1四半期以降の日本の四半期第一次所得収支です。取得索引を順にたどると原本の全行を取得できます。",
    tableCsv: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bp_trend/bpnet/sbp/s-3/6s-3-3.csv",
  },
  "quarterly-financial-account": {
    ...balanceOfPayments,
    name: "金融収支（四半期）",
    description: "1996年第1四半期以降の日本の四半期金融収支です。取得索引を順にたどると原本の全行を取得できます。",
    tableCsv: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bp_trend/bpnet/sbp/s-4/6s-4-3.csv",
  },
  "annual-balance-of-payments": {
    ...balanceOfPayments,
    name: "国際収支総括表（暦年・半期）",
    description: "1996年以降の日本の暦年・半期別国際収支総括表です。取得索引を順にたどると原本の全行を取得できます。",
    tableCsv: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bp_trend/bpnet/sbp/s-1/6s-1-1.csv",
  },
  "annual-balance-of-services": {
    ...balanceOfPayments,
    name: "サービス収支（暦年・半期）",
    description: "1996年以降の日本の暦年・半期別サービス収支です。取得索引を順にたどると原本の全行を取得できます。",
    tableCsv: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bp_trend/bpnet/sbp/s-2/6s-2-1.csv",
  },
  "annual-primary-income-balance": {
    ...balanceOfPayments,
    name: "第一次所得収支（暦年・半期）",
    description: "1996年以降の日本の暦年・半期別第一次所得収支です。取得索引を順にたどると原本の全行を取得できます。",
    tableCsv: "https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bp_trend/bpnet/sbp/s-3/6s-3-1.csv",
  },
  "annual-financial-account": {
    ...balanceOfPayments,
    name: "金融収支（暦年・半期）",
    description: "1996年以降の日本の暦年・半期別金融収支です。取得索引を順にたどると原本の全行を取得できます。",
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
    description: "1991〜2020年の平均を基準とした日本の年平均気温偏差を原本の年で取得できます。",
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
    description: "1991〜2020年の平均を基準とした世界の年平均気温偏差を原本の年で取得できます。",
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
    description: "1991〜2020年の平均を基準とした日本の月平均気温偏差を原本の年で取得できます。",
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
    description: "1991〜2020年の平均を基準とした世界の月平均気温偏差を原本の年で取得できます。",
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
    description: "気象庁が公表する日本の季節平均気温偏差を原本の年で取得できます。",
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
    description: "気象庁が公表する世界の季節平均気温偏差を原本の年で取得できます。",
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
    description: "気象庁が公表する日本の年平均降水量偏差を原本の年で取得できます。",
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
    description: "気象庁が公表する世界の年平均降水量偏差を原本の年で取得できます。",
    notice: "気象庁の公開CSVを neglegere がJSONに変換しています。",
    observationCsv: "https://www.data.jma.go.jp/cpdinfo/temp/list/csv/an_wld_r.csv",
  },
  "weather-period-average-temperature": {
    ...jmaObservation,
    url: "https://www.data.jma.go.jp/stats/data/mdrr/tenkou/alltable/tem00.html",
    name: "期間平均気温（気象庁）",
    description: "全国の期間平均気温と品質情報を、原本の観測所番号で取得できます。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/tenkou/alltable/tem00.csv",
  },
  "weather-period-total-precipitation": {
    ...jmaObservation,
    url: "https://www.data.jma.go.jp/stats/data/mdrr/tenkou/alltable/pre00.html",
    name: "期間合計降水量（気象庁）",
    description: "全国の期間合計降水量と品質情報を、原本の観測所番号で取得できます。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/tenkou/alltable/pre00.csv",
  },
  "weather-period-total-sunshine": {
    ...jmaObservation,
    url: "https://www.data.jma.go.jp/stats/data/mdrr/tenkou/alltable/sun00.html",
    name: "期間合計日照時間（気象庁）",
    description: "全国の期間合計日照時間と品質情報を、原本の観測所番号で取得できます。",
    observationCsv: "https://www.data.jma.go.jp/stats/data/mdrr/tenkou/alltable/sun00.csv",
  },
  "weather-period-total-snowfall": {
    ...jmaObservation,
    url: "https://www.data.jma.go.jp/stats/data/mdrr/tenkou/alltable/snc00.html",
    name: "期間合計降雪量（気象庁）",
    description: "全国の期間合計降雪量と品質情報を、原本の観測所番号で取得できます。",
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
    notice: "財務省税関の公開CSVを neglegere がJSONに変換しています。見出し、注記、空欄を含む原本のセル配列を返します。",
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
    notice: "財務省税関の公開CSVを neglegere がJSONに変換しています。見出し、注記、空欄を含む原本のセル配列を返します。",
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
    notice: "財務省税関の公開CSVを neglegere がJSONに変換しています。見出し、注記、空欄を含む原本のセル配列を返します。",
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
    notice: "財務省税関の公開CSVを neglegere がJSONに変換しています。見出し、注記、空欄を含む原本のセル配列を返します。",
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
    notice: "財務省税関の公開CSVを neglegere がJSONに変換しています。見出し、注記、空欄を含む原本のセル配列を返します。",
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
    notice: "財務省税関の公開CSVを neglegere がJSONに変換しています。見出し、注記、空欄を含む原本のセル配列を返します。",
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
  "traffic-accidents": {
    url: "https://www.npa.go.jp/publications/statistics/koutsuu/opendata/index_opendata.html",
    name: "交通事故統計",
    publisher: "警察庁",
    terms: "https://www.npa.go.jp/rules/index.html",
    key: "本票番号",
    preambleRows: 0,
    description: "警察庁が公開する最新年の本票・補充票・高速票を取得できます。",
    example: "0001",
    notice: "警察庁の公開年版を収録しています。各列のコードの意味は、公式配布元の各種コード表を参照してください。",
  },
  "emergency-evacuation-sites": {
    ...evacuationSource,
    name: "指定緊急避難場所",
    description: "災害の危険から命を守るための避難場所を、共通IDや災害種別で探せます。",
    example: "E0110000001202",
    filename: "mergeFromCity_2.csv",
  },
  "designated-shelters": {
    ...evacuationSource,
    name: "指定避難所",
    description: "被災者が一定期間滞在する指定避難所を、共通IDで取得できます。",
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
    description: "全国の教育・保育施設を事業所番号、市区町村、施設類型から探せます。",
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
    description: "自治体のオープンデータ掲載先や取組情報を団体コードで取得できます。",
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
    description: "住民が集まる介護予防・交流の場を市区町村コードで取得できます。",
    example: "012033",
  },
  medical: {
    name: "医療機関・薬局情報",
    url: "https://www.mhlw.go.jp/stf/seisakunitsuite/bunya/kenkou_iryou/iryou/newpage_43373.html",
    publisher: "厚生労働省",
    terms: "https://www.digital.go.jp/resources/open_data/public_data_license_v1.0",
    key: "ID",
    preambleRows: 0,
    description: "病院、診療所、歯科診療所、助産所、薬局の情報を施設IDで取得できます。",
    example: "0111010000010",
  },
  schools: {
    name: "学校コード",
    url: "https://www.mext.go.jp/b_menu/toukei/mext_01087.html",
    publisher: "文部科学省",
    terms: "https://www.mext.go.jp/b_menu/1351168.htm",
    key: "学校コード",
    preambleRows: 1,
    description: "全国の学校を学校コードで取得できます。",
    example: "A101110000012",
  },
  fertilizers: {
    name: "肥料登録銘柄",
    url: "https://fertilizer-search.maff.go.jp/FertilizerRegistrationSearch",
    publisher: "農林水産省",
    terms: "https://www.maff.go.jp/j/use/link.html",
    key: "登録番号",
    preambleRows: 0,
    description: "肥料の登録情報を登録番号で取得できます。",
    example: "生第158号",
  },
};

async function checkedFetch(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`Official download returned ${response.status}: ${url}`);
  return response;
}

type Input = { url: string; filename: string; path: string; lastModified: string | null };

async function downloadCsv(url: string, work: string, i: number): Promise<Input> {
  const response = await checkedFetch(url);
  if (!response.body) throw new Error(`Empty download: ${url}`);
  const path = join(work, `source-${i}.csv`);
  await pipeline(Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]), createWriteStream(path));
  const filename = new URL(url).pathname.split("/").at(-1)!;
  return { url, filename, path, lastModified: response.headers.get("last-modified") };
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

export async function buildCatalogData(out: string, kind: keyof typeof catalogs) {
  const catalog = catalogs[kind];
  const html = "filename" in catalog || "observationCsv" in catalog || "publishedCsv" in catalog || "tableCsv" in catalog || kind === "childcare-facilities" ? "" : await (await checkedFetch(catalog.url)).text();
  const work = await mkdtemp(join(tmpdir(), "open-data-catalog-"));
  try {
    let inputs: Input[];
    let releaseYear: string | undefined;
    const positional = kind === "childcare-facilities";
    const traffic = kind === "traffic-accidents";
    const radiation = "radiationColumn" in catalog;
    if (positional) {
      inputs = await downloadChildcare(work);
    } else if (radiation) {
      const tables = Array.from(html.matchAll(/<table\b[^>]*>[\s\S]*?<\/table>/gi), match => match[0]);
      const table = tables.find(table => table.includes("確定値") && table.includes("公共用水域") && table.includes("地下水") && /\.csv"/i.test(table));
      if (!table) throw new Error("Could not locate the official radiation monitoring table");
      const rows = Array.from(table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi), match =>
        Array.from(match[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi), cell => cell[1]));
      const headers = rows[0].map(cell => cell.replace(/<[^>]+>/g, "").trim());
      const column = headers.indexOf(catalog.radiationColumn);
      if (column < 0) throw new Error("Missing radiation monitoring data column");
      const releases = rows.slice(1).flatMap(row => {
        const label = row[0]?.replace(/<[^>]+>/g, "").trim().normalize("NFKC");
        const era = label?.match(/^(令和|平成)(元|\d+)年度$/);
        const link = row[column]?.match(/href="(\/content\/[^"<>]+\.csv)"/i)?.[1];
        if (!era || !link) return [];
        const year = (era[1] === "令和" ? 2018 : 1988) + (era[2] === "元" ? 1 : Number(era[2]));
        return [{ year, link }];
      });
      const release = releases.sort((a, b) => b.year - a.year)[0];
      if (!release) throw new Error("No official final radiation monitoring CSV is available");
      releaseYear = String(release.year);
      inputs = [await downloadCsv(new URL(release.link, catalog.url).href, work, 0)];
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
    } else if (kind === "traffic-accidents") {
      const years = Array.from(html.matchAll(/href="(?:[^"<>]*\/)?(\d{4})\/opendata_\1\.html"/g), link => link[1]);
      const year = years.sort().at(-1);
      if (!year) throw new Error("Could not identify the latest traffic accident release");
      releaseYear = year;
      const yearUrl = new URL(`${year}/opendata_${year}.html`, catalog.url);
      const listing = await (await checkedFetch(yearUrl.href)).text();
      const links = new Set(Array.from(listing.matchAll(/href="([^"<>]+\/(honhyo|hojuhyo|kosokuhyo)_\d{4}\.csv)"/g), link => link[1]));
      const inputsByTable = ["honhyo", "hojuhyo", "kosokuhyo"].map(table =>
        [...links].find(link => link.endsWith(`/${table}_${year}.csv`)));
      inputs = [];
      for (const [i, link] of inputsByTable.entries()) {
        if (!link) throw new Error(`Missing official traffic accident file for ${year}`);
        inputs.push(await downloadCsv(new URL(link, yearUrl).href, work, i));
      }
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
        await writeFile(path, Buffer.from(await response.arrayBuffer()));
        return {
          url, filename, path,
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
    const table = "tableCsv" in catalog;
    const pageSize = positional ? childcarePageRows : businessPageRows;
    const parts: { path: string; start: number; count: number }[] = [];
    const files: { filename: string; url: string; preamble: string[][]; columns: string[]; start: number; count: number }[] = [];
    const hazards = kind === "emergency-evacuation-sites"
      ? hazardColumns.map(column => ({ column, parts: [] as typeof parts, rowCount: 0 }))
      : [];
    const snapshots: string[] = [];
    const buckets = new Map<number, Map<string, number[]>>();
    type Row = string[] | Record<string, string> | { file: number; values: string[] };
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
    for (const { url, filename, path } of inputs) {
      const hash = createHash("sha256");
      const input = Readable.from(decode(path, table || positional || traffic || radiation || kind === "national-holidays" || kind === "government-bond-interest-rates" || "observationCsv" in catalog ? "shift_jis" : "utf-8", hash));
      const parser = parse({ skip_empty_lines: !table, relax_column_count: table || catalog.preambleRows > 0 });
      input.on("error", error => parser.destroy(error));
      const records = input.pipe(parser) as AsyncIterable<string[]>;
      const preamble: string[][] = [];
      let columns: string[] | undefined = table ? [] : undefined;
      let key = -1;
      let classificationColumns: number[] = [];
      let accidentFields: number[] = [];
      let accidentType = -1;
      const start = rowCount;
      for await (const record of records) {
        if (preamble.length < catalog.preambleRows) {
          preamble.push(record);
          continue;
        }
        if (!columns) {
          columns = record;
          key = columns.indexOf(catalog.key);
          if (key < 0 || (!positional && (new Set(columns).size !== columns.length || columns.some(column => !column)))) {
            throw new Error(`Unexpected CSV header: ${filename}`);
          }
          if (traffic) {
            accidentFields = accidentKey.map(name => record.indexOf(name));
            if (accidentFields.includes(-1)) throw new Error(`Missing accident identifier fields: ${filename}`);
            accidentType = record.indexOf("事故類型");
          }
          if (positional) {
            classificationColumns = ["施設の所在地 都道府県", "施設の所在地 市区町村", "施設類型"].map(column => columns!.indexOf(column));
            if (classificationColumns.includes(-1)) throw new Error(`Missing childcare classification columns: ${filename}`);
          }
          continue;
        }
        if (!table && record.length !== columns.length) throw new Error(`Unexpected CSV row width: ${filename}`);
        if (radiation && record[columns.indexOf("年度")] !== releaseYear) {
          throw new Error(`Radiation monitoring CSV year differs from the official listing: ${filename}`);
        }
        const row = table ? record : positional ? { file: files.length + 1, values: record }
          : Object.fromEntries(columns.map((column, i) => [column, record[i]]));
        if (positional) {
          const [prefecture, municipality, type] = classificationColumns.map(i => record[i]);
          indexClassification([prefecture, municipality], rows.length);
          indexClassification([type], rows.length);
        }
        if (Buffer.byteLength(JSON.stringify(row)) + 2 > 1024 * 1024) throw new Error("CSV row exceeds API response limit");
        const accident = accidentFields.map(i => record[i]);
        if (traffic) {
          indexClassification(["prefectures", accident[0]], rows.length);
          if (accidentType >= 0) indexClassification(["accident-types", record[accidentType]], rows.length);
        }
        const identifier = traffic ? JSON.stringify(accident) : record[key];
        if (identifier) {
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
      if (!columns || (!positional && rowCount === start)) throw new Error(`Empty CSV: ${filename}`);
      files.push({ filename, url, preamble, columns, start, count: rowCount - start });
      snapshots.push(path);
      hashes.push(hash.digest("hex"));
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
    if (positional || traffic) {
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
    await json(out, prefix + "/metadata.json", {
      files: descriptions, ...(positional ? { schemas } : {}),
      ...(releaseYear ? { year: releaseYear } : {}),
      ...("notice" in catalog ? { notice: catalog.notice } : {}),
    });
    const { stdout } = await execute("python3", [
      "src/verify-catalog.py", "verify", out, kind, catalog.key, String(catalog.preambleRows), String(pageSize), ...snapshots,
    ]);
    console.log(stdout.trim());
    const dates = inputs.map(input => input.lastModified).filter((date): date is string => date !== null);
    return {
      kind, key: catalog.key, columns: positional ? [] : files.map(file => file.columns),
      source: { ...catalog, lastModified: dates.sort().at(-1) ?? null },
      hash: createHash("sha256").update(JSON.stringify(hashes)).digest("hex"),
    };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
