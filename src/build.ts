import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { parse } from "csv-parse/sync";
import { unzipSync } from "fflate";

const out = "dist";
const catalog = "https://dataset.address-br.digital.go.jp/";
const terms = "https://www.digital.go.jp/policies/base_registry_address_tos";

async function download(kind: "pref" | "city") {
  const filename = "mt_" + kind + "_all.csv";
  const url = "https://data.address-br.digital.go.jp/mt_" + kind + "/" + filename + ".zip";
  let response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (response.status === 403) {
    // The distribution hostname returns 403 from GitHub-hosted runners.
    await response.body?.cancel();
    const origin = "https://gov-csv-export-public.s3.ap-northeast-1.amazonaws.com";
    response = await fetch(new URL(new URL(url).pathname, origin), {
      signal: AbortSignal.timeout(60_000),
    });
  }
  if (!response.ok) throw new Error(response.url + " returned " + response.status);
  const entry = unzipSync(new Uint8Array(await response.arrayBuffer()))[filename];
  if (!entry) throw new Error("Missing " + filename);
  let sourceColumns: string[] = [];
  const rows = parse(new TextDecoder("utf-8", { fatal: true }).decode(entry), {
    bom: true,
    columns(headers: string[]) {
      if (!headers.includes("lg_code")) throw new Error(filename + " is missing lg_code");
      if (new Set(headers).size !== headers.length || headers.some(header => header === "")) {
        throw new Error(filename + " must have unique, nonempty column names");
      }
      sourceColumns = headers;
      return headers;
    },
    skip_empty_lines: true,
  }) as Record<string, string>[];
  return { rows, columns: sourceColumns, csv: entry, url, lastModified: response.headers.get("last-modified") };
}

async function save(path: string, data: string | Uint8Array) {
  const file = join(out, path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, data);
}

async function json(path: string, data: unknown) {
  await save(path, JSON.stringify(data, null, 2) + "\n");
}

const textField = (description: string, example: string) => ({ type: "string", description, example });
const prefCode = { ...textField("都道府県コード", "14"), pattern: "^[0-9]{2}$" };
const cityCode = { ...textField("自治体コード（チェックデジットを除く）", "14100"), pattern: "^[0-9]{5}$" };
const [prefSource, citySource] = await Promise.all([
  download("pref"),
  download("city"),
]);

// Document every upstream column, including additions made by the publisher.
function sourceSchema(columns: string[]) {
  return {
    type: "object",
    description: "公式 CSV の1行。すべての列名と値を保持します。空欄は空文字です。",
    required: columns,
    properties: Object.fromEntries(columns.map(column => [column, { type: "string" }])),
    additionalProperties: false,
  };
}

const schemas = {
  Prefecture: sourceSchema(prefSource.columns),
  City: sourceSchema(citySource.columns),
};

function specPath(summary: string, model: keyof typeof schemas, parameter?: { name: string; schema: typeof prefCode }) {
  return {
    get: {
      summary,
      ...(parameter && { parameters: [{ ...parameter, in: "path", required: true }] }),
      responses: {
        "200": {
          description: "一致する公式 CSV の行を、元の順序で返します。",
          content: { "application/json": { schema: { type: "array", items: { $ref: "#/components/schemas/" + model } } } },
        },
        ...(parameter && { "404": { description: "指定されたコードのデータがありません" } }),
      },
    },
  };
}

const sourceCsvPath = {
  get: {
    summary: "公式 CSV を取得",
    responses: {
      "200": { description: "配布元 CSV の原本", content: { "text/csv": { schema: { type: "string", format: "binary" } } } },
    },
  },
};

const datasets = [
  {
    slug: "prefectures",
    title: "都道府県 API",
    description: "公式 CSV の都道府県マスターを全件取得したり、コードで調べたりできます。",
    paths: {
      "/v1/prefectures.json": specPath("都道府県一覧", "Prefecture"),
      "/v1/prefectures/{prefectureCode}.json": specPath("コードに一致する都道府県の行", "Prefecture", { name: "prefectureCode", schema: prefCode }),
      "/v1/source/prefectures.csv": sourceCsvPath,
    },
  },
  {
    slug: "cities",
    title: "市区町村 API",
    description: "公式 CSV の市区町村マスターを全件取得したり、都道府県別やコードで調べたりできます。",
    paths: {
      "/v1/source/cities.json": specPath("市区町村一覧（全国）", "City"),
      "/v1/prefectures/{prefectureCode}/cities.json": specPath("都道府県別の市区町村一覧", "City", { name: "prefectureCode", schema: prefCode }),
      "/v1/cities/{cityCode}.json": specPath("コードに一致する市区町村の行", "City", { name: "cityCode", schema: cityCode }),
      "/v1/source/cities.csv": sourceCsvPath,
    },
  },
];

async function fingerprint(directory: string) {
  const files = await readdir(directory, { recursive: true, withFileTypes: true });
  const paths = files.filter(file => file.isFile()).map(file => join(file.parentPath, file.name)).sort();
  if (paths.length + 1 > 20_000) throw new Error("Static asset count exceeds 20,000");
  const hash = createHash("sha256");
  for (const path of paths) {
    const bytes = await readFile(path);
    if (bytes.length > 25 * 1024 * 1024) throw new Error(path + " exceeds 25 MiB");
    hash.update(JSON.stringify([relative(directory, path), bytes.length]));
    hash.update(bytes);
  }
  return hash.digest("hex");
}

for (const source of [prefSource, citySource]) {
  if (source.rows.length === 0 || source.rows.some(row => !/^\d{6}$/.test(row.lg_code))) {
    throw new Error("Missing rows or invalid official codes in " + source.url);
  }
}
const prefecturesByCode = Map.groupBy(prefSource.rows, row => row.lg_code.slice(0, 2));
const citiesByPrefecture = Map.groupBy(citySource.rows, row => row.lg_code.slice(0, 2));
const citiesByCode = Map.groupBy(citySource.rows, row => row.lg_code.slice(0, 5));

await rm(out, { recursive: true, force: true });
await json("v1/source/prefectures.json", prefSource.rows);
await json("v1/source/cities.json", citySource.rows);
await save("v1/source/prefectures.csv", prefSource.csv);
await save("v1/source/cities.csv", citySource.csv);
await json("v1/prefectures.json", prefSource.rows);
for (const [code, rows] of prefecturesByCode) {
  await json("v1/prefectures/" + code + ".json", rows);
}
for (const [code, rows] of citiesByPrefecture) {
  await json("v1/prefectures/" + code + "/cities.json", rows);
}
for (const [code, rows] of citiesByCode) {
  await json("v1/cities/" + code + ".json", rows);
}

function page(title: string, content: string, swagger = false) {
  return `<!doctype html>
<html lang="ja">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  ${swagger ? '<link rel="stylesheet" href="/swagger-ui.css">' : ""}
  <link rel="stylesheet" href="/styles.css">
</head>
<body>
  <header><div class="shell"><a class="brand" href="/">neglegere <span>opendata</span></a></div></header>
  <main class="shell">${content}</main>
  <footer class="shell">デジタル庁の<a href="${catalog}">アドレス・ベース・レジストリ</a>を neglegere が加工して作成。 <a href="${terms}">利用規約</a> · <a href="/v1/metadata.json">データの出典と更新情報</a></footer>
</body>
</html>`;
}

await save("index.html", page("オープンデータ API | neglegere", `
  <h1>オープンデータ API</h1>
  <p class="intro">日本の行政マスターデータを JSON で取得できます。登録や API キーは不要です。</p>
  <ul class="catalog">
    ${datasets.map(dataset => `<li><a href="/apis/${dataset.slug}/"><h2>${dataset.title}</h2><p>${dataset.description}</p><span>API 仕様を開く</span></a></li>`).join("\n")}
  </ul>`));

for (const dataset of datasets) {
  const base = "apis/" + dataset.slug;
  await save(base + "/index.html", page(dataset.title + " | neglegere", `
    <nav aria-label="パンくず"><a href="/">API 一覧</a></nav>
    <h1>${dataset.title}</h1>
    <p class="intro">${dataset.description}</p>
    <p><a href="openapi.json">OpenAPI JSON</a></p>
    <div id="swagger-ui"></div>
    <script src="/swagger-ui-bundle.js" defer></script>
    <script src="/swagger-init.js" defer></script>`, true));
  await json(base + "/openapi.json", {
    openapi: "3.0.3",
    info: { title: dataset.title, version: "1.0.0", description: "操作を開いて Try it out を選ぶと、このプレビューの API にリクエストできます。" },
    servers: [{ url: "/" }],
    paths: dataset.paths,
    components: { schemas },
  });
}

for (const file of ["styles.css", "swagger-init.js", "_headers"]) {
  await copyFile(join("site", file), join(out, file));
}
for (const file of ["swagger-ui.css", "swagger-ui-bundle.js", "LICENSE", "NOTICE"]) {
  await copyFile(join("node_modules/swagger-ui-dist", file), join(out, file === "LICENSE" || file === "NOTICE" ? "swagger-ui-" + file + ".txt" : file));
}

const sources = [
  { name: "都道府県マスター", url: prefSource.url, lastModified: prefSource.lastModified },
  { name: "市区町村マスター", url: citySource.url, lastModified: citySource.lastModified },
];
await json("v1/metadata.json", {
  publisher: "デジタル庁",
  catalog,
  terms,
  license: "PDL 1.0",
  processedBy: "neglegere",
  processing: "JSON は元 CSV の列名と値を文字列のまま保持し、コード指定時は一致する全行を元の順序で返す。CSV は原本のまま配信。",
  sources,
  dataHash: createHash("sha256")
    .update(JSON.stringify([prefSource, citySource].map(source => createHash("sha256").update(source.csv).digest("hex"))))
    .digest("hex"),
});
const hash = await fingerprint(out);
await json("v1/metadata.json", {
  ...JSON.parse(await readFile(join(out, "v1/metadata.json"), "utf8")),
  buildHash: hash,
  generatedAt: new Date().toISOString(),
});
console.log("Built " + prefSource.rows.length + " prefectures and " + citySource.rows.length + " municipalities (" + hash + ")");
