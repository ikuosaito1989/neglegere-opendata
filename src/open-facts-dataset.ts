export const openFactsDataset = {
  slug: "open-facts-jan",
  title: "Open Facts 日本JAN商品情報 API",
  description: "食品・化粧品・一般商品・ペットフードの日本GS1コード（JAN）と、日本が販売国として登録されている海外コード等の商品情報をまとめて取得できます。",
  binding: "OPEN_FACTS",
  source: {
    name: "Open Facts 日本JAN商品情報",
    publisher: "Open Facts",
    url: "https://openfoodfacts.github.io/documentation/docs/Product-Opener/api/tutorials/scanning-cosmetics-pet-food-and-other-products/",
    terms: "https://openfoodfacts.github.io/documentation/docs/Product-Opener/api/tutorials/license-be-on-the-legal-side/",
    license: "ODbL 1.0",
    notice: "出典：Open Food Facts・Open Beauty Facts・Open Products Facts・Open Pet Food Facts。45/49で始まる有効な8桁・13桁のJANに加え、販売国タグにen:japanがある有効な8桁・12桁・13桁・14桁のGS1コードを抽出し、各原本の全列・値・順序を保持しています。タグは原本の登録情報であり、実際の販売や輸入品・原産国を保証するものではありません。派生データベースもODbL 1.0で公開し、メタデータから全件JSONと各原本の入手先を取得できます。",
  },
} as const;
