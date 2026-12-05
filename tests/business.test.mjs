import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { buildBusinessData } from "../src/business-data.ts";
import { businessPageRows } from "../src/business-lookup.ts";
import worker from "../src/portal-worker.ts";

test("traverses both datasets from an original corporate number and preserves duplicate and unlinked rows", async () => {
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
archive("corporations", [row])
archive("subsidies", [["法人番号", "金額"], [code, "00123"]]
        + [["", ""]] * (page_size - 1) + [[code, "00123"]])
`, root, code, String(businessPageRows)]);
    const assets = join(root, "assets");
    for (const dataset of ["corporations", "subsidies"]) {
      await buildBusinessData(assets, dataset, join(root, dataset + ".zip"));
    }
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
    const corporations = await (await get("/v1/corporations.json")).json();
    const [listed] = await (await get(corporations.parts[0].path)).json();
    assert.equal(listed.corporateNumber, code);
    assert.deepEqual(await (await get(`/v1/corporations/${listed.corporateNumber}.json`)).json(), [listed]);
    const subsidyPath = `/v1/subsidies/${listed.corporateNumber}.json`;
    const first = await get(subsidyPath + "?limit=1");
    assert.equal(first.headers.get("X-Next-Offset"), "1");
    const [subsidy] = await first.json();
    assert.deepEqual(subsidy, { 法人番号: code, 金額: "00123" });
    const next = await get(subsidyPath + "?limit=1&offset=1");
    assert.equal(next.headers.get("X-Next-Offset"), null);
    assert.deepEqual(await next.json(), [subsidy]);
    const index = await (await get("/v1/subsidies.json")).json();
    assert.equal(index.rowCount, businessPageRows + 1);
    assert.deepEqual(await (await get(index.parts[0].path + "?limit=1&offset=1")).json(), [{ 法人番号: "", 金額: "" }]);
    assert.equal((await get("/internal/business/subsidies/1234.json")).status, 404);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});
