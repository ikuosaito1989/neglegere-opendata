import importlib.util
import pathlib
import unittest
spec=importlib.util.spec_from_file_location("prepare",pathlib.Path(__file__).resolve().parents[1]/"scripts"/"prepare-supplemental-jan.py")
m=importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
class TestSupplementalJAN(unittest.TestCase):
    def test_valid_and_padded(self):
        self.assertEqual(m.jan("4902102072618"),"4902102072618")
        self.assertEqual(m.jan("04902102072618"),"4902102072618")
        self.assertIsNone(m.jan("4902102072619"))
        self.assertIsNone(m.jan("9784761274207"))
    def test_key_order(self):
        record={"barcode":["04902102072618","4902102072618","04902102072618","4902102072619"],"name":"商品"}
        self.assertEqual(m.keys(record,"barcode"),["04902102072618","4902102072618"])
    def test_pg_copy(self):
        self.assertIsNone(m.decode_copy(r"\N"))
        self.assertEqual(m.decode_copy(r"a\tb\\c"),"a\tb\\c")
    def test_datakick_columns(self):
        self.assertEqual(len(m.DATAKICK_FIELDS),29)
        self.assertEqual(len(set(m.DATAKICK_FIELDS)),29)
        self.assertEqual(m.DATAKICK_FIELDS[2],"gtin14")
