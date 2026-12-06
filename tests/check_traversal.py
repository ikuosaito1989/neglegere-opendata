"""Follow original identifiers in the generated API over HTTP."""

import json
import re
import subprocess
import sys
from functools import cache
from tempfile import TemporaryFile
from time import time_ns
from urllib.parse import quote, urlparse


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
    while True:
        status, body, headers = request(f"{path}?limit=500&offset={offset}")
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


def detail_path(base, part):
    assert "path" not in part and isinstance(part["page"], int) and part["page"] > 0, part
    route = part.get("lg_code", "pages")
    return f"{base}/{route}/{part['page']}"


def read_ranges(base, parts):
    return [
        row for part in parts
        for row in get(detail_path(base, part))[part["start"]:part["start"] + part["count"]]
    ]


prefecture = next(row for row in get("/v1/prefectures") if row["lg_code"] == "140007")
pref_url = "/v1/prefectures/" + prefecture["lg_code"]
assert prefecture in get(pref_url)
cities = get(pref_url + "/cities")

yokohama = next(row for row in cities if row["lg_code"] == "141003")
assert yokohama in get("/v1/cities/" + yokohama["lg_code"])

assert get("/v1/cities-position/" + yokohama["lg_code"])

chiyoda = next(row for row in get("/v1/source/cities") if row["lg_code"] == "131016")
code = chiyoda["lg_code"]
for dataset in ("towns", "towns-fullset", "towns-position", "town-postal-codes",
                "address-blocks", "address-blocks-position"):
    base = "/v1/" + dataset
    spec = get("/apis/" + dataset + "/openapi.json")
    assert spec["paths"][base + "/related/{lg_code}"]["get"]["parameters"][0]["name"] == "lg_code"
    rows = read_ranges(base, get(base + "/" + code)["parts"])
    source_row = next(row for row in rows if row["machiaza_id"].startswith("0"))
    town_id = source_row["machiaza_id"]
    related = get(base + "/related/" + source_row["lg_code"])
    matching = [row for row in rows if row["machiaza_id"] == town_id]
    assert matching == read_ranges(base, related["machiaza_id"][town_id])
    if dataset in ("address-blocks", "address-blocks-position"):
        block_id = source_row["blk_id"]
        assert [row for row in matching if row["blk_id"] == block_id] == read_ranges(
            base, related["blk_id"][town_id][block_id]
        )
    if dataset == "town-postal-codes":
        post_code = source_row["post_code"]
        shards = get(base + "/related/post-code")["shards"]
        shard = next(part for part in shards if part["first"] <= post_code <= part["last"])
        matches = read_ranges(base, get(f'{base}/related/post-code/{shard["shard"]}')[post_code])
        assert source_row in matches and all(row["post_code"] == post_code for row in matches)


catalogs = [("schools", "学校コード"), ("fertilizers", "登録番号"), ("medical", "ID"),
            ("emergency-evacuation-sites", "共通ID"), ("designated-shelters", "共通ID"),
            ("care-providers", "No"), ("community-gathering-places", "市区町村コード"), ("municipal-open-data", "団体コード"), ("isil", "ISIL"),
            ("surface-water-radiation", "No"), ("groundwater-radiation", "No"), ("occupation-classification", "分類コード"),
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
    definition = get("/apis/" + dataset + "/openapi.json")
    operation = definition["paths"][base + "/lookup/{" + key + "}"]["get"]
    assert operation["parameters"][0]["name"] == key
    index = get(base)
    assert sum(part["count"] for part in index["parts"]) == index["rowCount"]
    metadata = get(base + "/metadata")
    assert sum(file["count"] for file in metadata["files"]) == index["rowCount"]
    page = get(detail_path(base, index["parts"][0]))
    row = next(row for row in page if row[key].strip())
    result = get(base + "/lookup/" + quote(row[key], safe=""))
    assert row in result and all(match[key] == row[key] for match in result)
    if dataset.endswith("-radiation"):
        assert all(match["年度"] == metadata["year"] for match in result)
        assert all("対象核種" in match and "測定結果単位" in match for match in result)
    if dataset == "medical":
        assert "正式名称" in row and any("診療科目コード" in match for match in result)
    assert result[:sum(match[key] == row[key] for match in page)] == [
        match for match in page if match[key] == row[key]
    ]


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
    index = get(base)
    rows = read_ranges(base, index["parts"])
    assert len(rows) == index["rowCount"] == get(base + "/metadata")["files"][0]["count"]
    assert rows and all(isinstance(row, list) and all(isinstance(cell, str) for cell in row) for row in rows)
    assert rows[0][0].startswith("財務省") and any(not any(row) for row in rows)
    definition = get("/apis/" + dataset + "/openapi.json")
    assert base + "/pages/{page}" in definition["paths"]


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
    index = get(base)
    rows = read_ranges(base, index["parts"])
    assert len(rows) == index["rowCount"] == get(base + "/metadata")["files"][0]["count"]
    assert rows and all(isinstance(row, list) and all(isinstance(cell, str) for cell in row) for row in rows)
    assert base + "/pages/{page}" in get(f"/apis/{dataset}/openapi.json")["paths"]


traffic = "/v1/traffic-accidents"
traffic_index = get(traffic)
traffic_metadata = get(traffic + "/metadata")
assert len(traffic_metadata["files"]) == 3
assert sum(file["count"] for file in traffic_metadata["files"]) == traffic_index["rowCount"]
assert traffic_metadata["year"].isdigit()
status, body, _ = request(detail_path(traffic, traffic_index["parts"][0]) + "?limit=1")
assert status == 200
traffic_row = json.loads(body)[0]
traffic_key = ["都道府県コード", "警察署等コード", "本票番号"]
traffic_spec = get("/apis/traffic-accidents/openapi.json")
operation = traffic_spec["paths"][traffic + "/lookup/" + "/".join("{" + key + "}" for key in traffic_key)]["get"]
assert [parameter["name"] for parameter in operation["parameters"][:3]] == traffic_key
rows = get(traffic + "/lookup/" + "/".join(quote(traffic_row[key], safe="") for key in traffic_key))
assert traffic_row in rows and all(all(row[key] == traffic_row[key] for key in traffic_key) for row in rows)
for filter_path, column in (("prefectures", "都道府県コード"), ("accident-types", "事故類型")):
    status, body, _ = request(traffic + "/" + filter_path + "/" + quote(traffic_row[column], safe="") + "?limit=1")
    assert status == 200
    traffic_filter = json.loads(body)
    assert traffic_filter["rowCount"] >= 1
    part = traffic_filter["parts"][0]
    status, body, _ = request(f'{detail_path(traffic, part)}?limit=1&offset={part["start"]}')
    assert status == 200 and json.loads(body)[0][column] == traffic_row[column]


childcare_path = "/v1/childcare-facilities"
childcare_index = get(childcare_path)
childcare_metadata = get(childcare_path + "/metadata")
childcare_headers = {schema["id"]: schema["columns"] for schema in childcare_metadata["schemas"]}
childcare_files = {file["id"]: file for file in childcare_metadata["files"]}
assert sum(file["count"] for file in childcare_files.values()) == childcare_index["rowCount"]
assert sum(part["count"] for part in childcare_index["parts"]) == childcare_index["rowCount"]
assert any(header.count("備考") > 1 for header in childcare_headers.values())


def childcare_value(row, column):
    header = childcare_headers[childcare_files[row["file"]]["schema"]]
    assert len(row["values"]) == len(header)
    return row["values"][header.index(column)]


first_part = childcare_index["parts"][0]
status, body, _ = request(detail_path(childcare_path, first_part) + "?limit=1")
assert status == 200
first_childcare = json.loads(body)[0]
number = childcare_value(first_childcare, "事業所番号")
assert first_childcare in get(childcare_path + "/lookup/" + quote(number, safe=""))
for segment, columns in (
    ("municipalities", ["施設の所在地 都道府県", "施設の所在地 市区町村"]),
    ("facility-types", ["施設類型"]),
):
    values = [childcare_value(first_childcare, column) for column in columns]
    url = childcare_path + "/" + segment + "/" + "/".join(quote(value, safe="") for value in values)
    status, body, _ = request(url + "?limit=1")
    assert status == 200, url
    matching = json.loads(body)
    assert matching["rowCount"] > 0 and matching["parts"], url
    part = matching["parts"][0]
    status, body, _ = request(f'{detail_path(childcare_path, part)}?limit=1&offset={part["start"]}')
    assert status == 200
    row = json.loads(body)[0]
    assert [childcare_value(row, column) for column in columns] == values


hazard_base = "/v1/emergency-evacuation-sites"
hazard_path = hazard_base + "/disasters/1"
status, body, _ = request(hazard_path + "?limit=5")
assert status == 200
flood_index = json.loads(body)
assert flood_index["hazard"] == "洪水" and flood_index["rowCount"] > 0
flood_rows = read_ranges(hazard_base, flood_index["parts"])
assert flood_rows and all(row["洪水"] == "1" for row in flood_rows)


status, homepage, _ = request("/")
assert status == 200
cards = re.findall(rb'<li><h2><a href="(/apis/[^"]+/)".*?<a class="catalog-source" href="([^"]+)"', homepage)
pages = re.findall(rb'<li><h2><a href="(/apis/[^"]+/)"', homepage)
assert pages and len(pages) == len(set(pages)) and pages == [path for path, _ in cards]
coverage = get("/verification/coverage.json")
assert [entry["slug"] for entry in coverage] == [path.decode().split("/")[2] for path in pages]
status, verification_html, _ = request("/verification/")
assert status == 200
for entry in coverage:
    slug = entry["slug"]
    assert f'id="{slug}"'.encode() in verification_html
    if "--gateway" in sys.argv:
        status, body, headers = request(entry["indexPath"] + "?limit=1")
        assert status == 200 and len(body) <= 1048576, slug
        index = json.loads(body)
        rows = int(headers[b"x-total-count"]) if isinstance(index, list) else index["rowCount"]
        expected = entry["buildVerification"]["rowCount"]
        if expected is None:
            expected = get(entry["buildVerification"]["metadataPath"])["rowCount"]
        assert rows == expected, (slug, rows, expected)
        if isinstance(index, dict):
            part = index["parts"][0]
            detail_status, detail_body, _ = request(
                f'{detail_path("/v1/" + slug, part)}?limit=1&offset={part["start"]}'
            )
            assert detail_status == 200 and len(json.loads(detail_body)) == 1, slug
for path, url in cards:
    page_path = path.decode()
    assert urlparse(url.decode()).scheme == "https", (page_path, url)
    status, html, _ = request(page_path)
    assert status == 200 and b'data-official-source href="' + url + b'"' in html, page_path
    slug = page_path.split("/")[2]
    assert f'href="/verification/#{slug}"'.encode() in html, page_path
    if b'data-dataset-worker' not in html or "--gateway" in sys.argv:
        spec = get(page_path + "openapi.json")
        assert spec["externalDocs"]["url"] == url.decode(), page_path
        assert all(not route.endswith(".json") for route in spec["paths"]), page_path


if "--gateway" in sys.argv:
    for slug in ("residences", "residences-position", "parcels", "parcels-position"):
        base = f"/v1/{slug}"
        spec = get(f"/apis/{slug}/openapi.json")
        assert spec["servers"] == [{"url": "/"}] and base in spec["paths"]
        metadata = get(base + "/metadata")
        assert re.fullmatch(r"[0-9a-f]{64}", metadata["dataHash"])
        status, body, headers = request(base + "?limit=1&offset=0")
        assert status == 200
        index = json.loads(body)
        assert index["rowCount"] == metadata["rowCount"] and len(index["parts"]) == 1
        assert headers[b"x-next-offset"] == b"1"
        part = index["parts"][0]
        assert "lg_code" in part
        status, body, _ = request(f'{detail_path(base, part)}?limit=1&offset={part["start"]}')
        assert status == 200 and len(json.loads(body)) == 1



for old_url in ("/v1/source/prefectures.json", "/v1/prefectures/14.json", "/v1/prefectures/14/cities.json", "/v1/cities/14100.json"):
    status, _, _ = request(old_url)
    assert status == 404, (old_url, status)

for removed in ("fukuoka-public-baths", "fukuoka-lodging", "fukuoka-barbershops", "fukuoka-beauty-salons"):
    assert f"/apis/{removed}/".encode() not in homepage
    for path in (f"/apis/{removed}/", f"/apis/{removed}/openapi.json",
                 f"/v1/{removed}.json", f"/v1/{removed}/metadata.json", f"/v1/{removed}/pages/1.json"):
        status, _, _ = request(path)
        assert status == 404, (path, status)


print("Verified original identifiers, related indexes, OpenAPI paths and removed URLs over HTTP.")
