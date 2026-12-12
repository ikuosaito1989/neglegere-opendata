"""Compare the final static downloads to the official GeoJSON ZIP members."""

from decimal import Decimal
from hashlib import file_digest
from io import BytesIO
from itertools import zip_longest
import json
from pathlib import Path
import re
import shutil
import sys
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit
from urllib.request import urlopen
from zipfile import ZipFile


def load(stream):
    return json.load(stream, parse_float=Decimal)


def layers(archive, prefix=""):
    for name in archive.namelist():
        member = prefix + name
        if name.lower().endswith(".zip"):
            with ZipFile(BytesIO(archive.read(name))) as nested:
                yield from layers(nested, member + "!/")
        elif name.lower().endswith(".geojson") and "Shift-JIS/" not in name:
            with archive.open(name) as stream:
                yield member, stream.read().decode("utf-8-sig")


def read_features(text, start, bounds):
    decoder = json.JSONDecoder(parse_float=Decimal)
    whitespace = re.compile(r"\s*")
    position = whitespace.match(text, start).end()
    if text[position] != "]":
        while True:
            feature, end = decoder.raw_decode(text, position)
            yield feature
            position = whitespace.match(text, end).end()
            if text[position] != ",":
                break
            position = whitespace.match(text, position + 1).end()
    if text[position] != "]":
        raise ValueError("Invalid GeoJSON feature array")
    bounds.append(position)


def original_rows(staging, metadata, key):
    index = 0
    start = 0
    for source in metadata["files"]:
        path = staging / source["filename"]
        with path.open("rb") as stream:
            if file_digest(stream, "sha256").hexdigest() != source["sha256"]:
                raise ValueError(f"{path.name}: source checksum mismatch")
        with ZipFile(path) as archive:
            for member, text in layers(archive):
                field = re.search(r'^\s*"features"\s*:\s*\[', text, re.MULTILINE)
                if not field:
                    raise ValueError(f"{member}: missing features array")
                index += 1
                count = 0
                columns = {}
                bounds = []
                for feature in read_features(text, field.end(), bounds):
                    count += 1
                    columns.update(dict.fromkeys(feature["properties"] or {}))
                    row = dict(layer=index, feature=feature)
                    if key:
                        value = (feature["properties"] or {}).get(key)
                        row[key] = "" if value is None else value
                    yield row
                collection = json.loads(text[:field.end()] + text[bounds[0]:], parse_float=Decimal)
                del collection["features"]
                expected = dict(id=index, file=path.name, member=member, collection=collection,
                                count=count, start=start, columns=list(columns))
                if expected != metadata["geoLayers"][index - 1]:
                    raise ValueError(f"{member}: layer metadata mismatch")
                start += count
    if index != len(metadata["geoLayers"]) or start != metadata["rowCount"]:
        raise ValueError("GeoJSON coverage mismatch")


def published_rows(target, metadata, origin=None):
    for index, file in enumerate(metadata["jsonFiles"], 1):
        path = target / "all" if "allRowsUrl" in metadata else target / "files" / str(index)
        if not file["url"].endswith("/all" if "allRowsUrl" in metadata else f"/files/{index}"):
            raise ValueError(f"{path}: unexpected public URL")
        if origin:
            expected = f"{origin}/v1/{target.name}/" + ("all" if "allRowsUrl" in metadata else f"files/{index}")
            if file["url"] != expected:
                raise ValueError(f"{path}: unexpected public URL")
        with (urlopen(expected, timeout=120) if origin else path.open("rb")) as stream:
            rows = load(stream)
        if not isinstance(rows, list) or len(rows) != file["rowCount"]:
            raise ValueError(f"{path}: published row count mismatch")
        yield from rows


def verify(staging, target, key, origin=None):
    with (target / "metadata").open("rb") as stream:
        metadata = load(stream)
    missing = object()
    for number, (source, published) in enumerate(
        zip_longest(original_rows(staging, metadata, key), published_rows(target, metadata, origin), fillvalue=missing), 1
    ):
        if source != published:
            raise ValueError(f"{target.name}: GeoJSON data mismatch at row {number}")
    print(f"{target.name}: verified {metadata['rowCount']} features in {len(metadata['geoLayers'])} layers")


def verify_public(origin, slug):
    with TemporaryDirectory() as directory:
        staging = Path(directory)
        target = staging / slug
        target.mkdir()
        with urlopen(f"{origin}/v1/{slug}/metadata", timeout=120) as response:
            raw_metadata = response.read()
        metadata = json.loads(raw_metadata)
        (target / "metadata").write_bytes(raw_metadata)
        for source in metadata["files"]:
            url = urlsplit(source["url"])
            name = source["filename"]
            if url.scheme != "https" or url.hostname != "nlftp.mlit.go.jp" or Path(name).name != name:
                raise ValueError("Unexpected original GeoJSON archive")
            with urlopen(source["url"], timeout=120) as response, (staging / name).open("wb") as file:
                shutil.copyfileobj(response, file)
        verify(staging, target, metadata.get("detail", {}).get("key", ""), origin)


if __name__ == "__main__":
    if sys.argv[1] == "--public":
        verify_public(sys.argv[2].rstrip("/"), sys.argv[3])
    else:
        verify(Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3])
