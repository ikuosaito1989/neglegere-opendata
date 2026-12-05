"""Compare catalog API pages and identifier indexes with the original CSV files."""

import csv
import json
import shutil
import sys
from pathlib import Path
from zipfile import ZipFile


def extract(source, destination):
    with ZipFile(source) as archive:
        files = [entry for entry in archive.infolist() if entry.filename.lower().endswith(".csv")]
        if len(files) != 1:
            raise ValueError("Expected one CSV in the fertilizer archive")
        entry = files[0]
        with archive.open(entry) as original, open(destination, "wb") as output:
            shutil.copyfileobj(original, output)
        year, month, day, *_ = entry.date_time
        print(json.dumps([entry.filename, f"{year:04d}-{month:02d}-{day:02d}"]))


def verify(root, dataset, key, preamble_rows, page_size, encoding, *sources):
    root = Path(root)

    def read(path):
        return json.loads((root / path).read_text(encoding="utf-8"))

    prefix = f"v1/{dataset}"
    index = read(f"{prefix}.json")
    metadata = read(f"{prefix}/metadata.json")["files"]
    lookup = {}
    count = 0
    remaining = iter(index["parts"])
    page = []
    pages = 0
    for source, file in zip(sources, metadata, strict=True):
        with open(source, encoding=encoding, newline="") as original:
            records = (row for row in csv.reader(original, strict=True) if row)
            if [next(records) for _ in range(int(preamble_rows))] != file["preamble"]:
                raise ValueError("CSV preamble differs")
            columns = next(records)
            if columns != file["columns"]:
                raise ValueError("CSV header differs")
            start = count
            if file["start"] != start:
                raise ValueError("CSV file starting row differs")
            key_index = columns.index(key)
            for values in records:
                if not page:
                    pages += 1
                    path = f"{prefix}/pages/{pages}.json"
                    page = read(path)[::-1]
                    if next(remaining) != {"path": "/" + path, "start": 0, "count": len(page)}:
                        raise ValueError(f"Inconsistent page index for {path}")
                    if len(page) != min(int(page_size), index["rowCount"] - count):
                        raise ValueError(f"Incorrect page size for {path}")
                actual = page.pop()
                if list(actual) != columns or list(actual.values()) != values:
                    raise ValueError(f"{path}: row {count + 1} differs from {source}")
                code = values[key_index]
                if code:
                    lookup.setdefault(sum(map(ord, code)) % 256, {}).setdefault(code, []).append(count)
                count += 1
            if file["count"] != count - start:
                raise ValueError("CSV file row count differs")
    if page or next(remaining, None) is not None or index["rowCount"] != count:
        raise ValueError("CSV and API row counts differ")
    directory = f"internal/business/{dataset}"
    if {file.stem for file in (root / directory).glob("*.json")} != {str(bucket) for bucket in lookup}:
        raise ValueError("Identifier index files differ")
    for bucket, expected in lookup.items():
        if read(f"{directory}/{bucket}.json") != expected:
            raise ValueError(f"Incorrect identifier index in bucket {bucket}")
    print(f"Verified {count:,} {dataset} rows and identifier indexes against the official CSV.")


mode, *args = sys.argv[1:]
if mode == "extract":
    extract(*args)
elif mode == "verify":
    verify(*args)
else:
    raise ValueError(f"Unknown mode {mode}")
