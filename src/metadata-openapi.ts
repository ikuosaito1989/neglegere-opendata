export function metadataOperation() {
  return { get: {
    summary: "出典・更新情報・全件 JSON の取得先を取得",
    responses: {
      "200": {
        description: "データセットのメタデータ",
        content: { "application/json": { schema: {
          type: "object",
          required: ["jsonFiles"],
          properties: {
            publisher: { type: "string" },
            sourceUrl: { type: "string" },
            terms: { type: "string" },
            rowCount: { type: "integer" },
            lastModified: { type: "string", nullable: true },
            jsonFiles: {
              type: "array",
              description: "原本順の全件 JSON ダウンロード一覧。",
              items: {
                type: "object",
                required: ["url", "offset", "rowCount"],
                properties: {
                  url: { type: "string" },
                  offset: { type: "integer", minimum: 0 },
                  rowCount: { type: "integer", minimum: 0 },
                },
              },
            },
          },
        } } },
      },
    },
  } };
}
