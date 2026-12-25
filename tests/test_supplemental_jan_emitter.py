import importlib.util,json,pathlib,tempfile,unittest
spec=importlib.util.spec_from_file_location("emit",pathlib.Path(__file__).resolve().parents[1]/"scripts"/"emit-supplemental-jan.py")
m=importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
class TestSupplementalEmitter(unittest.TestCase):
    def test_original_padding_duplicates_and_order(self):
        with tempfile.TemporaryDirectory() as folder:
            d=pathlib.Path(folder)
            rows=[{"gtin14":"04902102072618","name":"First","blank":""},{"gtin14":"4902102072618","name":"Second","blank":""},{"gtin14":"4902102072618","name":"Second","blank":""}]
            p=d/"rows.jsonl"
            p.write_text("".join(json.dumps(r)+"\n" for r in rows))
            e={"slug":"datakick-jan","selectedRowsSha256":m.prepare.digest(p),"rowCount":3,"sourceKey":"gtin14","distinctOriginalKeys":2,
               "distinctJanCount":1,"normalizedAliasFiles":1,"license":"CC0","url":"https://example.test/source","sourceFile":"items.csv","sourceSha256":"x"}
            meta=m.emit_dataset(e,p,d/"out","https://example.test")
            base=d/"out"/"v1"/"datakick-jan"
            self.assertEqual(json.loads((base/"all").read_bytes()),rows)
            self.assertEqual(json.loads((base/"by-key"/"4902102072618").read_bytes()),rows[1:])
            self.assertEqual(json.loads((base/"by-jan"/"4902102072618").read_bytes()),rows)
            self.assertEqual(meta["normalizedJanLookup"]["dedicatedAliases"],["4902102072618"])
    def test_worker_count_and_scope(self):
        with tempfile.TemporaryDirectory() as folder:
            d=pathlib.Path(folder)
            dirs=[]
            for slug in ["madb-game-jan","datakick-jan"]:
                root=d/slug
                base=root/"v1"/slug
                base.mkdir(parents=True)
                for filename in ["all","metadata"]:
                    (base/filename).write_text("{}")
                dirs.append((slug,root))
            plan=m.plan_workers(dirs)
            self.assertEqual(len(plan),1)
            self.assertEqual(len(plan[0]["assets"]),4)
            self.assertEqual(set(plan[0]["routes"]),{m.route("madb-game-jan"),m.route("datakick-jan")})
    def test_split_big_dataset(self):
        with tempfile.TemporaryDirectory() as folder:
            d=pathlib.Path(folder)
            slug="musicbrainz-release-jan"
            base=d/"v1"/slug
            (base/"by-key").mkdir(parents=True)
            for f in ["metadata","all"]:
                (base/f).write_text("{}")
            for v in ["4900000000001","4900000000002","4510000000001","4510000000002"]:
                (base/"by-key"/v).write_text("[]")
            limit=m.MAX_DETAIL_ASSETS
            try:
                m.MAX_DETAIL_ASSETS=3
                plan=m.plan_workers([(slug,d)])
                self.assertGreater(len(plan),1)
                self.assertTrue(all(len(b["assets"])<=3 for b in plan))
                self.assertEqual(sum(len(b["assets"]) for b in plan),6)
            finally: m.MAX_DETAIL_ASSETS=limit
