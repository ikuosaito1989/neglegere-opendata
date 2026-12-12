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
    municipality_files = {}
    reuses_downloads = detail and "/by-lg-code/" in detail["urlTemplate"]
    assert not (manifest.parent / "download").exists(), slug
    for number, entry in enumerate(files, 1):
        path = urlsplit(entry["url"]).path
        expected_path = f"{base}all" if len(files) == 1 else f"{base}files/{number}"
        assert path == expected_path, slug
        rows = load(root / path.lstrip("/"))
        assert isinstance(rows, list) and len(rows) == entry["rowCount"], slug
        expected_count += len(rows)
        if reuses_downloads and rows:
            code = rows[0]["lg_code"]
            assert all(row["lg_code"] == code for row in rows), (slug, code)
            municipality_files.setdefault(code, []).append(path)
        if detail:
            key = detail["key"]
            for row in rows:
                value = row[key]
                assert isinstance(value, str), slug
                if value:
                    keyed_count += 1
                    if sample_key is None:
                        sample_key = value
                    if not reuses_downloads and value == sample_key:
                        sample_rows.append(row)
    assert expected_count == metadata["rowCount"], slug
    if "allRowsUrl" in metadata:
        assert len(files) == 1 and urlsplit(metadata["allRowsUrl"]).path == f"{base}all", slug
        assert metadata["allRowsUrl"] == files[0]["url"], slug
    if detail and "encoding" in detail:
        ranges = detail["shards"]
        assert ranges == sorted(ranges, key=lambda item: item["first"]), slug
        template = urlsplit(detail["urlTemplate"])
        assert template.path == f"{base}detail/{{shard}}/{{sha256}}", slug
        release_origin = urlsplit(files[0]["url"])
        assert (template.scheme, template.netloc) == (release_origin.scheme, release_origin.netloc), slug
        actual_count = 0
        for number, shard in enumerate(ranges, 1):
            expected_origin = f"{template.scheme}://{template.netloc}" if template.netloc else ""
            assert shard["number"] == number and shard["origin"] == expected_origin, slug
            entry_template = template.path.lstrip("/").replace("{shard}", str(number))
            count = 0
            with ZipFile(archives / f"{number}.zip") as archive:
                names = set(archive.namelist()) - {"_headers"}
                assert len(names) <= 100_000, slug
                entries = sorted(name for name in names if "-part-" not in name)
                assert entries[0].rsplit("/", 1)[-1] == shard["first"], slug
                for entry in entries:
                    digest = entry.rsplit("/", 1)[-1]
                    assert entry == entry_template.replace("{sha256}", digest), slug
                    assert number == len(ranges) or digest < ranges[number]["first"], slug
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
    elif reuses_downloads:
        details = manifest.parent / "by-lg-code"
        assert {file.name for file in details.iterdir()} == set(municipality_files), slug
        for code, paths in municipality_files.items():
            if len(paths) == 1:
                assert (details / code).samefile(root / paths[0].lstrip("/")), (slug, code)
            else:
                assert load(details / code) == {"jsonFiles": paths}, (slug, code)
    elif detail and sample_key is not None:
        path = urlsplit(detail["urlTemplate"]).path
        parameter = "{station_number}" if "/by-station/" in path else "{lg_code}"
        path = path.replace(parameter, sample_key)
        assert load(root / path.lstrip("/")) == sample_rows, slug
    print(f"{slug}: {expected_count:,} full rows, {'detail verified' if detail else 'no source key'}", flush=True)


root = Path(sys.argv[1])
manifests = sorted(root.glob("v1/*/metadata"))
assert manifests, root
for manifest in manifests:
    verify(root, manifest)
print(f"Verified metadata and data assets for {len(manifests)} datasets.", flush=True)
