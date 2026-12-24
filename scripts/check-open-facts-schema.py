"""Refuse automatic publication on an unreviewed change to source columns."""
import json
import subprocess
import time
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

slug = "open-facts-jan"
origin = "https://opendata.neglegere.com"
local = json.loads(Path(f"dist-open-facts/v1/{slug}/metadata").read_bytes())
try:
    with urlopen(Request(f"{origin}/v1/{slug}/metadata?check={time.time_ns()}", headers={"User-Agent": "Neglegere-OpenData-Static-Check/1.0"}), timeout=60) as response:
        current = json.load(response)
except HTTPError as error:
    if error.code != 404:
        raise
    print("No previous published product dataset; initial publication.")
else:
    old = {f["source"]: f["columns"] for f in current["files"]}
    new = {f["source"]: f["columns"] for f in local["files"]}
    if old != new:
        subprocess.run(["python3", "scripts/report-schema-changes.py", "dist-open-facts", origin], check=True)
        raise SystemExit("Open Facts source schema changed. Review the reported Issue before publication.")
    print("Published Open Facts source columns match.")
