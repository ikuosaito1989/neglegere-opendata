import { checkStaticAssets } from "../scripts/check-static-assets.ts";
import { deployStatic } from "./deploy-static.ts";
import { readFile } from "node:fs/promises";
import { residenceDatasets } from "./residence-datasets.ts";

checkStaticAssets();
const slug = process.argv[2];
const dataset = residenceDatasets.find(candidate => candidate.slug === slug);
if (!dataset) throw new Error("Expected a supported dataset slug");
const metadata = JSON.parse(await readFile("dist-" + slug + "/v1/metadata", "utf8"));
if (!metadata.dataHash || (metadata.prefectureCount ?? metadata.sources[0]?.files.length) !== 47) {
  throw new Error("Build and verify all 47 prefectures before deploying");
}
await deployStatic("dist-" + slug, "wrangler." + slug + ".jsonc");
