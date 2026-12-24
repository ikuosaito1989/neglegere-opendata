const account = process.env.CLOUDFLARE_ACCOUNT_ID;
const token = process.env.CLOUDFLARE_API_TOKEN;
if (!account || !token) throw new Error("Cloudflare account ID and deployment token are required");

const origin = "https://api.cloudflare.com/client/v4";
const zone = "3617304c5ec3861a863671098eaa84ec";
const datasets = ["residences", "residences-position", "parcels", "parcels-position"];
const onlyOpenFacts = process.env.OPEN_FACTS_ONLY === "1";
type Route = { pattern: string; script?: string };
type Result = { success: boolean; result?: Route[]; errors?: { code?: number; message: string }[] };

async function inspect(path: string) {
  const response = await fetch(origin + path, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(30_000),
  });
  const body = await response.json() as Result;
  if (!response.ok || !body.success || !Array.isArray(body.result)) {
    const errors = body.errors?.map(({ code, message }) => `${code ?? "no API code"}: ${message}`).join("; ");
    throw new Error(`GET ${path}: HTTP ${response.status}${errors ? ` (${errors})` : ""}`);
  }
  console.log(`GET ${path}: HTTP ${response.status}`);
  return body.result;
}

const checks = await Promise.allSettled([
  inspect(`/zones/${zone}/workers/routes`),
  ...(onlyOpenFacts ? [] : datasets).map(dataset => inspect(`/accounts/${account}/workers/scripts/neglegere-opendata-${dataset}/routes`)),
]);
const errors = checks.flatMap(check => check.status === "rejected" ? [String(check.reason)] : []);
const zoneCheck = checks[0];
if (zoneCheck.status === "fulfilled") {
  for (const dataset of [...(onlyOpenFacts ? [] : datasets), "open-facts"]) {
    const pattern = `opendata.neglegere.com/v1/${dataset === "open-facts" ? "open-facts-jan" : dataset}/*`;
    const existing = zoneCheck.value.find(route => route.pattern === pattern || route.pattern === "https://" + pattern);
    if (dataset === "open-facts" && !existing && zoneCheck.value.length >= 1000) {
      errors.push("Cannot install the Open Facts route: the Cloudflare zone route limit has been reached");
    }
    if (existing && existing.script !== `neglegere-opendata-${dataset}`) {
      errors.push(`Route ${pattern} is assigned to ${existing.script ?? "no Worker"}`);
    }
  }
}
if (errors.length) throw new Error(errors.join("\n"));
console.log("Route API read access and existing dataset route ownership verified.");
