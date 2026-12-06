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
    traffic = dataset == "traffic-accidents"
    radiation = dataset in ("surface-water-radiation", "groundwater-radiation")
    table = not key
    cp932 = table or positional or traffic or radiation or dataset in (
        "national-holidays", "weather-maximum-temperature", "weather-maximum-wind",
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
        with open(source, encoding="cp932" if cp932 else "utf-8-sig", newline="") as original:
            records = (row for row in csv.reader(original, strict=True) if table or row)
            if [next(records) for _ in range(int(preamble_rows))] != file["preamble"]:
                raise ValueError("CSV preamble differs")
            columns = [] if table else next(records)
            expected_columns = schemas[file["schema"]] if positional else file["columns"]
            if columns != expected_columns or (positional and file["id"] != file_id):
                raise ValueError("CSV header differs")
            start = count
            if file["start"] != start:
                raise ValueError("CSV file starting row differs")
            key_index = None if table else columns.index(key)
            accident_fields = [columns.index(name) for name in ("都道府県コード", "警察署等コード", "本票番号")] if traffic else []
            accident_type = columns.index("事故類型") if traffic and "事故類型" in columns else None
            hazard_indices = {column: columns.index(column) for column in hazards}
            year_index = columns.index("年度") if radiation else None
            for values in records:
                if year_index is not None and values[year_index] != metadata["year"]:
                    raise ValueError("Radiation monitoring CSV year differs from API metadata")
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
                    if actual != values:
                        raise ValueError(f"{path}: table row {count + 1} differs from {source}")
                elif positional:
                    expected = {"file": file_id, "values": values}
                    if actual != expected:
                        raise ValueError(f"{path}: row {count + 1} differs from {source}")
                    row = dict(zip(columns, values, strict=True))
                    for selection in ([row["施設の所在地 都道府県"], row["施設の所在地 市区町村"]], [row["施設類型"]]):
                        key_string = json.dumps(selection, ensure_ascii=False, separators=(",", ":"))
                        classifications.setdefault(key_string, []).append(count)
                elif list(actual) != columns or list(actual.values()) != values:
                    raise ValueError(f"{path}: row {count + 1} differs from {source}")
                if traffic:
                    accident = [values[i] for i in accident_fields]
                    selections = [["prefectures", accident[0]]]
                    if accident_type is not None:
                        selections.append(["accident-types", values[accident_type]])
                    for selection in selections:
                        key_string = json.dumps(selection, ensure_ascii=False, separators=(",", ":"))
                        classifications.setdefault(key_string, []).append(count)
                    code = json.dumps(accident, ensure_ascii=False, separators=(",", ":"))
                else:
                    code = values[key_index] if key_index is not None else ""
                if code:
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
    if positional or traffic:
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
    print(f"Verified {count:,} {dataset} rows{indexes} against the official CSV.")


mode, *args = sys.argv[1:]
if mode == "extract":
    extract(*args)
elif mode == "extract-childcare":
    extract_childcare(*args)
elif mode == "verify":
    verify(*args)
else:
    raise ValueError(f"Unknown mode {mode}")
