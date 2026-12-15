"""Stage the official 1983–2026 L01 archives for a non-production build."""
import argparse
import hashlib
import json
import re
import runpy
import subprocess
import time
from pathlib import Path
from zipfile import ZipFile

ORIGIN = "https://nlftp.mlit.go.jp"
CATALOG = ORIGIN + "/ksj/gml/datalist/KsjTmplt-L01-2026.html"
YEARS = range(1983, 2027)
LINK = re.compile(
    r"(/ksj/gml/data/L01/L01-(\d{2})/+"
    r"L01-\2(?:_(\d{2}))?_(GML|GEOJSON)\.zip)"
)


def inventory(html):
    matches = {}
    for path, year, prefecture, kind in LINK.findall(html):
        url = ORIGIN + re.sub(r"/+", "/", path)
        key = (year, prefecture, kind)
        if matches.setdefault(key, url) != url:
            raise ValueError(f"Conflicting official archive links: {key}")
    for year in YEARS:
        suffix = str(year)[-2:]
        nationwide = next((matches.get((suffix, "", kind)) for kind in
                           ("GEOJSON", "GML") if (suffix, "", kind) in matches), None)
        if nationwide:
            yield year, None, nationwide
            continue
        for prefecture in range(1, 48):
            code = f"{prefecture:02}"
            url = matches.get((suffix, code, "GEOJSON")) or matches.get((suffix, code, "GML"))
            if not url:
                raise ValueError(f"Missing official archive: {year}, prefecture {code}")
            yield year, code, url


def fetch(url, destination):
    temporary = destination.with_suffix(".partial")
    subprocess.run(["curl", "--fail", "--silent", "--show-error", "--max-time", "180",
                    "--retry", "2", "--retry-delay", "15", "--retry-max-time", "210",
                    "--output", str(temporary), url], check=True)
    temporary.replace(destination)


def inspect(path):
    with ZipFile(path) as archive:
        if archive.testzip() is not None:
            raise ValueError(f"Damaged official archive: {path}")
        members = [name for name in archive.namelist() if not name.endswith("/")]
    geojson = [name for name in members if name.lower().endswith(".geojson")]
    gml = [name for name in members if name.lower().endswith((".xml", ".gml"))
           and not Path(name).name.upper().startswith("KS-META")]
    if not geojson and not gml:
        raise ValueError(f"No official GeoJSON or GML: {path}")
    return {"format": "GeoJSON" if geojson else "GML", "members": geojson or gml}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--catalog", type=Path, help="Previously downloaded official HTML")
    parser.add_argument("--inspect-local", action="store_true", help="Inspect staged ZIPs without network access")
    parser.add_argument("--staging-checkpoint", type=Path,
                        help="Prior staging receipts; does not replace ZIPs for a publication build")
    args = parser.parse_args()
    checkpoint = {}
    if args.staging_checkpoint:
        for record in json.loads(args.staging_checkpoint.read_text(encoding="utf-8")):
            if record.get("verification") != "matched" or not re.fullmatch(r"[0-9a-f]{64}", record["sha256"]):
                raise ValueError("Invalid staging receipt")
            checkpoint[record["url"]] = record
    args.directory.mkdir(parents=True, exist_ok=True)
    catalog = args.catalog or args.directory / "catalog.html"
    if not args.catalog and not args.inspect_local:
        fetch(CATALOG, catalog)
    archives = list(inventory(catalog.read_text(encoding="utf-8")))
    result = []
    verifier = runpy.run_path(str(Path(__file__).with_name("l01-gml.py")))
    progress = args.directory / "progress.jsonl"
    verified = {}
    if progress.exists():
        for line in progress.read_text(encoding="utf-8").splitlines():
            try:
                previous = json.loads(line)
            except json.JSONDecodeError:
                continue
            if previous.get("verification") == "matched":
                verified[previous["url"]] = previous
    for index, (year, prefecture, url) in enumerate(archives, 1):
        path = args.directory / url.rsplit("/", 1)[1]
        if not path.exists():
            if not args.inspect_local and url in checkpoint:
                result.append({**checkpoint[url], "verification": "matched-in-prior-staging"})
                continue
            if args.inspect_local:
                raise FileNotFoundError(path)
            print(f"{year} {prefecture or 'nationwide'}: {url}", flush=True)
            try:
                fetch(url, path)
            except subprocess.CalledProcessError as error:
                entry = dict(year=year, prefecture=prefecture, url=url,
                             verification="unavailable", error=f"curl exit {error.returncode}")
                result.append(entry)
                with progress.open("a", encoding="utf-8") as stream:
                    stream.write(json.dumps(entry) + "\n")
                time.sleep(15)
                continue
            time.sleep(1)
        with path.open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        previous = verified.get(url)
        if previous and previous["sha256"] == digest:
            result.append(previous)
            continue
        entry = dict(year=year, prefecture=prefecture, url=url,
                     sha256=digest, bytes=path.stat().st_size, **inspect(path))
        if entry["format"] == "GML":
            try:
                count = 0
                with ZipFile(path) as archive:
                    for member in entry["members"]:
                        raw = archive.read(member)
                        rows = verifier["convert"](raw)
                        verifier["verify"](raw, rows)
                        count += len(rows)
                entry.update(verification="matched", rows=count)
            except (ValueError, KeyError, AttributeError, IndexError, SyntaxError) as error:
                entry.update(verification="failed", error=str(error))
        else:
            entry.update(verification="pending-geojson")
        result.append(entry)
        with progress.open("a", encoding="utf-8") as stream:
            stream.write(json.dumps(entry, ensure_ascii=False) + "\n")
        print(f"{index}/{len(archives)} {path.name}: {entry['verification']}", flush=True)
    output = args.directory / "manifest.json"
    output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    if any(item["verification"] not in {"matched", "matched-in-prior-staging"} for item in result):
        raise SystemExit("Not all archives were independently verified; see manifest.json")


if __name__ == "__main__":
    main()
