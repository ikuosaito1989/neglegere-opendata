"""Follow original identifiers in the generated API over HTTP."""

import json
import sys
from functools import cache
from urllib.request import urlopen
from urllib.error import HTTPError


@cache
def get(path):
    with urlopen(sys.argv[1].rstrip("/") + path, timeout=30) as response:
        return json.load(response)


def read_ranges(parts):
    return [
        row for part in parts
        for row in get(part["path"])[part["start"]:part["start"] + part["count"]]
    ]


prefecture = next(row for row in get("/v1/prefectures.json") if row["lg_code"] == "140007")
pref_url = "/v1/prefectures/" + prefecture["lg_code"]
assert prefecture in get(pref_url + ".json")
cities = get(pref_url + "/cities.json")

yokohama = next(row for row in cities if row["lg_code"] == "141003")
assert yokohama in get("/v1/cities/" + yokohama["lg_code"] + ".json")

assert get("/v1/cities-position/" + yokohama["lg_code"] + ".json")

chiyoda = next(row for row in get("/v1/source/cities.json") if row["lg_code"] == "131016")
code = chiyoda["lg_code"]
datasets = ("towns", "towns-fullset", "towns-position", "town-postal-codes",
            "address-blocks", "address-blocks-position")
for dataset in datasets:
    base = "/v1/" + dataset
    spec = get("/apis/" + dataset + "/openapi.json")
    assert spec["paths"][base + "/{lg_code}.json"]["get"]["parameters"][0]["name"] == "lg_code"
    index = get(base + "/" + code + ".json")
    assert base + "/related/{lg_code}.json" not in spec["paths"]
    rows = read_ranges(index["parts"])
    source_row = next(row for row in rows if row["machiaza_id"].startswith("0"))
    town_id = source_row["machiaza_id"]
    matching = [row for row in rows if row["machiaza_id"] == town_id]
    assert matching == read_ranges(index["machiaza_id"][town_id])
    if dataset in ("address-blocks", "address-blocks-position"):
        block_id = source_row["blk_id"]
        assert [row for row in matching if row["blk_id"] == block_id] == read_ranges(
            index["blk_id"][town_id][block_id]
        )
    if dataset == "town-postal-codes":
        post_code = source_row["post_code"]
        shards = get(base + "/related/post-code.json")["shards"]
        shard = next(part for part in shards if part["first"] <= post_code <= part["last"])
        matches = read_ranges(get(shard["path"])[post_code])
        assert source_row in matches and all(row["post_code"] == post_code for row in matches)


old_urls = (
    "/v1/source/prefectures.json", "/v1/prefectures/14.json",
    "/v1/prefectures/14/cities.json", "/v1/cities/14100.json",
    *(f"/v1/{dataset}/related/{code}.json" for dataset in datasets),
)
for old_url in old_urls:
    try:
        get(old_url)
    except HTTPError as error:
        assert error.code == 404, (old_url, error.code)
    else:
        raise AssertionError(f"Legacy URL still exists: {old_url}")

print("Verified original identifiers, related indexes, OpenAPI paths and removed URLs over HTTP.")
