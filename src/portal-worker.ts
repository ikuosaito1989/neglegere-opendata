import { metadataOperation } from "./metadata-openapi.ts";
import { withPagination } from "./pagination-openapi.ts";
import { jsonDownload, metadataWithDownloads } from "./json-downloads.ts";
import { describeParameterSources } from "./parameter-sources.ts";
import { loadRelatedRows, type RangePage } from "./row-ranges.ts";
import { assetPath, canonicalResidenceSpec, isInternalPageRoute, isJsonUrl } from "./api-routes.ts";
import { loadBusinessData } from "./business-lookup.ts";
import { isDataRequest, paginateAssets, paginateData } from "./api-pagination.ts";

import { residenceDatasets } from "./residence-datasets.ts";

type Fetcher = { fetch(request: Request): Promise<Response> };
type Env = { ASSETS: Fetcher } & Record<(typeof residenceDatasets)[number]["binding"], Fetcher>;

async function datasetSpec(response: Response, sourceUrl: string, slug: string) {
  if (!response.ok) return response;
  const spec = canonicalResidenceSpec(await response.json(), slug);
  const metadataPath = `/v1/${slug}/metadata`;
  spec.paths[metadataPath] ??= withPagination({ [metadataPath]: metadataOperation() })[metadataPath];
  for (const [path, { get }] of Object.entries(spec.paths)) {
    if (get.parameters) get.parameters = describeParameterSources(path, get.parameters);
  }
  if (spec.externalDocs) return Response.json(spec, { headers: { "Access-Control-Allow-Origin": "*" } });
  return Response.json({
    ...spec,
    externalDocs: { description: "公式データ配布元", url: sourceUrl },
  }, { headers: { "Access-Control-Allow-Origin": "*" } });
}

export default {
  async fetch(request: Request, env: Env) {
    const url = new URL(request.url);
    if (isJsonUrl(url.pathname) || isInternalPageRoute(url.pathname)) return new Response(null, { status: 404 });
    const spec = /^\/apis\/([^/]+)\/openapi$/.exec(url.pathname);
    const data = /^\/v1\/([^/.]+)(?:\.json$|\/|$)/.exec(url.pathname);
    const dataset = residenceDatasets.find(candidate => candidate.slug === (spec?.[1] ?? data?.[1]));
    if (dataset) {
      const service = env[dataset.binding];
      const pathname = url.pathname;
      const fetchWithLegacyFallback = async (path: string) => {
        const target = new URL(url);
        target.pathname = path;
        const response = await service.fetch(new Request(target, request));
        if (response.status !== 404) return response;
        await response.body?.cancel();
        target.pathname = assetPath(path);
        return service.fetch(new Request(target, request));
      };
      if (pathname === `/v1/${dataset.slug}/metadata`) {
        return service.fetch(request).then(async response => {
          if (response.ok && request.method === "GET") {
            const metadata = await response.json() as { jsonFiles?: { url: string }[] };
            for (const file of metadata.jsonFiles ?? []) {
              file.url = new URL(new URL(file.url, url).pathname, url).href;
            }
            return Response.json(metadata, { headers: response.headers });
          }
          if (response.status !== 404) return response;
          await response.body?.cancel();
          return fetchWithLegacyFallback("/v1/metadata");
        });
      }
      if (/^\/download\/[1-9]\d*$/.test(pathname.slice(`/v1/${dataset.slug}`.length))) return service.fetch(request);
      if (spec) {
        const result = fetchWithLegacyFallback(pathname);
        return request.method === "GET" ? result.then(response => datasetSpec(response, dataset.source.url, dataset.slug)) : result;
      }
      url.pathname = assetPath(pathname);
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
      return new Response(null, { status: 404 });
    }
    if (url.pathname.startsWith("/internal/business/")) return new Response(null, { status: 404 });
    if (!isDataRequest(url.pathname) || !["GET", "HEAD"].includes(request.method)) {
      return env.ASSETS.fetch(request);
    }
    const asset = (path: string) => env.ASSETS.fetch(new Request(new URL(path, url)));
    const path = assetPath(url.pathname);
    return await jsonDownload(url.pathname, asset, request.method) ?? paginateAssets(request, () =>
      url.pathname.endsWith("/metadata") ? metadataWithDownloads(url, asset)
        : loadRelatedRows(path, url.searchParams, target => loadBusinessData(target, asset, url.searchParams)), asset);
  },
};
