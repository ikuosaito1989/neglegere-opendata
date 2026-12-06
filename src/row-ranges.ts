export type Range = { path: string; start: number; count: number };
export type RangeIndex = { rowCount: number; parts: Range[] };
export type RangePage = RangeIndex & { next?: number };

export async function collectRows(
  index: RangePage,
  offset: number,
  limit: number,
  loadRows: (range: Range, start: number, count: number) => Promise<unknown[]>,
  loadIndex?: (next: number) => Promise<RangePage>,
) {
  const rows: unknown[] = [];
  let skip = offset;
  let bytes = 2;
  const encoder = new TextEncoder();
  const total = index.rowCount;
  if (offset >= total) return { rows, total };
  let indexPage = index;
  for (;;) {
    for (const range of indexPage.parts) {
      if (skip >= range.count) {
        skip -= range.count;
        continue;
      }
      const count = Math.min(limit - rows.length, range.count - skip);
      const batch = await loadRows(range, range.start + skip, count);
      if (batch.length === 0 || batch.length > count) throw new Error("Invalid data range");
      skip = 0;
      for (const row of batch) {
        bytes += encoder.encode(JSON.stringify(row)).length + Number(rows.length > 0);
        if (bytes > 1024 * 1024 && rows.length) return { rows, total };
        rows.push(row);
        if (bytes > 1024 * 1024 || rows.length === limit) return { rows, total };
      }
      if (batch.length < count) return { rows, total };
    }
    if (indexPage.next === undefined || !loadIndex) break;
    indexPage = await loadIndex(indexPage.next);
  }
  if (rows.length !== Math.min(limit, total - offset)) throw new Error("Incomplete data index");
  return { rows, total };
}

type RangeMap = Record<string, Range[]>;

function indexedRows(parts: Range[]) {
  return Response.json({ rowCount: parts.reduce((total, part) => total + part.count, 0), parts });
}

export async function loadRelatedRows(path: string, query: URLSearchParams, load: (path: string) => Promise<Response>) {
  const postCode = query.get("post_code");
  if (path === "/v1/town-postal-codes/related/post-code.json") {
    if (postCode === null) return Response.json({ error: "post_code is required" }, { status: 400 });
    const response = await load(path);
    if (!response.ok) return response;
    const { shards } = await response.json() as { shards: { first: string; last: string; path: string }[] };
    const shard = shards.find(range => range.first <= postCode && postCode <= range.last);
    if (!shard) return indexedRows([]);
    const result = await load(shard.path);
    if (!result.ok) return result;
    const ranges = await result.json() as RangeMap;
    return indexedRows(Object.hasOwn(ranges, postCode) ? ranges[postCode] : []);
  }

  if (!/^\/v1\/(towns(?:-fullset|-position)?|town-postal-codes|address-blocks(?:-position)?)\/related\/\d{6}\.json$/.test(path)) return load(path);
  const town = query.get("machiaza_id");
  if (town === null) return Response.json({ error: "machiaza_id is required" }, { status: 400 });
  const response = await load(path);
  if (!response.ok) return response;
  const index = await response.json() as { machiaza_id: RangeMap; blk_id?: Record<string, RangeMap> };
  const block = query.get("blk_id");
  const ranges = block === null ? index.machiaza_id
    : index.blk_id && Object.hasOwn(index.blk_id, town) ? index.blk_id[town] : {};
  const key = block ?? town;
  return indexedRows(Object.hasOwn(ranges, key) ? ranges[key] : []);
}
