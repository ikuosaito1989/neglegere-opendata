import { assetPath, canonicalIndexResponse, canonicalResidenceSpec } from "./api-routes.ts";
import { loadBusinessData } from "./business-lookup.ts";
import { isDataRequest, paginateData } from "./api-pagination.ts";

import { residenceDatasets } from "./residence-datasets.ts";

type Fetcher = { fetch(request: Request): Promise<Response> };
type Env = { ASSETS: Fetcher } & Record<(typeof residenceDatasets)[number]["binding"], Fetcher>;

async function datasetSpec(response: Response, sourceUrl: string, slug: string) {
  if (!response.ok) return response;
  const spec = canonicalResidenceSpec(await response.json(), slug);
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
    const data = /^\/v1\/([^/.]+)(?:\.json$|\/|$)/.exec(url.pathname);
    const dataset = residenceDatasets.find(candidate => candidate.slug === (spec?.[1] ?? data?.[1]));
    if (dataset) {
      const service = env[dataset.binding];
      if (assetPath(url.pathname) === `/v1/${dataset.slug}/metadata.json`) {
        url.pathname = "/v1/metadata.json";
        return service.fetch(new Request(url, request));
      }
      const pathname = url.pathname;
      url.pathname = assetPath(pathname);
      const result = service.fetch(new Request(url, request));
      if (spec && request.method === "GET") {
        return result.then(response => datasetSpec(response, dataset.source.url, dataset.slug));
      }
      const base = `/v1/${dataset.slug}`;
      const isIndex = pathname === base || /^\/\d{6}$/.test(pathname.slice(base.length));
      return isIndex ? result.then(response => canonicalIndexResponse(request, response)) : result;
    }
    if (url.pathname.startsWith("/internal/business/")) return new Response(null, { status: 404 });
    if (!isDataRequest(url.pathname) || !["GET", "HEAD"].includes(request.method)) {
      return env.ASSETS.fetch(request);
    }
    url.search = "";
    return paginateData(request, () => loadBusinessData(assetPath(url.pathname), path => env.ASSETS.fetch(new Request(new URL(path, url)))));
  },
};
