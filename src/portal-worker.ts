import { loadRelatedRows, type RangePage } from "./row-ranges.ts";
import { assetPath, canonicalResidenceSpec, isCanonicalDataRequest, isInternalPageRoute } from "./api-routes.ts";
import { loadBusinessData } from "./business-lookup.ts";
import { isDataRequest, paginateAssets, paginateData } from "./api-pagination.ts";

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
    if (isInternalPageRoute(url.pathname)) return new Response(null, { status: 404 });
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
      if (spec && request.method === "GET") {
        return service.fetch(new Request(url, request)).then(response => datasetSpec(response, dataset.source.url, dataset.slug));
      }
      const base = `/v1/${dataset.slug}`;
      const isIndex = pathname === base || /^\/\d{6}$/.test(pathname.slice(base.length));
      if (isIndex && ["GET", "HEAD"].includes(request.method)) {
        const fetchRange = (path: string, offset: number, limit: number) => {
          const target = new URL(path, url);
          target.searchParams.set("offset", String(offset));
          target.searchParams.set("limit", String(limit));
          return service.fetch(new Request(target));
        };
        const readIndex = async (offset: number) => {
          const response = await fetchRange(url.pathname, offset, 500);
          if (!response.ok) return response;
          const index = await response.json() as RangePage;
          const next = response.headers.get("X-Next-Offset");
          if (next !== null) {
            index.next = Number(next);
            if (!Number.isSafeInteger(index.next) || index.next <= offset) throw new Error("Invalid index offset");
          }
          return Response.json(index);
        };
        const legacy = () => paginateData(request, () => readIndex(0), {
          async index(next) {
            const response = await readIndex(next);
            if (!response.ok) throw new Error("Missing index range");
            return await response.json() as RangePage;
          },
          async rows(range, start, count) {
            const response = await fetchRange(range.path, start, count);
            if (!response.ok) throw new Error("Missing indexed data asset");
            return await response.json() as unknown[];
          },
        });
        return service.fetch(request).then(async response => {
          if (response.headers.get("X-Row-Offset") === "global") return response;
          await response.body?.cancel();
          return legacy();
        });
      }
      return service.fetch(new Request(url, request));
    }
    if (url.pathname.startsWith("/internal/business/")) return new Response(null, { status: 404 });
    if (!isDataRequest(url.pathname) || !["GET", "HEAD"].includes(request.method)) {
      return env.ASSETS.fetch(request);
    }
    const asset = (path: string) => env.ASSETS.fetch(new Request(new URL(path, url)));
    const path = assetPath(url.pathname);
    return paginateAssets(request, () => isCanonicalDataRequest(url.pathname)
      ? loadRelatedRows(path, url.searchParams, target => loadBusinessData(target, asset))
      : loadBusinessData(path, asset), asset);
  },
};
