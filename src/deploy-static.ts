import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { assertStaticAssetsConfig, checkStaticAssets } from "../scripts/check-static-assets.ts";

export function detailHostName(slug: string, shard: number) {
  const id = createHash("sha256").update(slug).digest("hex").slice(0, 16);
  return `nl-detail-r2-${id}-${shard}`;
}

function run(command: string, args: string[]) {
  return new Promise<void>((accept, reject) => {
    const child = spawn(command, args, { stdio: ["inherit", "inherit", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => {
      process.stderr.write(chunk);
      stderr = (stderr + chunk.toString()).slice(-16_384);
    });
    child.once("error", reject);
    child.once("close", (status, signal) => {
      if (status === 0) accept();
      else reject(new Error(`${command} failed with ${signal ?? `status ${status}`}\n${stderr}`));
    });
  });
}

async function publish(configPath: string) {
  for (let attempt = 1; ; attempt++) {
    try {
      await run("wrangler", ["deploy", "--config", configPath]);
      return;
    } catch (error) {
      const uploadFailed = error instanceof Error &&
        /Upload took too long\.|\/workers\/assets\/upload[/?)]/.test(error.message);
      if (!uploadFailed || attempt === 4) throw error;
      console.log("Static asset upload failed before publication. Opening a new upload session.");
      await new Promise(resolve => setTimeout(resolve, 15_000));
    }
  }
}

export async function deployStatic(directory: string, configPath: string) {
  checkStaticAssets();
  const config = JSON.parse(readFileSync(configPath, "utf8"));
  const details = resolve(directory + "-details");
  const pending: { name: string; archive: string; pattern: string; first: string }[] = [];
  for (const slug of existsSync(details) ? readdirSync(details) : []) {
    const folder = join(details, slug);
    const shards = JSON.parse(readFileSync(join(folder, "shards.json"), "utf8")) as { first: string }[];
    for (const [index, { first }] of shards.entries()) {
      const number = index + 1;
      pending.push({
        name: detailHostName(slug, number), archive: join(folder, `${number}.zip`), first,
        pattern: `opendata.neglegere.com/v1/${slug}/detail/${number}/*`,
      });
    }
  }

  const queue = pending.values();
  let failure: unknown;
  async function deployDetails() {
    while (!failure) {
      const { value: detail, done } = queue.next();
      if (done) return;
      const temp = mkdtempSync(join(tmpdir(), "neglegere-detail-"));
      try {
        const assets = join(temp, "assets");
        await run("python3", ["-m", "zipfile", "-e", detail.archive, assets]);
        const shardConfig = {
          name: detail.name,
          compatibility_date: config.compatibility_date,
          workers_dev: false,
          routes: [{ pattern: detail.pattern, zone_name: "neglegere.com" }],
          assets: { directory: assets, html_handling: "none" },
        };
        const shardConfigPath = join(temp, "wrangler.json");
        assertStaticAssetsConfig(shardConfig, shardConfigPath);
        writeFileSync(shardConfigPath, JSON.stringify(shardConfig));
        await publish(shardConfigPath);
        const url = `https://${detail.pattern.slice(0, -1)}${detail.first}`;
        await run("curl", ["--head", "--fail", "--silent", "--show-error", "--retry", "5", "--retry-all-errors", "--max-time", "20", url]);
      } catch (error) {
        failure ??= error;
      } finally {
        rmSync(temp, { recursive: true, force: true });
      }
    }
  }

  // Allow independent detail hosts to upload together while bounding temporary storage.
  const uploads = Array.from({ length: Math.min(3, pending.length) }, deployDetails);
  const settled = await Promise.allSettled(uploads);
  for (const result of settled) {
    if (result.status === "rejected") throw result.reason;
  }
  if (failure) throw failure;
  await publish(configPath);
}
