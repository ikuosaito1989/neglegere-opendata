import { loadBusinessData } from "./business-lookup.ts";
import { isDataRequest, paginateData } from "./api-pagination.ts";

type Env = { ASSETS: { fetch(request: Request): Promise<Response> } };

export default {
  fetch(request: Request, env: Env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/internal/business/")) return new Response(null, { status: 404 });
    if (!isDataRequest(url.pathname) || !["GET", "HEAD"].includes(request.method)) {
      return env.ASSETS.fetch(request);
    }
    url.search = "";
    return paginateData(request, () => loadBusinessData(url.pathname, path => env.ASSETS.fetch(new Request(new URL(path, url)))));
  },
};
