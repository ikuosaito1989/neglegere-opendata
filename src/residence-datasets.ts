import { registrySource } from "./municipal-data.ts";

const datasets = [
  {
    kind: "rsdtdsp_rsdt",
    slug: "residences",
    title: "住居表示-住居マスター API",
    sourceName: "住居表示-住居マスター",
    description: "デジタル庁の住居表示データを取得できます。街区マスターとは lg_code・machiaza_id・blk_id で照合できます。",
    host: "https://neglegere-opendata-residences.ikuosaito1989.workers.dev",
  },
  {
    kind: "rsdtdsp_rsdt_pos",
    slug: "residences-position",
    title: "住居表示-住居マスター位置参照拡張 API",
    sourceName: "住居表示-住居マスター位置参照拡張",
    description: "デジタル庁の住居の位置参照データを取得できます。lg_code・machiaza_id・blk_id・rsdt_id・rsdt2_id で住居マスターと照合できます。",
    host: "https://neglegere-opendata-residences-position.ikuosaito1989.workers.dev",
  },
  {
    kind: "parcel",
    slug: "parcels",
    title: "地番マスター API",
    sourceName: "地番マスター",
    description: "デジタル庁の地番マスターを取得できます。lg_code・machiaza_id・prc_id で関連データと照合できます。",
    host: "https://neglegere-opendata-parcels.ikuosaito1989.workers.dev",
  },
  {
    kind: "parcel_pos",
    slug: "parcels-position",
    title: "地番マスター位置参照拡張 API",
    sourceName: "地番マスター位置参照拡張",
    description: "デジタル庁の地番マスター位置参照拡張を取得できます。lg_code・machiaza_id・prc_id で関連データと照合できます。",
    host: "https://neglegere-opendata-parcels-position.ikuosaito1989.workers.dev",
  },
] as const;

export const residenceDatasets = datasets.map(dataset => ({ ...dataset, source: registrySource(dataset.sourceName) }));
