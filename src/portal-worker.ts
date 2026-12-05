import { loadBusinessData } from "./business-lookup.ts";
import { isDataRequest, paginateData } from "./api-pagination.ts";

import { residenceDatasets } from "./residence-datasets.ts";

type Fetcher = { fetch(request: Request): Promise<Response> };
type Env = { ASSETS: Fetcher } & Record<(typeof residenceDatasets)[number]["binding"], Fetcher>;

async function datasetSpec(response: Response, sourceUrl: string) {
  if (!response.ok) return response;
  const spec = await response.json() as { externalDocs?: unknown };
  if (spec.externalDocs) return Response.json(spec, { headers: { "Access-Control-Allow-Origin": "*" } });
  return Response.json({
    ...spec,
    externalDocs: { description: "公式データ配布元", url: sourceUrl },
  }, { headers: { "Access-Control-Allow-Origin": "*" } });
}

export default {
  fetch(request: Request, env: Env) {
    const url = new URL(request.url);
    const spec = /^\/apis\/([^/]+)\/openapi\.json$/.exec(url.pathname);
    const data = /^\/v1\/([^/.]+)(?:\.json$|\/)/.exec(url.pathname);
    const dataset = residenceDatasets.find(candidate => candidate.slug === (spec?.[1] ?? data?.[1]));
    if (dataset) {
      const service = env[dataset.binding];
      if (url.pathname === `/v1/${dataset.slug}/metadata.json`) {
        url.pathname = "/v1/metadata.json";
        return service.fetch(new Request(url, request));
      }
      const result = service.fetch(request);
      return spec && request.method === "GET" ? result.then(response => datasetSpec(response, dataset.source.url)) : result;
    }
    if (url.pathname.startsWith("/internal/business/")) return new Response(null, { status: 404 });
    if (!isDataRequest(url.pathname) || !["GET", "HEAD"].includes(request.method)) {
      return env.ASSETS.fetch(request);
    }
    url.search = "";
    return paginateData(request, () => loadBusinessData(url.pathname, path => env.ASSETS.fetch(new Request(new URL(path, url)))));
  },
};
