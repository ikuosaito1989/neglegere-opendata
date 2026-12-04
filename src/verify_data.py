"""Compare published JSON to the exact CSV snapshots from this build."""

import csv
import json
import re
import sys
from collections import defaultdict
from pathlib import Path


def read_source(paths):
    for path in paths:
        with path.open(encoding="utf-8-sig", newline="") as stream:
            reader = csv.reader(stream, strict=True)
            columns = next(reader)
            if not all(columns) or len(set(columns)) != len(columns):
                raise ValueError(f"{path}: invalid CSV columns")
            for values in reader:
                if not values:
                    continue
                if len(values) != len(columns):
                    raise ValueError(f"{path}:{reader.line_num}: invalid CSV field count")
                yield dict(zip(columns, values, strict=True))


def read_json(path):
    with path.open(encoding="utf-8") as stream:
        return json.load(stream)


def verify_row(actual, expected, path, row_number):
    if not isinstance(actual, dict) or list(actual) != list(expected):
        raise ValueError(f"{path}: row {row_number} has different columns or column order")
    for column in expected:
        if actual[column] != expected[column]:
            raise ValueError(f"{path}: row {row_number}, column {column}: value differs from CSV")


def verify_rows(path, expected):
    actual = read_json(path)
    if not isinstance(actual, list) or len(actual) != len(expected):
        raise ValueError(f"{path}: row count differs from CSV")
    for row_number, (row, reference) in enumerate(zip(actual, expected, strict=True), start=1):
        verify_row(row, reference, path, row_number)


def verify_flat(root, source, outputs):
    rows = list(read_source([source]))
    if not rows:
        raise ValueError(f"{source}: empty source CSV")
    for output in outputs:
        template = output["path"]
        digits = output.get("codeDigits")
        if digits is None:
            verify_rows(root / template, rows)
            continue
        by_code = defaultdict(list)
        for row in rows:
            by_code[row["lg_code"][:digits]].append(row)
        code_source = output.get("codeSource")
        if code_source:
            by_code = {row["lg_code"]: by_code[row["lg_code"][:digits]]
                       for row in read_json(root / "v1" / code_source)}
            digits = 6
        expected = {root / template.format(code=code) for code in by_code}
        # This directory can contain operations from other datasets. Match the code length.
        pattern = template.replace("{code}", "[0-9]" * digits)
        if set(root.glob(pattern)) != expected:
            raise ValueError(f"{template}: generated code files differ from source codes")
        for code, matching in by_code.items():
            verify_rows(root / template.format(code=code), matching)
    return len(rows)


def verify_paged(root, directory, sources, related_mode="-", page_byte_limit=None):
    index_path = root / f"{directory}.json"
    index = read_json(index_path)
    source = iter(read_source(sources))
    path_pattern = re.compile(rf"/{re.escape(directory)}/([0-9]{{6}})/[1-9][0-9]*\.json")
    parts = index["parts"]
    covered = defaultdict(int)
    page_lengths = {}
    city_pages = defaultdict(list)
    row_count = 0
    towns = defaultdict(lambda: defaultdict(list))
    blocks = defaultdict(lambda: defaultdict(lambda: defaultdict(list)))
    postal = defaultdict(list)

    def add(parts, path, offset):
        if parts and parts[-1]["path"] == path and parts[-1]["start"] + parts[-1]["count"] == offset:
            parts[-1]["count"] += 1
        else:
            parts.append({"path": path, "start": offset, "count": 1})


    for part in parts:
        path, start, count = part["path"], part["start"], part["count"]
        match = path_pattern.fullmatch(path)
        if not match or type(start) is not int or type(count) is not int or count <= 0:
            raise ValueError(f"{index_path}: invalid page or range")
        if start != covered[path]:
            raise ValueError(f"{path}: index skips or repeats rows at offset {start}")
        page_file = root / path[1:]
        if page_byte_limit is not None and page_file.stat().st_size > page_byte_limit:
            raise ValueError(f"{path}: JSON page exceeds {page_byte_limit} bytes")
        rows = read_json(page_file)
        if not isinstance(rows, list) or start + count > len(rows):
            raise ValueError(f"{path}: index range exceeds page rows")
        code = match[1]
        if not start:
            page_lengths[path] = len(rows)
            city_pages[code].append({"path": path, "start": 0, "count": len(rows)})
        for i in range(start, start + count):
            reference = next(source, None)
            if reference is None:
                raise ValueError(f"{path}: JSON contains more rows than the CSV")
            if reference["lg_code"] != code:
                raise ValueError(f"{path}: row {i + 1} belongs to a different code")
            verify_row(rows[i], reference, path, i + 1)
            if related_mode != "-":
                town_id = reference["machiaza_id"]
                add(towns[code][town_id], path, i)
                if related_mode == "block":
                    add(blocks[code][town_id][reference["blk_id"]], path, i)
                if related_mode == "postal":
                    add(postal[reference["post_code"]], path, i)
        covered[path] += count
        row_count += count

    if not row_count or next(source, None) is not None or type(index["rowCount"]) is not int or index["rowCount"] != row_count:
        raise ValueError(f"{index_path}: row count differs from CSV")
    if covered != page_lengths:
        raise ValueError(f"{index_path}: some JSON page rows are absent from the index")
    page_files = {"/" + path.relative_to(root).as_posix() for path in (root / directory).glob("*/*.json") if path.parent.name != "related"}
    if page_files != page_lengths.keys():
        raise ValueError(f"{index_path}: index and generated page files differ")
    city_indexes = {path.stem for path in (root / directory).glob("*.json")}
    if city_indexes != city_pages.keys():
        raise ValueError(f"{index_path}: municipality index files differ from source codes")
    for code, pages in city_pages.items():
        path = root / directory / f"{code}.json"
        expected = {"rowCount": sum(page["count"] for page in pages), "parts": pages}
        actual = read_json(path)
        if json.dumps(actual, sort_keys=True) != json.dumps(expected, sort_keys=True):
            raise ValueError(f"{path}: municipality index differs from the verified national index")
    if related_mode != "-":
        related = root / directory / "related"
        expected_paths = set()
        for code, town_ids in towns.items():
            path = related / f"{code}.json"
            expected_paths.add(path)
            expected = {"machiaza_id": town_ids}
            if related_mode == "block":
                expected["blk_id"] = blocks[code]
            if read_json(path) != expected:
                raise ValueError(f"{path}: related index differs from CSV")
        if related_mode == "postal":
            manifest = related / "post-code.json"
            expected_paths.add(manifest)
            keys = sorted(postal)
            shards = read_json(manifest)["shards"]
            if len(shards) != (len(keys) + 4999) // 5000:
                raise ValueError(f"{manifest}: incorrect shard count")
            for number, shard in enumerate(shards, start=1):
                bucket = keys[(number - 1) * 5000:number * 5000]
                url = f"/{directory}/related/post-code/{number}.json"
                path = root / url[1:]
                expected_paths.add(path)
                if shard != {"first": bucket[0], "last": bucket[-1], "path": url}:
                    raise ValueError(f"{manifest}: incorrect postal shard range")
                if read_json(path) != {key: postal[key] for key in bucket}:
                    raise ValueError(f"{path}: postal index differs from CSV")
        if set(related.rglob("*.json")) != expected_paths:
            raise ValueError(f"{related}: unexpected related index files")
    return row_count


def main(root, mode, target, *args):
    if mode == "flat":
        rows = verify_flat(Path(root), Path(target), json.loads(args[0]))
    elif mode == "paged":
        rows = verify_paged(Path(root), target, [Path(arg) for arg in args[2:]], args[0], int(args[1]))
    else:
        raise ValueError(f"Unknown verification mode: {mode}")
    print(f"Verified {rows:,} CSV rows against {Path(target).name} JSON outputs.")


if __name__ == "__main__":
    main(*sys.argv[1:])
