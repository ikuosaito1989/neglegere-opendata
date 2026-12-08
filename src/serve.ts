import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";

const root = resolve(process.argv[2] ?? "dist");
const port = Number(process.argv[3] ?? 8080);

async function asset(path: string, head: boolean) {
  const file = resolve(root, "." + decodeURIComponent(path), ...(path.endsWith("/") ? ["index.html"] : []));
  const local = relative(root, file);
  if (!local || local === ".." || local.startsWith("../") || isAbsolute(local)) {
    return new Response(null, { status: 404 });
  }
  try {
    const contentType = file.endsWith(".html") ? "text/html; charset=utf-8"
      : (path.startsWith("/v1/") || file.endsWith("/openapi") || file.endsWith(".json")) ? "application/json" : "application/octet-stream";
    const info = await stat(file);
    if (!info.isFile()) return new Response(null, { status: 404 });
    return new Response(head ? null : await readFile(file), { headers: {
      "Content-Type": contentType,
      "Content-Length": String(info.size),
      "Access-Control-Allow-Origin": "*",
    } });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return new Response(null, { status: 404 });
    throw error;
  }
}

createServer(async (incoming, outgoing) => {
  try {
    const request = new Request("http://" + (incoming.headers.host ?? "localhost") + incoming.url, { method: incoming.method });
    const url = new URL(request.url);
    const response = ["GET", "HEAD"].includes(request.method)
      ? await asset(url.pathname, request.method === "HEAD") : new Response(null, { status: 405 });
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    outgoing.end(request.method === "HEAD" ? undefined : Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    console.error(error);
    outgoing.writeHead(500).end();
  }
}).listen(port, "127.0.0.1");
