import { setTimeout as delay } from "node:timers/promises";
import { catalog } from "./municipal-data.ts";

export type ParcelKind = "parcel" | "parcel_pos";
export type ParcelSource = { url: string; filename: string; code: string };

type CatalogPage = {
  numberMatched?: number;
  features: { id: string; properties: { owner?: string; url?: string } }[];
  links: { rel: string; href: string }[];
};

async function readCatalogPage(url: URL): Promise<CatalogPage> {
  const maxAttempts = 4;
  for (let attempt = 1; ; attempt++) {
    let response: Response | undefined;
    try {
      response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
      if (response.ok) return await response.json() as CatalogPage;
    } catch (error) {
      if (attempt === maxAttempts) throw new Error(`Could not read catalog page ${url}`, { cause: error });
    }
    if (response && !response.ok) {
      if (attempt === maxAttempts || (response.status !== 429 && response.status < 500)) {
        throw new Error(`Catalog returned ${response.status} for ${url}`);
      }
      await response.body?.cancel();
    }
    await delay(1000 * 2 ** (attempt - 1));
  }
}

export async function discoverParcels(kind: ParcelKind) {
  const items = new URL("api/search/v1/collections/all/items", catalog);
  items.searchParams.set("limit", "100");
  items.searchParams.set("q", "地番マスター");
  items.searchParams.set("sortBy", "properties.title");
  const sources = new Map<string, ParcelSource>();
  const seen = new Set<string>();
  const pattern = new RegExp(`^/mt_${kind}/city/(mt_${kind}_city([0-9]{6})\\.csv)\\.zip$`);
  let url: URL | undefined = items;
  let expected: number | undefined;
  while (url) {
    const page = await readCatalogPage(url);
    expected ??= page.numberMatched;
    for (const item of page.features) {
      if (seen.has(item.id)) throw new Error(`Duplicate catalog record ${item.id}`);
      seen.add(item.id);
      if (item.properties.owner !== "digitalagency-br" || !item.properties.url) continue;
      const source = new URL(item.properties.url);
      const match = source.origin === "https://data.address-br.digital.go.jp" && pattern.exec(source.pathname);
      if (match) sources.set(match[2], { url: source.href, filename: match[1], code: match[2] });
    }
    const next = page.links.find(link => link.rel === "next");
    url = next ? new URL(next.href) : undefined;
    if (url && (url.origin !== items.origin || url.pathname !== items.pathname)) {
      throw new Error("Unexpected catalog pagination URL");
    }
  }
  if (expected === undefined || seen.size !== expected || sources.size === 0) {
    throw new Error(`Incomplete parcel catalog (${seen.size}/${expected}, ${sources.size} sources)`);
  }
  return [...sources.values()].sort((a, b) => a.code.localeCompare(b.code));
}
