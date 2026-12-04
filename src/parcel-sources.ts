import { catalog } from "./municipal-data.ts";

export type ParcelKind = "parcel" | "parcel_pos";
export type ParcelSource = { url: string; filename: string; code: string };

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
    const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
    if (!response.ok) throw new Error(`Catalog returned ${response.status}`);
    const page = await response.json() as {
      numberMatched?: number;
      features: { id: string; properties: { owner?: string; url?: string } }[];
      links: { rel: string; href: string }[];
    };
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
