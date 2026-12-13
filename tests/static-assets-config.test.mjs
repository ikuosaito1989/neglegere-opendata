import assert from "node:assert/strict";
import test from "node:test";
import { assertStaticAssetsConfig, detailHostName } from "../scripts/check-static-assets.ts";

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
