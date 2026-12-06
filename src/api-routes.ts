export function assetPath(path: string) {
  return path.endsWith(".json") ? path : path + ".json";
}

export function apiPath(path: string) {
  return path.replace(/\.json$/, "");
}

export function isCanonicalDataRequest(path: string) {
  return path.startsWith("/v1/") && !path.endsWith(".json") && !path.endsWith("/");
}

export function indexIdentifiers(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(indexIdentifiers);
  if (value === null || typeof value !== "object") return value;
  const { path, ...fields } = value as Record<string, unknown>;
  if (typeof path === "string") {
    const page = /^\/v1\/[^/]+\/(pages|\d{6})\/(\d+)\.json$/.exec(path);
    if (page && typeof fields.start === "number" && typeof fields.count === "number") {
      return {
        ...(page[1] === "pages" ? {} : { lg_code: page[1] }),
        page: Number(page[2]),
        ...fields,
      };
    }
    const shard = /^\/v1\/[^/]+\/related\/post-code\/(\d+)\.json$/.exec(path);
    if (shard && typeof fields.first === "string" && typeof fields.last === "string") {
      return { ...fields, shard: Number(shard[1]) };
    }
  }
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, indexIdentifiers(entry)]));
}

export async function canonicalIndexResponse(request: Request, response: Response) {
  if (!response.ok || request.method !== "GET" || !isCanonicalDataRequest(new URL(request.url).pathname)) return response;
  const document: unknown = await response.json();
  const headers = new Headers(response.headers);
  headers.delete("Content-Length");
  headers.delete("Content-Encoding");
  headers.delete("ETag");
  return Response.json(Array.isArray(document) ? document : indexIdentifiers(document), { headers });
}

export const rangeFields = {
  page: { type: "integer", minimum: 1 },
  start: { type: "integer", minimum: 0 },
  count: { type: "integer", minimum: 1 },
};
export const municipalityRangeFields = {
  lg_code: { type: "string", pattern: "^[0-9]{6}$" },
  ...rangeFields,
};

export function indexDescription(pageRoute: string) {
  return `parts の順に ${pageRoute} に識別子を渡し、0始まりの start から count 件を取得すると、原本の行順になります。`;
}

export function canonicalResidenceSpec(spec: { paths?: Record<string, { get: {
  description?: string;
  responses: Record<string, { content?: Record<string, { schema?: object }> }>;
} }>; externalDocs?: unknown }, slug: string) {
  const base = "/v1/" + slug;
  const pageRoute = base + "/{lg_code}/{page}";
  const paths = Object.fromEntries(Object.entries(spec.paths ?? {}).map(([path, operation]) => {
    const route = apiPath(path);
    if (route === base || route === base + "/{lg_code}") {
      operation.get.description = indexDescription(pageRoute);
      const response = operation.get.responses["200"].content?.["application/json"];
      if (response) response.schema = {
        type: "object", required: ["rowCount", "parts"],
        properties: {
          rowCount: { type: "integer" },
          parts: { type: "array", items: {
            type: "object", required: Object.keys(municipalityRangeFields), properties: municipalityRangeFields,
          } },
        },
      };
    }
    return [route, operation];
  }));
  return { ...spec, paths };
}
