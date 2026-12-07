import type { Range } from "./row-ranges.ts";

type LoadAsset = (path: string) => Promise<Response>;
type Index = unknown[] | { parts: Range[] };

function indexPath(slug: string) {
  return slug === "cities" ? "/v1/source/cities.json" : `/v1/${slug}.json`;
}

export async function jsonDownload(path: string, asset: LoadAsset, method: string) {
  const match = /^\/v1\/([a-z0-9-]+)\/download\/([1-9]\d*)$/.exec(path);
  if (!match || !["GET", "HEAD"].includes(method)) return;
  const [, slug, number] = match;
  const index = await asset(indexPath(slug));
  if (!index.ok) return index;
  const data = await index.json() as Index;
  const part = Array.isArray(data) ? undefined : data.parts?.[Number(number) - 1];
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Disposition": `attachment; filename="${slug}-${number}.json"`,
    "Access-Control-Allow-Origin": "*",
  };
  if (Array.isArray(data) && number === "1") {
    return new Response(method === "HEAD" ? null : JSON.stringify(data), { headers });
  }
  if (!part) return new Response(null, { status: 404 });
  const response = await asset(part.path);
  if (!response.ok) return response;
  if (method === "HEAD") {
    await response.body?.cancel();
    return new Response(null, { headers });
  }
  const rows = await response.json() as unknown[];
  return new Response(JSON.stringify(rows.slice(part.start, part.start + part.count)), { headers });
}

export async function metadataWithDownloads(requestUrl: URL, asset: LoadAsset, metadataPath = requestUrl.pathname + ".json") {
  const path = requestUrl.pathname;
  const match = /^\/v1\/([a-z0-9-]+)\/metadata$/.exec(path);
  if (!match) return asset(metadataPath);
  const slug = match[1];
  const [metadata, index] = await Promise.all([asset(metadataPath), asset(indexPath(slug))]);
  if (!index.ok) {
    await index.body?.cancel();
    return metadata;
  }
  if (!metadata.ok && metadata.status !== 404) {
    await index.body?.cancel();
    return metadata;
  }
  const [data, fields] = await Promise.all([
    index.json() as Promise<Index>,
    metadata.ok ? metadata.json() : metadata.body?.cancel().then(() => ({})),
  ]);
  const counts = Array.isArray(data) ? [data.length] : (data.parts ?? []).map(part => part.count);
  let offset = 0;
  const jsonFiles = counts.map((rowCount, number) => {
    const item = { url: new URL(`/v1/${slug}/download/${number + 1}`, requestUrl).href, offset, rowCount };
    offset += rowCount;
    return item;
  });
  // Metadata pagination follows array order. Present download links first.
  return Response.json({ jsonFiles, ...fields });
}
