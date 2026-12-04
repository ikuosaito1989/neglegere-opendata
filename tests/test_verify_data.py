import json
import tempfile
import unittest
from pathlib import Path

from src.verify_data import verify_flat, verify_paged


class DataVerificationTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.source = self.root / "source.csv"
        self.source.write_bytes(
            '\ufefflg_code,id,note\r\n'
            '011011,0001,"語,句"\r\n'
            '020001,0002,https://example.invalid/"literal"/\r\n'
            '011011,0001,"語,句"\r\n'
            '011011,0003,\r\n'.encode("utf-8")
        )
        self.rows = [
            {"lg_code": "011011", "id": "0001", "note": "語,句"},
            {"lg_code": "020001", "id": "0002", "note": 'https://example.invalid/"literal"/'},
            {"lg_code": "011011", "id": "0001", "note": "語,句"},
            {"lg_code": "011011", "id": "0003", "note": ""},
        ]

    def save(self, name, payload):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")

    def save_paged(self):
        sapporo = "/v1/example/011011/1.json"
        aomori = "/v1/example/020001/1.json"
        self.save(sapporo[1:], [self.rows[0], *self.rows[2:]])
        self.save(aomori[1:], [self.rows[1]])
        parts = [
            {"path": sapporo, "start": 0, "count": 1},
            {"path": aomori, "start": 0, "count": 1},
            {"path": sapporo, "start": 1, "count": 2},
        ]
        self.save("v1/example.json", {"rowCount": 4, "parts": parts})
        self.save("v1/example/011011.json", {"rowCount": 3, "parts": [{"path": sapporo, "start": 0, "count": 3}]})
        self.save("v1/example/020001.json", {"rowCount": 1, "parts": [parts[1]]})
        return parts

    def test_flat_checks_original_rows_and_grouped_rows(self):
        self.save("v1/all.json", self.rows)
        self.save("v1/011011.json", [self.rows[0], *self.rows[2:]])
        self.save("v1/020001.json", [self.rows[1]])
        outputs = [{"path": "v1/all.json"}, {"path": "v1/{code}.json", "codeDigits": 6}]
        self.assertEqual(verify_flat(self.root, self.source, outputs), 4)
        self.save("v1/011011.json", self.rows[2:])
        with self.assertRaisesRegex(ValueError, "row count differs"):
            verify_flat(self.root, self.source, outputs)

    def test_flat_rejects_a_changed_cell(self):
        self.save("v1/all.json", [dict(self.rows[0], id=1), *self.rows[1:]])
        with self.assertRaisesRegex(ValueError, "column id"):
            verify_flat(self.root, self.source, [{"path": "v1/all.json"}])

    def test_paged_preserves_original_global_order_and_duplicate_rows(self):
        self.save_paged()
        self.assertEqual(verify_paged(self.root, "v1/example", [self.source]), 4)

    def test_related_indexes_preserve_empty_postal_codes_and_duplicate_matches(self):
        self.source.write_text(
            "lg_code,machiaza_id,post_code\n011011,0001,0050001\n"
            "020001,0002,0050001\n011011,0001,0050001\n011011,,\n",
            encoding="utf-8",
        )
        self.rows = [
            {"lg_code": "011011", "machiaza_id": "0001", "post_code": "0050001"},
            {"lg_code": "020001", "machiaza_id": "0002", "post_code": "0050001"},
            {"lg_code": "011011", "machiaza_id": "0001", "post_code": "0050001"},
            {"lg_code": "011011", "machiaza_id": "", "post_code": ""},
        ]
        first, second, tail = self.save_paged()
        duplicate = dict(tail, count=1)
        empty = dict(tail, start=2, count=1)
        self.save("v1/example/011011.json", {
            "rowCount": 3, "parts": [dict(first, count=3)],
            "machiaza_id": {"0001": [dict(first, count=2)], "": [empty]}
        })
        self.save("v1/example/020001.json", {
            "rowCount": 1, "parts": [second], "machiaza_id": {"0002": [second]},
        })
        shard = "v1/example/related/post-code/1.json"
        self.save("v1/example/related/post-code.json", {
            "shards": [{"first": "", "last": "0050001", "path": "/" + shard}]
        })
        self.save(shard, {"": [empty], "0050001": [first, second, duplicate]})
        self.assertEqual(verify_paged(self.root, "v1/example", [self.source], "postal"), 4)
        self.save(shard, {"": [empty], "0050001": [first, second]})
        with self.assertRaisesRegex(ValueError, "postal index differs"):
            verify_paged(self.root, "v1/example", [self.source], "postal")

    def test_paged_rejects_skipped_offsets(self):
        parts = self.save_paged()
        parts[2]["start"] = 2
        self.save("v1/example.json", {"rowCount": 4, "parts": parts})
        with self.assertRaisesRegex(ValueError, "skips or repeats"):
            verify_paged(self.root, "v1/example", [self.source])

    def test_paged_rejects_extra_columns_and_invalid_municipality_indexes(self):
        self.save_paged()
        self.save("v1/example/020001/1.json", [dict(self.rows[1], extra="")])
        with self.assertRaisesRegex(ValueError, "different columns"):
            verify_paged(self.root, "v1/example", [self.source])
        self.save_paged()
        self.save("v1/example/011011.json", {"rowCount": 3, "parts": []})
        with self.assertRaisesRegex(ValueError, "municipality index differs"):
            verify_paged(self.root, "v1/example", [self.source])
