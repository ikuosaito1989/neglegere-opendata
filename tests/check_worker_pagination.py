"""Compare a delegated dataset's public row offsets against verified assets."""

import json
from pathlib import Path
import subprocess
import sys


host, dataset, directory = sys.argv[1:]
root = Path(directory)
index = json.loads((root / "v1" / f"{dataset}.json").read_text())
boundary = index["parts"][0]["count"]

for offset in sorted({0, min(1, index["rowCount"] - 1), min(boundary, index["rowCount"] - 1)}):
    within = offset
    for part in index["parts"]:
        if within < part["count"]:
            source = json.loads((root / part["path"].lstrip("/")).read_text())
            expected = [source[part["start"] + within]]
            break
        within -= part["count"]
    else:
        raise AssertionError(f"Missing row at offset {offset}")

    result = subprocess.check_output([
        "curl", "--fail", "--silent", "--show-error", "--compressed", "--retry", "5",
        "--retry-all-errors", "--max-time", "30", "--write-out", "\\n%{header_json}",
        f"{host}/v1/{dataset}?limit=1&offset={offset}",
    ])
    body, _, headers = result.partition(b"\n")
    fields = json.loads(headers)
    assert len(body) <= 1048576
    assert json.loads(body) == expected
    assert fields["x-returned-count"] == ["1"]
    assert fields["x-total-count"] == [str(index["rowCount"])]
    if offset + 1 < index["rowCount"]:
        assert fields["x-next-offset"] == [str(offset + 1)]


for path in (f"/v1/{dataset}.json", "/v1/metadata.json", f"/apis/{dataset}/openapi.json"):
    status = subprocess.check_output([
        "curl", "--silent", "--show-error", "--max-time", "30",
        "--output", "/dev/null", "--write-out", "%{http_code}", host + path,
    ])
    assert status == b"404", (path, status)
