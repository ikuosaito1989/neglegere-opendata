import { appendFile, mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

const assetLimit = 25 * 1024 * 1024;
const assetCountLimit = 20_000;
const writeBatchBytes = 256 * 1024;

type Part = { path: string; start: number; count: number };
type Index = unknown[] | { rowCount: number; parts: Part[] };

export function publicDataOrigin(slug?: string) {
  if (process.env.BUILD_PROFILE === "self-hosted") return process.env.PUBLIC_ORIGIN ?? "";
  return slug ? `https://neglegere-opendata-${slug}.ikuosaito1989.workers.dev` : "https://opendata.neglegere.com";
}

export function staticDataSpec(slug: string, origin: string, title: string, source: string) {
  const base = `/v1/${slug}`;
  const response = (description: string, schema: object) => ({
    "200": { description, content: { "application/json": { schema } } },
  });
  return {
    openapi: "3.0.3",
    info: { title, version: "2.0.0", description: "メタデータの jsonFiles に並ぶ URL を順に取得すると原本の全行を取得できます。" },
    externalDocs: { description: "公式データ配布元", url: source },
    servers: [{ url: origin || "/" }],
    paths: {
      [base + "/metadata"]: { get: {
        summary: "出典・更新情報・全件JSONのURLを取得",
        responses: response("原本とJSONの配布情報", {
          type: "object", required: ["rowCount", "jsonFiles"],
          properties: {
            rowCount: { type: "integer", minimum: 0 },
            jsonFiles: { type: "array", items: {
              type: "object", required: ["url", "rowCount"],
              properties: { url: { type: "string" }, rowCount: { type: "integer", minimum: 0 } },
            } },
          },
        }),
      } },
      [base + "/download/{file}"]: { get: {
        summary: "全件JSONのファイルを取得",
        parameters: [{ name: "file", in: "path", required: true, schema: { type: "integer", minimum: 1, default: 1 } }],
        responses: response("原本順の全項目を含むJSON配列", {
          type: "array", items: { oneOf: [{ type: "object" }, { type: "array", items: { type: "string" } }] },
        }),
      } },
    },
  };
}

/** Repack already verified rows as the public, extensionless static assets. */
export async function publishStaticDataset(
  out: string, slug: string, origin: string, maxBytes = assetLimit,
  metadataPath = `v1/${slug}/metadata.json`,
) {
  const indexPath = slug === "cities" ? "v1/source/cities.json" : `v1/${slug}.json`;
  const index = JSON.parse(await readFile(join(out, indexPath), "utf8")) as Index;
  const metadata = JSON.parse(await readFile(join(out, metadataPath), "utf8"));
  const target = join(out, "v1-static", slug);
  await mkdir(join(target, "download"), { recursive: true });
  const files: { url: string; rowCount: number }[] = [];
  let rows = 0;
  let bytes = 2;
  let pending = "";
  let pendingBytes = 0;
  const file = () => join(target, "download", String(files.length + 1));

  async function flush() {
    if (pending) await appendFile(file(), pending);
    pending = "";
    pendingBytes = 0;
  }
  async function finish() {
    await flush();
    await appendFile(file(), "]");
    files.push({ url: `${origin}/v1/${slug}/download/${files.length + 1}`, rowCount: rows });
    rows = 0;
    bytes = 2;
  }
  async function add(row: unknown) {
    const line = JSON.stringify(row);
    const size = Buffer.byteLength(line);
    if (size + 2 > maxBytes) throw new Error(`${slug}: a source row exceeds the static asset limit`);
    if (rows && bytes + size + 1 > maxBytes) await finish();
    const separator = rows ? "," : "[";
    pending += separator + line;
    pendingBytes += size + 1;
    bytes += size + (rows ? 1 : 0);
    rows++;
    if (pendingBytes >= writeBatchBytes) await flush();
  }

  if (Array.isArray(index)) {
    for (const row of index) await add(row);
  } else {
    const remaining = new Map<string, number>();
    for (const { path } of index.parts) remaining.set(path, (remaining.get(path) ?? 0) + 1);
    let lastPath = "";
    let page: unknown[] = [];
    for (const { path, start, count } of index.parts) {
      if (path !== lastPath) {
        page = JSON.parse(await readFile(join(out, path), "utf8"));
        lastPath = path;
      }
      if (!Array.isArray(page) || start < 0 || count < 0 || start + count > page.length) {
        throw new Error(`${slug}: invalid source range in ${path}`);
      }
      for (let i = start; i < start + count; i++) await add(page[i]);
      const references = remaining.get(path)! - 1;
      remaining.set(path, references);
      // Staging pages are private to this dataset. Reclaim them while repacking large datasets.
      if (!references && path.startsWith(`/v1/${slug}/`)) await rm(join(out, path));
    }
  }
  if (rows) await finish();
  if (!files.length) {
    await writeFile(file(), "[]");
    files.push({ url: `${origin}/v1/${slug}/download/1`, rowCount: 0 });
  }
  const rowCount = files.reduce((total, part) => total + part.rowCount, 0);
  if (rowCount !== (Array.isArray(index) ? index.length : index.rowCount)) {
    throw new Error(`${slug}: static files do not cover the verified index`);
  }
  // These fields describe the retired runtime lookup routes.
  delete metadata.lookupKey;
  await writeFile(join(target, "metadata"), JSON.stringify({ ...metadata, rowCount, jsonFiles: files }));
  await rm(join(out, "v1", slug), { recursive: true, force: true });
  await rm(join(out, indexPath), { force: true });
}

export async function finishStaticData(out: string) {
  await rename(join(out, "v1", "metadata.json"), join(out, "v1-static", "metadata"));
  await rm(join(out, "v1"), { recursive: true });
  await rm(join(out, "internal"), { recursive: true, force: true });
  await rename(join(out, "v1-static"), join(out, "v1"));
}

export function maxStaticAssetBytes() {
  if (process.env.BUILD_PROFILE === "self-hosted") return Infinity;
  const benchmark = process.env.BENCHMARK_OUTPUT && process.env.BENCHMARK_PAGE_BYTES;
  return benchmark ? Math.min(assetLimit, Number(benchmark)) : assetLimit;
}


export async function validateStaticAssets(out: string) {
  const entries = await readdir(out, { recursive: true, withFileTypes: true });
  const assets = entries.filter(entry => !entry.isDirectory() && entry.name !== "_headers");
  if (assets.some(entry => !entry.isFile())) throw new Error("Static release contains a non-file asset");
  if (process.env.BUILD_PROFILE !== "self-hosted") {
    if (assets.length > assetCountLimit) throw new Error(`Static asset count exceeds ${assetCountLimit}`);
    for (const asset of assets) {
      const path = join(asset.parentPath, asset.name);
      if ((await stat(path)).size > assetLimit) throw new Error(`${path} exceeds 25 MiB`);
    }
  }
  console.log(`Validated ${assets.length.toLocaleString()} static assets in ${out}.`);
  return assets.length;
}
