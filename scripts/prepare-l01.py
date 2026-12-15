"""Assemble verified-digest L01 build inputs from saved original ZIPs."""
import argparse
import hashlib
import json
import runpy
import shutil
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("artifact", type=Path, help="Extracted l01-staging artifact")
    parser.add_argument("output", type=Path, help="New directory for the complete build inputs")
    parser.add_argument("archive_directories", type=Path, nargs="*", help="Additional original ZIP directories")
    args = parser.parse_args()

    inventory = runpy.run_path(str(Path(__file__).resolve().parents[1] / "src/l01-archives.py"))["inventory"]
    catalog = args.artifact / "catalog.html"
    entries = json.loads((args.artifact / "manifest.json").read_text(encoding="utf-8"))
    expected = [(year, url) for year, _, url in inventory(catalog.read_text(encoding="utf-8"))]
    if [(entry["year"], entry["url"]) for entry in entries] != expected:
        raise ValueError("Artifact does not contain the complete ordered inventory")

    inputs = []
    for entry in entries:
        name = entry["url"].rsplit("/", 1)[1]
        for directory in (args.artifact, *args.archive_directories):
            candidate = directory / name
            if candidate.is_file():
                with candidate.open("rb") as stream:
                    digest = hashlib.file_digest(stream, "sha256").hexdigest()
                if digest == entry.get("sha256"):
                    inputs.append(candidate.resolve())
                    break
        else:
            raise ValueError(f"Missing same-digest official ZIP: {name}")

    args.output.mkdir()
    for source, entry in zip(inputs, entries, strict=True):
        destination = args.output / entry["url"].rsplit("/", 1)[1]
        try:
            destination.hardlink_to(source)
        except OSError:
            shutil.copyfile(source, destination)
    shutil.copyfile(catalog, args.output / "catalog.html")
    shutil.copyfile(args.artifact / "manifest.json", args.output / "manifest.json")
    print(f"Prepared {len(inputs):,} same-digest official archives in {args.output}")


if __name__ == "__main__":
    main()
