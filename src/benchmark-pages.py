"""Build and verify each page size against a single set of official CSV snapshots."""

import json
import math
import os
from pathlib import Path
import subprocess
import sys
import tempfile


MIB = 1024 * 1024
PAGE_LIMITS = [6 * MIB, 2 * MIB, MIB, 512 * 1024, 256 * 1024]
DATASETS = {
    "build": ("towns", "towns-fullset", "towns-position", "town-postal-codes",
              "address-blocks", "address-blocks-position"),
    "build:residences": ("residences",),
    "build:residences-position": ("residences-position",),
    "build:parcels": ("parcels",),
    "build:parcels-position": ("parcels-position",),
}


def measure(target):
    results = []
    with tempfile.TemporaryDirectory(prefix="neglegere-benchmark-") as temporary:
        root = Path(temporary)
        output = root / "assets"
        limits = [6 * MIB, MIB] if target.startswith("build:parcels") else PAGE_LIMITS
        for limit in limits:
            subprocess.run(
                ["npm", "run", target], check=True,
                env={**os.environ, "BENCHMARK_SNAPSHOTS": str(root / "sources"),
                     "BENCHMARK_OUTPUT": str(output), "BENCHMARK_PAGE_BYTES": str(limit)},
            )
            assets = [path for path in output.rglob("*") if path.is_file() and path.name != "_headers"]
            metadata = json.loads((output / "v1/metadata.json").read_text())
            source_hash = metadata["dataHash"]
            if results and source_hash != results[0]["hash"]:
                raise ValueError("Official source snapshots changed between measurements")
            datasets = {}
            for dataset in DATASETS[target]:
                index = json.loads((output / "v1" / f"{dataset}.json").read_text())
                pages = {output / part["path"].lstrip("/") for part in index["parts"]}
                sizes = sorted(path.stat().st_size for path in pages)
                if sizes[-1] > limit:
                    raise ValueError(f"{dataset} page exceeds {limit} bytes")
                directory = output / "v1" / dataset
                datasets[dataset] = {
                    "pages": len(pages),
                    "assets": 1 + sum(path.is_relative_to(directory) for path in assets),
                    "rows": index["rowCount"],
                    "bytes": sum(sizes),
                    "max": sizes[-1],
                    "mean": round(sum(sizes) / len(sizes)),
                    "p50": sizes[math.ceil(len(sizes) * .50) - 1],
                    "p95": sizes[math.ceil(len(sizes) * .95) - 1],
                }
            results.append({"limit": limit, "hash": source_hash, "datasets": datasets,
                            "assets": len(assets), "bytes": sum(path.stat().st_size for path in assets)})
    return results


def report(target, results):
    base = results[0]
    lines = [
        f"## {target}", "", f"公式CSVのハッシュ `{base['hash']}`", "",
        "| 上限 KiB | Worker総アセット | 6 MiB比 | Paid上限まで | 総容量 MiB |",
        "| ---: | ---: | ---: | ---: | ---: |",
    ]
    for result in results:
        count = result["assets"]
        lines.append(f"| {result['limit']//1024} | {count:,} | {count-base['assets']:+,} | "
                     f"{100_000-count:,} | {result['bytes']/MIB:,.1f} |")
    lines += ["", "| データセット | 上限 KiB | 行数 | ページ | 6 MiB比 | 索引込み | 最大 KiB | "
              "平均 KiB | p50 KiB | p95 KiB | ページ合計 MiB |",
              "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |"]
    for result in results:
        for name, stats in result["datasets"].items():
            delta = stats["pages"] - base["datasets"][name]["pages"]
            sizes = " | ".join(f"{stats[key]/1024:,.1f}" for key in ("max", "mean", "p50", "p95"))
            lines.append(f"| {name} | {result['limit']//1024} | {stats['rows']:,} | {stats['pages']:,} | "
                         f"{delta:+,} | {stats['assets']:,} | {sizes} | {stats['bytes']/MIB:,.1f} |")
    candidates = [result for result in results if result["assets"] <= 80_000]
    if candidates:
        recommendation = candidates[-1]
        lines += ["", f"推奨候補は **{recommendation['limit']//1024:,} KiB** です。"
                  "Paidの上限10万件に対して20%以上の余裕を確保できる最小の計測サイズです。"]
    lines += ["", "容量は圧縮前のUTF-8 JSONです。地域ごとのHTTPレイテンシは計測対象外です。", ""]
    return "\n".join(lines)


if __name__ == "__main__":
    target = sys.argv[1]
    summary = report(target, measure(target))
    print(summary)
    if summary_path := os.environ.get("GITHUB_STEP_SUMMARY"):
        with Path(summary_path).open("a") as stream:
            stream.write(summary)
