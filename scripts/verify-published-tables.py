"""Compare complete published tables with the official CSV and emit a JSON record."""
import argparse
import csv
from datetime import datetime, timezone
import hashlib
import io
import json
import subprocess
from tempfile import TemporaryFile
from urllib.parse import urlparse

ORIGIN = "https://opendata.neglegere.com"
TABLES = tuple(
    f"{period}-{table}"
    for period in ("monthly", "quarterly", "annual", "fiscal-year")
    for table in ("balance-of-payments", "balance-of-services", "primary-income-balance", "financial-account")
) + (
    "monthly-outward-direct-investment",
    "monthly-inward-direct-investment",
    "monthly-outward-direct-investment-by-region",
    "monthly-inward-direct-investment-by-region",
    "quarterly-outward-direct-investment",
    "quarterly-inward-direct-investment",
    "annual-outward-direct-investment",
    "annual-inward-direct-investment",
    "fiscal-year-outward-direct-investment",
    "fiscal-year-inward-direct-investment",
    "quarterly-seasonally-adjusted-balance-of-payments",
    "monthly-seasonally-adjusted-balance-of-payments",
)


JMA_SOURCES = {
    "weather-period-average-temperature": "https://www.data.jma.go.jp/stats/data/mdrr/tenkou/alltable/tem00.csv",
    "weather-period-total-precipitation": "https://www.data.jma.go.jp/stats/data/mdrr/tenkou/alltable/pre00.csv",
    "weather-period-total-sunshine": "https://www.data.jma.go.jp/stats/data/mdrr/tenkou/alltable/sun00.csv",
    "weather-period-total-snowfall": "https://www.data.jma.go.jp/stats/data/mdrr/tenkou/alltable/snc00.csv",
    "japan-annual-temperature-anomaly": "https://www.data.jma.go.jp/cpdinfo/temp/list/csv/an_jpn.csv",
    "global-annual-temperature-anomaly": "https://www.data.jma.go.jp/cpdinfo/temp/list/csv/an_wld.csv",
    "japan-monthly-temperature-anomaly": "https://www.data.jma.go.jp/cpdinfo/temp/list/csv/mon_jpn.csv",
    "global-monthly-temperature-anomaly": "https://www.data.jma.go.jp/cpdinfo/temp/list/csv/mon_wld.csv",
    "japan-seasonal-temperature-anomaly": "https://www.data.jma.go.jp/cpdinfo/temp/list/csv/ssn_jpn.csv",
    "global-seasonal-temperature-anomaly": "https://www.data.jma.go.jp/cpdinfo/temp/list/csv/ssn_wld.csv",
    "japan-annual-precipitation-anomaly": "https://www.data.jma.go.jp/cpdinfo/temp/list/csv/an_jpn_r.csv",
    "global-annual-precipitation-anomaly": "https://www.data.jma.go.jp/cpdinfo/temp/list/csv/an_wld_r.csv",
}


CATALOG_SOURCES = {
    "hands-free-travel-counters": "https://www.mlit.go.jp/seisakutokatsu/freight/content/",
    "municipal-renewable-energy": "https://repos.env.go.jp/web/potential_download/getkarte",
}

CUSTOMS_SOURCES = {
    "annual-world-trade": "https://www.customs.go.jp/toukei/suii/html/data/d41ca.csv",
    "monthly-world-trade": "https://www.customs.go.jp/toukei/suii/html/data/d41ma.csv",
    "annual-asia-trade": "https://www.customs.go.jp/toukei/suii/html/data/d42ca001.csv",
    "monthly-asia-trade": "https://www.customs.go.jp/toukei/suii/html/data/d42ma001.csv",
    "export-currency-share": "https://www.customs.go.jp/toukei/shinbun/tuuka/timeseriesSCT_e.csv",
    "import-currency-share": "https://www.customs.go.jp/toukei/shinbun/tuuka/timeseriesSCT_i.csv",
    "annual-oceania-trade": "https://www.customs.go.jp/toukei/suii/html/data/d42ca002.csv",
    "monthly-oceania-trade": "https://www.customs.go.jp/toukei/suii/html/data/d42ma002.csv",
    "annual-north-america-trade": "https://www.customs.go.jp/toukei/suii/html/data/d42ca003.csv",
    "monthly-north-america-trade": "https://www.customs.go.jp/toukei/suii/html/data/d42ma003.csv",
    "annual-latin-america-trade": "https://www.customs.go.jp/toukei/suii/html/data/d42ca004.csv",
    "monthly-latin-america-trade": "https://www.customs.go.jp/toukei/suii/html/data/d42ma004.csv",
    "annual-western-europe-trade": "https://www.customs.go.jp/toukei/suii/html/data/d42ca005.csv",
    "monthly-western-europe-trade": "https://www.customs.go.jp/toukei/suii/html/data/d42ma005.csv",
    "annual-africa-trade": "https://www.customs.go.jp/toukei/suii/html/data/d42ca008.csv",
    "monthly-africa-trade": "https://www.customs.go.jp/toukei/suii/html/data/d42ma008.csv",
    "annual-central-eastern-europe-russia-trade": "https://www.customs.go.jp/toukei/suii/html/data/d42ca006.csv",
    "monthly-central-eastern-europe-russia-trade": "https://www.customs.go.jp/toukei/suii/html/data/d42ma006.csv",
    "annual-middle-east-trade": "https://www.customs.go.jp/toukei/suii/html/data/d42ca007.csv",
    "monthly-middle-east-trade": "https://www.customs.go.jp/toukei/suii/html/data/d42ma007.csv",
    "annual-special-area-trade": "https://www.customs.go.jp/toukei/suii/html/data/d42ca009.csv",
    "monthly-special-area-trade": "https://www.customs.go.jp/toukei/suii/html/data/d42ma009.csv",
    "annual-eu-trade": "https://www.customs.go.jp/toukei/suii/html/data/d42ca010.csv",
    "monthly-eu-trade": "https://www.customs.go.jp/toukei/suii/html/data/d42ma010.csv",
    "annual-asean-trade": "https://www.customs.go.jp/toukei/suii/html/data/d42ca012.csv",
    "monthly-asean-trade": "https://www.customs.go.jp/toukei/suii/html/data/d42ma012.csv",
}

def require(condition, message):
    if not condition:
        raise ValueError(message)


def fetch(url):
    with TemporaryFile() as headers:
        body = subprocess.check_output([
            "curl", "--fail", "--silent", "--show-error", "--compressed",
            "--max-time", "30", "--retry", "2",
            "--dump-header", f"/dev/fd/{headers.fileno()}", url,
        ], pass_fds=(headers.fileno(),))
        headers.seek(0)
        fields = dict(
            (key.lower(), value.strip())
            for key, sep, value in (line.partition(b":") for line in headers.read().splitlines())
            if sep
        )
    return body, fields


def document(path):
    return json.loads(fetch(ORIGIN + path)[0])


def fetch_rows(path, count):
    metadata = document(path + "/metadata")
    rows = []
    files = metadata["jsonFiles"]
    require(files and metadata["rowCount"] == count, "Unexpected manifest")
    for number, file in enumerate(files, 1):
        url = file["url"]
        expected = f"{ORIGIN}{path}/" + ("all" if len(files) == 1 else f"files/{number}")
        require(url == expected, "Unexpected static URL")
        batch = json.loads(fetch(url)[0])
        require(isinstance(batch, list) and len(batch) == file["rowCount"], "Unexpected row batch")
        rows.extend(batch)
    return rows, len(files)


def verify(slug):
    base = "/v1/" + slug
    [metadata] = document(base + "/metadata")["files"]
    source_url = metadata["url"]
    parsed = urlparse(source_url)
    if slug in JMA_SOURCES:
        require(source_url == JMA_SOURCES[slug], "Unexpected JMA CSV URL")
    elif slug in CATALOG_SOURCES:
        source = CATALOG_SOURCES[slug]
        require(source_url == source if slug == "municipal-renewable-energy" else
                source_url.startswith(source) and source_url.removeprefix(source).removesuffix(".csv").removeprefix("OD_").isdigit(),
                "Unexpected official catalog CSV URL")
    elif slug in CUSTOMS_SOURCES:
        require(source_url == CUSTOMS_SOURCES[slug], "Unexpected Customs CSV URL")
    else:
        require(parsed.scheme == "https" and parsed.netloc == "www.mof.go.jp", "Unexpected CSV origin")
    original = fetch(source_url)[0]
    expected = list(csv.reader(io.StringIO(original.decode("cp932"), newline=""), strict=True))
    if slug in JMA_SOURCES or slug in CATALOG_SOURCES:
        header, *records = expected
        require(metadata["columns"] == header, "CSV columns differ")
        expected = [dict(zip(header, record, strict=True)) for record in records]
    rows, requests = fetch_rows(base, len(expected))
    if metadata.get("fieldNames"):
        fields = metadata["fieldNames"]
        fields_set = set(fields)
        for index, (row, cells) in enumerate(zip(rows, expected, strict=True), 1):
            require(isinstance(row, dict) and row.get("rowNumber") == index and
                    set(row).intersection(fields_set) == set(fields[:len(cells)]) and
                    [row[field] for field in fields[:len(cells)]] == cells,
                    f"{slug}: published row {index} differs from CSV")
    else:
        require(rows == expected, f"{slug}: published cells or row order differ from CSV")
    require(len(rows) == metadata["count"], f"{slug}: row count differs")
    return {
        "slug": slug,
        "sourceUrl": source_url,
        "csvSha256": hashlib.sha256(original).hexdigest(),
        "rowCount": len(rows),
        "httpPageRequests": requests,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    datasets = TABLES + tuple(JMA_SOURCES) + tuple(CUSTOMS_SOURCES) + tuple(CATALOG_SOURCES)
    parser.add_argument("tables", nargs="*", choices=datasets)
    args = parser.parse_args()
    before = document("/v1/metadata")["buildHash"]
    results = [verify(slug) for slug in (args.tables or datasets)]
    require(document("/v1/metadata")["buildHash"] == before, "Production build changed during verification")
    print(json.dumps({
        "verifiedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "buildHash": before,
        "tables": results,
    }, indent=2))


if __name__ == "__main__":
    main()
