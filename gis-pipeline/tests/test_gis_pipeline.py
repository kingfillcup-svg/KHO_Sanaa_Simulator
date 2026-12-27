import json
import math
import os
import sys
import unittest

from jsonschema import validate

PIPELINE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
REPO_ROOT = os.path.abspath(os.path.join(PIPELINE_DIR, ".."))
sys.path.insert(0, PIPELINE_DIR)

from build_sanaa_world import LocalENUProjector, build_world, OUT_SHARED, OUT_WEB, SCHEMA_PATH


class TestSanaaGISPipeline(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.manifest = build_world(validate_schema=True)
        with open(SCHEMA_PATH, "r", encoding="utf-8") as f:
            cls.schema = json.load(f)

    def test_01_enu_projection_roundtrip_accuracy(self):
        proj = LocalENUProjector(15.24701, 44.25899, 2310.0)
        x, y, z = proj.to_enu(15.32389, 44.20250, 2250.0)
        lat, lon, elev = proj.to_wgs84(x, y, z)
        self.assertAlmostEqual(lat, 15.32389, places=5)
        self.assertAlmostEqual(lon, 44.20250, places=5)
        self.assertAlmostEqual(elev, 2250.0, places=2)

    def test_02_corridor_length_and_chunks_exist(self):
        self.assertGreater(self.manifest["corridor_length_m"], 9000.0)
        self.assertGreater(self.manifest["stats"]["total_chunks"], 30)
        self.assertGreater(self.manifest["stats"]["total_buildings"], 500)

    def test_03_all_real_sanaa_landmarks_present(self):
        all_poi_ids = set()
        for entry in self.manifest["chunks_index"]:
            p = os.path.join(OUT_SHARED, entry["file"])
            with open(p, "r", encoding="utf-8") as f:
                ch = json.load(f)
            validate(instance=ch, schema=self.schema)
            for poi in ch["pois"]:
                all_poi_ids.add(poi["id"])
        required = {"poi_maghribi", "poi_kho_hq", "poi_nada_ph", "poi_hatem", "poi_darsalm", "poi_alam_gaz", "poi_jawlat45", "poi_sabeen_rb", "poi_alsaleh"}
        self.assertTrue(required.issubset(all_poi_ids), f"Missing POIs: {required - all_poi_ids}")

    def test_04_traffic_graph_integrity_and_no_nan(self):
        all_nodes = set()
        all_edges = []
        for entry in self.manifest["chunks_index"]:
            p = os.path.join(OUT_SHARED, entry["file"])
            with open(p, "r", encoding="utf-8") as f:
                ch = json.load(f)
            for n in ch["traffic_nodes"]:
                all_nodes.add(n["id"])
                for v in n["pos"]:
                    self.assertFalse(math.isnan(v) or math.isinf(v))
            all_edges.extend(ch["traffic_edges"])
        self.assertGreater(len(all_edges), 100)
        for e in all_edges:
            self.assertIn(e["from"], all_nodes)
            self.assertIn(e["to"], all_nodes)

    def test_05_web_and_shared_outputs_in_sync(self):
        with open(os.path.join(OUT_SHARED, "world_manifest.json"), encoding="utf-8") as f1,              open(os.path.join(OUT_WEB, "world_manifest.json"), encoding="utf-8") as f2:
            self.assertEqual(json.load(f1), json.load(f2))


if __name__ == "__main__":
    unittest.main()
