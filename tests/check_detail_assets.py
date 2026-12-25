"""Verify relationships between metadata, full downloads and detail assets."""
import hashlib
import json
import re
import sys
from pathlib import Path
from urllib.parse import quote, unquote, urlsplit
from zipfile import ZipFile


def load(file):
    return json.loads(file.read_bytes())


def extend_digest(previous, row):
    data = json.dumps(row, ensure_ascii=False, separators=(",", ":")).encode()
    return hashlib.sha256(previous + data).digest()


def verify_supplemental(root, manifest, metadata):
    slug=metadata["slug"]
    base=manifest.parent
    key=metadata["detail"]["key"]
    originals, normalized={}, {}
    def jan(raw):
        if not isinstance(raw,str): return None
        if len(raw)==14 and raw[0]=="0": raw=raw[1:]
        if len(raw)==13 and raw[:5]=="00000": raw=raw[5:]
        if not re.fullmatch(r"(45|49)([0-9]{6}|[0-9]{11})",raw): return None
        return raw if (sum(int(d)*(3 if i%2 else 1) for i,d in enumerate(raw[::-1])))%10==0 else None
    count=0
    for i,entry in enumerate(metadata["jsonFiles"],1):
        expected="all" if len(metadata["jsonFiles"])==1 else f"files/{i}"
        assert urlsplit(entry["url"]).path==f"/v1/{slug}/{expected}",slug
        path=base/expected
        assert hashlib.sha256(path.read_bytes()).hexdigest()==entry["sha256"],slug
        rows=load(path)
        assert len(rows)==entry["rowCount"],slug
        for row in rows:
            values=row[key] if isinstance(row[key],list) else [row[key]]
            values=list(dict.fromkeys(v for v in values if jan(v)))
            assert values,slug
            for v in values: originals.setdefault(v,[]).append(row)
            for v in dict.fromkeys(jan(v) for v in values): normalized.setdefault(v,[]).append(row)
        count+=len(rows)
    assert count==metadata["rowCount"] and len(normalized)==metadata["distinctJanCount"],slug
    aliases=metadata["normalizedJanLookup"]
    expected_keys=dict(originals)
    expected_alias={}
    for code,rows in normalized.items():
        if originals.get(code)==rows: continue
        if code in originals: expected_alias[code]=rows
        else: expected_keys[code]=rows
    assert set(aliases["byKeyAliases"])==set(expected_keys)-set(originals),slug
    assert set(aliases["dedicatedAliases"])==set(expected_alias),slug
    for directory,expected in [("by-key",expected_keys),("by-jan",expected_alias)]:
        actual={f.name for f in (base/directory).glob("*")}
        assert actual==set(expected),(slug,directory)
        for code,rows in expected.items(): assert load(base/directory/code)==rows,(slug,code)
    print(f"{slug}: {count:,} full rows, original and normalized detail verified",flush=True)


def verify(root, manifest):
    slug = manifest.parent.name
    base = f"/v1/{slug}/"
    metadata = load(manifest)
    if "normalizedJanLookup" in metadata:
        return verify_supplemental(root,manifest,metadata)
    detail = metadata.get("detail")
    archives = Path(str(root) + "-details") / slug
    files = metadata["jsonFiles"]
    assert files and metadata["columnSchemas"], slug
    expected_count = 0
    expected_details = {}
    municipality_files = {}
    reuses_downloads = detail and "/by-lg-code/" in detail["urlTemplate"]
    assert not (manifest.parent / "download").exists(), slug
    for number, entry in enumerate(files, 1):
        path = urlsplit(entry["url"]).path
        expected_path = f"{base}all" if len(files) == 1 else f"{base}files/{number}"
        assert path == expected_path, slug
        rows = load(root / path.lstrip("/"))
        assert isinstance(rows, list) and len(rows) == entry["rowCount"], slug
        assert all(isinstance(row, dict) for row in rows), slug
        expected_count += len(rows)
        if reuses_downloads and rows:
            code = rows[0]["lg_code"]
            assert all(row["lg_code"] == code for row in rows), (slug, code)
            municipality_files.setdefault(code, []).append(path)
        if detail:
            key = detail["key"]
            for row in rows:
                value = row[key]
                if value is None or value == "":
                    continue
                assert isinstance(value, str), slug
                if slug == "municipal-population-households" and not re.fullmatch(r"[0-9]{6}", value):
                    continue  # Totals and notes are not municipal identifiers.
                if not reuses_downloads:
                    expected_details[value] = extend_digest(expected_details.get(value, b""), row)
    assert expected_count == metadata["rowCount"], slug
    if "allRowsUrl" in metadata:
        assert len(files) == 1 and urlsplit(metadata["allRowsUrl"]).path == f"{base}all", slug
        assert metadata["allRowsUrl"] == files[0]["url"], slug
    if detail:
        assert "encoding" not in detail and "shards" not in detail, slug
        parameter = "{" + detail["key"] + "}"
        assert urlsplit(detail["urlTemplate"]).path.endswith("/" + parameter), slug
    if archives.joinpath("shards.json").exists():
        assert detail["urlTemplate"].endswith(f"{base}by-key/{parameter}"), slug
        prefix = base.lstrip("/") + "by-key/"
        covered = []
        for number, shard in enumerate(load(archives / "shards.json"), 1):
            for route in shard["prefixes"]:
                assert all(not route.startswith(previous) and not previous.startswith(route)
                           for previous in covered), (slug, route)
                covered.append(route)
            with ZipFile(archives / f"{number}.zip") as archive:
                names = set(archive.namelist()) - {"_headers"}
                assert len(names) <= 100_000, slug
                assert prefix + shard["example"] in names, slug
                entries = sorted(name for name in names if "~part-" not in name)
                for entry in entries:
                    assert entry.startswith(prefix), (slug, entry)
                    code = entry[len(prefix):]
                    assert any(code.startswith(route) for route in shard["prefixes"]), (slug, code)
                    payload = json.loads(archive.read(entry))
                    names.remove(entry)
                    if isinstance(payload, dict):
                        paths = [unquote(urlsplit(path).path).lstrip("/") for path in payload["jsonFiles"]]
                        payloads = (json.loads(archive.read(path)) for path in paths)
                        names.difference_update(paths)
                    else:
                        payloads = (payload,)
                    digest = b""
                    for rows in payloads:
                        assert isinstance(rows, list) and rows, slug
                        assert all(row[detail["key"]] == code for row in rows), (slug, code)
                        for row in rows:
                            digest = extend_digest(digest, row)
                    assert digest == expected_details.pop(code), (slug, code)
                assert not names, slug
        assert not expected_details, (slug, len(expected_details))
    elif reuses_downloads:
        details = manifest.parent / "by-lg-code"
        assert {file.name for file in details.iterdir()} == set(municipality_files), slug
        for code, paths in municipality_files.items():
            if len(paths) == 1:
                assert (details / code).samefile(root / paths[0].lstrip("/")), (slug, code)
            else:
                assert load(details / code) == {"jsonFiles": paths}, (slug, code)
    elif detail:
        template = urlsplit(detail["urlTemplate"]).path
        for code, expected in expected_details.items():
            path = template.replace(parameter, quote(code, safe=""))
            payload = load(root / path.lstrip("/"))
            if isinstance(payload, dict):
                payloads = (load(root / urlsplit(path).path.lstrip("/")) for path in payload["jsonFiles"])
            else:
                payloads = (payload,)
            digest = b""
            for rows in payloads:
                assert isinstance(rows, list) and rows, (slug, code)
                for row in rows:
                    assert row[detail["key"]] == code, (slug, code)
                    digest = extend_digest(digest, row)
            assert digest == expected, (slug, code)
    print(f"{slug}: {expected_count:,} full rows, {'detail verified' if detail else 'no source key'}", flush=True)


root = Path(sys.argv[1])
manifests = sorted(root.glob("v1/*/metadata"))
assert manifests, root
for manifest in manifests:
    verify(root, manifest)
print(f"Verified metadata and data assets for {len(manifests)} datasets.", flush=True)
