import assert from "node:assert/strict";
import test from "node:test";
import { assertStaticAssetsConfig, detailHostName } from "../scripts/check-static-assets.ts";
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
