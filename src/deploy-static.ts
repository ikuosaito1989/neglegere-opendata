import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { assertStaticAssetsConfig, checkStaticAssets, detailHostName } from "../scripts/check-static-assets.ts";

type WorkerRoute = { id: string; pattern: string; script?: string };

export function isObsoleteLegacyDetailRoute(route: WorkerRoute) {
  const pattern = route.pattern.replace(/^https:\/\//, "");
  const match = /^opendata\.neglegere\.com\/v1\/([a-z0-9-]+)\/detail\/([1-9]\d*)\/\*$/.exec(pattern);
  return !!match && route.script === detailHostName(match[1], match[2]).replace("r3-", "r2-");
}

export function isOrphanedStaticDetailRoute(route: WorkerRoute, directory: string) {
  const pattern = route.pattern.replace(/^https:\/\//, "");
  const match = /^opendata\.neglegere\.com\/v1\/([a-z0-9-]+)\/by-key\/(?:[A-Za-z0-9._~-]|%[0-9A-F]{2})+\*$/.exec(pattern);
  const shard = /^nl-detail-r3-[a-f0-9]{16}-([1-9]\d*)$/.exec(route.script ?? "");
  if (!match || !shard || route.script !== detailHostName(match[1], shard[1])) return false;

  const metadataPath = join(directory, "v1", match[1], "metadata");
  if (!existsSync(metadataPath)) return true;
  const metadata = JSON.parse(readFileSync(metadataPath, "utf8")) as { detail?: { urlTemplate?: string } };
  return !metadata.detail?.urlTemplate?.includes(`/v1/${match[1]}/by-key/`);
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
      success: boolean; result?: WorkerRoute[];
    };
    if (!response.ok || !success || !Array.isArray(result)) {
      throw new Error("Could not verify Cloudflare route capacity (HTTP " + response.status + ")");
    }
    const obsolete = result.filter(route =>
      isObsoleteLegacyDetailRoute(route) || isOrphanedStaticDetailRoute(route, directory));
    for (const route of obsolete) {
      const pattern = route.pattern.replace(/^https:\/\//, "");
      const match = /^opendata\.neglegere\.com\/v1\/([a-z0-9-]+)\/detail\//.exec(pattern);
      if (!match) continue;
      const metadataPath = join(directory, "v1", match[1], "metadata");
      if (existsSync(metadataPath)) {
        const metadata = JSON.parse(readFileSync(metadataPath, "utf8")) as { detail?: { urlTemplate?: string } };
        if (metadata.detail?.urlTemplate?.includes(`/v1/${match[1]}/detail/`)) {
          throw new Error("Refusing to remove a legacy route still referenced by current metadata: " + pattern);
        }
      }
    }
    const installed = new Map(result.filter(route => !obsolete.includes(route))
      .map(route => [route.pattern.replace(/^https:\/\//, ""), route.script]));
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
    const remaining = result.length - obsolete.length;
    if (remaining + additional > 1_000) {
      throw new Error("Static detail routes would exceed the Cloudflare zone limit of 1,000");
    }
    console.log("Verified " + planned.size + " static detail routes against " + remaining +
      " retained routes (" + obsolete.length + " obsolete legacy routes can be removed).");
    if (obsolete.length) {
      await Promise.all(Array.from({ length: Math.min(10, obsolete.length) }, async () => {
        while (obsolete.length) {
          const route = obsolete.shift()!;
          const deletion = await fetch("https://api.cloudflare.com/client/v4/zones/3617304c5ec3861a863671098eaa84ec/workers/routes/" + route.id, {
            method: "DELETE", headers: { Authorization: "Bearer " + token }, signal: AbortSignal.timeout(30_000),
          });
          const result = await deletion.json() as { success?: boolean };
          if (!deletion.ok || !result.success) {
            throw new Error("Could not remove obsolete legacy detail route " + route.pattern + " (HTTP " + deletion.status + ")");
          }
        }
      }));
      console.log("Removed obsolete legacy detail routes before deployment.");
    }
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
