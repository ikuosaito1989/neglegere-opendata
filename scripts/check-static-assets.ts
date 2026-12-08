import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const configFields = new Set(["name", "compatibility_date", "workers_dev", "assets", "$schema"]);
const assetFields = new Set(["directory", "html_handling", "not_found_handling"]);

export function assertStaticAssetsConfig(config: Record<string, unknown>, file: string) {
  const fail = (reason: string) => { throw new Error(`${file}: ${reason}`); };
  if (!config || typeof config !== "object" || Array.isArray(config)) fail("expected a configuration object");
  for (const field of Object.keys(config)) {
    if (!configFields.has(field)) fail(`unsupported field "${field}"; deployment must use Static Assets only`);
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
