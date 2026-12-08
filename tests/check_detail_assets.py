"""Verify relationships between metadata, full downloads and detail assets."""
import hashlib
import json
import sys
from pathlib import Path
from urllib.parse import urlsplit
from zipfile import ZipFile


def load(file):
    return json.loads(file.read_bytes())


def verify(root, manifest):
    slug = manifest.parent.name
    base = f"/v1/{slug}/"
    metadata = load(manifest)
    detail = metadata.get("detail")
    archives = Path(str(root) + "-details") / slug
    files = metadata["jsonFiles"]
    assert files and metadata["columnSchemas"], slug
    expected_count = 0
    sample_key = None
    sample_rows = []
    keyed_count = 0
    for number, entry in enumerate(files, 1):
        path = urlsplit(entry["url"]).path
        assert path == f"{base}download/{number}", slug
        rows = load(root / path.lstrip("/"))
        assert isinstance(rows, list) and len(rows) == entry["rowCount"], slug
        expected_count += len(rows)
        if detail:
            key = detail["key"]
            for row in rows:
                value = row[key]
                assert isinstance(value, str), slug
                if value:
                    keyed_count += 1
                    if sample_key is None:
                        sample_key = value
                    if value == sample_key:
                        sample_rows.append(row)
    assert expected_count == metadata["rowCount"], slug
    if "allRowsUrl" in metadata:
        assert len(files) == 1 and urlsplit(metadata["allRowsUrl"]).path == f"{base}all", slug
        assert load(manifest.parent / "all") == load(manifest.parent / "download/1"), slug
    if detail and "encoding" in detail:
        ranges = detail["shards"]
        assert ranges == sorted(ranges, key=lambda item: item["first"]), slug
        actual_count = 0
        for index, shard in enumerate(ranges):
            count = 0
            with ZipFile(archives / f"{index + 1}.zip") as archive:
                names = set(archive.namelist()) - {"_headers"}
                assert len(names) <= 100_000, slug
                entries = sorted(name for name in names if "-part-" not in name)
                assert entries[0].rsplit("/", 1)[-1] == shard["first"], slug
                for entry in entries:
                    digest = entry.rsplit("/", 1)[-1]
                    assert entry == f"{base[1:]}detail/{digest}", slug
                    assert index + 1 == len(ranges) or digest < ranges[index + 1]["first"], slug
                    payload = json.loads(archive.read(entry))
                    names.remove(entry)
                    if isinstance(payload, dict):
                        paths = payload["jsonFiles"]
                        payloads = (json.loads(archive.read(path.lstrip("/"))) for path in paths)
                        names.difference_update(path.lstrip("/") for path in paths)
                    else:
                        payloads = (payload,)
                    matching = []
                    for rows in payloads:
                        assert isinstance(rows, list) and rows, slug
                        count += len(rows)
                        for row in rows:
                            value = row[detail["key"]]
                            assert hashlib.sha256(value.encode()).hexdigest() == digest, (slug, value)
                            if value == sample_key:
                                matching.append(row)
                    if matching:
                        assert matching == sample_rows, (slug, sample_key)
                assert not names, slug
            actual_count += count
        assert actual_count == keyed_count, (slug, actual_count, keyed_count)
    elif detail and sample_key is not None:
        path = urlsplit(detail["urlTemplate"]).path.replace("{lg_code}", sample_key)
        assert load(root / path.lstrip("/")) == sample_rows, slug
    print(f"{slug}: {expected_count:,} full rows, {'detail verified' if detail else 'no source key'}", flush=True)


root = Path(sys.argv[1])
manifests = sorted(root.glob("v1/*/metadata"))
assert manifests, root
for manifest in manifests:
    verify(root, manifest)
print(f"Verified metadata and data assets for {len(manifests)} datasets.", flush=True)
