import type { Range } from "./row-ranges.ts";

export const businessPageRows = 2048;
export const childcarePageRows = 512;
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

export async function loadBusinessData(path: string, load: (path: string) => Promise<Response>, query = new URLSearchParams()) {
  const municipality = /^\/v1\/childcare-facilities\/municipalities\/([^/]+)\/([^/]+)\.json$/.exec(path);
  if (municipality) return loadCatalogFilter("childcare-facilities", municipality.slice(1), load);
  const type = /^\/v1\/childcare-facilities\/facility-types\/([^/]+)\.json$/.exec(path);
  if (type) return loadCatalogFilter("childcare-facilities", type.slice(1), load);
  const corporate = /^\/v1\/(corporations)\/(\d{13})\.json$/.exec(path);
  const catalog = /^\/v1\/(coastal-station-unadjusted-sea-level-anomalies|coastal-station-sea-level-anomalies|disease-classification|cause-of-death-classification|pollution-compensation-certified-patients|renewable-energy-potential|municipal-renewable-energy|hands-free-travel-counters|schools|fertilizers|medical|emergency-evacuation-sites|designated-shelters|care-providers|community-gathering-places|childcare-facilities|municipal-open-data|isil|occupation-classification|economic-census-classification|national-holidays|weather-maximum-temperature|weather-maximum-wind|weather-minimum-temperature|weather-maximum-wind-gust|weather-precipitation|weather-snow-depth|weather-maximum-snow-depth|weather-24-hour-snowfall|weather-6-hour-snowfall|weather-48-hour-snowfall|weather-12-hour-snowfall|weather-72-hour-snowfall|weather-3-hour-snowfall|weather-daily-precipitation|weather-1-hour-precipitation|weather-24-hour-precipitation|weather-3-hour-precipitation|weather-6-hour-precipitation|weather-12-hour-precipitation|weather-48-hour-precipitation|weather-72-hour-precipitation|government-bond-interest-rates|covid-19-confirmed-cases|covid-19-cumulative-deaths|covid-19-inpatient-care|covid-19-severe-cases|covid-19-pcr-tested-persons|covid-19-pcr-test-counts|employment-adjustment-subsidy|emergency-small-loans|product-classification|household-income-expenditure-classification|japan-annual-temperature-anomaly|global-annual-temperature-anomaly|japan-monthly-temperature-anomaly|global-monthly-temperature-anomaly|japan-seasonal-temperature-anomaly|global-seasonal-temperature-anomaly|japan-annual-precipitation-anomaly|global-annual-precipitation-anomaly|weather-period-average-temperature|weather-period-total-precipitation|weather-period-total-sunshine|weather-period-total-snowfall)\/lookup\/([^/]+)\.json$/.exec(path);
  const match = corporate ?? catalog;
  const queryLookup = /^\/v1\/([a-z0-9-]+)\/lookup\.json$/.exec(path);
  if (!match && !queryLookup) return load(path);
  const dataset = (match ?? queryLookup)![1];
  let identifier: string;
  if (queryLookup) {
    const response = await load(`/v1/${dataset}/metadata.json`);
    if (!response.ok) return response;
    const { lookupKey } = await response.json() as { lookupKey?: string };
    if (!lookupKey) return load(path);
    const values = query.getAll(lookupKey);
    if (values.length !== 1) return Response.json({ error: `Specify ${lookupKey} once` }, { status: 400 });
    identifier = values[0];
  } else {
    try {
      identifier = decodeURIComponent(match![2]);
    } catch {
      return Response.json({ error: "Invalid identifier encoding" }, { status: 400 });
    }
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
  const pageSize = dataset === "childcare-facilities" ? childcarePageRows : businessPageRows;
  const parts: Range[] = [];
  for (const position of positions) {
    const path = `/v1/${dataset}/pages/${Math.floor(position / pageSize) + 1}.json`;
    const start = position % pageSize;
    const previous = parts.at(-1);
    if (previous?.path === path && previous.start + previous.count === start) previous.count++;
    else parts.push({ path, start, count: 1 });
  }
  return Response.json({ rowCount: positions.length, parts });
}
