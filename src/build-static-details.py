"""Group verified JSON rows by source key and write deployable static archives."""
import hashlib
import itertools
import json
import sqlite3
import sys
import tempfile
import zlib
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile


def build(downloads, slug, key, archives, local, max_bytes):
    path = f"v1/{slug}/detail"
    with tempfile.TemporaryDirectory(dir=archives.parent) as scratch:
        db = sqlite3.connect(Path(scratch) / "rows.sqlite")
        db.execute("PRAGMA journal_mode=OFF")
        db.execute("CREATE TABLE rows (digest TEXT, body BLOB)")
        for file in sorted(downloads.iterdir(), key=lambda file: int(file.name)):
            with file.open() as stream:
                rows = json.load(stream)
            records = []
            for row in rows:
                if not isinstance(row, dict) or not isinstance(row.get(key), str):
                    raise ValueError(f"{slug}: missing original key {key}")
                value = row[key]
                if value:
                    digest = hashlib.sha256(value.encode()).hexdigest()
                    body = json.dumps(row, ensure_ascii=False, separators=(",", ":")).encode()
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

        try:
            for digest, group in groups:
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
        (archives / "shards.json").write_text(json.dumps(shards))


if __name__ == "__main__":
    downloads, slug, key, archives, local, max_bytes = sys.argv[1:]
    build(Path(downloads), slug, key, Path(archives), Path(local) if local else None, float(max_bytes))
