"""Stage the pinned L01 inventory, reusing verified ZIPs when available."""
import argparse
import hashlib
import json
import re
import runpy
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--offline", action="store_true")
    args = parser.parse_args()
    source = runpy.run_path(str(ROOT / "src/l01-archives.py"))
    entries = json.loads((ROOT / "data/l01/source-manifest.json").read_text())
    directory = args.directory
    directory.mkdir(parents=True, exist_ok=True)
    catalog = directory / "catalog.html"
    if not args.offline:
        source["fetch"](source["CATALOG"], catalog)
    expected = [(year, url) for year, _, url in source["inventory"](catalog.read_text(encoding="utf-8"))]
    if [(entry["year"], entry["url"]) for entry in entries] != expected:
        raise ValueError("The official L01 catalog differs from the pinned inventory")
    reused = 0
    for entry in entries:
        url = entry["url"]
        checksum = entry["sha256"]
        if not re.fullmatch(r"[0-9a-f]{64}", checksum):
            raise ValueError(f"Invalid pinned digest: {url}")
        path = directory / url.rsplit("/", 1)[1]
        if path.is_file():
            reused += 1
        elif args.offline:
            raise FileNotFoundError(path)
        else:
            print(f"Fetching official archive: {url}", flush=True)
            source["fetch"](url, path)
            time.sleep(1)
        if digest(path) != checksum:
            raise ValueError(f"Official L01 SHA-256 mismatch: {url}")
    temporary = directory / "manifest.tmp"
    temporary.write_text(json.dumps(entries, ensure_ascii=False), encoding="utf-8")
    temporary.replace(directory / "manifest.json")
    print(f"Verified {len(entries):,} pinned L01 archives ({reused:,} reused)")


if __name__ == "__main__":
    main()
