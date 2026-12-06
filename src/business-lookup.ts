export const businessPageRows = 2048;
export const childcarePageRows = 512;
export const accidentKey = ["都道府県コード", "警察署等コード", "本票番号"] as const;
export const corporateBucket = (number: string) => number.slice(1, 5);

export function catalogBucket(identifier: string) {
  let sum = 0;
  for (const character of identifier) sum += character.codePointAt(0)!;
  return sum % 256;
}

async function loadCatalogFilter(dataset: string, raw: string[], load: (path: string) => Promise<Response>) {
  let selection: string[];
  try {
    selection = raw.map(decodeURIComponent);
  } catch {
    return Response.json({ error: "Invalid filter encoding" }, { status: 400 });
  }
  const key = JSON.stringify(selection);
  const index = await load(`/internal/business/${dataset}/filters/${catalogBucket(key)}.json`);
  if (!index.ok && index.status !== 404) return index;
  const parts = index.ok
    ? (await index.json() as Record<string, { path: string; start: number; count: number }[]>)[key] ?? []
    : [];
  if (index.status === 404) await index.body?.cancel();
  return Response.json({ rowCount: parts.reduce((total, item) => total + item.count, 0), parts });
}

export async function loadBusinessData(path: string, load: (path: string) => Promise<Response>) {
  const municipality = /^\/v1\/childcare-facilities\/municipalities\/([^/]+)\/([^/]+)\.json$/.exec(path);
  if (municipality) return loadCatalogFilter("childcare-facilities", municipality.slice(1), load);
  const type = /^\/v1\/childcare-facilities\/facility-types\/([^/]+)\.json$/.exec(path);
  if (type) return loadCatalogFilter("childcare-facilities", type.slice(1), load);
  const accidentFilter = /^\/v1\/traffic-accidents\/(prefectures|accident-types)\/(\d+)\.json$/.exec(path);
  if (accidentFilter) return loadCatalogFilter("traffic-accidents", accidentFilter.slice(1), load);
  const accident = /^\/v1\/(traffic-accidents)\/lookup\/(\d{2})\/(\d{3})\/(\d{4})\.json$/.exec(path);
  const corporate = /^\/v1\/(corporations)\/(\d{13})\.json$/.exec(path);
  const catalog = /^\/v1\/(schools|fertilizers|medical|emergency-evacuation-sites|designated-shelters|care-providers|community-gathering-places|childcare-facilities|municipal-open-data|isil|occupation-classification|economic-census-classification|national-holidays|weather-maximum-temperature|weather-maximum-wind|weather-minimum-temperature|weather-maximum-wind-gust|weather-precipitation|weather-snow-depth|weather-maximum-snow-depth|weather-24-hour-snowfall|weather-6-hour-snowfall|weather-48-hour-snowfall|weather-12-hour-snowfall|weather-72-hour-snowfall|weather-3-hour-snowfall|weather-daily-precipitation|weather-1-hour-precipitation|weather-24-hour-precipitation|weather-3-hour-precipitation|weather-6-hour-precipitation|weather-12-hour-precipitation|weather-48-hour-precipitation|weather-72-hour-precipitation|government-bond-interest-rates|covid-19-confirmed-cases|covid-19-cumulative-deaths|covid-19-inpatient-care|covid-19-severe-cases|covid-19-pcr-tested-persons|covid-19-pcr-test-counts|employment-adjustment-subsidy|emergency-small-loans|product-classification|household-income-expenditure-classification|surface-water-radiation|groundwater-radiation|japan-annual-temperature-anomaly|global-annual-temperature-anomaly|japan-monthly-temperature-anomaly|global-monthly-temperature-anomaly|japan-seasonal-temperature-anomaly|global-seasonal-temperature-anomaly|japan-annual-precipitation-anomaly|global-annual-precipitation-anomaly|weather-period-average-temperature|weather-period-total-precipitation|weather-period-total-sunshine|weather-period-total-snowfall)\/lookup\/([^/]+)\.json$/.exec(path);
  const match = corporate ?? catalog ?? accident;
  if (!match) return load(path);
  const [, dataset, value] = match;
  let identifier: string;
  try {
    identifier = accident ? JSON.stringify(accident.slice(2)) : decodeURIComponent(value);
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
  const pageSize = dataset === "childcare-facilities" ? childcarePageRows : businessPageRows;
  let previous = 0;
  let rows: unknown[] = [];
  for (const position of positions) {
    const page = Math.floor(position / pageSize) + 1;
    if (previous !== page) {
      const response = await load(`/v1/${dataset}/pages/${page}.json`);
      if (!response.ok) throw new Error("Business lookup points to an unavailable data page");
      rows = await response.json() as unknown[];
      previous = page;
    }
    matches.push(rows[position % pageSize]);
  }
  return Response.json(matches);
}
