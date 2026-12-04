const parameters = [
  {
    name: "limit", in: "query",
    description: "1回に取得する最大件数。応答が1 MiBに収まる範囲で返します。",
    schema: { type: "integer", minimum: 1, maximum: 500, default: 100 },
  },
  {
    name: "offset", in: "query",
    description: "0始まりの開始位置。続きは X-Next-Offset を指定してください。",
    schema: { type: "integer", minimum: 0, default: 0 },
  },
];

export function withPagination(paths: object) {
  return Object.fromEntries(Object.entries(paths).map(([path, { get }]) => [path, {
    get: {
      ...get,
      description: [get.description,
        "データ応答は非圧縮で最大1 MiBです。索引内の配列の範囲は文書順にページ分割されます。"
        + "続きがある場合、X-Next-Offset が返ります。"].filter(Boolean).join("\n\n"),
      parameters: [...(get.parameters ?? []), ...parameters],
      responses: {
        ...get.responses,
        "200": {
          ...get.responses["200"],
          headers: {
            "X-Total-Count": { schema: { type: "integer" }, description: "取得対象の総件数" },
            "X-Returned-Count": { schema: { type: "integer" }, description: "応答に含まれる件数" },
            "X-Next-Offset": { schema: { type: "integer" }, description: "続きがある場合の次の開始位置" },
          },
        },
        "400": { description: "不正な limit または offset" },
        "422": { description: "単一項目が1 MiBを超えます" },
      },
    },
  }]));
}
