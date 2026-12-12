"""Group verified JSON rows by source key and write deployable static archives."""
import hashlib
import itertools
import json
import re
import sqlite3
import sys
import tempfile
import zlib
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile


def encoded_rows(file):
    # Keep the source number tokens, which can exceed binary floating-point precision.
    data = file.read_text(encoding="utf-8")
    decoder = json.JSONDecoder()
    whitespace = re.compile(r"\s*")
    start = whitespace.match(data).end()
    if data[start] != "[":
        raise ValueError(f"{file}: expected a JSON array")
    start = whitespace.match(data, start + 1).end()
    if data[start] == "]":
        return
    while True:
        row, end = decoder.raw_decode(data, start)
        yield row, data[start:end].encode()
        separator = whitespace.match(data, end).end()
        if data[separator] == "]":
            return
        if data[separator] != ",":
            raise ValueError(f"{file}: missing row separator")
        start = whitespace.match(data, separator + 1).end()


def build(downloads, slug, key, archives, local, max_bytes, by_station=False):
    path = f"v1/{slug}/" + ("by-station" if by_station else "detail")
    with tempfile.TemporaryDirectory(dir=archives.parent) as scratch:
        db = sqlite3.connect(Path(scratch) / "rows.sqlite")
        db.execute("PRAGMA journal_mode=OFF")
        db.execute("CREATE TABLE rows (digest TEXT, body BLOB)")
        for file in sorted(downloads.iterdir(), key=lambda file: int(file.name)):
            records = []
            for row, body in encoded_rows(file):
                if not isinstance(row, dict) or not isinstance(row.get(key), str):
                    raise ValueError(f"{slug}: missing original key {key}")
                value = row[key]
                if value:
                    if by_station and not re.fullmatch(r"[0-9]{5}", value):
                        raise ValueError(f"{slug}: invalid station number {value!r}")
                    digest = value if by_station else hashlib.sha256(value.encode()).hexdigest()
                    records.append((digest, zlib.compress(body, level=1)))
            db.executemany("INSERT INTO rows VALUES (?, ?)", records)
            db.commit()
        db.execute("CREATE INDEX row_keys ON rows (digest)")
        groups = itertools.groupby(db.execute("SELECT digest, body FROM rows ORDER BY digest, rowid"), lambda row: row[0])
        shards = []
        archive = None
        count = 0
        archive_bytes = 0

        def write(name, content):
            nonlocal archive_bytes
            archive_bytes += len(content)
            if local:
                file = local / name.removeprefix(f"v1/{slug}/")
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_bytes(content)
            else:
                archive.writestr(name, content)

        first = None
        try:
            for digest, group in groups:
                if first is None:
                    first = digest
                if not local and (archive is None or count >= 90_000 or archive_bytes >= 2 * 1024**3):
                    if archive is not None:
                        archive.close()
                    archive = ZipFile(archives / f"{len(shards) + 1}.zip", "w", ZIP_DEFLATED)
                    archive.write("site/_headers", "_headers")
                    shards.append({"first": digest})
                    count = 0
                    archive_bytes = 0
                prefix = f"{path}/{digest}" if local else f"{path}/{len(shards)}/{digest}"
                parts = []
                body = bytearray(b"[")
                for _, record in group:
                    row = zlib.decompress(record)
                    if len(row) + 2 > max_bytes:
                        raise ValueError(f"{slug}: one detail row exceeds the asset limit")
                    if len(body) > 1 and len(body) + len(row) + 2 > max_bytes:
                        parts.append(f"/{prefix}-part-{len(parts) + 1}")
                        write(parts[-1][1:], body + b"]")
                        body = bytearray(b"[")
                    if len(body) > 1:
                        body.extend(b",")
                    body.extend(row)
                if parts:
                    parts.append(f"/{prefix}-part-{len(parts) + 1}")
                    write(parts[-1][1:], body + b"]")
                    write(prefix, json.dumps({"jsonFiles": parts}).encode())
                else:
                    write(prefix, body + b"]")
                count += len(parts) + 1
                if not local and count > 100_000:
                    raise ValueError(f"{slug}: detail archive exceeds the asset count limit")
        finally:
            if archive is not None:
                archive.close()
            db.close()
        if by_station:
            if first is None:
                raise ValueError(f"{slug}: no station numbers")
            print(first)
        else:
            (archives / "shards.json").write_text(json.dumps(shards))


if __name__ == "__main__":
    downloads, slug, key, archives, local, max_bytes, *mode = sys.argv[1:]
    build(Path(downloads), slug, key, Path(archives), Path(local) if local else None, float(max_bytes), mode == ["by-station"])
