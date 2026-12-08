import assert from "node:assert/strict";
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
    assert.equal(meta.detail.urlTemplate, "/v1/example/detail/{sha256}");
    assert.equal(meta.detail.shards.length, 1);
    const { detail, ...manifest } = meta;
    assert.deepEqual(manifest, {
      columns: ["code", "value"],
      columnSchemas: [{ columns: ["code", "value"], files: [] }],
      rowCount: 2,
      jsonFiles: [
        { url: "/v1/example/download/1", rowCount: 1 },
        { url: "/v1/example/download/2", rowCount: 1 },
      ],
    });
    const first = await readFile(join(out, meta.jsonFiles[0].url));
    assert.equal(first.byteLength, maxBytes);
    const second = await readFile(join(out, meta.jsonFiles[1].url));
    assert.deepEqual([...JSON.parse(first), ...JSON.parse(second)], rows);
    assert.deepEqual(Object.keys(staticDataSpec("example", "", "テスト", "https://example.test").paths),
      ["/v1/example/metadata", "/v1/example/download/{file}"]);
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});
