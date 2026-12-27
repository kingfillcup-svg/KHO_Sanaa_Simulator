#!/usr/bin/env python3
"""
KHO DESIGN — Deterministic GIS-to-3D World Baker (Phase 0)
Author: Eng. Khattab Abdulrahman Al-Omari (KHO DESIGN)

Pipeline:
1. WGS84 (lat, lon, elev) -> Local ENU Cartesian Meters (Float32-safe origin at Hizyaz Gate)
2. Catmull-Rom 5m spline resampling + Savitzky-Golay elevation smoothing (zero 30m DEM stairs)
3. 3-Tier POI Fusion (OSM live cache if present + sanaa_real_pois.json + Sana'ani shop fill)
4. Building footprint extrusion + Facade Orientation Vector (always faces nearest road edge)
5. Directed Traffic Lane Graph (northbound, southbound, roundabouts) + Pedestrian Walkways
6. 150m x 150m Spatial Grid Chunking + JSON Schema validation + Web/Godot output sync
"""
import argparse
import json
import math
import os
import shutil
from collections import defaultdict
from typing import Dict, List, Tuple

import numpy as np
from jsonschema import validate
from pyproj import Transformer
from scipy.signal import savgol_filter
from shapely.geometry import Polygon

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, ".."))
SCHEMA_PATH = os.path.join(REPO_ROOT, "schemas", "world_chunk.schema.json")
POIS_PATH = os.path.join(SCRIPT_DIR, "sanaa_real_pois.json")
OUT_SHARED = os.path.join(REPO_ROOT, "assets-shared", "world", "hizyaz_sabeen")
OUT_WEB = os.path.join(REPO_ROOT, "runtime-web", "public", "world", "hizyaz_sabeen")

CHUNK_SIZE_M = 150.0
RESAMPLE_STEP_M = 5.0
ROAD_HALF_WIDTH_M = 10.5
MEDIAN_WIDTH_M = 2.6
SIDEWALK_WIDTH_M = 3.2

YEMENI_PROCEDURAL_SHOPS = [
    ("bakery", "مخبز التنور"),
    ("restaurant", "مطعم الأصيل"),
    ("pharmacy", "صيدلية الشفاء"),
    ("auto_parts", "قطع غيار تويوتا"),
    ("auto_glass", "زجاج السيارات"),
    ("aluminum", "الألمنيوم والزجاج"),
    ("grocery", "بقالة وسوبر ماركت"),
    ("hardware", "مواد بناء وكهرباء"),
]


class LocalENUProjector:
    """Accurate WGS84 -> Local East-North-Up (meters) tangent-plane projector using pyproj AEQD."""

    def __init__(self, lat0: float, lon0: float, elev0: float):
        self.lat0 = lat0
        self.lon0 = lon0
        self.elev0 = elev0
        proj_str = f"+proj=aeqd +lat_0={lat0} +lon_0={lon0} +datum=WGS84 +units=m +no_defs"
        self._fwd = Transformer.from_crs("EPSG:4326", proj_str, always_xy=True)
        self._inv = Transformer.from_crs(proj_str, "EPSG:4326", always_xy=True)

    def to_enu(self, lat: float, lon: float, elev: float = None) -> Tuple[float, float, float]:
        east, north = self._fwd.transform(lon, lat)
        up = 0.0 if elev is None else float(elev - self.elev0)
        # In Three.js & Godot right-handed Y-up: X = East, Y = Up, Z = -North
        return (round(float(east), 3), round(float(up), 3), round(float(-north), 3))

    def to_wgs84(self, x: float, y: float, z: float) -> Tuple[float, float, float]:
        lon, lat = self._inv.transform(x, -z)
        return (float(lat), float(lon), float(y + self.elev0))


def catmull_rom_resample(pts: np.ndarray, step_m: float = 5.0) -> np.ndarray:
    """Resamples 3D control points along a smooth Catmull-Rom spline at fixed arc-length intervals."""
    n = len(pts)
    assert n >= 2
    dense = []
    for i in range(n - 1):
        p0 = pts[max(0, i - 1)]
        p1 = pts[i]
        p2 = pts[i + 1]
        p3 = pts[min(n - 1, i + 2)]
        seg_len = float(np.linalg.norm(p2 - p1))
        steps = max(4, int(math.ceil(seg_len / (step_m * 0.5))))
        for k in range(steps):
            t = k / steps
            t2, t3 = t * t, t * t * t
            pos = 0.5 * (
                (2.0 * p1)
                + (-p0 + p2) * t
                + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2
                + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t3
            )
            dense.append(pos)
    dense.append(pts[-1])
    dense_arr = np.array(dense, dtype=np.float64)

    # Arc-length parameterization
    diffs = np.diff(dense_arr, axis=0)
    seg_lens = np.linalg.norm(diffs, axis=1)
    cum = np.concatenate([[0.0], np.cumsum(seg_lens)])
    total_len = cum[-1]
    target_s = np.arange(0.0, total_len, step_m)
    if target_s[-1] < total_len - 0.5:
        target_s = np.append(target_s, total_len)

    rx = np.interp(target_s, cum, dense_arr[:, 0])
    ry = np.interp(target_s, cum, dense_arr[:, 1])
    rz = np.interp(target_s, cum, dense_arr[:, 2])

    # Savitzky-Golay elevation smoothing to eliminate 30m DEM stair-stepping
    if len(ry) >= 11:
        win = min(21, len(ry) if len(ry) % 2 == 1 else len(ry) - 1)
        ry = savgol_filter(ry, window_length=win, polyorder=3)

    return np.column_stack([rx, ry, rz])


def chunk_coords(x: float, z: float) -> Tuple[int, int]:
    return (int(math.floor(x / CHUNK_SIZE_M)), int(math.floor(z / CHUNK_SIZE_M)))


def make_building_rect(cx: float, cz: float, width: float, depth: float, yaw: float) -> List[List[float]]:
    """Generates a 4-corner ENU footprint polygon rotated to face the road."""
    hw, hd = width / 2.0, depth / 2.0
    local = [(-hw, -hd), (hw, -hd), (hw, hd), (-hw, hd)]
    c, s = math.cos(yaw), math.sin(yaw)
    return [[round(cx + lx * c - lz * s, 3), round(cz + lx * s + lz * c, 3)] for lx, lz in local]


def load_optional_osm_cache() -> Dict:
    cache_path = os.path.join(SCRIPT_DIR, "raw_cache", "osm_hizyaz_sabeen.json")
    if os.path.exists(cache_path):
        with open(cache_path, "r", encoding="utf-8") as f:
            return json.load(f)
    return {"elements": []}


def build_world(validate_schema: bool = True) -> Dict:
    with open(POIS_PATH, "r", encoding="utf-8") as f:
        cfg = json.load(f)
    with open(SCHEMA_PATH, "r", encoding="utf-8") as f:
        chunk_schema = json.load(f)

    origin = cfg["origin_wgs84"]
    proj = LocalENUProjector(origin["lat"], origin["lon"], origin["elev_m"])

    # 1. Project waypoints & generate smooth 5m resampled road spine
    wps = cfg["corridor_waypoints_wgs84"]
    wp_pts = np.array([proj.to_enu(w["lat"], w["lon"], w["elev_m"]) for w in wps], dtype=np.float64)
    rb_enu = [proj.to_enu(w["lat"], w["lon"], w["elev_m"]) for w in wps if w.get("is_roundabout")]
    spine = catmull_rom_resample(wp_pts, step_m=RESAMPLE_STEP_M)
    corridor_len_m = float(np.sum(np.linalg.norm(np.diff(spine, axis=0), axis=1)))

    chunks: Dict[Tuple[int, int], Dict] = {}

    def get_chunk(cx: int, cz: int) -> Dict:
        key = (cx, cz)
        if key not in chunks:
            chunks[key] = {
                "schema_version": "1.0.0",
                "corridor_id": cfg["corridor_id"],
                "cx": cx,
                "cz": cz,
                "chunk_size_m": CHUNK_SIZE_M,
                "road_segments": [],
                "buildings": [],
                "pois": [],
                "traffic_nodes": [],
                "traffic_edges": [],
                "pedestrian_walkways": [],
            }
        return chunks[key]

    # 2. Populate road segments, directed traffic lane graph, and pedestrian walkways
    prev_nb_id = None
    prev_sb_id = None
    prev_nb_pos = None
    prev_sb_pos = None
    bldg_counter = 0
    existing_footprints: List[Polygon] = []

    for i in range(len(spine) - 1):
        p0, p1 = spine[i], spine[i + 1]
        mid = 0.5 * (p0 + p1)
        cx, cz = chunk_coords(mid[0], mid[2])
        ch = get_chunk(cx, cz)

        dx, dz = float(p1[0] - p0[0]), float(p1[2] - p0[2])
        seg_len = max(0.1, math.hypot(dx, dz))
        tx, tz = dx / seg_len, dz / seg_len
        # Right perpendicular vector in XZ (Y-up: right of forward (tx, tz) is (-tz, tx))
        rx, rz = -tz, tx
        yaw = math.atan2(tx, tz)

        is_rb = any(math.hypot(mid[0] - r[0], mid[2] - r[2]) < 32.0 for r in rb_enu)

        ch["road_segments"].append({
            "id": f"road_{i:04d}",
            "p0": [round(float(p0[0]), 3), round(float(p0[1]), 3), round(float(p0[2]), 3)],
            "p1": [round(float(p1[0]), 3), round(float(p1[1]), 3), round(float(p1[2]), 3)],
            "width_m": round(ROAD_HALF_WIDTH_M * 2.0, 2),
            "lanes_per_dir": 2,
            "median_width_m": 0.0 if is_rb else MEDIAN_WIDTH_M,
            "surface": "asphalt",
            "is_roundabout": is_rb,
        })

        # Pedestrian walkways on both sides (ready for Phase 4 GTA NavMesh)
        sw_off = ROAD_HALF_WIDTH_M + SIDEWALK_WIDTH_M * 0.5
        for side_name, sign in (("east", 1.0), ("west", -1.0)):
            ch["pedestrian_walkways"].append({
                "id": f"sw_{side_name}_{i:04d}",
                "side": side_name,
                "p0": [round(float(p0[0] + rx * sw_off * sign), 3), round(float(p0[1] + 0.18), 3), round(float(p0[2] + rz * sw_off * sign), 3)],
                "p1": [round(float(p1[0] + rx * sw_off * sign), 3), round(float(p1[1] + 0.18), 3), round(float(p1[2] + rz * sw_off * sign), 3)],
                "width_m": SIDEWALK_WIDTH_M,
            })

        # Directed Traffic Lane Graph (every 20m = every 4th 5m segment)
        if i % 4 == 0 or i == len(spine) - 2:
            lane_off = 5.4
            nb_pos = [round(float(mid[0] + rx * lane_off), 3), round(float(mid[1]), 3), round(float(mid[2] + rz * lane_off), 3)]
            sb_pos = [round(float(mid[0] - rx * lane_off), 3), round(float(mid[1]), 3), round(float(mid[2] - rz * lane_off), 3)]
            nb_id = f"tn_nb_{i:04d}"
            sb_id = f"tn_sb_{i:04d}"
            spd = 35.0 if is_rb else 60.0
            ch["traffic_nodes"].append({"id": nb_id, "pos": nb_pos, "lane_dir": "roundabout" if is_rb else "northbound", "speed_limit_kmh": spd})
            ch["traffic_nodes"].append({"id": sb_id, "pos": sb_pos, "lane_dir": "roundabout" if is_rb else "southbound", "speed_limit_kmh": spd})
            if prev_nb_id is not None:
                d_nb = max(0.1, round(math.dist(prev_nb_pos, nb_pos), 2))
                d_sb = max(0.1, round(math.dist(prev_sb_pos, sb_pos), 2))
                ch["traffic_edges"].append({"from": prev_nb_id, "to": nb_id, "length_m": d_nb})
                ch["traffic_edges"].append({"from": sb_id, "to": prev_sb_id, "length_m": d_sb})
            prev_nb_id, prev_sb_id = nb_id, sb_id
            prev_nb_pos, prev_sb_pos = nb_pos, sb_pos

        # 3. Tier-3 Sana'ani dense streetfront buildings (every 20m on both sides, skipping roundabouts)
        if i % 4 == 0 and not is_rb:
            for side_idx, sign in enumerate((1.0, -1.0)):
                width_m = 13.5 + ((i * 7 + side_idx * 3) % 5)
                depth_m = 11.0 + ((i * 5 + side_idx * 2) % 4)
                offset = ROAD_HALF_WIDTH_M + SIDEWALK_WIDTH_M + depth_m * 0.5 + 0.6
                bx = float(mid[0] + rx * offset * sign)
                bz = float(mid[2] + rz * offset * sign)
                # Facade faces toward the road centerline
                facade_yaw = math.atan2(-rx * sign, -rz * sign)
                rect = make_building_rect(bx, bz, width_m, depth_m, yaw)
                poly = Polygon(rect)
                # Deduplicate overlapping footprints (IoU > 0.3)
                if any(poly.intersects(ep) and (poly.intersection(ep).area / max(1e-6, poly.union(ep).area)) > 0.3 for ep in existing_footprints[-12:]):
                    continue
                existing_footprints.append(poly)
                floors = 2 + ((i + side_idx) % 3)
                shop_cat, shop_name = YEMENI_PROCEDURAL_SHOPS[(bldg_counter) % len(YEMENI_PROCEDURAL_SHOPS)]
                b_cx, b_cz = chunk_coords(bx, bz)
                get_chunk(b_cx, b_cz)["buildings"].append({
                    "id": f"bldg_{bldg_counter:05d}",
                    "source": "procedural_fill",
                    "footprint_enu": rect,
                    "base_y": round(float(mid[1]), 3),
                    "height_m": round(floors * 3.4 + 0.6, 2),
                    "floors": floors,
                    "facade_yaw_rad": round(facade_yaw, 4),
                    "ground_shop_type": shop_cat,
                    "sign_text": shop_name,
                    "interior_portal_id": None,
                })
                bldg_counter += 1

    # 4. Tier-2 Curated Real Sana'a POIs & Checkpoints (exact GPS snapped to road elevation)
    checkpoints = []
    for poi in cfg["real_pois"]:
        px, _, pz = proj.to_enu(poi["lat"], poi["lon"], origin["elev_m"])
        # Snap elevation & road yaw to nearest spline vertex
        dists = np.hypot(spine[:, 0] - px, spine[:, 2] - pz)
        nearest_idx = int(np.argmin(dists))
        py = float(spine[nearest_idx, 1])
        next_idx = min(len(spine) - 1, nearest_idx + 1)
        prev_idx = max(0, nearest_idx - 1)
        tx = float(spine[next_idx, 0] - spine[prev_idx, 0])
        tz = float(spine[next_idx, 2] - spine[prev_idx, 2])
        yaw = math.atan2(tx, tz)

        pcx, pcz = chunk_coords(px, pz)
        ch = get_chunk(pcx, pcz)
        ch["pois"].append({
            "id": poi["id"],
            "name_ar": poi["name_ar"],
            "category": poi["category"],
            "tier": 2,
            "position_enu": [round(px, 3), round(py, 3), round(pz, 3)],
            "yaw_rad": round(yaw, 4),
            "prefab_id": poi.get("prefab_id"),
            "enterable_portal_id": poi.get("enterable_portal_id"),
        })
        if poi.get("checkpoint"):
            checkpoints.append({
                "id": poi["id"],
                "name_ar": poi["name_ar"],
                "distance_m": round(nearest_idx * RESAMPLE_STEP_M, 1),
                "position_enu": [round(px, 3), round(py, 3), round(pz, 3)],
                "chunk": [pcx, pcz],
            })

    # 5. Tier-1 Optional Live OSM Cache Fusion (when fetch_live_gis.py has been run)
    osm_data = load_optional_osm_cache()
    osm_pois_added = 0
    for el in osm_data.get("elements", []):
        if el.get("type") == "node" and "tags" in el:
            tags = el["tags"]
            name = tags.get("name:ar") or tags.get("name")
            if not name:
                continue
            cat = tags.get("amenity") or tags.get("shop") or "poi"
            px, _, pz = proj.to_enu(el["lat"], el["lon"], origin["elev_m"])
            dists = np.hypot(spine[:, 0] - px, spine[:, 2] - pz)
            nearest_idx = int(np.argmin(dists))
            if dists[nearest_idx] > 150.0:
                continue
            py = float(spine[nearest_idx, 1])
            pcx, pcz = chunk_coords(px, pz)
            get_chunk(pcx, pcz)["pois"].append({
                "id": f"osm_node_{el['id']}",
                "name_ar": name,
                "category": cat,
                "tier": 1,
                "position_enu": [round(px, 3), round(py, 3), round(pz, 3)],
                "yaw_rad": 0.0,
                "prefab_id": "prefab_fuel_station_yemeni" if cat == "fuel" else None,
                "enterable_portal_id": None,
            })
            osm_pois_added += 1

    # 6. Validate every chunk against JSON Schema & write outputs
    for out_base in (OUT_SHARED, OUT_WEB):
        chunks_dir = os.path.join(out_base, "chunks")
        if os.path.exists(chunks_dir):
            shutil.rmtree(chunks_dir)
        os.makedirs(chunks_dir, exist_ok=True)

    chunks_index = []
    total_buildings = 0
    total_pois = 0
    total_road_segs = 0
    total_traffic_nodes = 0

    for (cx, cz), ch in sorted(chunks.items()):
        if validate_schema:
            validate(instance=ch, schema=chunk_schema)
        fname = f"chunk_{cx}_{cz}.json"
        for out_base in (OUT_SHARED, OUT_WEB):
            with open(os.path.join(out_base, "chunks", fname), "w", encoding="utf-8") as f:
                json.dump(ch, f, ensure_ascii=False, separators=(",", ":"))
        chunks_index.append({
            "cx": cx,
            "cz": cz,
            "file": f"chunks/{fname}",
            "road_segments": len(ch["road_segments"]),
            "buildings": len(ch["buildings"]),
            "pois": len(ch["pois"]),
        })
        total_buildings += len(ch["buildings"])
        total_pois += len(ch["pois"])
        total_road_segs += len(ch["road_segments"])
        total_traffic_nodes += len(ch["traffic_nodes"])

    manifest = {
        "schema_version": "1.0.0",
        "corridor_id": cfg["corridor_id"],
        "corridor_name_ar": cfg["corridor_name_ar"],
        "studio": "KHO DESIGN",
        "author": "Eng. Khattab Abdulrahman Al-Omari",
        "origin_wgs84": origin,
        "chunk_size_m": CHUNK_SIZE_M,
        "corridor_length_m": round(corridor_len_m, 1),
        "floating_origin_threshold_m": 2000.0,
        "stats": {
            "total_chunks": len(chunks_index),
            "total_road_segments": total_road_segs,
            "total_buildings": total_buildings,
            "total_pois": total_pois,
            "osm_live_pois_fused": osm_pois_added,
            "total_traffic_nodes": total_traffic_nodes,
        },
        "checkpoints": sorted(checkpoints, key=lambda c: c["distance_m"]),
        "chunks_index": chunks_index,
    }

    for out_base in (OUT_SHARED, OUT_WEB):
        with open(os.path.join(out_base, "world_manifest.json"), "w", encoding="utf-8") as f:
            json.dump(manifest, f, ensure_ascii=False, indent=2)

    print(
        f"[build_sanaa_world] SUCCESS | length={corridor_len_m/1000:.2f} km | "
        f"chunks={len(chunks_index)} | roads={total_road_segs} | "
        f"buildings={total_buildings} | pois={total_pois} | traffic_nodes={total_traffic_nodes}"
    )
    return manifest


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="KHO DESIGN Sana'a GIS-to-3D World Baker")
    parser.add_argument("--no-validate", action="store_true", help="Skip JSON schema validation")
    args = parser.parse_args()
    build_world(validate_schema=not args.no_validate)
