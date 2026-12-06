import { assetPath } from "./api-routes.ts";
import { isDataRequest, paginateData } from "./api-pagination.ts";

type Env = { ASSETS: { fetch(request: Request): Promise<Response> } };

export default {
  fetch(request: Request, env: Env) {
    const url = new URL(request.url);
    if (!isDataRequest(url.pathname) || !["GET", "HEAD"].includes(request.method)) {
      return env.ASSETS.fetch(request);
    }
    url.search = "";
    url.pathname = assetPath(url.pathname);
    return paginateData(request, () => env.ASSETS.fetch(new Request(url.href)));
  },
};
