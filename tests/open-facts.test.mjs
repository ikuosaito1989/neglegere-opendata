import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { buildOpenFacts, verifyOpenFacts } from "../src/build-open-facts.ts";

function jan(prefix) {
  const sum = [...prefix].reverse().reduce((s, digit, i) => s + Number(digit) * (i % 2 === 0 ? 3 : 1), 0);
  return prefix + String((10 - sum % 10) % 10);
}
test("four sources preserve selected original columns, literal quotes, duplicates and empty cells", async () => {
  const root = await mkdtemp(join(tmpdir(), "open-facts-test-"));
  const raw = join(root, "raw"), directory = join(root, "output");
  await mkdir(raw);
  const code = jan("490123456789"), short = jan("4512345");
  const foreign = ["1234567", "01234567890", "400123456789", "0001234567890"].map(jan);
  const foreignInvalid = foreign[1].slice(0, -1) + String((Number(foreign[1].at(-1)) + 1) % 10);
  const excluded = jan("600123456789");
  const invalid = code.slice(0, -1) + String((Number(code.at(-1)) + 1) % 10);
  try {
    for (const id of ["food", "beauty", "products", "petfood"]) {
      const header = (id === "food" ? "code\tproduct_name\tbrands" : "code\tproduct_name\tquantity") + "\tcountries_tags";
      const text = [header, `${code}\t"商品名"\t\t`, `${short}\t別の商品\t001\ten:france,en:japan`, `${invalid}\t対象外\t\ten:japan`, ...foreign.map((barcode, i) => `${barcode}\t輸入 ${i}\t\ten:france,en:japan`), `${foreign[1]}\t重複\t\ten:japan`, `${excluded}\ten:japan\t\ten:japan-extra`, `${foreignInvalid}\t不正\t\ten:japan`, `${excluded}\t対象外\t\ten:us`].join("\n") + "\n";
      await writeFile(join(raw, id + ".gz"), gzipSync(text));
    }
    const meta = await buildOpenFacts({ directory, raw, reuseRaw: true });
    assert.equal(meta.rowCount, 28);
    assert.equal(meta.distinctJanCount, 6);
    assert.equal(meta.distinctBarcodeCount, 6);
    assert.equal(meta.distinctJapaneseJanCount, 2);
    assert.equal(meta.distinctJapanSalesAdditionalCount, 4);
    assert.ok(meta.files.every(file => file.japaneseJanRowCount === 2 && file.japanSalesAdditionalRowCount === 5));
    assert.equal(meta.detail.key, "code");
    const base = join(directory, "v1", "open-facts-jan");
    const details = JSON.parse(await readFile(join(base, "by-key", code), "utf8"));
    assert.deepEqual(details.map(row => row._source), ["food", "beauty", "products", "petfood"]);
    assert.equal(details[0].product_name, '"商品名"');
    assert.equal(details[0].brands, "");
    assert.equal(details[1].quantity, "");
    assert.deepEqual(JSON.parse(await readFile(join(base, "by-key", short), "utf8")).map(row => row.code), Array(4).fill(short));
    for (const barcode of foreign) {
      const rows = JSON.parse(await readFile(join(base, "by-key", barcode), "utf8"));
      assert.equal(rows.length, barcode === foreign[1] ? 8 : 4);
      assert.ok(rows.every(row => row.code === barcode));
    }
    await assert.rejects(readFile(join(base, "by-key", excluded)), {code: "ENOENT"});
    await assert.rejects(readFile(join(base, "by-key", foreignInvalid)), {code: "ENOENT"});
    assert.equal(JSON.parse(await readFile(join(directory, "apis", "open-facts-jan", "openapi"), "utf8")).paths["/v1/open-facts-jan/by-key/{code}"].get.parameters[0].name, "code");
    await writeFile(join(base, "by-key", code), "[]");
    await assert.rejects(verifyOpenFacts(directory, raw));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("portal requires the published verification record to match the exact Open Facts build", async () => {
  const { readPublishedOpenFacts } = await import("../src/build-open-facts.ts");
  const configs = JSON.parse(await readFile("data/open-facts-sources.json", "utf8"));
  const files = configs.map((source, i) => ({url: source.download, filename: source.download.split("/").at(-1), sha256: String(i).repeat(64)}));
  const metadata = {rowCount: 4, buildHash: "a".repeat(64), files};
  const proof = {slug: "open-facts-jan", rowCount: 4, buildHash: metadata.buildHash, sourceFiles: files};
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async url => Response.json(url.includes("/verification") ? proof : metadata);
    assert.equal((await readPublishedOpenFacts()).metadata.buildHash, metadata.buildHash);
    proof.buildHash = "b".repeat(64);
    await assert.rejects(readPublishedOpenFacts(), /different snapshots/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
