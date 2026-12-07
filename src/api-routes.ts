export function assetPath(path: string) {
  return path.endsWith(".json") ? path : path + ".json";
}

export function isJsonUrl(path: string) {
  try {
    return /\.json(?:\/|$)/i.test(decodeURIComponent(path));
  } catch {
    return true;
  }
}

export function apiPath(path: string) {
  return path.replace(/\.json$/, "");
}

export function isCanonicalDataRequest(path: string) {
  return path.startsWith("/v1/") && !path.endsWith(".json") && !path.endsWith("/");
}

export function isInternalPageRoute(path: string) {
  return /^\/v1\/[^/]+\/(?:pages|\d{6})\/\d+$/.test(path)
    || /^\/v1\/town-postal-codes\/related\/post-code\/\d+$/.test(path);
}

export function canonicalResidenceSpec(spec: {
  paths?: Record<string, { get: {
    parameters?: { name?: string; in?: string; description?: string; schema?: { description?: string } }[];
    summary?: string;
    description?: string;
    responses: Record<string, { content?: Record<string, { schema?: object }> }>;
  } }>;
  externalDocs?: unknown;
}, slug: string) {
  const base = "/v1/" + slug;
  const paths = Object.fromEntries(Object.entries(spec.paths ?? {}).map(([path, operation]) => [apiPath(path), operation]));
  const legacyPage = paths[base + "/{lg_code}/{page}"];
  if (!legacyPage) return { ...spec, paths };
  const schema = legacyPage.get.responses["200"]?.content?.["application/json"]?.schema;
  for (const [route, summary] of [[base, "全国の行を取得"], [base + "/{lg_code}", "市区町村別の行を取得"]]) {
    const operation = paths[route]?.get;
    if (!operation) continue;
    operation.summary = summary;
    operation.description = "元CSVの列と値を保持した行を、原本の順序で返します。";
    const result = operation.responses["200"]?.content?.["application/json"];
    if (result && schema) result.schema = schema;
  }
  delete paths[base + "/{lg_code}/{page}"];
  return { ...spec, paths };
}
