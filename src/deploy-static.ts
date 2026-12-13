import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { assertStaticAssetsConfig, checkStaticAssets, detailHostName } from "../scripts/check-static-assets.ts";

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
  assertStaticAssetsConfig(config, configPath);
  const compatibilityDate = config.compatibility_date;
  const details = resolve(directory + "-details");
  const pending: { name: string; archive: string; patterns: string[]; exampleUrl: string }[] = [];
  for (const slug of existsSync(details) ? readdirSync(details) : []) {
    const folder = join(details, slug);
    const shards = JSON.parse(readFileSync(join(folder, "shards.json"), "utf8")) as { prefixes: string[]; example: string }[];
    const base = "opendata.neglegere.com/v1/" + slug + "/by-key/";
    for (const [index, { prefixes, example }] of shards.entries()) {
      const number = index + 1;
      pending.push({
        name: detailHostName(slug, number), archive: join(folder, number + ".zip"),
        patterns: prefixes.map(prefix => base + encodeRoutePrefix(prefix) + "*"),
        exampleUrl: "https://" + base + encodeURIComponent(example),
      });
    }
  }

  const releases = pending.map(detail => {
    const config = {
      name: detail.name,
      compatibility_date: compatibilityDate,
      workers_dev: false,
      routes: detail.patterns.map(pattern => ({ pattern, zone_name: "neglegere.com" })),
      assets: { directory: "assets", html_handling: "none" },
    };
    assertStaticAssetsConfig(config, detail.archive);
    return { ...detail, config };
  });
  if (pending.length) {
    const token = process.env.CLOUDFLARE_API_TOKEN;
    if (!token) throw new Error("Cloudflare token is required to verify detail route capacity");
    const response = await fetch("https://api.cloudflare.com/client/v4/zones/3617304c5ec3861a863671098eaa84ec/workers/routes", {
      headers: { Authorization: "Bearer " + token }, signal: AbortSignal.timeout(30_000),
    });
    const { success, result } = await response.json() as {
      success: boolean; result?: { pattern: string; script?: string }[];
    };
    if (!response.ok || !success || !Array.isArray(result)) {
      throw new Error("Could not verify Cloudflare route capacity (HTTP " + response.status + ")");
    }
    const installed = new Map(result.map(route => [route.pattern.replace(/^https:\/\//, ""), route.script]));
    const planned = new Map<string, string>();
    for (const detail of pending) {
      for (const pattern of detail.patterns) {
        if (planned.has(pattern) || (installed.has(pattern) && installed.get(pattern) !== detail.name)) {
          throw new Error("Detail route ownership conflict: " + pattern);
        }
        planned.set(pattern, detail.name);
      }
    }
    const additional = [...planned.keys()].filter(pattern => !installed.has(pattern)).length;
    if (result.length + additional > 1_000) {
      throw new Error("Static detail routes would exceed the Cloudflare zone limit of 1,000");
    }
    console.log("Verified " + planned.size + " static detail routes against " + result.length + " existing routes.");
  }

  const queue = releases.values();
  let failure: unknown;
  async function deployDetails() {
    while (!failure) {
      const { value: detail, done } = queue.next();
      if (done) return;
      const temp = mkdtempSync(join(tmpdir(), "neglegere-detail-"));
      try {
        const assets = join(temp, "assets");
        await run("python3", ["-m", "zipfile", "-e", detail.archive, assets]);
        const shardConfigPath = join(temp, "wrangler.json");
        writeFileSync(shardConfigPath, JSON.stringify(detail.config));
        await publish(shardConfigPath);
        await run("curl", ["--head", "--fail", "--silent", "--show-error", "--retry", "5", "--retry-all-errors", "--max-time", "20", detail.exampleUrl]);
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

function encodeRoutePrefix(value: string) {
  return encodeURIComponent(value).replace(/[!'()*]/g, char => "%" + char.charCodeAt(0).toString(16).toUpperCase());
}
