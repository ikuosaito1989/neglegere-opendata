import { assetPath } from "./api-routes.ts";
import { loadBusinessData } from "./business-lookup.ts";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { isDataRequest, paginateData } from "./api-pagination.ts";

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
    const request = new Request("http://localhost" + incoming.url, { method: incoming.method });
    const path = new URL(request.url).pathname;
    const response = isDataRequest(path) && ["GET", "HEAD"].includes(request.method)
      ? await paginateData(request, () => loadBusinessData(assetPath(path), asset))
      : path.startsWith("/internal/business/") ? new Response(null, { status: 404 }) : await asset(path);
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    outgoing.end(request.method === "HEAD" ? undefined : Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    console.error(error);
    outgoing.writeHead(500).end();
  }
}).listen(port, "127.0.0.1");
