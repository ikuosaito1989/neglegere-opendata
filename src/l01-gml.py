"""Convert an official legacy L01 GML member to lossless staging records.

Coordinates stay in original axis order as decimal strings. This intermediate
format is for verification and is not a public API schema.
"""
import argparse
import json
from decimal import Decimal
from xml.dom import minidom
from xml.etree import ElementTree as ET
from zipfile import ZipFile

GML = "http://www.opengis.net/gml/3.2"
KSJ = "http://nlftp.mlit.go.jp/ksj/schemas/ksj-app"
XLINK = "http://www.w3.org/1999/xlink"


def name(namespace, local):
    return f"{{{namespace}}}{local}"


def tree(element):
    return {
        "name": element.tag,
        "attributes": dict(element.attrib),
        "text": element.text if element.text and element.text.strip() else None,
        "children": [tree(child) for child in element],
    }


def convert(raw):
    root = ET.fromstring(raw)
    envelope = root.find(".//" + name(GML, "EnvelopeWithTimePeriod"))
    crs = envelope.attrib["srsName"]
    points = {}
    for point in root.iter(name(GML, "Point")):
        identifier = point.attrib[name(GML, "id")]
        if identifier in points:
            raise ValueError(f"Duplicate point reference: {identifier}")
        points[identifier] = point
    rows = []
    for feature in root.iter(name(KSJ, "LandPrice")):
        locations = [child for child in feature if child.tag in {name(KSJ, "position"), name(KSJ, "pos")}]
        if len(locations) != 1:
            raise ValueError("Expected one official position reference")
        href = locations[0].attrib[name(XLINK, "href")]
        if not href.startswith("#"):
            raise ValueError(f"Unexpected external position: {href}")
        point = points[href[1:]]
        positions = [child for child in point if child.tag in {name(GML, "pos"), name(GML, "position")}]
        if len(positions) != 1:
            raise ValueError(f"Expected one official coordinate tuple: {href}")
        coordinates = positions[0].text.split()
        if len(coordinates) != 2 or not all(Decimal(value).is_finite() for value in coordinates):
            raise ValueError(f"Invalid position: {href}")
        rows.append(dict(feature=tree(feature), position=tree(point),
                         coordinates=coordinates, srsName=point.get("srsName", crs)))
    if not rows:
        raise ValueError("No official land-price features")
    return rows


def verify(raw, rows):
    def dom_name(node):
        return name(node.namespaceURI, node.localName) if node.namespaceURI else node.localName

    def compare(node, record):
        children = [child for child in node.childNodes if child.nodeType == child.ELEMENT_NODE]
        leading_text = []
        for child in node.childNodes:
            if child.nodeType == child.ELEMENT_NODE:
                break
            if child.nodeType in (child.TEXT_NODE, child.CDATA_SECTION_NODE):
                leading_text.append(child.data)
        value = "".join(leading_text)
        attributes = {dom_name(a): a.value for a in node.attributes.values()
                      if a.namespaceURI != "http://www.w3.org/2000/xmlns/"}
        if (record["name"], record["attributes"], record["text"]) != (
            dom_name(node), attributes, value if value.strip() else None
        ):
            raise ValueError(f"Original attribute or value differs: {dom_name(node)}")
        for child, converted in zip(children, record["children"], strict=True):
            compare(child, converted)

    # These official v2.0 archives mislabel the root schema hint as a
    # namespace declaration. Its value contains a space and is not a URI.
    # Correct only that root hint for the strict DOM reader; compare the
    # original feature and point subtrees without changing any values.
    invalid_hint = b'xmlns:schemaLocation="http://nlftp.mlit.go.jp/ksj/schemas/ksj-app KsjAppSchema-L01-v2_0.xsd"'
    if invalid_hint in raw:
        root_end = raw.index(b">", raw.index(b"<ksj:Dataset"))
        header = raw[:root_end]
        if header.count(invalid_hint) != 1 or b"xsi:schemaLocation=" in header:
            raise ValueError("Unexpected duplicated v2.0 schema hint")
        raw = header.replace(invalid_hint, b"xsi:" + invalid_hint.split(b":", 1)[1]) + raw[root_end:]
    with minidom.parseString(raw) as original:
        envelopes = original.getElementsByTagNameNS(GML, "EnvelopeWithTimePeriod")
        crs = envelopes[0].getAttribute("srsName")
        points = {p.getAttributeNS(GML, "id"): p for p in original.getElementsByTagNameNS(GML, "Point")}
        for f, row in zip(original.getElementsByTagNameNS(KSJ, "LandPrice"), rows, strict=True):
            location, = [child for child in f.childNodes if child.nodeType == child.ELEMENT_NODE
                         and child.namespaceURI == KSJ and child.localName in ("position", "pos")]
            href = location.getAttributeNS(XLINK, "href")
            point = points[href[1:]]
            pos, = [child for child in point.childNodes if child.nodeType == child.ELEMENT_NODE
                    and child.namespaceURI == GML and child.localName in ("pos", "position")]
            coordinates = "".join(child.data for child in pos.childNodes
                                  if child.nodeType == child.TEXT_NODE).split()
            if row["coordinates"] != coordinates or row["srsName"] != (point.getAttribute("srsName") or crs):
                raise ValueError(f"Original coordinates or CRS differ: {href}")
            compare(f, row["feature"])
            compare(point, row["position"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive")
    parser.add_argument("member")
    parser.add_argument("output")
    parser.add_argument("--lines", action="store_true")
    args = parser.parse_args()
    with ZipFile(args.archive) as archive:
        raw = archive.read(args.member)
    rows = convert(raw)
    verify(raw, rows)
    with open(args.output, "w", encoding="utf-8") as stream:
        if args.lines:
            for row in rows:
                stream.write(json.dumps(row, ensure_ascii=False, separators=(",", ":")) + "\n")
        else:
            json.dump(rows, stream, ensure_ascii=False, separators=(",", ":"))
    print(f"Verified {len(rows)} GML features: {args.member}")


if __name__ == "__main__":
    main()
