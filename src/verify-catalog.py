"""Compare catalog API pages and identifier indexes with the original CSV files."""

import csv
import hashlib
import json
import shutil
import sys
from pathlib import Path
from zipfile import ZipFile


def extract(source, destination):
    with ZipFile(source) as archive:
        files = [entry for entry in archive.infolist() if entry.filename.lower().endswith(".csv")]
        if len(files) != 1:
            raise ValueError("Expected one CSV in the official archive")
        entry = files[0]
        with archive.open(entry) as original, open(destination, "wb") as output:
            shutil.copyfileobj(original, output)
        year, month, day, *_ = entry.date_time
        print(json.dumps([entry.filename, f"{year:04d}-{month:02d}-{day:02d}"]))


def extract_childcare(source, work):
    files = []
    with ZipFile(source, metadata_encoding="cp932") as archive:
        for i, entry in enumerate(archive.infolist()):
            if entry.is_dir():
                continue
            if not entry.filename.lower().endswith(".csv"):
                raise ValueError(f"Unexpected childcare archive member: {entry.filename}")
            path = Path(work) / f"source-{i}.csv"
            with archive.open(entry) as original, path.open("wb") as output:
                shutil.copyfileobj(original, output)
            year, month, day, *_ = entry.date_time
            files.append({"filename": entry.filename, "path": str(path),
                          "lastModified": f"{year:04d}-{month:02d}-{day:02d}"})
    if not files:
        raise ValueError("No CSV files in the childcare release")
    print(json.dumps(files))



def verify(root, dataset, key, preamble_rows, page_size, *sources):
    root = Path(root)

    def read(path):
        return json.loads((root / path).read_text(encoding="utf-8"))

    prefix = f"v1/{dataset}"
    index = read(f"{prefix}.json")
    metadata = read(f"{prefix}/metadata.json")
    positional = dataset == "childcare-facilities"
    table = not key
    office = dataset == "business-office-postcodes"
    cp932 = office or table or positional or dataset in (
        "police-facility-directory", "pollution-compensation-certified-patients", "renewable-energy-potential", "municipal-renewable-energy", "hands-free-travel-counters", "national-holidays", "weather-maximum-temperature", "weather-maximum-wind",
        "weather-minimum-temperature", "weather-maximum-wind-gust",
        "weather-precipitation", "weather-snow-depth",
        "weather-maximum-snow-depth", "weather-24-hour-snowfall",
        "weather-6-hour-snowfall", "weather-48-hour-snowfall",
        "weather-12-hour-snowfall", "weather-72-hour-snowfall",
        "weather-3-hour-snowfall", "weather-daily-precipitation",
        "weather-1-hour-precipitation", "weather-24-hour-precipitation",
        "weather-3-hour-precipitation", "weather-6-hour-precipitation",
        "weather-12-hour-precipitation", "weather-48-hour-precipitation",
        "weather-72-hour-precipitation", "government-bond-interest-rates",
        "typhoon-formation-counts", "typhoon-landfall-counts",
        "japan-annual-temperature-anomaly",
        "global-annual-temperature-anomaly",
        "japan-monthly-temperature-anomaly",
        "global-monthly-temperature-anomaly",
        "japan-seasonal-temperature-anomaly",
        "global-seasonal-temperature-anomaly",
        "japan-annual-precipitation-anomaly",
        "global-annual-precipitation-anomaly",
        "weather-period-average-temperature",
        "weather-period-total-precipitation",
        "weather-period-total-sunshine",
        "weather-period-total-snowfall",
    )
    schemas = {schema["id"]: schema["columns"] for schema in metadata.get("schemas", [])}
    classifications = {}
    hazard_columns = ["洪水", "崖崩れ、土石流及び地滑り", "高潮", "地震", "津波", "大規模な火事", "内水氾濫", "火山現象"]
    hazards = {column: [] for column in hazard_columns} if dataset == "emergency-evacuation-sites" else {}
    lookup = {}
    count = 0
    remaining = iter(index["parts"])
    page = []
    pages = 0
    for file_id, (source, file) in enumerate(zip(sources, metadata["files"], strict=True), 1):
        encoding = "cp932" if cp932 and dataset != "japan-sea-level-anomalies" and not source.endswith(".utf8.csv") else "utf-8-sig"
        if dataset == "schools":
            # Identify the original encoding independently of Node's detector.
            raw = Path(source).read_bytes()
            try:
                raw.decode("utf-8-sig", errors="strict")
            except UnicodeDecodeError:
                raw.decode("cp932", errors="strict")
                encoding = "cp932"
            if file["sourceEncoding"] != ("utf-8" if encoding == "utf-8-sig" else encoding):
                raise ValueError("School CSV source encoding differs")
            if hashlib.sha256(raw).hexdigest() != file["sha256"]:
                raise ValueError("School CSV source checksum differs")
        with open(source, encoding=encoding, newline="") as original:
            records = (row for row in csv.reader(original, strict=True) if table or row)
            if [next(records) for _ in range(len(file["preamble"]) if dataset == "municipal-population-households" else int(preamble_rows))] != file["preamble"]:
                raise ValueError("CSV preamble differs")
            if office and hashlib.sha256(Path(source).read_bytes()).hexdigest() != file["csvSha256"]:
                raise ValueError("Office CSV checksum differs")
            columns = [] if table else file["columns"] if office or dataset in ("standard-food-composition", "municipal-population-households") else next(records)
            if office and (len(columns) != 13 or columns[7] != key):
                raise ValueError("Office CSV schema or identifier position differs")
            expected_columns = schemas[file["schema"]] if positional else file["columns"]
            if columns != expected_columns or (positional and file["id"] != file_id):
                raise ValueError("CSV header differs")
            start = count
            if file["start"] != start:
                raise ValueError("CSV file starting row differs")
            key_index = None if table else columns.index(key)
            hazard_indices = {column: columns.index(column) for column in hazards}
            for row_number, values in enumerate(records, 1):
                if not page:
                    pages += 1
                    path = f"{prefix}/pages/{pages}.json"
                    page = read(path)[::-1]
                    if next(remaining) != {"path": "/" + path, "start": 0, "count": len(page)}:
                        raise ValueError(f"Inconsistent page index for {path}")
                    if len(page) != min(int(page_size), index["rowCount"] - count):
                        raise ValueError(f"Incorrect page size for {path}")
                actual = page.pop()
                if table:
                    fields = file["fieldNames"]
                    source_fields = fields[:len(values)]
                    expected = dict(zip(source_fields, values, strict=True))
                    if (not isinstance(actual, dict) or actual.get("rowNumber") != row_number or
                            any(actual.get(field) != value for field, value in expected.items()) or
                            set(actual).intersection(fields) != set(expected)):
                        raise ValueError(f"{path}: table row {count + 1} differs from {source}")
                    if actual.get("rowType") not in {"header", "note", "data", "blank"}:
                        raise ValueError(f"{path}: invalid row classification")
                    if row_number in file["headerRows"] and actual["rowType"] not in {"header", "blank"}:
                        raise ValueError(f"{path}: source header missing")
                elif positional:
                    fields = file["fieldNames"]
                    expected = dict(zip(fields, values, strict=True))
                    if len(expected) != len(values) or actual != expected or actual.get(key) != values[key_index]:
                        raise ValueError(f"{path}: row {count + 1} differs from {source}")
                    row = dict(zip(columns, values, strict=True))
                    for selection in ([row["施設の所在地 都道府県"], row["施設の所在地 市区町村"]], [row["施設類型"]]):
                        key_string = json.dumps(selection, ensure_ascii=False, separators=(",", ":"))
                        classifications.setdefault(key_string, []).append(count)
                # JavaScript serializes integer-like keys before other object keys.
                # The metadata above verifies the original header order separately.
                elif actual != dict(zip(file.get("fieldNames", columns), values, strict=True)):
                    raise ValueError(f"{path}: row {count + 1} differs from {source}")
                code = values[key_index] if key_index is not None else ""
                if key_index is not None:
                    lookup.setdefault(sum(map(ord, code)) % 256, {}).setdefault(code, []).append(count)
                for column, field in hazard_indices.items():
                    if values[field] == "1":
                        hazards[column].append(count)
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
    page_size = int(page_size)
    starts = {part["path"]: (i * page_size, part["count"]) for i, part in enumerate(index["parts"])}
    for number, (column, expected) in enumerate(hazards.items(), 1):
        index = read(f"{prefix}/disasters/{number}.json")
        actual = []
        for part in index["parts"]:
            page_start, size = starts[part["path"]]
            first = part["start"]
            end = first + part["count"]
            if not 0 <= first < end <= size:
                raise ValueError(f"Invalid disaster index range for {column}")
            actual.extend(range(page_start + first, page_start + end))
        if index["hazard"] != column or index["rowCount"] != len(expected) or actual != expected:
            raise ValueError(f"Disaster index differs for {column}")
    if positional:
        checked = set()
        for file in (root / directory / "filters").glob("*.json"):
            for selection, parts in json.loads(file.read_text(encoding="utf-8")).items():
                actual = []
                for part in parts:
                    page_start, size = starts[part["path"]]
                    first = part["start"]
                    end = first + part["count"]
                    if not 0 <= first < end <= size:
                        raise ValueError(f"Invalid catalog filter range for {selection}")
                    actual.extend(range(page_start + first, page_start + end))
                if selection in checked or str(sum(map(ord, selection)) % 256) != file.stem or actual != classifications[selection]:
                    raise ValueError(f"Catalog filter differs for {selection}")
                checked.add(selection)
        if checked != classifications.keys():
            raise ValueError("Catalog filter indexes are incomplete")
    indexes = "" if table else " and identifier indexes"
    print(f"Verified {count:,} {dataset} rows{indexes} against the official source data.")


mode, *args = sys.argv[1:]
if mode == "extract":
    extract(*args)
elif mode == "extract-childcare":
    extract_childcare(*args)
elif mode == "verify":
    verify(*args)
else:
    raise ValueError(f"Unknown mode {mode}")
