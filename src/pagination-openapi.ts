import { describeParameterSources } from "./parameter-sources.ts";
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

export function orderOperations<T>(paths: Record<string, T>, listPath: string, compact = false) {
  const base = listPath === "/v1/source/cities" ? "/v1/cities" : listPath;
  const scopedFull = base + "/{lg_code}";
  const hasRowLookup = Object.keys(paths).some(path => apiPath(path) === base + "/related/{lg_code}");
  const rank = (path: string) => {
    const route = apiPath(path);
    if ((!compact && route === listPath) || (hasRowLookup && route === scopedFull) ||
        (base === "/v1/cities" && route === "/v1/prefectures/{lg_code}/cities")) return 0;
    const relative = route.slice(base.length + 1);
    if (route.startsWith(base + "/") && (
      /^\{[^/]+\}$/.test(relative) ||
      /^lookup(?:\/\{[^/]+\})?$/.test(relative) ||
      relative === "related/{lg_code}"
    )) return 1;
    return 2;
  };
  return Object.fromEntries(Object.entries(paths).sort(([a], [b]) => rank(a) - rank(b)));
}

export function withPagination(paths: object) {
  return Object.fromEntries(Object.entries(paths).map(([path, { get }]) => [apiPath(path), {
    get: {
      ...get,
      parameters: [...describeParameterSources(apiPath(path), get.parameters ?? []), ...parameters],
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
