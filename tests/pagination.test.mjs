import assert from "node:assert/strict";
import test from "node:test";
import { paginateAssets, paginateData } from "../src/api-pagination.ts";

const request = (query, data, method = "GET") => paginateData(
  new Request("https://example.test/v1/items.json?" + query, { method }),
  async () => Response.json(data),
);

test("limits UTF-8 bytes and continues at the next whole row", async () => {
  const rows = Array.from({ length: 500 }, (_, index) => ({ index, value: "地".repeat(1024) }));
  const first = await request("limit=500", rows);
  const text = await first.text();
  const page = JSON.parse(text);
  assert.ok(Buffer.byteLength(text) <= 1048576);
  assert.ok(page.length < 500);
  const nextOffset = first.headers.get("X-Next-Offset");
  assert.equal(nextOffset, String(page.length));
  const next = await request("limit=500&offset=" + nextOffset, rows);
  assert.deepEqual([...page, ...await next.json()], rows);
});

test("paginates nested indexes and retains their response shape", async () => {
  const index = { rowCount: 2, parts: [{ count: 2 }], machiaza_id: { "0001": [{ start: 0 }, { start: 1 }] } };
  const page = await request("limit=1&offset=2", index);
  assert.deepEqual(await page.json(), { rowCount: 2, parts: [], machiaza_id: { "0001": [{ start: 1 }] } });
  assert.equal(page.headers.get("X-Next-Offset"), null);
  assert.equal((await request("limit=501", index)).status, 400);
  assert.equal((await request("offset=-1", index)).status, 400);
  assert.equal((await request("limit=1", ["x".repeat(1048576)])).status, 422);
  const head = await request("limit=1", ["a", "b"], "HEAD");
  assert.equal(head.headers.get("X-Next-Offset"), "1");
  assert.equal(await head.text(), "");
});

test("canonical data uses one offset across internal files and preserves legacy indexes", async () => {
  const path = "https://example.test/v1/towns";
  const index = { rowCount: 5, parts: [
    { path: "/v1/towns/011011/2.json", start: 1, count: 2 },
    { path: "/v1/towns/011011/3.json", start: 0, count: 3 },
  ] };
  const files = {
    "/v1/towns/011011/2.json": ["skip", "a", "b"],
    "/v1/towns/011011/3.json": ["c", "d", "e"],
  };
  const load = async () => Response.json(index);
  const seen = [];
  const asset = async url => {
    if (url === "/internal/business/list-fields.json") return new Response(null, { status: 404 });
    seen.push(url);
    return Response.json(files[url]);
  };
  const first = await paginateAssets(new Request(path + "?limit=2&offset=1"), load, asset);
  assert.deepEqual(await first.json(), ["b", "c"]);
  assert.equal(first.headers.get("X-Total-Count"), "5");
  assert.equal(first.headers.get("X-Next-Offset"), "3");
  assert.deepEqual(seen, Object.keys(files));

  seen.length = 0;
  const last = await paginateAssets(new Request(path + "?offset=3"), load, asset);
  assert.deepEqual(await last.json(), ["d", "e"]);
  assert.equal(last.headers.get("X-Next-Offset"), null);
  assert.deepEqual(seen, ["/v1/towns/011011/3.json"]);

  const legacy = await paginateAssets(new Request(path + ".json"), load, asset);
  assert.deepEqual(await legacy.json(), index);
});

test("delegated row retrieval can continue through a paginated legacy index", async () => {
  const portal = (await import("../src/portal-worker.ts")).default;
  const parts = [
    { path: "/v1/parcels/011011/1.json", start: 0, count: 2 },
    { path: "/v1/parcels/011011/2.json", start: 0, count: 3 },
  ];
  const files = [["a", "b"], ["c", "d", "e"]];
  const env = { PARCELS: { async fetch(request) {
    const url = new URL(request.url);
    const offset = Number(url.searchParams.get("offset"));
    const limit = Number(url.searchParams.get("limit"));
    if (url.pathname === "/v1/parcels") return Response.json({ rowCount: 5, parts });
    if (url.pathname === "/v1/parcels.json") {
      const headers = offset === 0 ? { "X-Next-Offset": "1" } : {};
      return Response.json({ rowCount: 5, parts: parts.slice(offset, offset + 1) }, { headers });
    }
    const file = files[parts.findIndex(part => part.path === url.pathname)];
    return Response.json(file.slice(offset, offset + limit));
  } } };
  const response = await portal.fetch(new Request("https://example.test/v1/parcels?limit=2&offset=2"), env);
  assert.deepEqual(await response.json(), ["c", "d"]);
  assert.equal(response.headers.get("X-Total-Count"), "5");
  assert.equal(response.headers.get("X-Next-Offset"), "4");
});

test("childcare details use the source key verbatim and include the CSV header", async () => {
  const portal = (await import("../src/portal-worker.ts")).default;
  const { catalogBucket } = await import("../src/business-lookup.ts");
  const key = "事業所番号";
  const columns = [key, "備考", "備考"];
  const identifier = "../001.json";
  const rows = [identifier, "", identifier].map((value, index) => ({
    file: 1, [key]: value, values: [value, "", String(index)],
  }));
  const base = "/v1/childcare-facilities";
  const assets = new Map([
    [base + "/metadata.json", { lookupKey: key, files: [{ id: 1, schema: 1 }], schemas: [{ id: 1, columns }] }],
    [base + "/pages/1.json", rows],
    [`/internal/business/childcare-facilities/${catalogBucket(identifier)}.json`, { [identifier]: [0, 2] }],
    ["/internal/business/childcare-facilities/0.json", { "": [1] }],
  ]);
  const env = { ASSETS: { async fetch(request) {
    const data = assets.get(new URL(request.url).pathname);
    return data ? Response.json(data) : new Response(null, { status: 404 });
  } } };
  const lookup = (value, offset) => portal.fetch(new Request(
    "https://example.test" + base + "/lookup?" + new URLSearchParams({ [key]: value, limit: "1", offset }),
  ), env);

  const first = await lookup(identifier, "0");
  assert.equal(first.headers.get("X-Next-Offset"), "1");
  assert.deepEqual(await first.json(), [{ ...rows[0], columns }]);
  assert.deepEqual(await (await lookup(identifier, "1")).json(), [{ ...rows[2], columns }]);
  assert.deepEqual(await (await lookup("", "0")).json(), [{ ...rows[1], columns }]);
});

test("primary list pagination retains the source key and full detail route", async () => {
  const portal = (await import("../src/portal-worker.ts")).default;
  const base = "/v1/prefectures";
  const source = [
    { lg_code: "010006", pref: "北海道", pref_kana: "ほっかいどう" },
    { lg_code: "020001", pref: "青森県", pref_kana: "あおもりけん" },
  ];
  const files = {
    [base + ".json"]: source,
    [base + "/020001.json"]: [source[1]],
    "/internal/business/list-fields.json": {
      [base]: ["lg_code", "pref"],
    },
  };
  const env = { ASSETS: { async fetch(request) {
    const asset = files[new URL(request.url).pathname];
    return asset ? Response.json(asset) : new Response(null, { status: 404 });
  } } };
  const get = path => portal.fetch(new Request("https://example.test" + path), env);
  const first = await get(base + "?limit=1");
  assert.equal(first.headers.get("X-Next-Offset"), "1");
  assert.equal(first.headers.get("X-Total-Count"), "2");
  assert.deepEqual(await first.json(), [{ lg_code: "010006", pref: "北海道" }]);
  const [row] = await (await get(base + "?limit=1&offset=1")).json();
  assert.deepEqual(row, { lg_code: "020001", pref: "青森県" });
  assert.deepEqual(await (await get(base + "/" + row.lg_code)).json(), [source[1]]);
  assert.equal((await get(base + "/summary")).status, 404);
});

test("Swagger orders complete data before detail and other operations", async () => {
  const { orderOperations } = await import("../src/pagination-openapi.ts");
  const base = "/v1/towns";
  const paths = Object.fromEntries([
    base + "/metadata", base + "/related/{lg_code}", base + "/{lg_code}", base,
  ].map(path => [path, {}]));
  assert.deepEqual(Object.keys(orderOperations(paths, base, true)), [
    base + "/{lg_code}", base + "/related/{lg_code}", base + "/metadata", base,
  ]);
  const catalog = "/v1/schools";
  const routes = { [catalog + "/metadata"]: {}, [catalog + "/lookup"]: {}, [catalog]: {} };
  assert.deepEqual(Object.keys(orderOperations(routes, catalog)), [catalog, catalog + "/lookup", catalog + "/metadata"]);
});

test("metadata links download complete JSON in index order", async () => {
  const portal = (await import("../src/portal-worker.ts")).default;
  const base = "/v1/schools";
  const assets = {
    [base + ".json"]: { parts: [
      { path: base + "/pages/1.json", start: 1, count: 1 },
      { path: base + "/pages/2.json", start: 0, count: 1 },
    ] },
    [base + "/metadata.json"]: { lookupKey: "code", files: Array.from({ length: 100 }, (_, id) => ({ id })) },
    [base + "/pages/1.json"]: [{ code: "skip" }, { code: "001", detail: "原本" }],
    [base + "/pages/2.json"]: [{ code: "002", detail: "原本" }],
  };
  const env = { ASSETS: { async fetch(request) {
    const asset = assets[new URL(request.url).pathname];
    return asset ? Response.json(asset) : new Response(null, { status: 404 });
  } } };
  const get = path => portal.fetch(new Request("https://example.test" + path), env);
  const metadata = await (await get(base + "/metadata")).json();
  assert.equal(metadata.lookupKey, "code");
  assert.deepEqual(metadata.jsonFiles, [
    { url: "https://example.test" + base + "/download/1", offset: 0, rowCount: 1 },
    { url: "https://example.test" + base + "/download/2", offset: 1, rowCount: 1 },
  ]);
  assert.equal(metadata.files.length, 98);
  assert.deepEqual((await (await get(base + "/metadata?offset=100")).json()).files, [{ id: 98 }, { id: 99 }]);
  const files = await Promise.all(metadata.jsonFiles.map(file => get(new URL(file.url).pathname)));
  assert.match(files[0].headers.get("Content-Disposition"), /attachment/);
  assert.deepEqual((await Promise.all(files.map(file => file.json()))).flat(), [
    { code: "001", detail: "原本" }, { code: "002", detail: "原本" },
  ]);
  assert.equal((await get(base + "/download/3")).status, 404);
  assert.equal((await get(base + "/pages/1.json")).status, 404);
});

test("delegated dataset downloads use the worker's own data and metadata", async () => {
  const portal = (await import("../src/portal-worker.ts")).default;
  const worker = (await import("../src/worker.ts")).default;
  const base = "/v1/parcels";
  const row = { lg_code: "131016", prc_id: "001" };
  const files = {
    "/v1/metadata.json": { rowCount: 1 },
    "/apis/parcels/openapi": { paths: {} },
    [base + ".json"]: { rowCount: 1, parts: [{ path: base + "/131016/1.json", start: 0, count: 1 }] },
    [base + "/131016/1.json"]: [row],
  };
  const ASSETS = { async fetch(request) {
    const data = files[new URL(request.url).pathname];
    return data ? Response.json(data) : new Response(null, { status: 404 });
  } };
  const env = { PARCELS: { fetch: request => worker.fetch(request, { ASSETS }) } };
  const metadata = await portal.fetch(new Request("https://example.test" + base + "/metadata"), env);
  const body = await metadata.json();
  assert.equal(body.rowCount, 1);
  assert.deepEqual(body.jsonFiles, [{ url: "https://example.test" + base + "/download/1", offset: 0, rowCount: 1 }]);
  const spec = await portal.fetch(new Request("https://example.test/apis/parcels/openapi"), env);
  assert.ok((await spec.json()).paths[base + "/metadata"].get);
  const download = await portal.fetch(new Request(body.jsonFiles[0].url), env);
  assert.deepEqual(await download.json(), [row]);
});
