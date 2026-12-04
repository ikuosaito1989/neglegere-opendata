import assert from "node:assert/strict";
import test from "node:test";
import { paginateData } from "../src/api-pagination.ts";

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
