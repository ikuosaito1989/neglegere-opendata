import { apiPath } from "./api-routes.ts";

const parameters = [
  {
    name: "limit", in: "query",
    description: "1回に取得する最大件数。",
    schema: { type: "integer", minimum: 1, maximum: 500, default: 100 },
  },
  {
    name: "offset", in: "query",
    description: "取得を始める位置（0から数えます）。",
    schema: { type: "integer", minimum: 0, default: 0 },
  },
];

export function withPagination(paths: object) {
  return Object.fromEntries(Object.entries(paths).map(([path, { get }]) => [apiPath(path), {
    get: {
      ...get,
      parameters: [...(get.parameters ?? []), ...parameters],
      responses: {
        ...get.responses,
        "200": {
          ...get.responses["200"],
          headers: {
            "X-Total-Count": { schema: { type: "integer" }, description: "取得対象の総件数" },
            "X-Returned-Count": { schema: { type: "integer" }, description: "応答に含まれる件数" },
            "X-Next-Offset": { schema: { type: "integer" }, description: "次のリクエストに渡す offset の値" },
          },
        },
        "400": { description: "不正な limit または offset" },
        "422": { description: "単一項目が1 MiBを超えます" },
      },
    },
  }]));
}
