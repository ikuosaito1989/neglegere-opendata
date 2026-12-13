import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { gzipSync } from "node:zlib";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { finishStaticData, publishStaticDataset, staticDataSpec } from "../src/static-data.ts";

test("keeps a file above 1 MiB intact and splits on row boundaries at the hosting limit", async () => {
  const out = await mkdtemp(join(tmpdir(), "static-data-"));
  try {
    const rows = [{ code: "001", value: "日".repeat(400_000) }, { code: "002", value: "\r\n" }];
    const maxBytes = Buffer.byteLength(JSON.stringify([rows[0]]));
    assert.ok(maxBytes > 1024 * 1024);
    await mkdir(join(out, "v1/example/pages"), { recursive: true });
    await writeFile(join(out, "v1/metadata.json"), "{}");
    await writeFile(join(out, "v1/example/metadata.json"), '{"lookupKey":"code","columns":["code","value"]}');
    await writeFile(join(out, "v1/example/pages/1.json"), JSON.stringify(rows));
    await writeFile(join(out, "v1/example.json"), JSON.stringify({
      rowCount: 2,
      parts: [
        { path: "/v1/example/pages/1.json", start: 0, count: 1 },
        { path: "/v1/example/pages/1.json", start: 1, count: 1 },
      ],
    }));
    await publishStaticDataset(out, "example", "", maxBytes);
    await finishStaticData(out);
    const meta = JSON.parse(await readFile(join(out, "v1/example/metadata"), "utf8"));
    assert.equal(meta.detail.key, "code");
    assert.equal(meta.detail.urlTemplate, "/v1/example/by-key/{code}");
    assert.equal(meta.detail.example, "001");
    const { detail, ...manifest } = meta;
    assert.deepEqual(manifest, {
      columns: ["code", "value"],
      columnSchemas: [{ columns: ["code", "value"], files: [] }],
      rowCount: 2,
      jsonFiles: [
        { url: "/v1/example/files/1", rowCount: 1 },
        { url: "/v1/example/files/2", rowCount: 1 },
      ],
    });
    await assert.rejects(readFile(join(out, "v1/example/download/1")), { code: "ENOENT" });
    const first = await readFile(join(out, meta.jsonFiles[0].url));
    assert.equal(first.byteLength, maxBytes);
    const second = await readFile(join(out, meta.jsonFiles[1].url));
    assert.deepEqual([...JSON.parse(first), ...JSON.parse(second)], rows);
    assert.deepEqual(Object.keys(staticDataSpec("example", "", "テスト", "https://example.test").paths),
      ["/v1/example/files/{file}", "/v1/example/metadata"]);
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});

test("parcel details reuse the full data without changing the original row order", async () => {
  const out = await mkdtemp(join(tmpdir(), "parcel-detail-"));
  try {
    const slug = "parcels";
    const rows = [
      { lg_code: "011011", id: "001" },
      { lg_code: "011020", id: "002" },
      { lg_code: "011011", id: "003" },
    ];
    await mkdir(join(out, "v1"), { recursive: true });
    await writeFile(join(out, "v1/parcels.json"), JSON.stringify(rows));
    await writeFile(join(out, "v1/metadata.json"), JSON.stringify({ columns: ["lg_code", "id"] }));
    await publishStaticDataset(out, slug, "", undefined, "v1/metadata.json", "lg_code");
    await finishStaticData(out);
    const read = async path => JSON.parse(await readFile(join(out, path), "utf8"));
    const meta = await read("/v1/parcels/metadata");
    const all = await Promise.all(meta.jsonFiles.map(file => read(file.url)));
    assert.deepEqual(all.flat(), rows);
    const detail = await read("/v1/parcels/by-lg-code/011011");
    const parts = await Promise.all(detail.jsonFiles.map(read));
    assert.deepEqual(parts.flat(), [rows[0], rows[2]]);
    assert.deepEqual(await read("/v1/parcels/by-lg-code/011020"), [rows[1]]);
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});

test("GIS downloads and keyed details preserve original coordinate precision", async () => {
  const out = await mkdtemp(join(tmpdir(), "gis-detail-"));
  const rows = '[{"code":"001","feature":{"geometry":{"coordinates":[143.653343543290788,42.80978281370659]}}}]';
  try {
    const path = "v1/example/features-1.json.gz";
    await mkdir(join(out, "v1/example"), { recursive: true });
    await writeFile(join(out, path), gzipSync(rows));
    await writeFile(join(out, "v1/example.json"), JSON.stringify({
      rowCount: 1, parts: [{ path: "/" + path, start: 0, count: 1 }],
    }));
    await writeFile(join(out, "v1/example/metadata.json"), JSON.stringify({
      files: [{ filename: "example.zip", url: "https://example.test/example.zip" }],
      geoLayers: [{ file: "example.zip", columns: ["code"] }],
      lookupKey: "code",
    }));
    await publishStaticDataset(out, "example", "");
    assert.equal(await readFile(join(out, "v1-static/example/all"), "utf8"), rows);
    const detail = execFileSync("python3", [
      "-c", "from sys import argv; from zipfile import ZipFile; print(ZipFile(argv[1]).read(argv[2]).decode())",
      join(out + "-details", "example/1.zip"), "v1/example/by-key/001",
    ], { encoding: "utf8" });
    assert.equal(detail.trim(), rows);
  } finally {
    await rm(out, { recursive: true, force: true });
    await rm(out + "-details", { recursive: true, force: true });
  }
});

test("weather details accept the exact station number from the complete dataset", async () => {
  const out = await mkdtemp(join(tmpdir(), "weather-detail-"));
  try {
    const slug = "weather-maximum-temperature";
    const folder = join(out, "v1", slug);
    const rows = [
      { 観測所番号: "01001", 地点: "観測所A", 気温: "6.2" },
      { 観測所番号: "11001", 地点: "観測所B", 気温: "8.1" },
      { 観測所番号: "01001", 地点: "観測所A", 気温: "7.4" },
    ];
    await mkdir(folder, { recursive: true });
    await writeFile(join(out, "v1", slug + ".json"), JSON.stringify(rows));
    await writeFile(join(folder, "metadata.json"), JSON.stringify({
      publisher: "気象庁", columns: Object.keys(rows[0]), lookupKey: "観測所番号",
    }));
    assert.equal(await publishStaticDataset(out, slug, ""), true);
    await writeFile(join(out, "v1/metadata.json"), "{}");
    await finishStaticData(out);
    const root = out;
    const read = async path => JSON.parse(await readFile(join(root, path), "utf8"));
    const metadata = await read(`v1/${slug}/metadata`);
    const all = await read(metadata.allRowsUrl);
    const code = all[0].観測所番号;
    assert.equal(metadata.detail.example, code);
    assert.deepEqual(await read(metadata.detail.urlTemplate.replace("{観測所番号}", code)), [rows[0], rows[2]]);
    const spec = staticDataSpec(slug, "", "最高気温", "https://example.test", true, metadata.detail);
    const station = spec.paths[`/v1/${slug}/by-station/{観測所番号}`];
    assert.equal(station.get.parameters[0].schema.default, code);
    assert.equal(station.get.parameters[0].name, "観測所番号");
    assert.equal(spec.paths[metadata.allRowsUrl].get.responses["200"].links.detail.operationId, station.get.operationId);
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});

test("details preserve date and Japanese keys as URL path parameters", async () => {
  const out = await mkdtemp(join(tmpdir(), "source-key-detail-"));
  const selfHostedOut = await mkdtemp(join(tmpdir(), "source-key-detail-self-hosted-"));
  try {
    const slug = "source-keys";
    const folder = join(out, "v1", slug);
    const rows = [{ code: "2026/1/2" }, { code: "生第001号" }, { code: "#ref-1" }, { code: "診療科目\\n外科" }, { code: "診療科目\n外科" }];
    await mkdir(folder, { recursive: true });
    await writeFile(join(out, "v1", slug + ".json"), JSON.stringify(rows));
    await writeFile(join(folder, "metadata.json"), JSON.stringify({ columns: ["code"], lookupKey: "code" }));
    await publishStaticDataset(out, slug, "https://example.test");
    const metadata = JSON.parse(await readFile(join(out, "v1-static", slug, "metadata"), "utf8"));
    for (const row of rows) {
      const url = new URL(metadata.detail.urlTemplate.replace("{code}", encodeURIComponent(row.code)));
      const entry = decodeURIComponent(url.pathname.slice(1));
      const detail = execFileSync("python3", [
        "-c", "from sys import argv; from zipfile import ZipFile; print(ZipFile(argv[1]).read(argv[2]).decode())",
        join(out + "-details", slug, "1.zip"), entry,
      ], { encoding: "utf8" });
      assert.deepEqual(JSON.parse(detail), [row]);
    }
    const profile = process.env.BUILD_PROFILE;
    try {
      process.env.BUILD_PROFILE = "self-hosted";
      await mkdir(join(selfHostedOut, "v1", slug), { recursive: true });
      await writeFile(join(selfHostedOut, "v1", slug + ".json"), JSON.stringify(rows));
      await writeFile(join(selfHostedOut, "v1", slug, "metadata.json"), JSON.stringify({ columns: ["code"], lookupKey: "code" }));
      await publishStaticDataset(selfHostedOut, slug, "https://example.test");
      const details = join(selfHostedOut, "v1-static", slug, "by-key");
      assert.deepEqual(JSON.parse(await readFile(join(details, "2026", "1", "2"))), [rows[0]]);
      assert.deepEqual(JSON.parse(await readFile(join(details, "生第001号"))), [rows[1]]);
      assert.deepEqual(JSON.parse(await readFile(join(details, "診療科目\\n外科"))), [rows[3]]);
      assert.deepEqual(JSON.parse(await readFile(join(details, "診療科目\n外科"))), [rows[4]]);
    } finally {
      if (profile === undefined) delete process.env.BUILD_PROFILE;
      else process.env.BUILD_PROFILE = profile;
    }
  } finally {
    await rm(out, { recursive: true, force: true });
    await rm(out + "-details", { recursive: true, force: true });
    await rm(selfHostedOut, { recursive: true, force: true });
    await rm(selfHostedOut + "-details", { recursive: true, force: true });
  }
});

test("null source keys remain in full data without an invented detail key", async () => {
  const root = await mkdtemp(join(tmpdir(), "null-source-key-"));
  const downloads = join(root, "downloads");
  const assets = join(root, "assets", "v1-static", "example");
  try {
    await mkdir(downloads, { recursive: true });
    await writeFile(join(downloads, "1"), JSON.stringify([
      { sourceKey: "001", value: "matched" },
      { sourceKey: null, value: "still in full data" },
      { sourceKey: "", value: "also in full data" },
    ]));
    execFileSync("python3", [
      "src/build-static-details.py", downloads, "example", "sourceKey", join(root, "archives"), assets, String(1024 * 1024),
    ]);
    assert.deepEqual(JSON.parse(await readFile(join(assets, "by-key/001"), "utf8")), [
      { sourceKey: "001", value: "matched" },
    ]);
    assert.equal((await readFile(join(downloads, "1"), "utf8")).includes("still in full data"), true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("detail builds reject source keys that exceed a static path component", async () => {
  const root = await mkdtemp(join(tmpdir(), "long-source-key-"));
  const downloads = join(root, "downloads");
  try {
    await mkdir(downloads, { recursive: true });
    await writeFile(join(downloads, "1"), JSON.stringify([{ sourceKey: "日".repeat(86) }]));
    assert.throws(() => execFileSync("python3", [
      "src/build-static-details.py", downloads, "example", "sourceKey", join(root, "archives"), join(root, "assets"), String(1024 * 1024),
    ], { stdio: "ignore" }), /Command failed: python3/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
