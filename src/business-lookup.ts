export const businessPageRows = 2048;
export const corporateBucket = (number: string) => number.slice(1, 5);

export async function loadBusinessData(path: string, load: (path: string) => Promise<Response>) {
  const match = /^\/v1\/(corporations|subsidies)\/(\d{13})\.json$/.exec(path);
  if (!match) return load(path);
  const [, dataset, number] = match;
  const index = await load(`/internal/business/${dataset}/${corporateBucket(number)}.json`);
  if (index.status === 404) {
    await index.body?.cancel();
    const datasetIndex = await load(`/v1/${dataset}.json`);
    if (!datasetIndex.ok) return datasetIndex;
    await datasetIndex.body?.cancel();
    return Response.json([]);
  }
  if (!index.ok) return index;
  const positions = (await index.json() as Record<string, number[]>)[number] ?? [];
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
