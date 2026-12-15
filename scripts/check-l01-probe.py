"""Check ordered probe exports with the independent verification inputs."""
from decimal import Decimal
import json
from pathlib import Path
import sys
from zipfile import ZipFile

out, legacy, archive, member = sys.argv[1:]
target = Path(out) / "v1-static/land-price-points"
metadata = json.loads((target / "metadata").read_text(), parse_float=Decimal)
rows = []
for index, file in enumerate(metadata["jsonFiles"], 1):
    path = target / "all" if "allRowsUrl" in metadata else target / "files" / str(index)
    batch = json.loads(path.read_text(), parse_float=Decimal)
    if len(batch) != file["rowCount"]:
        raise ValueError("Static batch count differs")
    rows.extend(batch)
with ZipFile(archive) as source:
    current = json.loads(source.read(member), parse_float=Decimal)
features = current.pop("features")
if metadata["layers"][1]["collection"] != current:
    raise ValueError("Official GeoJSON collection metadata differs")
expected = [{"layer": 1, "feature": row} for row in json.loads(Path(legacy).read_text())]
expected.extend({"layer": 2, "feature": row} for row in features)
if rows != expected or len(rows) != metadata["rowCount"]:
    raise ValueError("Static features differ in value or order")
print(f"Verified {len(expected)-len(features)} legacy and {len(features)} GeoJSON rows "
      f"in {len(metadata['jsonFiles'])} download file(s)")
