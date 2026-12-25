"""Prepare and count source-specific Japanese JAN product records for Issue #74.

This pre-publication step downloads official snapshots, never deploys, preserves
source record values and order and counts actual original/normalized lookup keys.
The deploy workflow must independently verify all selected rows before publication.
"""
import argparse
import collections
import csv
import hashlib
import io
import json
import pathlib
import re
import subprocess
import tarfile
import urllib.parse
import xml.etree.ElementTree as ET
import zipfile

MAD_VERSION = "1.2.23"
MUSIC_VERSION = "20261216-002810"
WIKI_QUERY = """SELECT ?item ?gtin ?labelJa ?labelEn WHERE {
  ?item wdt:P3962 ?gtin .
  FILTER(REGEX(STR(?gtin), "^0*(45|49)([0-9]{6}|[0-9]{11})$"))
  OPTIONAL { ?item rdfs:label ?labelJa . FILTER(LANG(?labelJa)="ja") }
  OPTIONAL { ?item rdfs:label ?labelEn . FILTER(LANG(?labelEn)="en") }
} ORDER BY ?gtin ?item ?labelJa ?labelEn"""
WIKI = "https://query.wikidata.org/sparql?" + urllib.parse.urlencode(
    {"query": WIKI_QUERY, "format": "xml"})
MUSIC_BASE = f"https://data.metabrainz.org/pub/musicbrainz/data/fullexport/{MUSIC_VERSION}/"
SOURCES = [
    ("madb-game-jan", "metadata301_json.zip", f"https://github.com/mediaarts-db/dataset/releases/download/{MAD_VERSION}/metadata301_json.zip", "madb", "schema:gtin", "MADB free secondary use"),
    ("madb-anime-jan", "metadata202_json.zip", f"https://github.com/mediaarts-db/dataset/releases/download/{MAD_VERSION}/metadata202_json.zip", "madb", "schema:gtin", "MADB free secondary use"),
    ("gamepres-jan", "gacn-full.jsonld", "https://raw.githubusercontent.com/gamepres/gacn/aa64429e3ab465c5f329dea4116670a3e8963dac/bundle/gacn-full.jsonld", "gps", "schema:gtin13", "CC0 1.0"),
    ("datakick-jan", "items.csv", "https://gtinsearch.org/items.csv", "datakick", "gtin14", "CC0 1.0"),
    ("wikidata-jan", "wikidata.xml", WIKI, "wikidata", "gtin", "CC0 1.0"),
    ("usda-branded-jan", "usda-branded.csv.zip", "https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_branded_food_csv_2026-10-29.zip", "usda", "gtin_upc", "CC0 1.0"),
    ("musicbrainz-release-jan", "mbdump.tar.bz2", MUSIC_BASE + "mbdump.tar.bz2", "musicbrainz", "barcode", "CC0 1.0 core data"),
]
MB_RELEASE_FIELDS = ("id", "gid", "name", "artist_credit", "release_group", "status", "packaging", "language", "script", "barcode", "comment", "edits_pending", "quality", "last_updated")
# The Datakick export has no header. Preserve each column under unique names,
# with documented product fields named when identifiable; never discard blanks.
DATAKICK_FIELDS = tuple({3: "gtin14", 4: "brand_name", 5: "name", 6: "size"}.get(i, f"source_column_{i:02d}") for i in range(1, 30))

def jan(value):
    if not isinstance(value, str):
        return None
    if len(value) == 14 and value.startswith("0"):
        value = value[1:]
    if len(value) == 13 and value.startswith("00000"):
        value = value[5:]
    if not re.fullmatch(r"(45|49)(?:[0-9]{6}|[0-9]{11})", value):
        return None
    return value if sum(int(c) * (1 if i % 2 == 0 else 3) for i,c in enumerate(reversed(value))) % 10 == 0 else None

def keys(record, key):
    value = record.get(key)
    values = value if isinstance(value, list) else [value]
    return list(dict.fromkeys(v for v in values if jan(v)))

def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()

def download(url, path):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(path.name + ".part")
    subprocess.run(["curl", "--fail", "--location", "--silent", "--show-error", "--retry", "2", "--retry-delay", "5",
                    "--max-time", "7200", "--user-agent", "Neglegere-OpenData/1.0 (https://github.com/ikuosaito1989/neglegere-opendata)",
                    "-o", str(temp), url], check=True)
    temp.replace(path)

def jsonld(path, archive):
    if archive:
        with zipfile.ZipFile(path) as z:
            names = [n for n in z.namelist() if n.endswith(".json")]
            if not names:
                raise ValueError("JSON-LD ZIP missing JSON")
            for name in names:
                with z.open(name) as f:
                    obj = json.load(f)
                    yield from obj["@graph"]
    else:
        with path.open() as f:
            yield from json.load(f)["@graph"]

def datakick(path):
    with path.open(encoding="utf-8-sig", newline="") as f:
        for row in csv.reader(f):
            if len(row) != len(DATAKICK_FIELDS):
                raise ValueError(f"Unexpected Datakick row width {len(row)}")
            yield dict(zip(DATAKICK_FIELDS, row))

def wikidata(path):
    root = ET.parse(path).getroot()
    ns = {"s":"http://www.w3.org/2005/sparql-results#"}
    for row in root.findall(".//s:result", ns):
        result = {}
        for bind in row:
            child = bind[0]
            name = bind.attrib["name"]
            result[name] = child.text or ""
            # Preserve XML term kind and attributes alongside its original value.
            result[name + "_term"] = {"type": child.tag.rsplit("}", 1)[-1], **child.attrib}
        yield result

def csv_member(archive, name):
    files = [n for n in archive.namelist() if n.endswith("/"+name) or n == name]
    if len(files) != 1:
        raise ValueError(f"Expected exactly one {name} source table")
    with archive.open(files[0]) as f:
        for row in csv.DictReader(io.TextIOWrapper(f, encoding="utf-8-sig", newline="")):
            if None in row or any(v is None for v in row.values()):
                raise ValueError(f"Malformed row in {name}")
            yield row

def usda(path):
    with zipfile.ZipFile(path) as z:
        branded = [r for r in csv_member(z,"branded_food.csv") if jan(r["gtin_upc"])]
        ids = {r["fdc_id"] for r in branded}
        food = collections.defaultdict(list)
        for row in csv_member(z,"food.csv"):
            if row["fdc_id"] in ids:
                food[row["fdc_id"]].append(row)
        for row in branded:
            if not food[row["fdc_id"]]:
                raise ValueError("Missing USDA food row")
            # Keep complete original branded record plus the complete original food
            # record(s) that supply the description. Do not merge/overwrite columns.
            yield {**row, "food": food[row["fdc_id"]]}

def decode_copy(value):
    if value == r"\N":
        return None
    escapes = {"b":"\b","f":"\f","n":"\n","r":"\r","t":"\t","v":"\v","\\":"\\"}
    def decode(match):
        s = match.group()[1:]
        if s.startswith("x") and len(s) > 1:
            return chr(int(s[1:],16))
        if s and s[0] in "01234567":
            return chr(int(s,8))
        return escapes.get(s,s)
    return re.sub(r"\\(?:[0-7]{1,3}|x[0-9A-Fa-f]{1,2}|.)",decode,value)

def musicbrainz(path):
    found = False
    # Streaming tar extraction avoids expanding the 7.9 GB core archive to disk.
    with tarfile.open(path, "r|bz2") as tar:
        for member in tar:
            if member.name.rstrip("/").split("/")[-1] != "release" or not member.isfile():
                continue
            if found:
                raise ValueError("Duplicate release table")
            found = True
            with tar.extractfile(member) as f:
                for raw in f:
                    cells = raw.rstrip(b"\n").split(b"\t")
                    if len(cells) != len(MB_RELEASE_FIELDS):
                        raise ValueError(f"Unknown release schema: {len(cells)} columns")
                    if jan(cells[9].decode("utf-8")):
                        yield dict(zip(MB_RELEASE_FIELDS,(decode_copy(cell.decode("utf-8")) for cell in cells)))
            break
    if not found:
        raise ValueError("Missing MusicBrainz release table")

def source_records(path, format):
    if format == "madb":
        return jsonld(path, True)
    if format == "gps":
        return jsonld(path, False)
    return {"datakick": datakick, "wikidata": wikidata, "usda":usda, "musicbrainz":musicbrainz}[format](path)

def prepare(folder, output, group, keep_raw=False):
    output.mkdir(parents=True, exist_ok=True)
    summary = []
    for slug, filename, url, fmt, key, license in SOURCES:
        if (group == "musicbrainz") != (fmt == "musicbrainz"):
            continue
        path = folder / filename
        print(f"Downloading {slug}", flush=True)
        download(url, path)
        sha = digest(path)
        if fmt == "musicbrainz":
            checksums = folder / "musicbrainz-SHA256SUMS"
            download(MUSIC_BASE + "SHA256SUMS", checksums)
            expected = [line.split()[0] for line in checksums.read_text().splitlines() if line.split() and line.split()[-1].lstrip("*") == filename]
            if expected != [sha]:
                raise ValueError("MusicBrainz official SHA256 mismatch")
        original_keys = set()
        normalized = set()
        original_rows = collections.defaultdict(list)
        normalized_rows = collections.defaultdict(list)
        rows = 0
        target = output / (slug + ".jsonl")
        with target.open("w",encoding="utf-8",newline="\n") as f:
            for record in source_records(path,fmt):
                matching = keys(record,key)
                if not matching:
                    continue
                rows += 1
                original_keys.update(matching)
                normalized.update(jan(v) for v in matching)
                for value in matching:
                    original_rows[value].append(rows)
                for code in dict.fromkeys(jan(v) for v in matching):
                    normalized_rows[code].append(rows)
                f.write(json.dumps(record,ensure_ascii=False,separators=(",",":"),allow_nan=False)+"\n")
        if not rows:
            raise ValueError(f"No qualifying source records: {slug}")
        aliases = sum(original_rows.get(code, []) != indexes for code, indexes in normalized_rows.items())
        result = {"slug":slug,"url":url,"sourceFile":filename,"license":license,"sourceSha256":sha,
                  "sourceBytes":path.stat().st_size,"sourceKey":key,"rowCount":rows,"distinctOriginalKeys":len(original_keys),
                  "distinctJanCount":len(normalized),"additionalNormalizedKeys":len(normalized-original_keys),
                  "normalizedAliasFiles":aliases,"proposedDetailFileCount":len(original_keys)+aliases,
                  "selectedRowsSha256":digest(target)}
        print(json.dumps(result,ensure_ascii=False),flush=True)
        if fmt == 'madb':
            with zipfile.ZipFile(path) as archive:
                contexts = [json.loads(archive.read(name)).get('@context') for name in archive.namelist() if name.endswith('.json')]
            result['sourceContext'] = contexts
        elif fmt == 'gps':
            result['sourceContext'] = json.loads(path.read_text(encoding='utf-8')).get('@context')
        summary.append(result)
        # Keep original files only when requested for the independent validator.
        if not keep_raw:
            path.unlink()
    (output/"summary.json").write_text(json.dumps(summary,ensure_ascii=False,indent=2)+"\n")
    print(f"Prepared {len(summary)} datasets",flush=True)

if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--group",choices=("light","musicbrainz"),required=True)
    p.add_argument("--raw",type=pathlib.Path,required=True)
    p.add_argument("--out",type=pathlib.Path,required=True)
    p.add_argument("--keep-raw",action="store_true")
    a=p.parse_args()
    prepare(a.raw,a.out,a.group,a.keep_raw)
