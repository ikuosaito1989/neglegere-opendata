import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { appendFile, link, mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { gunzip } from "node:zlib";

const execute = promisify(execFile);
const decompress = promisify(gunzip);
const assetLimit = 25 * 1024 * 1024;
const assetCountLimit = 100_000;
const writeBatchBytes = 256 * 1024;

type Part = { path: string; start: number; count: number };
type Index = unknown[] | { rowCount: number; parts: Part[] };

export function publicDataOrigin(slug?: string) {
  if (process.env.BUILD_PROFILE === "self-hosted") return process.env.PUBLIC_ORIGIN ?? "";
  return slug ? `https://neglegere-opendata-${slug}.ikuosaito1989.workers.dev` : "https://opendata.neglegere.com";
}

// These datasets already build and verify one source-order JSON file per official code.
const verifiedCodeDetails = new Set(["prefectures", "prefectures-position", "cities", "cities-position"]);

type DetailShard = { first: string; origin: string; number?: number };
type DetailMetadata = { key: string; encoding?: string; urlTemplate?: string; shards?: DetailShard[]; example?: string };

export function staticDataSpec(slug: string, origin: string, title: string, source: string,
  hasSingleFile = false, detail?: DetailMetadata, geoJson = false) {
  const base = `/v1/${slug}`;
  const parcelDetail = slug === "parcels" || slug === "parcels-position";
  const defaultCode = parcelDetail ? "011011" : slug.startsWith("prefectures") ? "140007" : "141003";
  const codePath = base + (parcelDetail ? "/by-lg-code/{lg_code}" : "/{lg_code}");
  const response = (description: string, schema: object) => ({
    "200": { description, content: { "application/json": { schema } } },
  });
  const stationPath = base + "/by-station/{station_number}";
  const byStation = detail?.urlTemplate?.endsWith(stationPath);
  const stationResponseLink = {
    links: { stationDetails: { operationId: `station-details-${slug}`, parameters: {
      station_number: "$response.body#/0/観測所番号",
    } } },
  };
  const rowSchema = byStation ? {
    type: "object", properties: { 観測所番号: { type: "string", example: detail?.example } }, additionalProperties: true,
  } : geoJson ? {
    type: "object", required: ["layer", "feature"], properties: {
      layer: { type: "integer", description: "メタデータ geoLayers[].id と一致する原本レイヤー番号" },
      feature: { type: "object", description: "属性（properties）と形状（geometry）を含む原本のGeoJSONフィーチャ" },
    },
  } : {};
  const shards = detail?.shards ?? [];
  const firstShard = shards[0];
  const numberedShards = detail?.urlTemplate?.includes("{shard}") === true;
  const detailPath = numberedShards ? base + "/detail/{shard}/{sha256}" : base + "/detail/{sha256}";
  return {
    openapi: "3.0.3",
    info: { title, version: "2.0.0", description: "メタデータの jsonFiles に並ぶ URL を順に取得すると原本の全行を取得できます。" },
    externalDocs: { description: "公式データ配布元", url: source },
    servers: [{ url: origin || "/" }],
    paths: {
      ...((verifiedCodeDetails.has(slug) || parcelDetail) ? { [codePath]: { get: {
        summary: "自治体コードに一致する全行・全列を取得",
        parameters: [{
          name: "lg_code", in: "path", required: true,
          description: "全件JSONに含まれる原本の6桁の自治体コードをそのまま指定します。",
          schema: { type: "string", pattern: "^[0-9]{6}$", default: defaultCode },
          example: defaultCode,
        }],
        responses: {
          ...response("原本順の一致行、または分割 JSON の取得先", {
            oneOf: [
              { type: "array", items: { type: "object" } },
              { type: "object", properties: { jsonFiles: { type: "array", items: { type: "string" } } } },
            ],
          }),
          "404": { description: "一致する自治体コードがありません" },
        },
      } } } : {}),
      ...(hasSingleFile ? { [base + "/all"]: { get: {
        summary: "パラメータなしで全件JSONを取得",
        ...(byStation ? { description: "レスポンスの「観測所番号」を詳細APIの station_number にそのまま指定できます。" } : {}),
        responses: { "200": {
          ...response("原本順の全行を含むJSON配列", { type: "array", items: rowSchema })["200"],
          ...(byStation ? stationResponseLink : {}),
        } },
      } } } : {}),
      ...(!hasSingleFile ? { [base + "/files/{file}"]: { get: {
        summary: "分割された全件 JSON のファイルを取得",
        description: "メタデータの jsonFiles に記載された順に取得します。",
        parameters: [{
          name: "file", in: "path", required: true,
          schema: { type: "integer", minimum: 1, default: 1 },
        }],
        responses: response("分割 JSON", { type: "array", items: rowSchema }),
      } } } : {}),
      ...(byStation ? { [stationPath]: { get: {
        operationId: `station-details-${slug}`,
        summary: "観測所番号に一致する全行・全列を取得",
        parameters: [{
          name: "station_number", in: "path", required: true,
          description: "全件JSONの「観測所番号」をそのまま指定します。",
          schema: { type: "string", pattern: "^[0-9]{5}$", default: detail?.example },
        }],
        responses: {
          ...response("原本順の一致行、または分割JSONの取得先", {
            oneOf: [
              { type: "array", items: rowSchema },
              { type: "object", properties: { jsonFiles: { type: "array", items: { type: "string" } } } },
            ],
          }),
          "404": { description: "一致する観測所番号がありません" },
        },
      } } } : {}),
      ...(detail?.encoding === "sha256-utf8-hex" ? { [detailPath]: { get: {
        summary: `${detail.key} に一致する全行・全列を取得`,
        description: numberedShards
          ? "原本キーを UTF-8 の SHA-256 に変換し、メタデータでハッシュ以下の最大の first に対応する number を shard に指定します。"
          : "原本キーを UTF-8 の SHA-256 に変換します。メタデータの detail.shards で、ハッシュ以下の最大の first に対応するホストを選びます。",
        ...(firstShard && !numberedShards ? { servers: [{
          url: "https://{host}",
          variables: { host: {
            default: new URL(firstShard.origin).host,
            enum: shards.map(shard => new URL(shard.origin).host),
          } },
        }] } : {}),
        parameters: [{
          name: "sha256", in: "path", required: true,
          schema: { type: "string", pattern: "^[0-9a-f]{64}$", ...(firstShard ? { default: firstShard.first } : {}) },
          ...(firstShard ? { example: firstShard.first } : {}),
        }, ...(numberedShards ? [{ name: "shard", in: "path", required: true,
          schema: { type: "integer", minimum: 1, default: 1 },
        }] : [])],
        responses: response("一致行、または分割 JSON の取得先", {
          oneOf: [
            { type: "array", items: { type: "object" } },
            { type: "object", properties: { jsonFiles: { type: "array", items: { type: "string" } } } },
          ],
        }),
      } } } : {}),
      [base + "/metadata"]: { get: {
        summary: "出典・更新情報・全件JSONのURLを取得",
        responses: response("原本とJSONの配布情報", {
          type: "object", required: ["rowCount", "jsonFiles"],
          properties: {
            rowCount: { type: "integer", minimum: 0 },
            ...(geoJson ? {
              sourceEdition: { type: "string", description: "公式配布アーカイブの版" },
              geoLayers: { type: "array", items: { type: "object", properties: {
                id: { type: "integer" },
                file: { type: "string", description: "files に掲載した公式アーカイブ名" },
                member: { type: "string", description: "アーカイブ内のGeoJSONファイル名" },
                collection: { type: "object", description: "座標参照系など、features 以外の原本の情報" },
                columns: { type: "array", items: { type: "string" }, description: "原本の属性名" },
                count: { type: "integer" },
                start: { type: "integer", description: "全件データでこのレイヤーが始まる位置（0始まり）" },
              } } },
            } : {}),
            detail: { type: "object", properties: {
              key: { type: "string" },
              urlTemplate: { type: "string" },
              encoding: { type: "string", description: "sha256-utf8-hex の場合は原本キーの SHA-256 を使用" },
              shards: { type: "array", items: { type: "object", properties: {
                first: { type: "string" }, origin: { type: "string" }, number: { type: "integer" },
              } } },
            } },
            allRowsUrl: { type: "string", description: "1ファイルに収まる場合の全件取得URL" },
            columnSchemas: { type: "array", description: "原本の列名を列順で示す。単一の列見出しがない表は columns が null。", items: {
              type: "object", properties: {
                columns: { type: "array", nullable: true, items: { type: "string" } },
                files: { type: "array", items: { type: "string" } },
              },
            } },
            jsonFiles: { type: "array", items: {
              type: "object", required: ["url", "rowCount"],
              properties: { url: { type: "string" }, rowCount: { type: "integer", minimum: 0 } },
            } },
          },
        }),
      } },
    },
  };
}

/** Repack already verified rows as the public, extensionless static assets. */
// Preserve the decimal coordinate tokens supplied in official GeoJSON.
export function parseExactJson(text: string) {
  const native = JSON as JSON & { rawJSON(source: string): object };
  return native.parse(text, (_key: string, value: unknown, context?: { source: string }) =>
    typeof value === "number" ? native.rawJSON(context!.source) : value);
}

export async function publishStaticDataset(
  out: string, slug: string, origin: string, maxBytes = assetLimit,
  metadataPath = `v1/${slug}/metadata.json`,
  sourceKey?: string,
  verifyOutput?: () => Promise<void>,
) {
  const indexPath = slug === "cities" ? "v1/source/cities.json" : `v1/${slug}.json`;
  const index = JSON.parse(await readFile(join(out, indexPath), "utf8")) as Index;
  const metadata = JSON.parse(await readFile(join(out, metadataPath), "utf8"));
  const target = join(out, "v1-static", slug);
  await mkdir(join(target, "files"), { recursive: true });
  const files: { url: string; rowCount: number }[] = [];
  const reuseMunicipalityFiles = sourceKey === "lg_code" && (slug === "parcels" || slug === "parcels-position");
  const municipalityFiles = new Map<string, number[]>();
  let municipality = "";
  let rows = 0;
  let bytes = 2;
  let pending = "";
  let pendingBytes = 0;
  const file = () => join(target, "files", String(files.length + 1));

  async function flush() {
    if (pending) await appendFile(file(), pending);
    pending = "";
    pendingBytes = 0;
  }
  async function finish() {
    await flush();
    await appendFile(file(), "]");
    files.push({ url: `${origin}/v1/${slug}/files/${files.length + 1}`, rowCount: rows });
    if (reuseMunicipalityFiles) {
      const numbers = municipalityFiles.get(municipality) ?? [];
      numbers.push(files.length);
      municipalityFiles.set(municipality, numbers);
    }
    rows = 0;
    bytes = 2;
  }
  async function add(row: unknown) {
    if (reuseMunicipalityFiles) {
      const code = (row as { lg_code?: string }).lg_code;
      if (!code || !/^[0-9]{6}$/.test(code)) throw new Error(`${slug}: invalid municipality code`);
      if (municipality !== code && rows) await finish();
      municipality = code;
    }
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
        const bytes = await readFile(join(out, path));
        const contents = path.endsWith(".json.gz") ? await decompress(bytes) : bytes;
        page = metadata.geoLayers ? parseExactJson(contents.toString("utf8")) : JSON.parse(contents.toString("utf8"));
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
    files.push({ url: `${origin}/v1/${slug}/files/1`, rowCount: 0 });
  }
  const rowCount = files.reduce((total, part) => total + part.rowCount, 0);
  if (rowCount !== (Array.isArray(index) ? index.length : index.rowCount)) {
    throw new Error(`${slug}: static files do not cover the verified index`);
  }
  // Keep the original column order and distinguish tables without a single header row.
  const schemas: { columns: string[] | null; files: string[] }[] = [];
  const addSchema = (columns: string[] | null, source?: string) => {
    let schema = schemas.find(item => JSON.stringify(item.columns) === JSON.stringify(columns));
    if (!schema) {
      schema = { columns, files: [] };
      schemas.push(schema);
    }
    if (source) schema.files.push(source);
  };
  if (metadata.geoLayers) {
    const urls = new Map(metadata.files.map((file: { filename: string; url: string }) => [file.filename, file.url]));
    for (const layer of metadata.geoLayers) addSchema(layer.columns, urls.get(layer.file) as string);
  } else if (Array.isArray(metadata.columns) && metadata.columns.length) {
    addSchema(metadata.columns);
  } else if (Array.isArray(metadata.files) && metadata.files.length) {
    for (const source of metadata.files) {
      const schema = metadata.schemas?.find((item: { id: number }) => item.id === source.schema);
      const columns = schema?.columns ?? source.columns;
      addSchema(Array.isArray(columns) && columns.length ? columns : null, source.url);
    }
  } else {
    throw new Error(`${slug}: source column information is missing`);
  }
  metadata.columnSchemas = schemas;
  const hasSingleFile = files.length === 1;

  if (verifiedCodeDetails.has(slug)) {
    const source = join(out, "v1", slug);
    const detailFiles = (await readdir(source)).filter(name => /^[0-9]{6}\.json$/.test(name));
    if (!detailFiles.length) throw new Error(`${slug}: verified detail JSON is missing`);
    for (const name of detailFiles) {
      const path = join(source, name);
      if ((await stat(path)).size > maxBytes) throw new Error(`${slug}: detail JSON exceeds the asset size limit`);
      await rename(path, join(target, name.slice(0, -5)));
    }
    metadata.detail = { key: "lg_code", urlTemplate: `${origin}/v1/${slug}/{lg_code}` };
  }

  if (reuseMunicipalityFiles) {
    const detailDirectory = join(target, "by-lg-code");
    await mkdir(detailDirectory, { recursive: true });
    for (const [code, numbers] of municipalityFiles) {
      const destination = join(detailDirectory, code);
      if (numbers.length === 1) {
        await link(join(target, "files", String(numbers[0])), destination);
      } else {
        const jsonFiles = numbers.map(number => `/v1/${slug}/files/${number}`);
        await writeFile(destination, JSON.stringify({ jsonFiles }));
      }
    }
    metadata.detail = { key: "lg_code", urlTemplate: `${origin}/v1/${slug}/by-lg-code/{lg_code}` };
  } else if (!verifiedCodeDetails.has(slug)) {
    const key = sourceKey ?? metadata.lookupKey ?? (slug === "corporations" ? "corporateNumber" : undefined);
    if (key === "観測所番号" && metadata.publisher === "気象庁") {
      const { stdout } = await execute("python3", [
        "src/build-static-details.py", join(target, "files"), slug, key, target,
        target, String(maxBytes), "by-station",
      ]);
      metadata.detail = {
        key, urlTemplate: `${origin}/v1/${slug}/by-station/{station_number}`, example: stdout.trim(),
      };
    } else if (key) {
      const archives = join(out + "-details", slug);
      await rm(archives, { recursive: true, force: true });
      await mkdir(archives, { recursive: true });
      const local = process.env.BUILD_PROFILE === "self-hosted";
      await execute("python3", [
        "src/build-static-details.py", join(target, "files"), slug, key, archives,
        local ? target : "", String(maxBytes),
      ]);
      const ranges = JSON.parse(await readFile(join(archives, "shards.json"), "utf8")) as { first: string }[];
      metadata.detail = {
        key, encoding: "sha256-utf8-hex",
        urlTemplate: local ? `/v1/${slug}/detail/{sha256}` : `${origin}/v1/${slug}/detail/{shard}/{sha256}`,
        shards: ranges.map(({ first }, i) => ({
          first, origin, number: i + 1,
        })),
      };
    }
  }

  if (hasSingleFile) {
    await rename(join(target, "files", "1"), join(target, "all"));
    await rm(join(target, "files"), { recursive: true });
    metadata.allRowsUrl = `${origin}/v1/${slug}/all`;
    files[0].url = metadata.allRowsUrl;
  }

  // These fields describe the retired runtime lookup routes.
  delete metadata.lookupKey;
  await writeFile(join(target, "metadata"), JSON.stringify({ ...metadata, rowCount, jsonFiles: files }));
  await verifyOutput?.();
  await rm(join(out, "v1", slug), { recursive: true, force: true });
  await rm(join(out, indexPath), { force: true });
  return hasSingleFile;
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
