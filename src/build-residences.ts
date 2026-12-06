import { indexDescription, municipalityRangeFields } from "./api-routes.ts";
import { socialMetadata } from "./social-metadata.ts";
import { withPagination } from "./pagination-openapi.ts";
import { discoverParcels, type ParcelSource } from "./parcel-sources.ts";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, readdir, rename, rm, symlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { buildMunicipalityPages, catalog, json, save, terms } from "./municipal-data.ts";
import { residenceDatasets } from "./residence-datasets.ts";

type Part = { path: string; start: number; count: number };
type Index = { rowCount: number; parts: Part[] };
type Source = { url: string; lastModified: string | null };
type VerifiedPrefecture = { index: Index; columns: string[]; files: Source[]; hashes: string[] };

const selfHosted = process.env.BUILD_PROFILE === "self-hosted";
const portal = selfHosted ? "/" : "https://opendata.neglegere.com/";
const execFileAsync = promisify(execFile);
const [slug, code, stage, manifest] = process.argv.slice(2);
const dataset = residenceDatasets.find(candidate => candidate.slug === slug);
if (!dataset) throw new Error("Expected a supported dataset slug");
const directory = "v1/" + dataset.slug;
const parcelKind = dataset.kind === "parcel" || dataset.kind === "parcel_pos" ? dataset.kind : undefined;

if (code || stage) {
  if (!code || !/^(0[1-9]|[1-3][0-9]|4[0-7])$/.test(code) || !stage) {
    throw new Error("Expected a prefecture code and staging directory");
  }
  const sources: ParcelSource[] = parcelKind
    ? (manifest ? JSON.parse(await readFile(manifest, "utf8")) as ParcelSource[] : await discoverParcels(parcelKind))
      .filter(source => source.code.startsWith(code))
    : [];
  if (parcelKind && sources.length === 0) throw new Error("No parcel sources for " + code);
  const { columns, files, hashes } = await buildMunicipalityPages(stage, dataset.kind, directory, [code], sources);
  const index = JSON.parse(await readFile(join(stage, directory + ".json"), "utf8")) as Index;
  await json(stage, "verified.json", { index, columns, files, hashes } satisfies VerifiedPrefecture);
} else {
  const out = resolve(process.env.BENCHMARK_OUTPUT ?? "dist-" + dataset.slug);
  const stagingRoot = resolve(".residence-build", dataset.slug);
  const spill = process.env.RESIDENCE_BUILD_SPILLOVER;
  const spillRoot = spill ? resolve(spill, dataset.slug) : null;
  await rm(out, { recursive: true, force: true });
  await rm(stagingRoot, { recursive: true, force: true });
  if (spillRoot) await rm(spillRoot, { recursive: true, force: true });
  await mkdir(join(out, directory), { recursive: true });

  const prefectures = Array.from({ length: 47 }, (_, i) => String(i + 1).padStart(2, "0"));
  const sourcesPath = join(stagingRoot, "sources.json");
  const sources = parcelKind ? await discoverParcels(parcelKind) : [];
  if (parcelKind) {
    if (prefectures.some(prefecture => !sources.some(source => source.code.startsWith(prefecture)))) {
      throw new Error("Parcel catalog is missing a prefecture");
    }
    await json(stagingRoot, "sources.json", sources);
  }
  const all: VerifiedPrefecture[] = [];
  const concurrency = Number(process.env.RESIDENCE_BUILD_JOBS ?? 2);
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 4) {
    throw new Error("RESIDENCE_BUILD_JOBS must be between 1 and 4");
  }
  for (let offset = 0; offset < prefectures.length; offset += concurrency) {
    const batch = await Promise.all(prefectures.slice(offset, offset + concurrency).map(async prefecture => {
      const external = spillRoot !== null && Number(prefecture) <= 14;
      const stageDir = join(external ? spillRoot : stagingRoot, prefecture);
      await mkdir(stageDir, { recursive: true });
      const { stdout } = await execFileAsync(process.execPath, ["src/build-residences.ts", slug, prefecture, stageDir, ...(parcelKind ? [sourcesPath] : [])]);
      console.log(stdout.trim());
      const verified = JSON.parse(await readFile(join(stageDir, "verified.json"), "utf8")) as VerifiedPrefecture;

      // Each prefecture was checked against the CSV snapshot that produced its pages.
      // Move those files unchanged. A local spill directory can keep large files on a second disk.
      const from = join(stageDir, directory);
      for (const entry of await readdir(from, { withFileTypes: true })) {
        const origin = join(from, entry.name);
        const destination = join(out, directory, entry.name);
        if (external && entry.isDirectory()) {
          await mkdir(destination);
          for (const file of await readdir(origin)) {
            await symlink(join(origin, file), join(destination, file));
          }
        } else if (external) {
          await copyFile(origin, destination);
        } else {
          await rename(origin, destination);
        }
      }
      if (!external) await rm(stageDir, { recursive: true, force: true });
      return verified;
    }));
    all.push(...batch);
  }
  const columns = all[0].columns;
  if (all.some(prefecture => JSON.stringify(prefecture.columns) !== JSON.stringify(columns))) {
    throw new Error("Inconsistent source columns among prefectures");
  }
  const rowCount = all.reduce((count, prefecture) => count + prefecture.index.rowCount, 0);
  const parts = all.flatMap(prefecture => prefecture.index.parts);
  if (parts.reduce((count, part) => count + part.count, 0) !== rowCount) {
    throw new Error("Nationwide residence index does not cover all verified rows");
  }
  const files = all.flatMap(prefecture => prefecture.files);
  const lastModified = files.map(file => file.lastModified).filter((date): date is string => date !== null)
    .reduce<string | null>((latest, date) => !latest || Date.parse(date) > Date.parse(latest) ? date : latest, null);
  const dataHash = createHash("sha256").update(JSON.stringify(all.flatMap(prefecture => prefecture.hashes))).digest("hex");
  await json(out, directory + ".json", { rowCount, parts });

  const codeParam = { description: "市区町村一覧の lg_code（6桁）をそのまま指定します。", name: "lg_code", in: "path", required: true, schema: { type: "string", pattern: "^[0-9]{6}$", example: "131016" } };
  const pageParam = { name: "page", in: "path", required: true, schema: { type: "integer", minimum: 1, example: 1 } };
  const indexSchema = {
    type: "object",
    required: ["rowCount", "parts"],
    properties: {
      rowCount: { type: "integer" },
      parts: { type: "array", items: {
        type: "object", required: Object.keys(municipalityRangeFields),
        properties: municipalityRangeFields,
      } },
    },
  };
  const pageInstructions = indexDescription("/" + directory + "/{lg_code}/{page}");
  function operation(summary: string, description: string, schema: object, parameters: object[] = []) {
    return { get: {
      summary, description, parameters,
      responses: {
        "200": { description: "JSON データ", content: { "application/json": { schema } } },
        ...(parameters.length && { "404": { description: "指定されたデータがありません" } }),
      },
    } };
  }
  await json(out, "apis/" + slug + "/openapi.json", {
    openapi: "3.0.3",
    info: { title: dataset.title, version: "1.0.0", description: dataset.description },
    externalDocs: { description: "公式データ配布元", url: dataset.source.url },
    servers: [{ url: "/" }],
    paths: withPagination({
      ["/" + directory + ".json"]: operation("全国の取得索引", pageInstructions, indexSchema),
      ["/" + directory + "/{lg_code}.json"]: operation("市区町村別の取得索引", pageInstructions, indexSchema, [codeParam]),
      ["/" + directory + "/{lg_code}/{page}.json"]: operation("住居データをページ単位で取得", "元CSVの列と値を保持した行の配列を返します。非圧縮のJSONは最大1 MiBです。page は最新の索引から取得してください。", { type: "array", items: { $ref: "#/components/schemas/Residence" } }, [codeParam, pageParam]),
    }),
    components: { schemas: { Residence: {
      type: "object", required: columns, additionalProperties: false,
      properties: Object.fromEntries(columns.map(column => [column, { type: "string" }])),
    } } },
  });
  await save(out, "apis/" + slug + "/index.html", `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${dataset.title} | neglegere</title>
${socialMetadata(dataset.title + " | neglegere", dataset.description, "/apis/" + slug + "/")}
<link rel="stylesheet" href="/swagger-ui.css"><link rel="stylesheet" href="/styles.css"></head>
<body><header><div class="shell"><a class="brand" href="${portal}">neglegere <span>opendata</span></a></div></header>
<main class="shell"><nav aria-label="パンくず"><a href="${portal}">API 一覧</a></nav>
<h1>${dataset.title}</h1><p class="intro">${dataset.description}</p>
<p>出典 <a href="${dataset.source.url}">${dataset.source.publisher} ${dataset.source.name}</a> · <a href="${dataset.source.terms}">利用規約</a></p>
<p><a href="/${directory}">全国の取得索引</a> · <a href="openapi.json">OpenAPI JSON</a> · <a href="${portal}verification/#${dataset.slug}">データの検証結果</a></p>
<div id="swagger-ui"></div><script src="/swagger-ui-bundle.js" defer></script><script src="/swagger-init.js" defer></script></main>
<footer class="shell">デジタル庁の<a href="${catalog}">アドレス・ベース・レジストリ</a>を neglegere が加工して作成。
<a href="${terms}">利用規約</a> · <a href="/v1/${selfHosted ? dataset.slug + "/" : ""}metadata">データの出典と更新情報</a> · <a href="https://profile-frontend.ikuosaito1989.workers.dev">運営者情報</a></footer></body></html>`);
  for (const file of ["styles.css", "swagger-init.js", "_headers"]) {
    await copyFile(join("site", file), join(out, file));
  }
  for (const file of ["swagger-ui.css", "swagger-ui-bundle.js", "LICENSE", "NOTICE"]) {
    await copyFile(join("node_modules/swagger-ui-dist", file), join(out, file === "LICENSE" || file === "NOTICE" ? "swagger-ui-" + file + ".txt" : file));
  }
  const entries = await readdir(out, { recursive: true, withFileTypes: true });
  const assetCount = entries.filter(entry => !entry.isDirectory() && entry.name !== "_headers").length;
  if (!selfHosted && !process.env.BENCHMARK_OUTPUT && assetCount + 1 > 100_000) throw new Error("Static asset count exceeds 100,000");
  await json(out, "v1/metadata.json", {
    publisher: "デジタル庁", catalog, terms, license: parcelKind ? "CC BY 4.0" : "PDL 1.0", processedBy: "neglegere",
    processing: "CSVの列名と値を保持し、市区町村別にJSONへ分割。全国索引では都道府県コード順、各CSV内では元の行順を保持します。",
    sources: [{ ...dataset.source, lastModified, files }],
    rowCount, dataHash, prefectureCount: all.length, generatedAt: new Date().toISOString(),
  });
  console.log(`Verified ${rowCount.toLocaleString()} rows from ${all.length} prefectures (${files.length} CSV files), ${assetCount + 1} static assets.`);
}
