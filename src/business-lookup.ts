export const businessPageRows = 2048;
export const corporateBucket = (number: string) => number.slice(1, 5);

export function catalogBucket(identifier: string) {
  let sum = 0;
  for (const character of identifier) sum += character.codePointAt(0)!;
  return sum % 256;
}

export async function loadBusinessData(path: string, load: (path: string) => Promise<Response>) {
  const corporate = /^\/v1\/(corporations)\/(\d{13})\.json$/.exec(path);
  const catalog = /^\/v1\/(schools|fertilizers|medical|emergency-evacuation-sites|designated-shelters|care-providers|community-gathering-places)\/lookup\/([^/]+)\.json$/.exec(path);
  const match = corporate ?? catalog;
  if (!match) return load(path);
  const [, dataset, value] = match;
  let identifier: string;
  try {
    identifier = decodeURIComponent(value);
  } catch {
    return Response.json({ error: "Invalid identifier encoding" }, { status: 400 });
  }
  const bucket = corporate ? corporateBucket(identifier) : catalogBucket(identifier);
  const index = await load(`/internal/business/${dataset}/${bucket}.json`);
  if (index.status === 404) {
    await index.body?.cancel();
    const datasetIndex = await load(`/v1/${dataset}.json`);
    if (!datasetIndex.ok) return datasetIndex;
    await datasetIndex.body?.cancel();
    return Response.json([]);
  }
  if (!index.ok) return index;
  const entries = await index.json() as Record<string, number[]>;
  const positions = Object.hasOwn(entries, identifier) ? entries[identifier] : [];
  const matches: unknown[] = [];
  let previous = 0;
  let rows: unknown[] = [];
  for (const position of positions) {
    const page = Math.floor(position / businessPageRows) + 1;
    if (previous !== page) {
      const response = await load(`/v1/${dataset}/pages/${page}.json`);
      if (!response.ok) throw new Error("Business lookup points to an unavailable data page");
      rows = await response.json() as unknown[];
      previous = page;
    }
    matches.push(rows[position % businessPageRows]);
  }
  return Response.json(matches);
}
