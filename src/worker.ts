import { jsonDownload, metadataWithDownloads } from "./json-downloads.ts";
import { assetPath, isCanonicalDataRequest, isInternalPageRoute, isJsonUrl } from "./api-routes.ts";
import { isDataRequest, paginateAssets } from "./api-pagination.ts";

type Env = { ASSETS: { fetch(request: Request): Promise<Response> } };

export default {
  async fetch(request: Request, env: Env) {
    const url = new URL(request.url);
    if (isJsonUrl(url.pathname) || isInternalPageRoute(url.pathname)) return new Response(null, { status: 404 });
    if (!isDataRequest(url.pathname) || !["GET", "HEAD"].includes(request.method)) {
      return env.ASSETS.fetch(request);
    }
    url.search = "";
    url.pathname = assetPath(url.pathname);
    const asset = (path: string) => env.ASSETS.fetch(new Request(new URL(path, url)));
    const path = new URL(request.url).pathname;
    const download = await jsonDownload(path, asset, request.method);
    if (download) return download;
    return paginateAssets(request, () =>
      /^\/v1\/[^/]+\/metadata$/.test(path) ? metadataWithDownloads(new URL(request.url), asset, "/v1/metadata.json")
        : asset(url.pathname), asset).then(response => {
      if (!isCanonicalDataRequest(new URL(request.url).pathname)) return response;
      const headers = new Headers(response.headers);
      headers.set("X-Row-Offset", "global");
      return new Response(response.body, { status: response.status, headers });
    });
  },
};
