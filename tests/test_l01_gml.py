import runpy
import unittest
from pathlib import Path


parser = runpy.run_path(str(Path(__file__).resolve().parents[1] / "src/l01-gml.py"))


class HistoricalLandPriceTest(unittest.TestCase):
    def test_v2_position_aliases_preserve_original_values(self):
        for reference_tag, coordinates_tag in (("pos", "pos"), ("position", "position")):
            with self.subTest(reference_tag=reference_tag, coordinates_tag=coordinates_tag):
                raw = f'''<ksj:Dataset
                    xmlns:ksj="{parser["KSJ"]}"
                    xmlns:gml="{parser["GML"]}"
                    xmlns:xlink="{parser["XLINK"]}"
                    xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
                    xmlns:schemaLocation="{parser["KSJ"]} KsjAppSchema-L01-v2_0.xsd">
                  <gml:EnvelopeWithTimePeriod srsName="urn:example:crs"/>
                  <gml:Point gml:id="p1">
                    <gml:{coordinates_tag}>35.1000 139.2000</gml:{coordinates_tag}>
                  </gml:Point>
                  <ksj:LandPrice gml:id="l1">
                    <ksj:{reference_tag} xlink:href="#p1"/>
                    <ksj:aac>01101</ksj:aac>
                  </ksj:LandPrice>
                </ksj:Dataset>'''.encode()
                rows = parser["convert"](raw)
                parser["verify"](raw, rows)
                self.assertEqual(rows[0]["coordinates"], ["35.1000", "139.2000"])
                self.assertEqual(rows[0]["feature"]["children"][1]["text"], "01101")
                rows[0]["coordinates"].reverse()
                with self.assertRaisesRegex(ValueError, "coordinates"):
                    parser["verify"](raw, rows)
