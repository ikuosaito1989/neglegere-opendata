import { execFileSync } from "node:child_process";
import { readFile, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { buildLandPrice, verifyLandPrice } from "../src/l01-data.ts";
import { publishStaticDataset, validateStaticAssets } from "../src/static-data.ts";

const [archives, out, mode] = process.argv.slice(2);
if (!archives || !out || (mode && mode !== "--sample")) {
  throw new Error("Usage: node scripts/check-l01.ts ARCHIVES OUTPUT [--sample]");
}
const slug = "land-price-points";
const target = join(out, "v1-static", slug);
await buildLandPrice(out, archives, mode === "--sample");
await publishStaticDataset(out, slug, "", undefined, undefined, "行政区域コード", () => verifyLandPrice(out, archives));
const assets = await validateStaticAssets(target);
let totalBytes = 0;
let largestFileBytes = 0;
for (const entry of await readdir(target, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) continue;
  const { size } = await stat(join(entry.parentPath, entry.name));
  totalBytes += size;
  largestFileBytes = Math.max(largestFileBytes, size);
}
const detailStats = process.env.BUILD_PROFILE === "self-hosted" ? null : JSON.parse(execFileSync("python3", ["-c", `
import json, sys
from pathlib import Path
from zipfile import ZipFile
root = Path(sys.argv[1])
shards = json.loads((root / "shards.json").read_text())
details = {"workers": len(shards), "routes": sum(len(shard["prefixes"]) for shard in shards),
           "assets": 0, "totalBytes": 0, "largestFileBytes": 0}
if details["routes"] > 1000:
    raise ValueError("L01 alone exceeds the zone route limit")
for index in range(1, len(shards) + 1):
    with ZipFile(root / f"{index}.zip") as archive:
        files = [entry for entry in archive.infolist() if not entry.is_dir()]
        size = max((entry.file_size for entry in files), default=0)
        if len(files) > 100000 or size > 25 * 1024 * 1024:
            raise ValueError(f"Detail shard {index} exceeds the static asset limits")
        details["assets"] += len(files)
        details["totalBytes"] += sum(entry.file_size for entry in files)
        details["largestFileBytes"] = max(details["largestFileBytes"], size)
print(json.dumps(details))
`, join(out + "-details", slug)], { encoding: "utf8" }));
const metadata = JSON.parse(await readFile(join(target, "metadata"), "utf8"));
console.log(JSON.stringify({
  years: new Set(metadata.geoLayers.map((layer: { year: number }) => layer.year)).size,
  archives: metadata.files.length,
  rows: metadata.rowCount,
  fullDownloadFiles: metadata.jsonFiles.length,
  assets,
  totalBytes,
  largestFileBytes,
  details: detailStats,
}));
