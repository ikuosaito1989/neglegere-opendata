import { collectRows, type Range, type RangePage } from "./row-ranges.ts";
import { isCanonicalDataRequest } from "./api-routes.ts";

const maxBytes = 1024 * 1024;
const maxLimit = 500;
const defaultLimit = 100;
const encoder = new TextEncoder();

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };
type Entry = { path: string[]; value: Json };

export function isDataRequest(path: string) {
  return (path.startsWith("/v1/") && path.endsWith(".json")) || isCanonicalDataRequest(path);
}

function integer(query: URLSearchParams, name: string, fallback: number) {
  const values = query.getAll(name);
  if (values.length === 0) return fallback;
  if (values.length !== 1 || !/^\d+$/.test(values[0])) return NaN;
  const value = Number(values[0]);
  return Number.isSafeInteger(value) ? value : NaN;
}

// Object-shaped indexes keep their keys and scalar metadata. Offset counts the
// entries in their arrays in document order, including nested lookup ranges.
function* entries(object: JsonObject, parent: string[] = []): Generator<Entry> {
  for (const [key, value] of Object.entries(object)) {
    const path = [...parent, key];
    if (Array.isArray(value)) {
      for (const item of value) yield { path, value: item };
    } else if (value && typeof value === "object") {
      yield* entries(value, path);
    }
  }
}

function select(document: Json[] | JsonObject, offset: number, limit: number) {
  if (Array.isArray(document)) {
    const rows = document.slice(offset, offset + limit);
    return {
      total: document.length,
      serialize: (count: number) => JSON.stringify(rows.slice(0, count)),
    };
  }

  const selected: Entry[] = [];
  let total = 0;
  for (const entry of entries(document)) {
    if (total >= offset && selected.length < limit) selected.push(entry);
    total++;
  }
  const serialize = (count: number) => {
    const page: JsonObject = Object.create(null);
    for (const [key, value] of Object.entries(document)) {
      if (Array.isArray(value)) page[key] = [];
      else if (value && typeof value === "object") page[key] = Object.create(null);
      else page[key] = value;
    }
    for (const { path, value } of selected.slice(0, count)) {
      let parent = page;
      for (const key of path.slice(0, -1)) parent = (parent[key] ??= Object.create(null)) as JsonObject;
      const key = path[path.length - 1];
      ((parent[key] ??= []) as Json[]).push(value);
    }
    return JSON.stringify(page);
  };
  return { total, serialize };
}

function error(message: string, status: number) {
  return Response.json({ error: message }, {
    status,
    headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" },
  });
}

export async function paginateData(
  request: Request,
  load: () => Promise<Response>,
  ranges?: {
    index?: (offset: number) => Promise<RangePage>;
    rows: (range: Range, start: number, count: number) => Promise<unknown[]>;
  },
  project?: (row: unknown) => Json,
) {
  const query = new URL(request.url).searchParams;
  const limit = integer(query, "limit", defaultLimit);
  const offset = integer(query, "offset", 0);
  if (!Number.isInteger(limit) || limit < 1 || limit > maxLimit || !Number.isSafeInteger(offset)) {
    return error("limit must be 1–500 and offset must be a non-negative safe integer", 400);
  }

  let selection;
  try {
    const source = await load();
    if (source.status === 400) return error((await source.json() as { error: string }).error, 400);
    if (!source.ok) return error(source.status === 404 ? "Data file not found" : "Data file unavailable", source.status);
    const document = await source.json() as Json[] | JsonObject;
    const index = !Array.isArray(document) && Array.isArray(document.parts) && typeof document.rowCount === "number";
    if (ranges && index) {
      const { rows, total } = await collectRows(document as unknown as RangePage, offset, limit, ranges.rows, ranges.index);
      selection = { total, available: rows.length, serialize: (count: number) => JSON.stringify(rows.slice(0, count)) };
    } else {
      const selected = project && Array.isArray(document)
        ? { total: document.length, serialize: (count: number) => JSON.stringify(document.slice(offset, offset + count).map(project)) }
        : select(document, offset, limit);
      selection = { ...selected, available: Math.min(limit, Math.max(0, selected.total - offset)) };
    }
  } catch (cause) {
    console.error(cause);
    return error("Data file unavailable", 502);
  }
  const { total, serialize } = selection;
  let low = 0;
  let high = selection.available;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (encoder.encode(serialize(middle)).length <= maxBytes) low = middle;
    else high = middle - 1;
  }
  const body = serialize(low);
  if (encoder.encode(body).length > maxBytes || (low === 0 && offset < total)) {
    return error("A single entry exceeds the 1 MiB response limit", 422);
  }

  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "public, max-age=300",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Expose-Headers": "X-Total-Count, X-Returned-Count, X-Next-Offset",
    "X-Total-Count": String(total),
    "X-Returned-Count": String(low),
  });
  if (offset < total - low) headers.set("X-Next-Offset", String(offset + low));
  return new Response(request.method === "HEAD" ? null : body, { headers });
}


export async function paginateAssets(request: Request, load: () => Promise<Response>, asset: (path: string) => Promise<Response>) {
  let previousPath: string | undefined;
  let rows: unknown[] = [];
  const pathname = new URL(request.url).pathname;
  const childcareDetail = /^\/v1\/childcare-facilities\/lookup(?:\/[^/]+)?$/.test(pathname);
  const summaryRoute = /^\/v1\/[a-z0-9-]+\/summary$/.test(pathname);
  let summary: { source: string; fields: string[] } | undefined;
  if (summaryRoute) {
    const manifest = await asset("/internal/business/summaries.json");
    if (!manifest.ok) return error("Data file not found", manifest.status);
    summary = (await manifest.json() as Record<string, typeof summary>)[pathname];
    if (!summary) return error("Data file not found", 404);
  }
  const project = summary && ((entry: unknown) => {
    const row = entry as Record<string, Json>;
    return Object.fromEntries(summary.fields.filter(field => Object.hasOwn(row, field)).map(field => [field, row[field]]));
  });
  const childcareSummary = pathname === "/v1/childcare-facilities/summary";
  let childcareColumns: Map<number, string[]> | undefined;
  return paginateData(request, summary ? () => asset(summary.source) : load, isCanonicalDataRequest(pathname) ? {
    async rows({ path }, start, count) {
      if (path !== previousPath) {
        const response = await asset(path);
        if (!response.ok) throw new Error("Missing indexed data asset");
        rows = await response.json() as unknown[];
        previousPath = path;
      }
      const batch = rows.slice(start, start + count);
      if (!childcareDetail && !childcareSummary) return project ? batch.map(project) : batch;
      if (!childcareColumns) {
        const response = await asset("/v1/childcare-facilities/metadata.json");
        if (!response.ok) throw new Error("Missing childcare source columns");
        const { files, schemas } = await response.json() as {
          files: { id: number; schema: number }[];
          schemas: { id: number; columns: string[] }[];
        };
        const columns = new Map(schemas.map(schema => [schema.id, schema.columns]));
        childcareColumns = new Map(files.map(file => [file.id, columns.get(file.schema) ?? []]));
      }
      return batch.map(entry => {
        const row = entry as { file: number; values: string[] };
        const columns = childcareColumns!.get(row.file);
        if (columns?.length !== row.values.length) throw new Error("Childcare row does not match its source columns");
        if (!childcareSummary) return { ...row, columns };
        return Object.fromEntries(summary!.fields.flatMap(field => {
          const index = columns.indexOf(field);
          return index < 0 ? [] : [[field, row.values[index]]];
        }));
      });
    },
  } : undefined, project);
}
