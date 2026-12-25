"""Check the public manifest and fixed JSON assets served over HTTP."""
import json
import sys
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import quote, urljoin, urlsplit
from urllib.request import Request, urlopen

origin = sys.argv[1].rstrip("/")
dedicated = sys.argv[2] if len(sys.argv) > 2 and sys.argv[2] != "--gateway" else None
gateway = "--gateway" in sys.argv


def request(url, method="GET"):
    return urlopen(Request(
        urljoin(origin + "/", url), method=method,
        headers={"User-Agent": "Neglegere-OpenData-Static-Check/1.0"},
    ), timeout=60)


def document(url):
    with request(url) as response:
        return json.load(response)


def verify(slug, metadata_url):
    spec = document(f"/apis/{slug}/openapi")
    base = f"/v1/{slug}"
    metadata = document(metadata_url)
    files = metadata["jsonFiles"]
    detail = metadata.get("detail", {})
    expected_paths = {base + "/metadata", base + ("/all" if len(files) == 1 else "/files/{file}")}
    if detail:
        detail_path = urlsplit(detail["urlTemplate"]).path
        parameter = "{" + detail["key"] + "}"
        assert detail_path.endswith("/" + parameter), (slug, detail_path, parameter)
        expected_paths.add(detail_path)
    alias = metadata.get("normalizedJanLookup", {}).get("dedicatedAliases", [])
    if alias:
        expected_paths.add(base + "/by-jan/{jan}")
        with request(urljoin(metadata_url, base + "/by-jan/" + alias[0]), "HEAD") as response:
            assert response.status == 200, slug
    assert set(spec["paths"]) == expected_paths, (slug, sorted(expected_paths), sorted(spec["paths"]))
    if detail:
        declared = spec["paths"][detail_path]["get"]["parameters"]
        assert [(item["name"], item["in"], item["required"]) for item in declared] == [
            (detail["key"], "path", True)
        ], (slug, declared)
    assert all(parameter["in"] != "query"
               for operation in spec["paths"].values()
               for parameter in operation["get"].get("parameters", [])), slug
    if base + "/{lg_code}" in spec["paths"]:
        rows = document(base + "/all")
        code = spec["paths"][base + "/{lg_code}"]["get"]["parameters"][0]["schema"]["default"]
        assert metadata["detail"]["key"] == "lg_code", slug
        assert urlsplit(metadata["detail"]["urlTemplate"]).path == base + "/{lg_code}", slug
        matching = [row for row in rows if row["lg_code"] == code]
        assert matching and document(base + "/" + code) == matching, slug
    if base + "/by-station/{観測所番号}" in spec["paths"]:
        assert detail["key"] == "観測所番号", slug
        code = detail["example"]
        matching = [row for entry in files for row in document(urlsplit(entry["url"]).path)
                    if row[detail["key"]] == code]
        assert matching and document(base + "/by-station/" + code) == matching, slug
    if base + "/by-lg-code/{lg_code}" in spec["paths"]:
        detail = metadata["detail"]
        template = urlsplit(detail["urlTemplate"]).path
        assert detail["key"] == "lg_code" and template == base + "/by-lg-code/{lg_code}", slug
        operation = spec["paths"][base + "/by-lg-code/{lg_code}"]["get"]
        code = operation["parameters"][0]["schema"]["default"]
        detail_url = urljoin(metadata_url, template.replace("{lg_code}", code))
        with request(detail_url, "HEAD") as response:
            assert response.status == 200, slug
    detail = metadata.get("detail", {})
    if detail:
        template = detail["urlTemplate"]
        assert "encoding" not in detail and "{shard}" not in template and "{sha256}" not in template, slug
        if "/by-key/" in template and (gateway or urlsplit(origin).hostname not in {"localhost", "127.0.0.1"}):
            path = template.replace(parameter, quote(detail["example"], safe=""))
            with request(urljoin(metadata_url, path), "HEAD") as response:
                assert response.status == 200, (slug, path)
    if urlsplit(metadata_url).hostname in {None, urlsplit(origin).hostname}:
        assert (base + "/all" in spec["paths"]) == (len(files) == 1), slug
        if len(files) == 1:
            assert urlsplit(metadata["allRowsUrl"]).path == base + "/all", slug
            with request(base + "/all", "HEAD") as response:
                assert response.status == 200, slug
    assert files and sum(file["rowCount"] for file in files) == metadata["rowCount"], slug
    for number, file in enumerate(files, 1):
        path = f"{base}/all" if len(files) == 1 else f"{base}/files/{number}"
        assert urlsplit(file["url"]).path == path, (slug, file)
        assert "offset" not in file
    # Read one actual file per dataset over HTTP without downloading the whole catalog.
    first = files[0]
    first_url = urljoin(metadata_url if metadata_url.startswith("http") else origin, first["url"])
    if not gateway and urlsplit(origin).hostname in {"localhost", "127.0.0.1"}:
        first_url = origin + urlsplit(first_url).path
    with request(first_url, "HEAD") as response:
        length = int(response.headers.get("Content-Length", "0"))
        if gateway or dedicated:
            assert response.headers.get_content_type() == "application/json", first_url
            assert response.headers.get("Access-Control-Allow-Origin") == "*", first_url
            assert length <= 25 * 1024 * 1024, first_url
    if 0 < length <= 512 * 1024 or first["rowCount"] <= 500 or slug == "prefectures":
        rows = document(first_url)
        assert isinstance(rows, list) and len(rows) == first["rowCount"], slug
        assert all(isinstance(row, dict) for row in rows), slug
        assert document(first_url + "?limit=1&offset=1") == rows, slug


if dedicated:
    verify(dedicated, f"/v1/{dedicated}/metadata")
else:
    coverage = document("/verification/coverage")
    assert coverage
    entries = [(item["slug"], item["buildVerification"]["metadataPath"]) for item in coverage]
    if not gateway:
        entries = [(slug, url) for slug, url in entries if not url.startswith("https://")]
    with ThreadPoolExecutor(max_workers=8) as pool:
        list(pool.map(lambda entry: verify(*entry), entries))

print("Verified static JSON manifests, downloads and OpenAPI.")
