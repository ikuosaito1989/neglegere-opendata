"""Compare deployed pages with the local, verified JSON used by the release."""

import json
from pathlib import Path
import subprocess
import sys


host, dataset, directory = sys.argv[1:]
root = Path(directory)
index = json.loads((root / "v1" / f"{dataset}.json").read_text())
sample = next(part for part in index["parts"] if part["count"] >= 2)
path = sample["path"]
source = json.loads((root / path.lstrip("/")).read_text())

for offset in (0, 1):
    result = subprocess.check_output([
        "curl", "--fail", "--silent", "--show-error", "--compressed", "--retry", "5",
        "--retry-all-errors", "--max-time", "30", "--write-out", "\\n%{header_json}",
        f"{host}{path}?limit=1&offset={offset}",
    ])
    body, _, headers = result.partition(b"\n")
    fields = json.loads(headers)
    assert len(body) <= 1048576
    assert json.loads(body) == source[offset:offset + 1]
    assert fields["x-returned-count"] == ["1"]
    assert fields["x-total-count"] == [str(len(source))]
    if offset + 1 < len(source):
        assert fields["x-next-offset"] == [str(offset + 1)]
