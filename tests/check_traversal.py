"""Follow original identifiers in the generated API over HTTP."""

import json
import re
import subprocess
import sys
from functools import cache
from tempfile import TemporaryFile
from time import time_ns
from urllib.parse import quote, urlencode, urlparse


run_id = time_ns()


def request(path):
    separator = "&" if "?" in path else "?"
    url = sys.argv[1].rstrip("/") + path + f"{separator}_verify={run_id}"
    with TemporaryFile() as headers:
        response = subprocess.check_output([
            "curl", "--silent", "--show-error", "--compressed", "--max-time", "30",
            "--dump-header", f"/dev/fd/{headers.fileno()}",
            "--write-out", "\n%{http_code}", url,
        ], pass_fds=(headers.fileno(),))
        headers.seek(0)
        header_fields = {}
        for line in headers.read().splitlines():
            key, sep, value = line.partition(b":")
            if sep:
                header_fields[key.lower()] = value.strip()
    body, _, status = response.rpartition(b"\n")
    return int(status), body, header_fields


def merge(page, more):
    if isinstance(page, list):
        page.extend(more)
    else:
        for key, value in more.items():
            if key in page and isinstance(value, (dict, list)):
                merge(page[key], value)
            else:
                page[key] = value


@cache
def get(path):
    if not path.startswith("/v1/"):
        status, body, _ = request(path)
        assert status == 200, (path, status)
        return json.loads(body)
    offset = 0
    combined = None
    separator = "&" if "?" in path else "?"
    while True:
        status, body, headers = request(f"{path}{separator}limit=500&offset={offset}")
        assert status == 200, (path, status)
        assert len(body) <= 1048576, (path, len(body))
        assert 0 <= int(headers[b"x-returned-count"]) <= 500
        page = json.loads(body)
        if combined is None:
            combined = page
        else:
            merge(combined, page)
        if b"x-next-offset" not in headers:
            return combined
        next_offset = int(headers[b"x-next-offset"])
        assert 0 < next_offset - offset <= 500, (path, offset, next_offset)
        offset = next_offset


def sample(path, limit=100, offset=0):
    separator = "&" if "?" in path else "?"
    status, body, headers = request(f"{path}{separator}limit={limit}&offset={offset}")
    assert status == 200, (path, status)
    assert len(body) <= 1048576, path
    rows = json.loads(body)
    assert isinstance(rows, list) and len(rows) == int(headers[b"x-returned-count"]) <= limit
    return rows, int(headers[b"x-total-count"])


def matches_projection(row, full):
    return all(key in full and full[key] == value for key, value in row.items())


def check_list(slug, base, detail):
    spec = get("/apis/" + slug + "/openapi")
    retired = "/v1/" + slug + "/summary"
    assert retired not in spec["paths"] and request(retired)[0] == 404
    model = spec["paths"][base]["get"]["responses"]["200"]["content"]["application/json"]["schema"]["items"]
    [row], _ = sample(base, 1)
    assert set(model["required"]) <= row.keys() <= model["properties"].keys(), slug
    result = get(detail(row))
    if slug == "childcare-facilities":
        result = [dict(zip(item["columns"], item["values"])) for item in result]
    assert any(len(row) < len(full) and matches_projection(row, full) for full in result), slug


prefecture = next(row for row in get("/v1/prefectures") if row["lg_code"] == "140007")
pref_url = "/v1/prefectures/" + prefecture["lg_code"]
assert set(prefecture) == {"lg_code", "pref"}
assert any(matches_projection(prefecture, row) for row in get(pref_url))
check_list("prefectures", "/v1/prefectures", lambda row: "/v1/prefectures/" + row["lg_code"])
cities = get(pref_url + "/cities")

yokohama = next(row for row in cities if row["lg_code"] == "141003")
assert yokohama in get("/v1/cities/" + yokohama["lg_code"])

assert get("/v1/cities-position/" + yokohama["lg_code"])

chiyoda = next(row for row in get("/v1/source/cities") if row["lg_code"] == "131016")
code = chiyoda["lg_code"]
for dataset in ("towns", "towns-fullset", "towns-position", "town-postal-codes",
                "address-blocks", "address-blocks-position"):
    base = "/v1/" + dataset
    spec = get("/apis/" + dataset + "/openapi")
    assert spec["paths"][base + "/related/{lg_code}"]["get"]["parameters"][0]["name"] == "lg_code"
    rows = get(base + "/" + code)
    source_row = next(row for row in rows if row["machiaza_id"].startswith("0"))
    town_id = source_row["machiaza_id"]
    related = base + "/related/" + source_row["lg_code"]
    matching = [row for row in rows if row["machiaza_id"] == town_id]
    assert matching == get(related + "?" + urlencode({"machiaza_id": town_id}))
    if dataset in ("address-blocks", "address-blocks-position"):
        block_id = source_row["blk_id"]
        assert [row for row in matching if row["blk_id"] == block_id] == get(
            related + "?" + urlencode({"machiaza_id": town_id, "blk_id": block_id})
        )
    if dataset == "town-postal-codes":
        post_code = source_row["post_code"]
        matches = get(base + "/related/post-code?" + urlencode({"post_code": post_code}))
        assert source_row in matches and all(row["post_code"] == post_code for row in matches)


catalogs = [("municipal-renewable-energy", "市町村コード"), ("hands-free-travel-counters", "カウンターID"), ("schools", "学校コード"), ("fertilizers", "登録番号"), ("medical", "ID"),
            ("emergency-evacuation-sites", "共通ID"), ("designated-shelters", "共通ID"),
            ("care-providers", "No"), ("community-gathering-places", "市区町村コード"), ("municipal-open-data", "団体コード"), ("isil", "ISIL"),
            ("occupation-classification", "分類コード"),
            ("product-classification", "分類コード"), ("household-income-expenditure-classification", "分類コード"),
            ("economic-census-classification", "分類コード"), ("national-holidays", "国民の祝日・休日月日"),
            ("weather-maximum-temperature", "観測所番号"), ("weather-maximum-wind", "観測所番号"),
            ("weather-minimum-temperature", "観測所番号"), ("weather-maximum-wind-gust", "観測所番号"),
            ("weather-precipitation", "観測所番号"), ("weather-snow-depth", "観測所番号"),
            ("weather-maximum-snow-depth", "観測所番号"), ("weather-24-hour-snowfall", "観測所番号"),
            ("weather-6-hour-snowfall", "観測所番号"), ("weather-48-hour-snowfall", "観測所番号"),
            ("weather-12-hour-snowfall", "観測所番号"), ("weather-72-hour-snowfall", "観測所番号"),
            ("weather-3-hour-snowfall", "観測所番号"), ("weather-daily-precipitation", "観測所番号"),
            ("weather-1-hour-precipitation", "観測所番号"), ("weather-24-hour-precipitation", "観測所番号"),
            ("weather-3-hour-precipitation", "観測所番号"), ("weather-6-hour-precipitation", "観測所番号"),
            ("weather-12-hour-precipitation", "観測所番号"), ("weather-48-hour-precipitation", "観測所番号"),
            ("weather-72-hour-precipitation", "観測所番号"), ("government-bond-interest-rates", "基準日"),
            ("covid-19-confirmed-cases", "Date"), ("covid-19-cumulative-deaths", "Date"),
            ("covid-19-inpatient-care", "Date"), ("covid-19-severe-cases", "Date"),
            ("covid-19-pcr-tested-persons", "日付"), ("covid-19-pcr-test-counts", "日付"),
            ("employment-adjustment-subsidy", "日付"), ("emergency-small-loans", "日付"),
            ("japan-annual-temperature-anomaly", "年"),
            ("global-annual-temperature-anomaly", "年"),
            ("japan-monthly-temperature-anomaly", "年"),
            ("global-monthly-temperature-anomaly", "年"),
            ("japan-seasonal-temperature-anomaly", "年"),
            ("global-seasonal-temperature-anomaly", "年"),
            ("japan-annual-precipitation-anomaly", "年"),
            ("global-annual-precipitation-anomaly", "年"),
            ("weather-period-average-temperature", "観測所番号"),
            ("weather-period-total-precipitation", "観測所番号"),
            ("weather-period-total-sunshine", "観測所番号"),
            ("weather-period-total-snowfall", "観測所番号")]

for dataset, key in catalogs:
    base = "/v1/" + dataset
    definition = get("/apis/" + dataset + "/openapi")
    operation = definition["paths"][base + "/lookup/{" + key + "}"]["get"]
    assert operation["parameters"][0]["name"] == key
    description = operation["parameters"][0]["description"]
    assert "](/v1/" in description and (key in description or "lg_code" in description), dataset
    if dataset == "community-gathering-places":
        assert "](/v1/source/cities)" in description
        assert get("/v1/cities/012033")[0]["lg_code"] == "012033"
        assert get(base + "/lookup?" + urlencode({key: "012033"}))
    page, total = sample(base, 500)
    metadata = get(base + "/metadata")
    assert sum(file["count"] for file in metadata["files"]) == total
    row = next(row for row in page if row[key].strip())
    result = get(base + "/lookup/" + quote(row[key], safe=""))
    assert any(matches_projection(row, match) for match in result) and all(match[key] == row[key] for match in result)
    query_path = base + "/lookup"
    query_operation = definition["paths"][query_path]["get"]
    assert query_operation["parameters"][0]["name"] == key
    assert get(query_path + "?" + urlencode({key: row[key]})) == result
    assert request(query_path)[0] == 400
    model = definition["paths"][base]["get"]["responses"]["200"]["content"]["application/json"]["schema"]["items"]
    if model.get("description") == "原本の識別子と表示に必要な項目。":
        check_list(dataset, base, lambda row: query_path + "?" + urlencode({key: row[key]}))
    if dataset.endswith("-radiation"):
        assert all(match["年度"] == metadata["year"] for match in result)
        assert all("対象核種" in match and "測定結果単位" in match for match in result)
    if dataset == "medical":
        assert "正式名称" in row and any("診療科目コード" in match for match in result)
    listed = [match for match in page if match[key] == row[key]]
    assert len(result) >= len(listed)
    assert all(matches_projection(item, full) for item, full in zip(listed, result))


new_catalogs = {
    "leading-business-cycle-series": None,
    "coincident-business-cycle-series": None,
    "foreign-exchange-interventions": None,
    "monthly-world-exports-by-commodity": None,
    "monthly-world-imports-by-commodity": None,
    "liquor-sales-volumes": None,
    "special-designation-sake-production": None,
    "coastal-station-unadjusted-sea-level-anomalies": "Year",
    "global-sea-surface-temperature-anomalies": None,
    "japan-sea-level-anomalies": None,
    "coastal-station-sea-level-anomalies": "Year",
    "disease-classification": "分類コード",
    "cause-of-death-classification": "分類コード",
    "annual-world-exports-by-commodity": None,
    "annual-world-imports-by-commodity": None,
    "liquor-domestic-taxable-volumes": None,
    "liquor-domestic-tax-amounts": None,
}
for dataset, key in new_catalogs.items():
    base = "/v1/" + dataset
    metadata = get(base + "/metadata")
    rows, total = sample(base, 2)
    assert len(rows) == 2 and total == metadata["rowCount"], dataset
    assert sample(base, 1, 1)[0] == rows[1:], dataset
    if key:
        matches = get(f"{base}/lookup?{urlencode({key: rows[0][key]})}")
        assert matches and all(match[key] == rows[0][key] for match in matches), dataset
        assert all(item in matches[0].items() for item in rows[0].items()), dataset
    else:
        assert all(isinstance(row, list) for row in rows), dataset


agency_catalog = (
    "liquor-taxable-volumes", "special-designation-sake-taxable-volumes",
    "liquor-tax-amounts", "pollution-compensation-certified-patients",
    "environmental-radiation-daily-summary",
)
for dataset in agency_catalog:
    base = "/v1/" + dataset
    metadata = get(base + "/metadata")
    assert len(metadata["files"]) > 1, dataset
    first, total = sample(base, 2)
    assert total == metadata["rowCount"] == sum(file["count"] for file in metadata["files"]), dataset
    assert len(first) == 2 and first[1:] == sample(base, 1, 1)[0], dataset
    if dataset == "pollution-compensation-certified-patients":
        key = "全国地方公共団体コード"
        matches = get(f"{base}/lookup?{urlencode({key: first[0][key]})}")
        assert len(matches) == len(metadata["files"]), dataset
        assert all(match[key] == first[0][key] for match in matches), dataset
        assert all(item in matches[0].items() for item in first[0].items()), dataset
    else:
        assert all(isinstance(row, list) and all(isinstance(cell, str) for cell in row) for row in first), dataset


for dataset in ("monthly-balance-of-payments", "monthly-balance-of-services",
                "monthly-primary-income-balance", "monthly-financial-account",
                "quarterly-balance-of-payments", "quarterly-balance-of-services",
                "quarterly-primary-income-balance", "quarterly-financial-account",
                "annual-balance-of-payments", "annual-balance-of-services",
                "annual-primary-income-balance", "annual-financial-account",
                "fiscal-year-balance-of-payments", "fiscal-year-balance-of-services",
                "fiscal-year-primary-income-balance", "fiscal-year-financial-account",
                "monthly-outward-direct-investment", "monthly-inward-direct-investment",
                "monthly-outward-direct-investment-by-region", "monthly-inward-direct-investment-by-region",
                "quarterly-outward-direct-investment", "quarterly-inward-direct-investment",
                "annual-outward-direct-investment", "annual-inward-direct-investment",
                "fiscal-year-outward-direct-investment", "fiscal-year-inward-direct-investment",
                "quarterly-seasonally-adjusted-balance-of-payments", "monthly-seasonally-adjusted-balance-of-payments"):
    base = "/v1/" + dataset
    rows = get(base)
    assert len(rows) == get(base + "/metadata")["files"][0]["count"]
    assert rows and all(isinstance(row, list) and all(isinstance(cell, str) for cell in row) for row in rows)
    assert rows[0][0].startswith("財務省") and any(not any(row) for row in rows)
    definition = get("/apis/" + dataset + "/openapi")
    assert base in definition["paths"]


for dataset in (
    "annual-world-trade",
    "monthly-world-trade",
    "annual-asia-trade",
    "monthly-asia-trade",
    "export-currency-share",
    "import-currency-share",
    "annual-oceania-trade",
    "monthly-oceania-trade",
    "annual-north-america-trade",
    "monthly-north-america-trade",
    "annual-latin-america-trade",
    "monthly-latin-america-trade",
    "annual-western-europe-trade",
    "monthly-western-europe-trade",
    "annual-africa-trade",
    "monthly-africa-trade",
    "annual-central-eastern-europe-russia-trade",
    "monthly-central-eastern-europe-russia-trade",
    "annual-middle-east-trade",
    "monthly-middle-east-trade",
    "annual-special-area-trade",
    "monthly-special-area-trade",
    "annual-eu-trade",
    "monthly-eu-trade",
    "annual-asean-trade",
    "monthly-asean-trade",
):
    base = "/v1/" + dataset
    rows = get(base)
    assert len(rows) == get(base + "/metadata")["files"][0]["count"]
    assert rows and all(isinstance(row, list) and all(isinstance(cell, str) for cell in row) for row in rows)
    assert base in get(f"/apis/{dataset}/openapi")["paths"]


# Check a nonzero offset independently of the normal response size.
full_trade = get("/v1/monthly-eu-trade")
offset_trade, trade_count = sample("/v1/monthly-eu-trade", 4, 99)
assert trade_count == len(full_trade) and offset_trade == full_trade[99:103]


for retired in ("traffic-accidents", "surface-water-radiation", "groundwater-radiation"):
    base = "/v1/" + retired
    for path in (base, base + "/metadata", base + "/lookup/1", "/apis/" + retired + "/openapi"):
        assert request(path)[0] == 404, path


childcare_path = "/v1/childcare-facilities"
first_childcare, childcare_count = sample(childcare_path, 1)
childcare_metadata = get(childcare_path + "/metadata")
check_list("childcare-facilities", childcare_path, lambda row: childcare_path + "/lookup?" + urlencode({"事業所番号": row["事業所番号"]}))
childcare_headers = {schema["id"]: schema["columns"] for schema in childcare_metadata["schemas"]}
childcare_files = {file["id"]: file for file in childcare_metadata["files"]}
assert sum(file["count"] for file in childcare_files.values()) == childcare_count
assert any(header.count("備考") > 1 for header in childcare_headers.values())


def childcare_value(row, column):
    header = childcare_headers[childcare_files[row["file"]]["schema"]]
    assert len(row["values"]) == len(header)
    return row["values"][header.index(column)]


first_childcare = first_childcare[0]
number = first_childcare["事業所番号"]
detail = get(childcare_path + "/lookup?" + urlencode({"事業所番号": number}))
assert detail == get(childcare_path + "/lookup/" + quote(number, safe=""))
first_childcare = next(row for row in detail if matches_projection(first_childcare, dict(zip(row["columns"], row["values"]))))
for row in detail:
    assert row["columns"] == childcare_headers[childcare_files[row["file"]]["schema"]]
    assert row["事業所番号"] == row["values"][row["columns"].index("事業所番号")] == number
for segment, columns in (
    ("municipalities", ["施設の所在地 都道府県", "施設の所在地 市区町村"]),
    ("facility-types", ["施設類型"]),
):
    values = [childcare_value(first_childcare, column) for column in columns]
    url = childcare_path + "/" + segment + "/" + "/".join(quote(value, safe="") for value in values)
    status, body, _ = request(url + "?limit=1")
    assert status == 200, url
    row = json.loads(body)[0]
    assert [childcare_value(row, column) for column in columns] == values


hazard_base = "/v1/emergency-evacuation-sites"
hazard_path = hazard_base + "/disasters/1"
status, body, _ = request(hazard_path + "?limit=5")
assert status == 200
flood_rows = json.loads(body)
assert flood_rows and all(row["洪水"] == "1" for row in flood_rows)

status, homepage, _ = request("/")
assert status == 200
cards = re.findall(rb'<li><h3><a href="(/apis/[^"]+/)".*?<a class="catalog-source" href="([^"]+)"', homepage)
pages = re.findall(rb'<li><h3><a href="(/apis/[^"]+/)"', homepage)
assert pages and len(pages) == len(set(pages)) and pages == [path for path, _ in cards]
coverage = get("/verification/coverage")
assert {entry["slug"] for entry in coverage} == {path.decode().split("/")[2] for path in pages}
status, verification_html, _ = request("/verification/")
assert status == 200
for entry in coverage:
    slug = entry["slug"]
    assert f'id="{slug}"'.encode() in verification_html
    if "--gateway" in sys.argv:
        status, body, headers = request(entry["indexPath"] + "?limit=1")
        assert status == 200 and len(body) <= 1048576, slug
        assert isinstance(json.loads(body), list), slug
        rows = int(headers[b"x-total-count"])
        expected = entry["buildVerification"]["rowCount"]
        if expected is None:
            expected = get(entry["buildVerification"]["metadataPath"])["rowCount"]
        assert rows == expected, (slug, rows, expected)
for path, url in cards:
    page_path = path.decode()
    assert urlparse(url.decode()).scheme == "https", (page_path, url)
    status, html, _ = request(page_path)
    assert status == 200 and b'data-official-source href="' + url + b'"' in html, page_path
    slug = page_path.split("/")[2]
    assert f'href="/verification/#{slug}"'.encode() in html, page_path
    metadata_path = f"/v1/{slug}/metadata"
    assert f'href="{metadata_path}"'.encode() in html, page_path
    if b'data-dataset-worker' not in html or "--gateway" in sys.argv:
        metadata = get(metadata_path)
        assert metadata["publisher"] and metadata["terms"], metadata_path
        assert "files" in metadata or "sources" in metadata, metadata_path
        assert metadata["jsonFiles"], metadata_path
        download_offset = 0
        for number, part in enumerate(metadata["jsonFiles"], 1):
            assert part["url"] == f"{sys.argv[1].rstrip('/')}/v1/{slug}/download/{number}", metadata_path
            assert part["offset"] == download_offset and part["rowCount"] >= 0, metadata_path
            download_offset += part["rowCount"]
        assert download_offset == metadata["rowCount"], metadata_path
        spec = get(page_path + "openapi")
        assert metadata_path in spec["paths"], metadata_path
        assert spec["externalDocs"]["url"] == url.decode(), page_path
        assert all(not route.endswith(".json") and "{page}" not in route and "{shard}" not in route for route in spec["paths"]), page_path


if "--gateway" in sys.argv:
    for slug in ("residences", "residences-position", "parcels", "parcels-position"):
        base = f"/v1/{slug}"
        spec = get(f"/apis/{slug}/openapi")
        assert spec["servers"] == [{"url": "/"}] and base in spec["paths"]
        metadata = get(base + "/metadata")
        assert re.fullmatch(r"[0-9a-f]{64}", metadata["dataHash"])
        first, count = sample(base, 1)
        assert len(first) == 1 and count == metadata["rowCount"]
        code = first[0]["lg_code"]
        assert sample(base + "/" + code, 1)[0][0] == first[0]
        assert sample(base, 2)[0][1:] == sample(base, 1, 1)[0]



for old_url in (
    "/v1/prefectures.json", "/v1/annual-eu-trade.json", "/v1/annual-eu-trade/pages/1.json",
    "/v1/metadata.json", "/apis/prefectures/openapi.json", "/verification/result.json",
    "/verification/coverage.json", "/v1/source/prefectures.json", "/v1/prefectures/14.json",
    "/v1/prefectures/14/cities.json", "/v1/cities/14100.json",
):
    status, _, _ = request(old_url)
    assert status == 404, (old_url, status)

for removed in ("fukuoka-public-baths", "fukuoka-lodging", "fukuoka-barbershops", "fukuoka-beauty-salons"):
    assert f"/apis/{removed}/".encode() not in homepage
    for path in (f"/apis/{removed}/", f"/apis/{removed}/openapi",
                 f"/v1/{removed}.json", f"/v1/{removed}/metadata.json", f"/v1/{removed}/pages/1.json"):
        status, _, _ = request(path)
        assert status == 404, (path, status)


print("Verified original identifiers, related indexes, OpenAPI paths and removed URLs over HTTP.")
