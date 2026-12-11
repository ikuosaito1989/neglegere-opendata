import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { buildBusinessData } from "../src/business-data.ts";
import { businessPageRows } from "../src/business-lookup.ts";
import { finishStaticData, publishStaticDataset } from "../src/static-data.ts";

test("publishes all corporate rows, including duplicates and leading zeros, as static JSON", async () => {
  const root = await mkdtemp(join(tmpdir(), "business-test-"));
  try {
    const code = "0123456789012";
    execFileSync("python3", ["-c", `
import csv, io, sys, zipfile
from pathlib import Path
root = Path(sys.argv[1])
code, page_size = sys.argv[2], int(sys.argv[3])

def archive(name, rows):
    text = io.StringIO(newline="")
    csv.writer(text).writerows(rows)
    with zipfile.ZipFile(root / (name + ".zip"), "w") as out:
        out.writestr(name + ".csv", text.getvalue())

row = ["0001", code] + [""] * 28
other = ["0002", "1234567890123"] + [""] * 28
archive("corporations", [row] + [other] * (page_size - 1) + [row])
`, root, code, String(businessPageRows)]);
    const assets = join(root, "assets");
    await buildBusinessData(assets, join(root, "corporations.zip"));
    await writeFile(join(assets, "v1", "metadata.json"), "{}");
    await publishStaticDataset(assets, "corporations", "https://example.test");
    await finishStaticData(assets);
    const metadata = JSON.parse(await readFile(join(assets, "v1/corporations/metadata"), "utf8"));
    assert.equal(metadata.publisher, "国税庁");
    assert.equal(metadata.files[0].filename, "corporations.csv");
    assert.equal(metadata.allRowsUrl, "https://example.test/v1/corporations/all");
    await assert.rejects(readFile(join(assets, "v1/corporations/download/1")), { code: "ENOENT" });
    assert.deepEqual(metadata.jsonFiles, [{ url: "https://example.test/v1/corporations/all", rowCount: businessPageRows + 1 }]);
    const rows = JSON.parse(await readFile(join(assets, "v1/corporations/all"), "utf8"));
    assert.equal(rows.length, businessPageRows + 1);
    assert.equal(rows[0].corporateNumber, code);
    assert.deepEqual(rows[0], rows.at(-1));
    assert.equal(metadata.detail.key, "corporateNumber");
    const digest = createHash("sha256").update(code).digest("hex");
    const shard = metadata.detail.shards[0];
    const detailPath = new URL(metadata.detail.urlTemplate.replace("{shard}", String(shard.number)).replace("{sha256}", digest)).pathname.slice(1);
    assert.equal(shard.origin, "https://example.test");
    const detail = execFileSync("python3", ["-c", `
import sys, zipfile
with zipfile.ZipFile(sys.argv[1]) as archive:
    sys.stdout.buffer.write(archive.read(sys.argv[2]))
`, join(assets + "-details", "corporations/1.zip"), detailPath]);
    assert.deepEqual(JSON.parse(detail), [rows[0], rows.at(-1)]);
    await assert.rejects(readFile(join(assets, "v1/corporations/pages/1.json")), { code: "ENOENT" });
    await assert.rejects(readFile(join(assets, "v1/corporations.json")), { code: "ENOENT" });
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});
