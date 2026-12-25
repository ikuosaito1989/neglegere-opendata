"""Build the Japanese-GS1 and Japan-sales subsets of all four official Open Facts TSV exports."""
import csv
import gzip
import hashlib
import json
import re
import shutil
import subprocess
import sys
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

SLUG = "open-facts-jan"
ORIGIN = "https://opendata.neglegere.com"
MAX_BYTES = 25 * 1024**2
SOURCES = json.loads(Path("data/open-facts-sources.json").read_text())
LICENSE = "ODbL 1.0"
LICENSE_URL = "https://opendatacommons.org/licenses/odbl/1.0/"
TERMS = "https://openfoodfacts.github.io/documentation/docs/Product-Opener/api/tutorials/license-be-on-the-legal-side/"
SOURCE_PAGE = "https://openfoodfacts.github.io/documentation/docs/Product-Opener/api/tutorials/scanning-cosmetics-pet-food-and-other-products/"
SCOPE = "45または49で始まりGS1検査数字が正しい8桁・13桁の原本code、またはcountries_tagsに完全一致するen:japanを含みGS1検査数字が正しい8桁・12桁・13桁・14桁の原本codeを対象とする。原本codeの表記は変更しない。日本での販売を示す出典タグであり、販売実績や輸入品・原産国を保証するものではない。"
csv.field_size_limit(10_000_000)


def valid_gtin(code):
    return (len(code) in (8, 12, 13, 14) and re.fullmatch(r"[0-9]+", code) is not None
            and sum(int(d) * (1 if i % 2 == 0 else 3)
                    for i, d in enumerate(reversed(code))) % 10 == 0)


def japanese_jan(code):
    return len(code) in (8, 13) and code.startswith(("45", "49"))


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def sha256(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def write_array(path, rows):
    body = b"[" + b",".join(rows) + b"]"
    if len(body) > MAX_BYTES:
        raise ValueError(f"Static asset exceeds 25 MiB: {path}")
    path.write_bytes(body)
    return hashlib.sha256(body).hexdigest()


def build(out, raw, origin, reuse_raw=False):
    shutil.rmtree(out, ignore_errors=True)
    out.mkdir(parents=True)
    raw.mkdir(parents=True, exist_ok=True)
    root = out / "v1" / SLUG
    (root / "files").mkdir(parents=True)
    (root / "by-key").mkdir()
    base = f"{origin}/v1/{SLUG}"
    source_files = []
    json_files = []
    detail_rows = defaultdict(list)
    jan_codes = set()
    chunk = []
    chunk_bytes = 2
    total = 0

    def flush():
        nonlocal chunk, chunk_bytes
        if not chunk:
            return
        number = str(len(json_files) + 1)
        digest = write_array(root / "files" / number, chunk)
        json_files.append({"url": f"{base}/files/{number}", "rowCount": len(chunk), "sha256": digest})
        chunk, chunk_bytes = [], 2

    for source in SOURCES:
        sid = source["id"]
        compressed = raw / f"{sid}.gz"
        headers = raw / f"{sid}.headers"
        if not reuse_raw:
            subprocess.run(["curl", "--fail", "--silent", "--show-error", "--location",
                            "--retry", "2", "--max-time", "1800", "--dump-header",
                            str(headers), "--output", str(compressed), source["download"]], check=True)
        stamp = datetime.fromtimestamp(compressed.stat().st_mtime, timezone.utc).isoformat()
        modified = re.findall(r"^last-modified:\s*(.+)$", headers.read_text(), re.I | re.M) if headers.exists() else []
        digest = sha256(compressed)
        start = total
        example = None
        all_lines = 0
        jan_rows = 0
        # The official exporter joins fields with tabs without CSV quoting
        # (scripts/export_database.pl). Keep a literal quote literal; do not
        # coalesce physical lines into a CSV quoted record.
        with gzip.open(compressed, "rt", encoding="utf-8-sig", newline="") as f:
            columns = next(csv.reader([next(f)], delimiter="\t", quoting=csv.QUOTE_NONE))
            if not columns or columns[0] != "code" or len(set(columns)) != len(columns) or "_source" in columns or "countries_tags" not in columns:
                raise ValueError(f"{sid}: invalid original column schema")
            country_index = columns.index("countries_tags")
            for line in f:
                all_lines += 1
                code = line.partition("\t")[0]
                # Most rows are outside the scope; inspect only the country field until selected.
                is_jan = japanese_jan(code)
                if not is_jan:
                    if "en:japan" not in line:
                        continue
                    fields = line.rstrip("\r\n").split("\t", country_index + 1)
                    if len(fields) <= country_index or "en:japan" not in fields[country_index].split(","):
                        continue
                if not valid_gtin(code):
                    continue
                cells = next(csv.reader([line], delimiter="\t", quoting=csv.QUOTE_NONE))
                if len(cells) != len(columns):
                    raise ValueError(f"{sid}: selected JAN {cells[0]} has {len(cells)} cells, expected {len(columns)}")
                code = cells[0]
                row = encode({"_source": sid, **dict(zip(columns, cells, strict=True))})
                if len(row) + 2 > MAX_BYTES:
                    raise ValueError(f"{sid}: source row exceeds static asset limit")
                if chunk and chunk_bytes + len(row) + 1 > MAX_BYTES:
                    flush()
                chunk_bytes += len(row) + bool(chunk)
                chunk.append(row)
                detail_rows[code].append(row)
                total += 1
                if is_jan:
                    jan_codes.add(code)
                    jan_rows += 1
                example = example or code
        if total == start:
            raise ValueError(f"{sid}: no in-scope product rows")
        source_files.append({
            "source": sid, "name": source["name"], "sourceUrl": source["url"],
            "url": source["download"], "filename": source["download"].rsplit("/", 1)[-1], "sha256": digest,
            "retrievedAt": stamp, "lastModified": modified[-1].strip() if modified else None,
            "columns": columns, "fieldNames": columns, "start": start, "count": total-start,
            "sourcePhysicalLines": all_lines, "example": example,
            "japaneseJanRowCount": jan_rows, "japanSalesAdditionalRowCount": total-start-jan_rows,
            "license": LICENSE, "licenseUrl": LICENSE_URL,
        })
        print(f"{sid}: {total-start:,} selected rows ({jan_rows:,} Japanese JAN, {total-start-jan_rows:,} additional Japan-sales; {all_lines:,} physical source lines)", flush=True)
    flush()
    if len(json_files) == 1:
        (root / "files" / "1").rename(root / "all")
        (root / "files").rmdir()
        json_files[0]["url"] = f"{base}/all"
    if len(detail_rows) + len(json_files) + 4 > 100_000:
        raise ValueError("Dedicated product Worker would exceed 100,000 assets")
    detail_hash = hashlib.sha256()
    for code, rows in sorted(detail_rows.items()):
        digest = write_array(root / "by-key" / code, rows)
        detail_hash.update(code.encode() + bytes.fromhex(digest))
    metadata = {
        "publisher": "Open Facts", "name": "Open Facts 日本JAN商品情報",
        "sourceUrl": SOURCE_PAGE, "terms": TERMS, "license": LICENSE, "licenseUrl": LICENSE_URL,
        "databaseContentsLicense": "https://opendatacommons.org/licenses/dbcl/1.0/",
        "attribution": "Contains data from Open Food Facts, Open Beauty Facts, Open Products Facts and Open Pet Food Facts, available under the Open Database License (ODbL) 1.0.",
        "processing": SCOPE + " 公式TSVの対象行の全列・値・重複・順序を保持し、出典識別子 _source のみを追加。出典の順は food, beauty, products, petfood。画像ファイル自体は配布しない。",
        "sourceFiles": source_files, "files": source_files,
        "columnSchemas": [{"columns": file["columns"], "files": [file["url"]]} for file in source_files],
        "derivedFields": {"_source": "公式TSVの出典ID"},
        "rowCount": total, "distinctJanCount": len(detail_rows),
        "distinctBarcodeCount": len(detail_rows), "distinctJapaneseJanCount": len(jan_codes),
        "distinctJapanSalesAdditionalCount": len(detail_rows) - len(jan_codes),
        "detail": {"key": "code", "urlTemplate": f"{base}/by-key/{{code}}",
                   "example": source_files[0]["example"],
                   "description": SCOPE + " 原本のcodeをそのまま指定。複数出典や原本の重複行がある場合は全一致行を返す。"},
        "jsonFiles": json_files,
        "detailSha256": detail_hash.hexdigest(),
    }
    if origin:
        metadata["productionVerificationUrl"] = f"{base}/verification"
    if len(json_files) == 1:
        metadata["allRowsUrl"] = json_files[0]["url"]
    metadata["buildHash"] = hashlib.sha256(encode(metadata)).hexdigest()
    (root / "metadata").write_bytes(encode(metadata))
    print(f"{SLUG}: {total:,} rows, {len(detail_rows):,} distinct barcodes ({len(jan_codes):,} Japanese JAN, {len(detail_rows)-len(jan_codes):,} additional Japan-sales), {len(json_files)} full JSON files", flush=True)


if __name__ == "__main__":
    out, raw, origin, *options = sys.argv[1:]
    build(Path(out), Path(raw), origin, options == ["--reuse-raw"])
