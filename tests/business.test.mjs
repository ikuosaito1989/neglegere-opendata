import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { buildBusinessData } from "../src/business-data.ts";
import { businessPageRows } from "../src/business-lookup.ts";
import worker from "../src/portal-worker.ts";

test("looks up a corporate number from the national index and paginates duplicate rows", async () => {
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
    async function get(path) {
      return worker.fetch(new Request("https://example.test" + path), {
        ASSETS: { async fetch(request) {
          try {
            const data = await readFile(join(assets, new URL(request.url).pathname));
            return new Response(data, { headers: { "Content-Type": "application/json" } });
          } catch (error) {
            if (error.code !== "ENOENT") throw error;
            return new Response(null, { status: 404 });
          }
        } },
      });
    }
    const corporations = await get("/v1/corporations?limit=1");
    const [listed] = await corporations.json();
    assert.equal(listed.corporateNumber, code);
    assert.equal(corporations.headers.get("X-Total-Count"), String(businessPageRows + 1));
    assert.equal((await get("/v1/corporations.json")).status, 404);
    assert.equal((await get("/v1/corporations/pages/1.json")).status, 404);
    const metadata = await (await get("/v1/corporations/metadata")).json();
    assert.equal(metadata.publisher, "国税庁");
    assert.equal(metadata.files[0].filename, "corporations.csv");
    assert.equal(metadata.rowCount, businessPageRows + 1);
    assert.deepEqual(metadata.jsonFiles.map(({ offset, rowCount }) => [offset, rowCount]), [
      [0, businessPageRows], [businessPageRows, 1],
    ]);
    assert.deepEqual(await (await get(new URL(metadata.jsonFiles[1].url).pathname)).json(), [listed]);
    const lookup = `/v1/corporations/${listed.corporateNumber}`;
    const first = await get(lookup + "?limit=1");
    assert.equal(first.headers.get("X-Next-Offset"), "1");
    assert.deepEqual(await first.json(), [listed]);
    const next = await get(lookup + "?limit=1&offset=1");
    assert.equal(next.headers.get("X-Next-Offset"), null);
    assert.deepEqual(await next.json(), [listed]);
    assert.equal((await get("/internal/business/corporations/1234.json")).status, 404);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});
