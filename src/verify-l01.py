"""Independently compare all final L01 records in metadata order."""
import hashlib
import json
import runpy
import sys
from decimal import Decimal
from itertools import zip_longest
from pathlib import Path
from zipfile import ZipFile

archives, target = map(Path, sys.argv[1:])
m = json.loads((target / "metadata").read_text(), parse_float=Decimal)
legacy = runpy.run_path("src/l01-gml.py")


def published():
    for index, part in enumerate(m["jsonFiles"], 1):
        path = target / "all" if m.get("allRowsUrl") else target / "files" / str(index)
        batch = json.loads(path.read_text(), parse_float=Decimal)
        if len(batch) != part["rowCount"]:
            raise ValueError(f"Invalid part count: {path}")
        yield from batch


def expand_names(node):
    namespaces = m["gmlNamespaces"]

    def expand(name):
        prefix, sep, local = name.partition(":")
        return "{" + namespaces[prefix] + "}" + local if sep and prefix in namespaces else name

    node["name"] = expand(node["name"])
    node["attributes"] = {expand(name): value for name, value in node["attributes"].items()}
    for child in node["children"]:
        expand_names(child)


def source():
    by_file = {file["filename"]: file for file in m["files"]}
    checked = set()
    for layer in m["geoLayers"]:
        filename = layer["file"]
        path = archives / filename
        if filename not in checked:
            with path.open("rb") as stream:
                if hashlib.file_digest(stream, "sha256").hexdigest() != by_file[filename]["sha256"]:
                    raise ValueError(f"Original changed: {filename}")
            checked.add(filename)
        with ZipFile(path) as archive:
            raw = archive.read(layer["member"])
        if layer["format"] == "GeoJSON":
            collection = json.loads(raw, parse_float=Decimal)
            rows = collection.pop("features")
            if collection != layer["collection"]:
                raise ValueError("GeoJSON collection metadata differs")
            field_by_year = {2018: "L01_021", 2019: "L01_021", 2020: "L01_021", 2021: "L01_021",
                             2022: "L01_022", 2023: "L01_022",
                             2024: "L01_001", 2025: "L01_001", 2026: "L01_001"}
            code = lambda row: row["properties"][field_by_year[layer["year"]]]
        else:
            rows = legacy["convert"](raw)
            legacy["verify"](raw, rows)
            code = lambda row: next(c["text"] for c in row["feature"]["children"]
                                    if c["name"].rsplit("}",1)[-1] in ("administrativeAreaCode", "aac"))
        if len(rows) != layer["count"]:
            raise ValueError("Official layer count differs")
        for row in rows:
            yield {"layer": layer["id"], "行政区域コード": code(row), "feature": row}


missing = object()
count = 0
gml_layers = {layer["id"] for layer in m["geoLayers"] if layer["format"] == "GML"}
for count, (expected, actual) in enumerate(zip_longest(source(), published(), fillvalue=missing), 1):
    if actual is not missing and actual["layer"] in gml_layers:
        expand_names(actual["feature"]["feature"])
        expand_names(actual["feature"]["position"])
    if expected != actual:
        raise ValueError(f"Official L01 record differs at row {count}")
if count != m["rowCount"]:
    raise ValueError("Total L01 row count differs")
print(f"Verified {count:,} L01 features across {len(m['geoLayers'])} layers")
