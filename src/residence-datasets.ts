export const residenceDatasets = [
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
] as const;
