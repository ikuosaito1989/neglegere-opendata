import importlib.util
import pathlib
import tempfile
import unittest

spec=importlib.util.spec_from_file_location("emit",pathlib.Path(__file__).resolve().parents[1]/"scripts"/"emit-supplemental-jan.py")
emit=importlib.util.module_from_spec(spec)
spec.loader.exec_module(emit)

class TestSupplementalPlan(unittest.TestCase):
    def test_pack_preserves_routes_paths_and_determinism(self):
        original=emit.MAX_DETAIL_ASSETS
        emit.MAX_DETAIL_ASSETS=10
        try:
            groups=[{"assets":[(name,str(i)) for i in range(n)],"routes":[name]} for name,n in (("a",7),("b",6),("c",3),("d",4),("e",2))]
            packed=emit.pack_route_groups(groups)
            self.assertEqual(packed,emit.pack_route_groups(list(reversed(groups))))
            self.assertEqual(len(packed),3)
            self.assertTrue(all(len(b["assets"])<=10 for b in packed))
            self.assertCountEqual([r for b in packed for r in b["routes"]],[r for g in groups for r in g["routes"]])
            self.assertCountEqual([p for b in packed for p in b["assets"]],[p for g in groups for p in g["assets"]])
        finally: emit.MAX_DETAIL_ASSETS=original

    def test_parent_and_shard_routes_cover_exact_assets(self):
        original=emit.MAX_DETAIL_ASSETS
        emit.MAX_DETAIL_ASSETS=6
        try:
            with tempfile.TemporaryDirectory() as tmp:
                root=pathlib.Path(tmp)
                slug="musicbrainz-release-jan"
                assets=[f"v1/{slug}/metadata",f"v1/{slug}/all"]
                assets += [f"v1/{slug}/by-key/45{i:02d}" for i in range(5)]
                assets += [f"v1/{slug}/by-key/49{i:02d}" for i in range(4)]
                assets += [f"v1/{slug}/by-jan/4912"]
                for relative in assets:
                    path=root/relative
                    path.parent.mkdir(parents=True,exist_ok=True)
                    path.touch()
                packed=emit.plan_workers([(slug,root)])
                self.assertEqual(len(packed),2)
                self.assertCountEqual([p for b in packed for _,p in b["assets"]],assets)
                for relative in assets:
                    matching=[(len(r),b) for b in packed for r in b["routes"] if (emit.HOST+"/"+relative).startswith(r.removesuffix("*"))]
                    self.assertTrue(matching)
                    owning=max(matching,key=lambda x:x[0])[1]
                    self.assertIn((slug,relative),owning["assets"])
                    self.assertLessEqual(len(owning["assets"]),6)
        finally: emit.MAX_DETAIL_ASSETS=original
