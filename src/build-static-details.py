"""Group verified JSON rows by source key and write deployable static archives."""
import itertools
import json
import re
import sqlite3
import sys
import tempfile
import zlib
from pathlib import Path
from urllib.parse import quote, unquote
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


# Keep spare capacity for multipart responses and for the archive headers.
MAX_KEYS = 80_000
MAX_BYTES = 1_500 * 1024**2


def prefix_groups(db, prefix=""):
    end = prefix + chr(0x10FFFF)
    count, size = db.execute(
        "SELECT count(DISTINCT code), coalesce(sum(size),0) FROM rows WHERE code >= ? AND code < ?",
        (prefix, end),
    ).fetchone()
    if count <= MAX_KEYS and size <= MAX_BYTES:
        yield prefix, count, size
        return
    children = db.execute(
        "SELECT DISTINCT substr(code,1,?) FROM rows WHERE code >= ? AND code < ? ORDER BY code",
        (len(prefix) + 1, prefix, end),
    ).fetchall()
    for (child,) in children:
        if child == prefix:
            raise ValueError(f"Key {prefix!r} cannot be isolated with static prefix routing")
        yield from prefix_groups(db, child)


def shard_groups(db):
    group = []
    count = size = 0
    for prefix, keys, bytes_ in prefix_groups(db):
        if not keys:
            continue
        if group and (count + keys > MAX_KEYS or size + bytes_ > MAX_BYTES):
            yield group
            group = []
            count = size = 0
        group.append(prefix)
        count += keys
        size += bytes_
    if group:
        yield group


def details(db, prefixes):
    for prefix in prefixes:
        rows = db.execute(
            "SELECT code, body FROM rows WHERE code >= ? AND code < ? ORDER BY code,rowid",
            (prefix, prefix + chr(0x10FFFF)),
        )
        yield from itertools.groupby(rows, lambda row: row[0])


def write_detail(slug, route, code, group, max_bytes, write):
    # URLs keep the key in one standard encoded path segment. Cloudflare
    # Static Assets decodes the URL before lookup, so archive paths must use
    # the original key (including slashes), not its percent-encoded form.
    path = f"v1/{slug}/{route}/{code}"
    url = f"/v1/{slug}/{route}/{quote(code, safe='')}"
    parts = []
    body = bytearray(b"[")
    for _, record in group:
        row = zlib.decompress(record)
        if len(row) + 2 > max_bytes:
            raise ValueError(f"{slug}: one detail row exceeds the asset limit")
        if len(body) > 1 and len(body) + len(row) + 2 > max_bytes:
            parts.append(f"{url}~part-{len(parts) + 1}")
            write(f"{path}~part-{len(parts)}", body + b"]")
            body = bytearray(b"[")
        if len(body) > 1:
            body.extend(b",")
        body.extend(row)
    if parts:
        parts.append(f"{url}~part-{len(parts) + 1}")
        write(f"{path}~part-{len(parts)}", body + b"]")
        manifest = json.dumps({"jsonFiles": parts}, separators=(",", ":")).encode()
        if len(manifest) > max_bytes:
            raise ValueError(f"{slug}: detail manifest exceeds the asset limit")
        write(path, manifest)
        return len(parts) + 1
    write(path, body + b"]")
    return 1


def build(downloads, slug, key, archives, local, max_bytes, by_station=False):
    route = "by-station" if by_station else "by-key"
    with tempfile.TemporaryDirectory(dir=archives.parent) as scratch:
        db = sqlite3.connect(Path(scratch) / "rows.sqlite")
        db.execute("PRAGMA journal_mode=OFF")
        db.execute("CREATE TABLE rows (code TEXT, size INTEGER, body BLOB)")
        for file in sorted(downloads.iterdir(), key=lambda file: int(file.name)):
            records = []
            for row, body in encoded_rows(file):
                if not isinstance(row, dict):
                    raise ValueError(f"{slug}: missing original key {key}")
                code = row[key]
                # A null/empty source value is not a key. Keep that row in the
                # full dataset, but do not invent a detail identifier for it.
                if code is None or code == "":
                    continue
                if not isinstance(code, str):
                    raise ValueError(f"{slug}: original key {key} must be a string or null")
                # National totals and notes retain the raw first cell in
                # the full table but do not carry an official municipal code.
                if slug == "municipal-population-households" and not re.fullmatch(r"[0-9]{6}", code):
                    continue
                components = code.split("/")
                if by_station and not re.fullmatch(r"[0-9]{5}", code):
                    raise ValueError(f"{slug}: invalid station number {code!r}")
                if any(len(item.encode("utf-8")) > 255 for item in components):
                    raise ValueError(f"{slug}: original key exceeds the 255-byte static path component limit: {code!r}")
                if (any(item in {"", ".", ".."} for item in components) or "\x00" in code
                        or "~part-" in code
                        or re.search(r"\.json(?:/|$)", code, re.I)):
                    raise ValueError(f"{slug}: key cannot be represented safely as a static asset: {code!r}")
                records.append((code, len(body) + 1, zlib.compress(body, level=1)))
            db.executemany("INSERT INTO rows VALUES (?, ?, ?)", records)
            db.commit()
        db.execute("CREATE INDEX row_keys ON rows (code)")
        first = db.execute("SELECT code FROM rows ORDER BY rowid LIMIT 1").fetchone()
        if not first:
            raise ValueError(f"{slug}: no source keys")

        if local:
            def save(name, content):
                relative = unquote(name.removeprefix(f"v1/{slug}/"))
                file = (local / relative).resolve()
                if not file.is_relative_to(local.resolve()):
                    raise ValueError(f"{slug}: detail key escapes the static output directory")
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_bytes(content)
            for code, group in details(db, [""]):
                write_detail(slug, route, code, group, max_bytes, save)
        else:
            shards = []
            for number, prefixes in enumerate(shard_groups(db), 1):
                with ZipFile(archives / f"{number}.zip", "w", ZIP_DEFLATED) as archive:
                    archive.write("site/_headers", "_headers")
                    example = None
                    count = 0
                    for code, group in details(db, prefixes):
                        if example is None:
                            example = code
                        count += write_detail(slug, route, code, group, max_bytes, archive.writestr)
                        if count > 100_000:
                            raise ValueError(f"{slug}: detail archive exceeds the asset count limit")
                shards.append({"prefixes": prefixes, "example": example})
            (archives / "shards.json").write_text(json.dumps(shards))
        print(json.dumps(first[0], ensure_ascii=False))
        db.close()


if __name__ == "__main__":
    downloads, slug, key, archives, local, max_bytes, *mode = sys.argv[1:]
    build(Path(downloads), slug, key, Path(archives), Path(local) if local else None, float(max_bytes), mode == ["by-station"])
