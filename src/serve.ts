import { jsonDownload, metadataWithDownloads } from "./json-downloads.ts";
import { loadRelatedRows } from "./row-ranges.ts";
import { assetPath, isInternalPageRoute, isJsonUrl } from "./api-routes.ts";
import { loadBusinessData } from "./business-lookup.ts";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { isDataRequest, paginateAssets } from "./api-pagination.ts";

const root = resolve(process.argv[2] ?? "dist");
const port = Number(process.argv[3] ?? 8080);

async function asset(path: string) {
  const file = resolve(root, "." + decodeURIComponent(path), ...(path.endsWith("/") ? ["index.html"] : []));
  const local = relative(root, file);
  if (!local || local === ".." || local.startsWith("../") || isAbsolute(local)) {
    return new Response(null, { status: 404 });
  }
  try {
    const contentType = file.endsWith(".html") ? "text/html; charset=utf-8"
      : file.endsWith(".json") ? "application/json" : "application/octet-stream";
    return new Response(await readFile(file), { headers: { "Content-Type": contentType } });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return new Response(null, { status: 404 });
    throw error;
  }
}

createServer(async (incoming, outgoing) => {
  try {
    const request = new Request("http://" + (incoming.headers.host ?? "localhost") + incoming.url, { method: incoming.method });
    const url = new URL(request.url);
    const path = url.pathname;
    const load = (target: string) => loadBusinessData(target, asset, url.searchParams);
    const response = isJsonUrl(path) || isInternalPageRoute(path) ? new Response(null, { status: 404 })
      : isDataRequest(path) && ["GET", "HEAD"].includes(request.method)
      ? await jsonDownload(path, asset, request.method) ?? await paginateAssets(request, () =>
          path.endsWith("/metadata") ? metadataWithDownloads(url, asset)
            : loadRelatedRows(assetPath(path), url.searchParams, load), asset)
      : path.startsWith("/internal/business/") ? new Response(null, { status: 404 }) : await asset(path);
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    outgoing.end(request.method === "HEAD" ? undefined : Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    console.error(error);
    outgoing.writeHead(500).end();
  }
}).listen(port, "127.0.0.1");
