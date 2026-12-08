import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { assertStaticAssetsConfig, checkStaticAssets } from "../scripts/check-static-assets.ts";

export function detailHostName(slug: string, shard: number) {
  const id = createHash("sha256").update(slug).digest("hex").slice(0, 16);
  return `nl-detail-${id}-${shard}`;
}

function run(command: string, args: string[]) {
  const result = spawnSync(command, args, { stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} failed with status ${result.status}`);
}

export function deployStatic(directory: string, configPath: string) {
  checkStaticAssets();
  const config = JSON.parse(readFileSync(configPath, "utf8"));
  const details = resolve(directory + "-details");
  for (const slug of existsSync(details) ? readdirSync(details) : []) {
    const folder = join(details, slug);
    const shards = JSON.parse(readFileSync(join(folder, "shards.json"), "utf8")) as unknown[];
    for (const [index] of shards.entries()) {
      const temp = mkdtempSync(join(tmpdir(), "neglegere-detail-"));
      try {
        const assets = join(temp, "assets");
        const archive = join(folder, `${index + 1}.zip`);
        run("python3", ["-m", "zipfile", "-e", archive, assets]);
        const shardConfig = {
          name: detailHostName(slug, index + 1),
          compatibility_date: config.compatibility_date,
          workers_dev: true,
          assets: { directory: assets, html_handling: "none" },
        };
        const shardConfigPath = join(temp, "wrangler.json");
        assertStaticAssetsConfig(shardConfig, shardConfigPath);
        writeFileSync(shardConfigPath, JSON.stringify(shardConfig));
        run("wrangler", ["deploy", "--config", shardConfigPath]);
      } finally {
        rmSync(temp, { recursive: true, force: true });
      }
    }
  }
  run("wrangler", ["deploy", "--config", configPath]);
}
