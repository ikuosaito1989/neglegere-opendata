"""Report differences between verified source schemas and published schemas."""
import json
import os
import subprocess
import sys
from pathlib import Path


def schemas(metadata):
    common = set()
    by_file = {}
    for entry in metadata["columnSchemas"]:
        columns = entry["columns"]
        if columns is not None and not (
            isinstance(columns, list) and all(isinstance(name, str) for name in columns)
        ):
            raise ValueError("Invalid column schema")
        signature = tuple(columns) if columns is not None else None
        common.add(signature)
        for url in entry["files"]:
            by_file.setdefault(url, set()).add(signature)
    if not common:
        raise ValueError("Missing column schemas")
    return common, by_file


def report(root, origin):
    manifests = sorted(root.glob("v1/*/metadata"))
    if not manifests:
        raise ValueError(f"No dataset manifests in {root}")
    failed = []
    for manifest in manifests:
        slug = manifest.parent.name
        url = f"{origin}/v1/{slug}/metadata"
        try:
            published = json.loads(subprocess.check_output([
                "curl", "--fail", "--silent", "--show-error", "--retry", "3",
                "--max-time", "30", url,
            ]))
            old, old_files = schemas(published)
            new, new_files = schemas(json.loads(manifest.read_text()))
            changed_files = sorted(
                file for file in old_files.keys() & new_files.keys()
                if old_files[file] != new_files[file]
            )
            if None in old or None in new:
                print(f"{slug}: tables without named columns cannot be compared", flush=True)
            if old == new and not changed_files:
                continue
            title = f"原本のスキーマ変更: {slug}"
            existing = json.loads(subprocess.check_output([
                "gh", "issue", "list", "--repo", os.environ["GITHUB_REPOSITORY"],
                "--state", "open", "--search", f'"{title}" in:title', "--json", "title",
            ]))
            if any(issue["title"] == title for issue in existing):
                print(f"{slug}: issue already open", flush=True)
                continue
            comparison = {
                "published": sorted(old, key=str),
                "latest": sorted(new, key=str),
                "changedSourceFiles": {
                    file: {
                        "published": sorted(old_files[file], key=str),
                        "latest": sorted(new_files[file], key=str),
                    }
                    for file in changed_files
                },
            }
            run = f'{os.environ["GITHUB_SERVER_URL"]}/{os.environ["GITHUB_REPOSITORY"]}/actions/runs/{os.environ["GITHUB_RUN_ID"]}'
            body = (
                f"公開中のメタデータ {url}\n\n"
                f"検知した実行 {run}\n\n"
                f"````json\n{json.dumps(comparison, ensure_ascii=False, indent=2)}\n````\n"
            )
            subprocess.run([
                "gh", "issue", "create", "--repo", os.environ["GITHUB_REPOSITORY"],
                "--title", title, "--body-file", "-",
            ], input=body, text=True, check=True)
        except (subprocess.CalledProcessError, ValueError, KeyError, TypeError) as error:
            failed.append(slug)
            print(f"{slug}: comparison failed: {error}", file=sys.stderr, flush=True)
    if failed:
        raise SystemExit(f"Schema comparison failed for {len(failed)} datasets.")


if __name__ == "__main__":
    report(Path(sys.argv[1]), sys.argv[2].rstrip("/"))
