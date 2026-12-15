"""Export the official population workbook and check it with a second reader."""
import csv
import sys
from pathlib import Path

import runpy

source, output = map(Path, sys.argv[1:])
with source.open("rb") as stream:
    xlsx = stream.read(2) == b"PK"

if xlsx:
    import openpyxl
    runpy.run_path("src/extract-statistical-sheet.py")["extract"](source, output)
    with source.open("rb") as stream:
        book = openpyxl.load_workbook(stream, read_only=True, data_only=True)
        with output.open(newline="", encoding="utf-8") as exported:
            rows = list(csv.reader(exported))
        if len(book.sheetnames) != 1:
            raise ValueError("Expected one population worksheet")
        original = book.active.iter_rows(max_row=len(rows), max_col=len(rows[0]), values_only=True)
        for record, expected in zip(rows, original, strict=True):
            for actual, value in zip(record, expected, strict=True):
                if isinstance(value, (int, float)):
                    match = float(actual) == value
                else:
                    match = actual == (value if value is not None else "")
                if not match:
                    raise ValueError("XLSX cell differs from the independent reader")
        if any(value is not None for row in book.active.iter_rows(min_row=len(rows)+1, values_only=True) for value in row):
            raise ValueError("XLSX export lost populated rows")
else:
    import xlrd
    from python_calamine import CalamineWorkbook

    book = xlrd.open_workbook(source)
    independent = CalamineWorkbook.from_path(source)
    if book.nsheets != 1 or len(independent.sheet_names) != 1:
        raise ValueError("Expected one population worksheet")
    sheet = book.sheet_by_index(0)
    rows = [sheet.row_values(i) for i in range(sheet.nrows)]
    if rows != independent.get_sheet_by_index(0).to_python(skip_empty_area=False):
        raise ValueError("Independent XLS reader disagrees on cells or order")
    with output.open("w", newline="", encoding="utf-8") as stream:
        csv.writer(stream).writerows(rows)
