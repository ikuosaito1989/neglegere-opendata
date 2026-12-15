"""Export the values of a single-sheet statistical XLSX without rounding."""
import csv
import re
import sys
from xml.etree import ElementTree as ET
from zipfile import ZipFile

NS = {"s": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}


def text(node):
    return "".join(part.text or "" for part in node.findall("s:t", NS)
                   + node.findall("s:r/s:t", NS))


def column_number(letters):
    result = 0
    for letter in letters:
        result = result * 26 + ord(letter) - ord("A") + 1
    return result


def extract(source, target, sheet_number=None):
    with ZipFile(source) as archive:
        sheets = [name for name in archive.namelist()
                  if re.fullmatch(r"xl/worksheets/sheet[0-9]+\.xml", name)]
        if sheet_number is not None:
            sheets = [f"xl/worksheets/sheet{int(sheet_number)}.xml"]
            workbook = ET.fromstring(archive.read("xl/workbook.xml"))
            items = workbook.findall("s:sheets/s:sheet", NS)
            if len(items) != 19:
                raise ValueError("Expected the 19 official food composition sheets")
            print(items[int(sheet_number) - 1].attrib["name"])
        if len(sheets) != 1:
            raise ValueError("Expected a single worksheet")
        sheet = ET.fromstring(archive.read(sheets[0]))
        strings = []
        if "xl/sharedStrings.xml" in archive.namelist():
            shared = ET.fromstring(archive.read("xl/sharedStrings.xml"))
            strings = [text(item) for item in shared.findall("s:si", NS)]

    cells = {}
    last_row = last_column = 0
    for cell in sheet.findall("s:sheetData/s:row/s:c", NS):
        letters, number = re.fullmatch(r"([A-Z]+)([1-9][0-9]*)", cell.attrib["r"]).groups()
        row, column = int(number), column_number(letters)
        value = cell.findtext("s:v", namespaces=NS)
        if value is None:
            inline = cell.find("s:is", NS)
            if inline is None:
                if cell.find("s:f", NS) is not None:
                    raise ValueError(f"Missing cached formula value: {cell.attrib['r']}")
                continue
            value = text(inline)
        elif cell.get("t") == "s":
            value = strings[int(value)]
        cells[row, column] = value
        last_row, last_column = max(last_row, row), max(last_column, column)

    if not cells or last_row * last_column > 1_000_000:
        raise ValueError("Unexpected worksheet size")
    with open(target, "w", encoding="utf-8", newline="") as output:
        writer = csv.writer(output)
        for row in range(1, last_row + 1):
            writer.writerow(cells.get((row, col), "") for col in range(1, last_column + 1))


if __name__ == "__main__":
    extract(*sys.argv[1:])
