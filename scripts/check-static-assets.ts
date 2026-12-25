import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const configFields = new Set(["name", "compatibility_date", "workers_dev", "routes", "assets", "$schema"]);
const assetFields = new Set(["directory", "html_handling", "not_found_handling"]);

export function detailHostName(slug: string, shard: number | string) {
  const id = createHash("sha256").update(slug).digest("hex").slice(0, 16);
  return `nl-detail-r3-${id}-${shard}`;
}

export function assertStaticAssetsConfig(config: Record<string, unknown>, file: string) {
  const fail = (reason: string) => { throw new Error(`${file}: ${reason}`); };
  if (!config || typeof config !== "object" || Array.isArray(config)) fail("expected a configuration object");
  for (const field of Object.keys(config)) {
    if (!configFields.has(field)) fail(`unsupported field "${field}"; deployment must use Static Assets only`);
  }
  if ("routes" in config) {
    const dataset = /^neglegere-opendata-(residences|residences-position|parcels|parcels-position|open-facts)$/.exec(String(config.name))?.[1];
    const routes = config.routes as { pattern?: string; zone_name?: string }[] | undefined;
    if (!Array.isArray(routes) || !routes.length || routes.some(route =>
      !route || typeof route.pattern !== "string" || route.zone_name !== "neglegere.com" ||
      Object.keys(route).length !== 2)) {
      fail("expected route patterns in the neglegere.com zone");
    }
    const patterns = routes!.map(route => route.pattern!);
    const validDataset = dataset && patterns.length === 1 && patterns[0] === `opendata.neglegere.com/v1/${dataset === "open-facts" ? "open-facts-jan" : dataset}/*`;
    const legacy = /^opendata\.neglegere\.com\/v1\/([a-z0-9-]+)\/detail\/([1-9]\d*)\/\*$/.exec(patterns[0]);
    const validLegacy = legacy && patterns.length === 1 &&
      config.name === detailHostName(legacy[1], legacy[2]).replace("r3-", "r2-");
    const shard = /^nl-detail-r3-[a-f0-9]{16}-([1-9]\d*)$/.exec(String(config.name));
    const validDetail = shard && new Set(patterns).size === patterns.length && patterns.every(pattern => {
      const match = /^opendata\.neglegere\.com\/v1\/([a-z0-9-]+)\/by-key\/(?:[A-Za-z0-9._~-]|%[0-9A-F]{2})*\*$/.exec(pattern);
      return match && config.name === detailHostName(match[1], shard[1]);
    });
    const supplemental = /^neglegere-opendata-supplemental-jan(?:-[1-9]\d*)?$/.test(String(config.name))
      && new Set(patterns).size === patterns.length && patterns.every(pattern =>
        /^opendata\.neglegere\.com\/v1\/(?:madb-game-jan|madb-anime-jan|gamepres-jan|datakick-jan|wikidata-jan|usda-branded-jan|musicbrainz-release-jan)\/(?:by-(?:key|jan)\/[0-9]*)?\*$/.test(pattern));
    if (!(validDataset || validLegacy || validDetail || supplemental)) {
      fail("expected routes scoped to one static dataset or detail shard");
    }
  }
  const assets = config.assets as Record<string, unknown> | undefined;
  if (typeof assets?.directory !== "string" || !assets.directory.trim()) fail("assets.directory is required");
  for (const field of Object.keys(assets ?? {})) {
    if (!assetFields.has(field)) fail(`unsupported assets."${field}"; assets must be served directly`);
  }
}

export function checkStaticAssets(root = process.cwd()) {
  const files = readdirSync(root).filter(name => /^wrangler(?:\.[^.]+)*\.(?:jsonc?|toml)$/.test(name));
  if (!files.includes("wrangler.jsonc")) throw new Error("Missing portal wrangler.jsonc");
  for (const file of files) {
    if (!file.endsWith(".jsonc")) throw new Error(`${file}: use the checked JSON configuration format`);
    assertStaticAssetsConfig(JSON.parse(readFileSync(join(root, file), "utf8")), file);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  checkStaticAssets();
}
