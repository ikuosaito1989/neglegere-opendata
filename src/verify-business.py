"""Validate the complete JSON export and its corporate-number lookup against the original CSV."""

import csv
import io
import itertools
import json
from pathlib import Path
import re
import shutil
import sys
import zipfile
from contextlib import contextmanager


def csv_member(archive):
    names = [name for name in archive.namelist() if name.lower().endswith(".csv")]
    if len(names) != 1:
        raise ValueError("Expected exactly one CSV in the official archive")
    return names[0]


@contextmanager
def open_csv(source):
    with zipfile.ZipFile(source) as archive, archive.open(csv_member(archive)) as stream:
        yield stream


def verify(root, dataset, source, columns, page_rows):
    root = Path(root)
    directory = root / "v1" / dataset
    index = json.loads(directory.with_suffix(".json").read_text(encoding="utf-8"))
    expected_lookup = {}
    count = 0
    with open_csv(source) as stream, io.TextIOWrapper(stream, encoding="utf-8-sig", newline="") as handle:
        reader = (row for row in csv.reader(handle, strict=True) if row)
        if dataset == "subsidies" and next(reader) != columns:
            raise ValueError("Subsidy column names differ from CSV")
        key = columns.index("corporateNumber" if dataset == "corporations" else "法人番号")
        for number, part in enumerate(index["parts"], 1):
            relative = f"/v1/{dataset}/pages/{number}.json"
            records = list(itertools.islice(reader, page_rows))
            if part != {"path": relative, "start": 0, "count": len(records)} or not records:
                raise ValueError(f"Invalid range for {relative}")
            data = json.loads((root / relative[1:]).read_text(encoding="utf-8"))
            for record, row in zip(records, data, strict=True):
                if list(row) != columns or list(row.values()) != record:
                    raise ValueError(f"{relative}: CSV row {count + 1} differs")
                code = record[key]
                if re.fullmatch(r"[0-9]{13}", code):
                    expected_lookup.setdefault(code[1:5], {}).setdefault(code, []).append(count)
                count += 1
        if next(reader, None) is not None or count != index["rowCount"]:
            raise ValueError("CSV row count differs from the national index")
    lookups = root / "internal" / "business" / dataset
    if {path.stem for path in lookups.glob("*.json")} != set(expected_lookup):
        raise ValueError("Corporate-number lookup files differ from CSV")
    for bucket, expected in expected_lookup.items():
        if json.loads((lookups / f"{bucket}.json").read_text(encoding="utf-8")) != expected:
            raise ValueError(f"Corporate-number lookup differs in bucket {bucket}")
    print(f"Verified {count:,} {dataset} rows and corporate-number lookups against the official CSV.")


mode, *args = sys.argv[1:]
if mode == "name":
    with zipfile.ZipFile(args[0]) as archive:
        print(Path(csv_member(archive)).name)
elif mode == "stream":
    with open_csv(args[0]) as stream:
        shutil.copyfileobj(stream, sys.stdout.buffer)
elif mode == "verify":
    verify(*args[:3], json.loads(args[3]), int(args[4]))
else:
    raise ValueError(f"Unknown mode {mode}")
