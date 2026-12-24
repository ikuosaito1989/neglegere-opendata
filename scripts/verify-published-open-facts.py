"""Check the deployed product Worker against the exact independently verified build."""
import hashlib
import json
import os
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

root = Path(sys.argv[1])
slug = "open-facts-jan"
base = f"/v1/{slug}"
origin = "https://opendata.neglegere.com"
metadata = json.loads((root / base[1:] / "metadata").read_bytes())
requests = 0


def compare(path):
    global requests
    if not path.startswith(base + "/"):
        raise ValueError("Unexpected product URL")
    expected = (root / path[1:]).read_bytes()
    for attempt in range(5):
        try:
            with urlopen(Request(origin + path + "?verification=" + metadata["buildHash"], headers={
                "User-Agent": "Neglegere-OpenData-Static-Check/1.0",
                "Cache-Control": "no-cache",
            }), timeout=120) as response:
                requests += 1
                assert response.headers.get_content_type() == "application/json"
                assert response.headers.get("Access-Control-Allow-Origin") == "*"
                data = response.read()
            if hashlib.sha256(data).digest() != hashlib.sha256(expected).digest():
                raise ValueError(f"Published bytes differ: {path}")
            return json.loads(data)
        except Exception:
            if attempt == 4:
                raise
            time.sleep(15)


live = compare(base + "/metadata")
assert live == metadata
rows = 0
for file in live["jsonFiles"]:
    url = urlsplit(file["url"])
    assert f"{url.scheme}://{url.netloc}" == origin
    payload = compare(url.path)
    assert isinstance(payload, list) and len(payload) == file["rowCount"]
    rows += len(payload)
assert rows == live["rowCount"]
for file in live["files"]:
    compare(base + "/by-key/" + file["example"])
record_file = Path("site/verification.json")
record = json.loads(record_file.read_bytes())
now = datetime.now(timezone.utc).isoformat()
new = {
    "slug": slug, "sourceUrl": live["sourceUrl"],
    "sourceFiles": [{k: file[k] for k in ("url", "sha256", "filename")} for file in live["files"]],
    "publicationCommit": os.environ["GITHUB_SHA"],
    "publicationRunUrl": f'https://github.com/{os.environ["GITHUB_REPOSITORY"]}/actions/runs/{os.environ["GITHUB_RUN_ID"]}',
    "rowCount": rows, "httpPageRequests": requests, "verifiedAt": now, "buildHash": live["buildHash"],
}
record["tables"] = [r for r in record["tables"] if r["slug"] != slug] + [new]
record_file.write_text(json.dumps(record, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print(f"Published full JSON verified: {rows:,} rows, {requests} requests. Wrote actual verification record.")
