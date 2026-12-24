import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { assertStaticAssetsConfig, detailHostName } from "../scripts/check-static-assets.ts";
import { isOrphanedStaticDetailRoute } from "../src/deploy-static.ts";
import { isObsoleteLegacyDetailRoute } from "../src/deploy-static.ts";

test("recognizes only legacy detail routes owned by their expected r2 Worker", () => {
  const script = detailHostName("corporations", 7).replace("r3-", "r2-");
  assert.equal(isObsoleteLegacyDetailRoute({
    id: "route-id",
    pattern: "opendata.neglegere.com/v1/corporations/detail/7/*",
    script,
  }), true);
  assert.equal(isObsoleteLegacyDetailRoute({
    id: "route-id",
    pattern: "https://opendata.neglegere.com/v1/corporations/detail/7/*",
    script,
  }), true);
  assert.equal(isObsoleteLegacyDetailRoute({
    id: "route-id",
    pattern: "opendata.neglegere.com/v1/corporations/by-key/*",
    script,
  }), false);
  assert.equal(isObsoleteLegacyDetailRoute({
    id: "route-id",
    pattern: "opendata.neglegere.com/v1/corporations/detail/7/*",
    script: detailHostName("corporations", 7),
  }), false);
});

test("accepts multiple original-key prefixes for one assets-only detail Worker", () => {
  const prefix = "opendata.neglegere.com/v1/corporations/by-key/";
  const route = pattern => ({ pattern, zone_name: "neglegere.com" });
  const routes = [route(prefix + "101*"), route(prefix + "102*")];
  const config = {
    name: detailHostName("corporations", 1),
    workers_dev: false,
    assets: { directory: "assets", html_handling: "none" },
    routes,
  };
  const verify = changes => assertStaticAssetsConfig({ ...config, ...changes }, "wrangler.json");
  verify({});
  verify({ routes: [route(prefix + "*")] });
  assert.throws(() => verify({ routes: [routes[0], routes[0]] }), /scoped/);
  assert.throws(() => verify({ routes: [routes[0], route("opendata.neglegere.com/v1/schools/by-key/*")] }), /scoped/);
  assert.throws(() => verify({ routes: [route("opendata.neglegere.com/v1/corporations/*")] }), /scoped/);
  assert.throws(() => verify({ routes: [{ ...routes[0], zone_name: "example.com" }] }), /zone/);
  assert.throws(() => verify({ main: "worker.ts" }), /Static Assets only/);
});

test("accepts standard percent-encoded Unicode detail route prefixes", () => {
  const config = {
    name: detailHostName("medical-facilities-geodata", 1),
    workers_dev: false,
    assets: { directory: "assets", html_handling: "none" },
    routes: [{ pattern: "opendata.neglegere.com/v1/medical-facilities-geodata/by-key/%E5%8C%BB*", zone_name: "neglegere.com" }],
  };
  assert.doesNotThrow(() => assertStaticAssetsConfig(config, "wrangler.json"));
  assert.throws(() => assertStaticAssetsConfig({ ...config, routes: [{ ...config.routes[0], pattern: "opendata.neglegere.com/v1/medical-facilities-geodata/by-key/%E5%G0*" }] }, "wrangler.json"), /scoped/);
});

test("removes only detail routes for datasets absent from current static metadata", async () => {
  const root = await mkdtemp(join(tmpdir(), "orphan-detail-route-"));
  const route = {
    id: "route-id",
    pattern: "opendata.neglegere.com/v1/medical-facilities-geodata/by-key/%E5%B8%82*",
    script: detailHostName("medical-facilities-geodata", 2),
  };
  try {
    assert.equal(isOrphanedStaticDetailRoute(route, root), true);
    assert.equal(isOrphanedStaticDetailRoute({ ...route, script: detailHostName("other", 2) }, root), false);
    assert.equal(isOrphanedStaticDetailRoute({ ...route, pattern: "opendata.neglegere.com/v1/other/by-key/%E5%B8%82*" }, root), false);

    const metadataDirectory = join(root, "v1", "medical-facilities-geodata");
    await mkdir(metadataDirectory, { recursive: true });
    await writeFile(join(metadataDirectory, "metadata"), JSON.stringify({ detail: {
      urlTemplate: "https://opendata.neglegere.com/v1/medical-facilities-geodata/by-key/{P04_003}",
    } }));
    assert.equal(isOrphanedStaticDetailRoute(route, root), false);
    await writeFile(join(metadataDirectory, "metadata"), JSON.stringify({ detail: { urlTemplate: "https://example.invalid/" } }));
    assert.equal(isOrphanedStaticDetailRoute(route, root), true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Open Facts worker may own only its dedicated JAN dataset route", () => {
  const config = {
    name: "neglegere-opendata-open-facts",
    workers_dev: true,
    assets: { directory: "dist-open-facts", html_handling: "none" },
    routes: [{ pattern: "opendata.neglegere.com/v1/open-facts-jan/*", zone_name: "neglegere.com" }],
  };
  assert.doesNotThrow(() => assertStaticAssetsConfig(config, "wrangler.open-facts.jsonc"));
  assert.throws(() => assertStaticAssetsConfig({ ...config, main: "worker.ts" }, "wrangler.open-facts.jsonc"), /Static Assets only/);
  assert.throws(() => assertStaticAssetsConfig({ ...config, routes: [{ pattern: "opendata.neglegere.com/v1/parcels/*", zone_name: "neglegere.com" }] }, "wrangler.open-facts.jsonc"), /scoped/);
});
