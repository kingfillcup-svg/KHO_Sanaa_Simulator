#!/usr/bin/env python3
"""
KHO DESIGN — Sculpted glTF 2.0 (.glb) Automotive Asset Pipeline (Phase 2)
Builds Khronos glTF 2.0 binary models with smooth/beveled automotive profiles,
PBR Metallic-Roughness + KHR_materials_clearcoat, rigged wheel pivots
(wheel_fl, wheel_fr, wheel_rl, wheel_rr), interior cockpit + steering_wheel,
headlight/taillight nodes, and rear plate/brand anchors.

Outputs identical .glb assets to:
  - assets-shared/vehicles/           (Shared Master + Dormant Godot 4)
  - runtime-web/public/assets/vehicles/ (Web Runtime 1)
"""

from __future__ import annotations
import json
import math
import os
import shutil
import struct
from pathlib import Path
from typing import Dict, List, Tuple
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
SHARED_VEHICLES = ROOT / "assets-shared" / "vehicles"
WEB_VEHICLES = ROOT / "runtime-web" / "public" / "assets" / "vehicles"
MANIFEST_PATH = ROOT / "assets-shared" / "asset_manifest.json"


# ---------------------------------------------------------------------------
# Geometry Primitives (Lofted Sculpted Profiles, Cylinders, Tori, Beveled Boxes)
# ---------------------------------------------------------------------------

def compute_flat_normals(verts: np.ndarray, indices: np.ndarray) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """De-index triangles and compute crisp face normals for sharp automotive creases."""
    tris = verts[indices.reshape(-1, 3)]  # (T, 3, 3)
    v0, v1, v2 = tris[:, 0], tris[:, 1], tris[:, 2]
    n = np.cross(v1 - v0, v2 - v0)
    lens = np.linalg.norm(n, axis=1, keepdims=True)
    lens = np.where(lens < 1e-8, 1.0, lens)
    n = n / lens
    out_v = tris.reshape(-1, 3).astype(np.float32)
    out_n = np.repeat(n, 3, axis=0).astype(np.float32)
    out_i = np.arange(len(out_v), dtype=np.uint32)
    return out_v, out_n, out_i


def compute_smooth_normals(verts: np.ndarray, indices: np.ndarray) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Compute area-weighted smooth vertex normals for curved fenders, tires, and glass."""
    v = verts.astype(np.float64)
    tris = indices.reshape(-1, 3)
    n_acc = np.zeros_like(v)
    v0, v1, v2 = v[tris[:, 0]], v[tris[:, 1]], v[tris[:, 2]]
    fn = np.cross(v1 - v0, v2 - v0)
    for k in range(3):
        np.add.at(n_acc, tris[:, k], fn)
    lens = np.linalg.norm(n_acc, axis=1, keepdims=True)
    lens = np.where(lens < 1e-8, 1.0, lens)
    return v.astype(np.float32), (n_acc / lens).astype(np.float32), indices.astype(np.uint32)


def make_loft_profile(
    sections: List[Tuple[float, float, float, float, float]],
    bevel_top: float = 0.08,
    smooth: bool = False,
) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """
    Build a sculpted symmetric automotive body loft along the Z axis.
    Each section is (z, half_width_bottom, y_bottom, half_width_top, y_top).
    Creates a 6-point beveled cross-section per Z station (tumbled-in cabin/fenders!).
    """
    rings = []
    for z, hwb, yb, hwt, yt in sections:
        ym = yb + (yt - yb) * 0.62
        hwm = max(hwb, hwt) + bevel_top * 0.25
        # Counter-clockwise cross section viewed from +Z
        ring = [
            (-hwb, yb, z),
            (hwb, yb, z),
            (hwm, ym, z),
            (hwt, yt, z),
            (-hwt, yt, z),
            (-hwm, ym, z),
        ]
        rings.append(ring)

    n_rings = len(rings)
    pts_per_ring = 6
    verts = np.array([pt for r in rings for pt in r], dtype=np.float32)
    tris: List[Tuple[int, int, int]] = []

    # Side quads connecting consecutive stations
    for r in range(n_rings - 1):
        base0 = r * pts_per_ring
        base1 = (r + 1) * pts_per_ring
        for k in range(pts_per_ring):
            kn = (k + 1) % pts_per_ring
            a, b = base0 + k, base0 + kn
            c, d = base1 + kn, base1 + k
            tris.append((a, b, c))
            tris.append((a, c, d))

    # Front cap (ring 0)
    c_front = len(verts)
    front_center = np.mean(verts[:pts_per_ring], axis=0)
    verts = np.vstack([verts, front_center[None, :]])
    for k in range(pts_per_ring):
        kn = (k + 1) % pts_per_ring
        tris.append((c_front, kn, k))

    # Rear cap (last ring)
    c_rear = len(verts)
    last_base = (n_rings - 1) * pts_per_ring
    rear_center = np.mean(verts[last_base : last_base + pts_per_ring], axis=0)
    verts = np.vstack([verts, rear_center[None, :]])
    for k in range(pts_per_ring):
        kn = (k + 1) % pts_per_ring
        tris.append((c_rear, last_base + k, last_base + kn))

    idx = np.array(tris, dtype=np.uint32).reshape(-1)
    return compute_smooth_normals(verts, idx) if smooth else compute_flat_normals(verts, idx)


def make_box(
    cx: float, cy: float, cz: float, sx: float, sy: float, sz: float, rx: float = 0.0, ry: float = 0.0, rz: float = 0.0
) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    hx, hy, hz = sx * 0.5, sy * 0.5, sz * 0.5
    v = np.array(
        [
            [-hx, -hy, -hz], [hx, -hy, -hz], [hx, hy, -hz], [-hx, hy, -hz],
            [-hx, -hy,  hz], [hx, -hy,  hz], [hx, hy,  hz], [-hx, hy,  hz],
        ],
        dtype=np.float32,
    )
    if abs(rx) > 1e-6:
        c, s = math.cos(rx), math.sin(rx)
        R = np.array([[1, 0, 0], [0, c, -s], [0, s, c]], dtype=np.float32)
        v = v @ R.T
    if abs(ry) > 1e-6:
        c, s = math.cos(ry), math.sin(ry)
        R = np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]], dtype=np.float32)
        v = v @ R.T
    if abs(rz) > 1e-6:
        c, s = math.cos(rz), math.sin(rz)
        R = np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]], dtype=np.float32)
        v = v @ R.T
    v += np.array([cx, cy, cz], dtype=np.float32)
    idx = np.array(
        [
            0, 2, 1, 0, 3, 2,  # -Z
            4, 5, 6, 4, 6, 7,  # +Z
            0, 1, 5, 0, 5, 4,  # -Y
            3, 7, 6, 3, 6, 2,  # +Y
            0, 4, 7, 0, 7, 3,  # -X
            1, 2, 6, 1, 6, 5,  # +X
        ],
        dtype=np.uint32,
    )
    return compute_flat_normals(v, idx)


def make_cylinder_x(
    cx: float, cy: float, cz: float, radius: float, width: float, segs: int = 24
) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Cylinder aligned along X axis (wheel tire / rim / hub)."""
    hw = width * 0.5
    verts = []
    for x in (-hw, hw):
        for i in range(segs):
            a = 2 * math.pi * i / segs
            verts.append((cx + x, cy + radius * math.cos(a), cz + radius * math.sin(a)))
    c_left = len(verts)
    verts.append((cx - hw, cy, cz))
    c_right = len(verts)
    verts.append((cx + hw, cy, cz))

    tris = []
    for i in range(segs):
        ni = (i + 1) % segs
        l0, l1 = i, ni
        r0, r1 = segs + i, segs + ni
        tris.append((l0, r0, r1))
        tris.append((l0, r1, l1))
        tris.append((c_left, l1, l0))
        tris.append((c_right, r0, r1))

    return compute_smooth_normals(np.array(verts, dtype=np.float32), np.array(tris, dtype=np.uint32).reshape(-1))


def make_torus_x(
    cx: float, cy: float, cz: float, major_r: float, minor_r: float, u_segs: int = 24, v_segs: int = 12
) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Smooth rounded torus aligned around X axis (realistic curved rubber tire sidewall)."""
    verts = []
    for i in range(u_segs):
        u = 2 * math.pi * i / u_segs
        cu, su = math.cos(u), math.sin(u)
        for j in range(v_segs):
            v = 2 * math.pi * j / v_segs
            cv, sv = math.cos(v), math.sin(v)
            r = major_r + minor_r * cv
            x = cx + minor_r * sv
            y = cy + r * cu
            z = cz + r * su
            verts.append((x, y, z))
    tris = []
    for i in range(u_segs):
        ni = (i + 1) % u_segs
        for j in range(v_segs):
            nj = (j + 1) % v_segs
            a = i * v_segs + j
            b = ni * v_segs + j
            c = ni * v_segs + nj
            d = i * v_segs + nj
            tris.append((a, b, c))
            tris.append((a, c, d))
    return compute_smooth_normals(np.array(verts, dtype=np.float32), np.array(tris, dtype=np.uint32).reshape(-1))


def make_torus_z(
    cx: float, cy: float, cz: float, major_r: float, minor_r: float, u_segs: int = 20, v_segs: int = 8
) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Torus facing along Z axis (driver-facing steering wheel)."""
    verts = []
    for i in range(u_segs):
        u = 2 * math.pi * i / u_segs
        cu, su = math.cos(u), math.sin(u)
        for j in range(v_segs):
            v = 2 * math.pi * j / v_segs
            cv, sv = math.cos(v), math.sin(v)
            r = major_r + minor_r * cv
            x = cx + r * cu
            y = cy + r * su
            z = cz + minor_r * sv
            verts.append((x, y, z))
    tris = []
    for i in range(u_segs):
        ni = (i + 1) % u_segs
        for j in range(v_segs):
            nj = (j + 1) % v_segs
            a = i * v_segs + j
            b = ni * v_segs + j
            c = ni * v_segs + nj
            d = i * v_segs + nj
            tris.append((a, b, c))
            tris.append((a, c, d))
    return compute_smooth_normals(np.array(verts, dtype=np.float32), np.array(tris, dtype=np.uint32).reshape(-1))


def merge_meshes(parts: List[Tuple[np.ndarray, np.ndarray, np.ndarray]]) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    vs, ns, is_ = [], [], []
    offset = 0
    for v, n, i in parts:
        vs.append(v)
        ns.append(n)
        is_.append(i + offset)
        offset += len(v)
    return np.vstack(vs), np.vstack(ns), np.concatenate(is_)


# ---------------------------------------------------------------------------
# Khronos glTF 2.0 Binary (.glb) Writer
# ---------------------------------------------------------------------------

class GlbBuilder:
    def __init__(self) -> None:
        self.materials: List[dict] = []
        self.mat_map: Dict[str, int] = {}
        self.nodes: List[dict] = []
        self.meshes: List[dict] = []
        self.accessors: List[dict] = []
        self.buffer_views: List[dict] = []
        self.bin_chunks: List[bytes] = []
        self.bin_len = 0
        self.root_children: List[int] = []
        self.extensions_used: set[str] = set()
        self.images: List[dict] = []
        self.textures: List[dict] = []
        self.samplers: List[dict] = []
        self.total_tris = 0

    def add_material(
        self,
        name: str,
        rgba: Tuple[float, float, float, float],
        metallic: float = 0.0,
        roughness: float = 0.5,
        emissive: Tuple[float, float, float] | None = None,
        clearcoat: float = 0.0,
    ) -> int:
        if name in self.mat_map:
            return self.mat_map[name]
        m: dict = {
            "name": name,
            "pbrMetallicRoughness": {
                "baseColorFactor": list(rgba),
                "metallicFactor": metallic,
                "roughnessFactor": roughness,
            },
            "doubleSided": False,
        }
        if emissive:
            m["emissiveFactor"] = list(emissive)
        if clearcoat > 0:
            self.extensions_used.add("KHR_materials_clearcoat")
            m["extensions"] = {
                "KHR_materials_clearcoat": {
                    "clearcoatFactor": clearcoat,
                    "clearcoatRoughnessFactor": 0.12,
                }
            }
        idx = len(self.materials)
        self.materials.append(m)
        self.mat_map[name] = idx
        return idx

    def _append_buffer(self, raw: bytes, target: int) -> int:
        pad = (4 - (self.bin_len % 4)) % 4
        if pad:
            self.bin_chunks.append(b"\x00" * pad)
            self.bin_len += pad
        bv_idx = len(self.buffer_views)
        self.buffer_views.append(
            {"buffer": 0, "byteOffset": self.bin_len, "byteLength": len(raw), "target": target}
        )
        self.bin_chunks.append(raw)
        self.bin_len += len(raw)
        return bv_idx

    def add_mesh_node(
        self,
        name: str,
        primitives: List[Tuple[str, Tuple[np.ndarray, np.ndarray, np.ndarray]]],
        translation: Tuple[float, float, float] = (0.0, 0.0, 0.0),
        parent_idx: int | None = None,
    ) -> int:
        gltf_prims = []
        for mat_name, (v, n, idx) in primitives:
            mat_id = self.mat_map[mat_name]
            v = np.ascontiguousarray(v, dtype=np.float32)
            n = np.ascontiguousarray(n, dtype=np.float32)
            idx = np.ascontiguousarray(idx, dtype=np.uint32)
            self.total_tris += len(idx) // 3

            bv_v = self._append_buffer(v.tobytes(), 34962)
            acc_v = len(self.accessors)
            self.accessors.append(
                {
                    "bufferView": bv_v,
                    "componentType": 5126,
                    "count": len(v),
                    "type": "VEC3",
                    "min": v.min(axis=0).tolist(),
                    "max": v.max(axis=0).tolist(),
                }
            )

            bv_n = self._append_buffer(n.tobytes(), 34962)
            acc_n = len(self.accessors)
            self.accessors.append(
                {"bufferView": bv_n, "componentType": 5126, "count": len(n), "type": "VEC3"}
            )

            bv_i = self._append_buffer(idx.tobytes(), 34963)
            acc_i = len(self.accessors)
            self.accessors.append(
                {"bufferView": bv_i, "componentType": 5125, "count": len(idx), "type": "SCALAR"}
            )

            gltf_prims.append(
                {"attributes": {"POSITION": acc_v, "NORMAL": acc_n}, "indices": acc_i, "material": mat_id}
            )

        mesh_idx = len(self.meshes)
        self.meshes.append({"name": f"{name}_mesh", "primitives": gltf_prims})

        node: dict = {"name": name, "mesh": mesh_idx}
        if translation != (0.0, 0.0, 0.0):
            node["translation"] = list(translation)
        node_idx = len(self.nodes)
        self.nodes.append(node)
        if parent_idx is None:
            self.root_children.append(node_idx)
        else:
            self.nodes[parent_idx].setdefault("children", []).append(node_idx)
        return node_idx


    def _append_raw_buffer(self, raw: bytes) -> int:
        pad = (4 - (self.bin_len % 4)) % 4
        if pad:
            self.bin_chunks.append(b"\x00" * pad)
            self.bin_len += pad
        bv_idx = len(self.buffer_views)
        self.buffer_views.append(
            {"buffer": 0, "byteOffset": self.bin_len, "byteLength": len(raw)}
        )
        self.bin_chunks.append(raw)
        self.bin_len += len(raw)
        return bv_idx

    def add_textured_material(
        self,
        name: str,
        jpeg_bytes: bytes,
        metallic: float = 0.20,
        roughness: float = 0.28,
        clearcoat: float = 0.85,
        double_sided: bool = False,
    ) -> int:
        bv_img = self._append_raw_buffer(jpeg_bytes)
        img_idx = len(self.images)
        self.images.append({"bufferView": bv_img, "mimeType": "image/jpeg"})
        if not self.samplers:
            self.samplers.append({"magFilter": 9729, "minFilter": 9987, "wrapS": 33071, "wrapT": 33071})
        tex_idx = len(self.textures)
        self.textures.append({"sampler": 0, "source": img_idx})
        m: dict = {
            "name": name,
            "pbrMetallicRoughness": {
                "baseColorTexture": {"index": tex_idx},
                "baseColorFactor": [1.0, 1.0, 1.0, 1.0],
                "metallicFactor": metallic,
                "roughnessFactor": roughness,
            },
            "doubleSided": double_sided,
        }
        if clearcoat > 0:
            self.extensions_used.add("KHR_materials_clearcoat")
            m["extensions"] = {
                "KHR_materials_clearcoat": {
                    "clearcoatFactor": clearcoat,
                    "clearcoatRoughnessFactor": 0.14,
                }
            }
        idx = len(self.materials)
        self.materials.append(m)
        self.mat_map[name] = idx
        return idx

    def add_uv_mesh_node(
        self,
        name: str,
        mat_name: str,
        v: np.ndarray,
        n: np.ndarray,
        uv: np.ndarray,
        idx: np.ndarray,
        translation: Tuple[float, float, float] = (0.0, 0.0, 0.0),
        parent_idx: int | None = None,
    ) -> int:
        mat_id = self.mat_map[mat_name]
        v = np.ascontiguousarray(v, dtype=np.float32)
        n = np.ascontiguousarray(n, dtype=np.float32)
        uv = np.ascontiguousarray(uv, dtype=np.float32)
        idx = np.ascontiguousarray(idx, dtype=np.uint32)
        self.total_tris += len(idx) // 3

        bv_v = self._append_buffer(v.tobytes(), 34962)
        acc_v = len(self.accessors)
        self.accessors.append({
            "bufferView": bv_v, "componentType": 5126, "count": len(v), "type": "VEC3",
            "min": v.min(axis=0).tolist(), "max": v.max(axis=0).tolist(),
        })
        bv_n = self._append_buffer(n.tobytes(), 34962)
        acc_n = len(self.accessors)
        self.accessors.append({"bufferView": bv_n, "componentType": 5126, "count": len(n), "type": "VEC3"})
        bv_uv = self._append_buffer(uv.tobytes(), 34962)
        acc_uv = len(self.accessors)
        self.accessors.append({"bufferView": bv_uv, "componentType": 5126, "count": len(uv), "type": "VEC2"})
        bv_i = self._append_buffer(idx.tobytes(), 34963)
        acc_i = len(self.accessors)
        self.accessors.append({"bufferView": bv_i, "componentType": 5125, "count": len(idx), "type": "SCALAR"})

        mesh_idx = len(self.meshes)
        self.meshes.append({
            "name": f"{name}_mesh",
            "primitives": [{
                "attributes": {"POSITION": acc_v, "NORMAL": acc_n, "TEXCOORD_0": acc_uv},
                "indices": acc_i,
                "material": mat_id,
            }],
        })
        node: dict = {"name": name, "mesh": mesh_idx}
        if translation != (0.0, 0.0, 0.0):
            node["translation"] = list(translation)
        node_idx = len(self.nodes)
        self.nodes.append(node)
        if parent_idx is None:
            self.root_children.append(node_idx)
        else:
            self.nodes[parent_idx].setdefault("children", []).append(node_idx)
        return node_idx

    def add_empty_node(
        self, name: str, translation: Tuple[float, float, float], parent_idx: int | None = None
    ) -> int:
        node_idx = len(self.nodes)
        self.nodes.append({"name": name, "translation": list(translation)})
        if parent_idx is None:
            self.root_children.append(node_idx)
        else:
            self.nodes[parent_idx].setdefault("children", []).append(node_idx)
        return node_idx

    def export_glb(self, out_path: Path) -> int:
        pad = (4 - (self.bin_len % 4)) % 4
        if pad:
            self.bin_chunks.append(b"\x00" * pad)
            self.bin_len += pad
        bin_bytes = b"".join(self.bin_chunks)

        gltf: dict = {
            "asset": {"version": "2.0", "generator": "KHO DESIGN Sculpted glTF 2.0 Pipeline v2"},
            "scene": 0,
            "scenes": [{"name": "VehicleScene", "nodes": self.root_children}],
            "nodes": self.nodes,
            "meshes": self.meshes,
            "materials": self.materials,
            "accessors": self.accessors,
            "bufferViews": self.buffer_views,
            "buffers": [{"byteLength": len(bin_bytes)}],
        }
        if self.images:
            gltf["images"] = self.images
            gltf["textures"] = self.textures
            gltf["samplers"] = self.samplers
        if self.extensions_used:
            gltf["extensionsUsed"] = sorted(self.extensions_used)

        json_bytes = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
        jpad = (4 - (len(json_bytes) % 4)) % 4
        if jpad:
            json_bytes += b" " * jpad

        total_len = 12 + 8 + len(json_bytes) + 8 + len(bin_bytes)
        header = struct.pack("<4sII", b"glTF", 2, total_len)
        json_chunk = struct.pack("<II", len(json_bytes), 0x4E4F534A) + json_bytes
        bin_chunk = struct.pack("<II", len(bin_bytes), 0x004E4942) + bin_bytes

        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_bytes(header + json_chunk + bin_chunk)
        return total_len


def add_common_materials(b: GlbBuilder, paint_rgba: Tuple[float, float, float, float]) -> None:
    b.add_material("body_paint", paint_rgba, metallic=0.24, roughness=0.22, clearcoat=0.92)
    b.add_material("trim_black", (0.08, 0.09, 0.11, 1.0), metallic=0.15, roughness=0.72)
    b.add_material("rubber_tire", (0.07, 0.08, 0.09, 1.0), metallic=0.04, roughness=0.90)
    b.add_material("glass_tinted", (0.05, 0.09, 0.15, 1.0), metallic=0.18, roughness=0.06, clearcoat=1.0)
    b.add_material("chrome", (0.86, 0.89, 0.92, 1.0), metallic=0.95, roughness=0.14)
    b.add_material("alloy_rim", (0.78, 0.82, 0.86, 1.0), metallic=0.88, roughness=0.20)
    b.add_material("interior", (0.16, 0.14, 0.13, 1.0), metallic=0.05, roughness=0.85)
    b.add_material("headlight", (1.0, 0.98, 0.88, 1.0), metallic=0.1, roughness=0.15, emissive=(0.95, 0.92, 0.72))
    b.add_material("taillight", (0.88, 0.10, 0.10, 1.0), metallic=0.1, roughness=0.22, emissive=(0.55, 0.04, 0.04))
    b.add_material("amber", (0.96, 0.62, 0.06, 1.0), metallic=0.1, roughness=0.25, emissive=(0.45, 0.25, 0.02))
    b.add_material("gold_stripe", (0.86, 0.50, 0.06, 1.0), metallic=0.35, roughness=0.35)
    b.add_material("red_stripe", (0.72, 0.11, 0.11, 1.0), metallic=0.25, roughness=0.35)
    b.add_material("yellow_bracket", (0.98, 0.80, 0.08, 1.0), metallic=0.2, roughness=0.38)
    b.add_material("clear_lens", (0.92, 0.96, 1.0, 1.0), metallic=0.22, roughness=0.10, clearcoat=1.0)
    b.add_material("smoked_lens", (0.28, 0.30, 0.34, 1.0), metallic=0.25, roughness=0.14, clearcoat=0.95)


def add_rigged_wheels(
    b: GlbBuilder,
    wheel_coords: List[Tuple[str, float, float, float]],
    tire_r: float,
    tire_w: float,
    num_spokes: int = 5,
) -> None:
    """Create 4 named wheel nodes with smooth curved torus tires + multi-spoke alloy rims."""
    minor_r = tire_w * 0.48
    major_r = tire_r - minor_r * 0.85
    tire_mesh = make_torus_x(0, 0, 0, major_r, minor_r, u_segs=24, v_segs=12)
    rim_barrel = make_cylinder_x(0, 0, 0, tire_r * 0.60, tire_w * 0.72, segs=18)
    spokes = [rim_barrel]
    for s in range(num_spokes):
        ang = 2 * math.pi * s / num_spokes
        sy = math.cos(ang) * tire_r * 0.28
        sz = math.sin(ang) * tire_r * 0.28
        spokes.append(make_box(0, sy, sz, tire_w * 0.78, tire_r * 0.12, tire_r * 0.42, rx=ang))
    rim_mesh = merge_meshes(spokes)
    hub_mesh = make_cylinder_x(0, 0, 0, tire_r * 0.18, tire_w * 0.84, segs=12)

    for wname, wx, wy, wz in wheel_coords:
        b.add_mesh_node(
            wname,
            [("rubber_tire", tire_mesh), ("alloy_rim", rim_mesh), ("trim_black", hub_mesh)],
            translation=(wx, wy, wz),
        )


# ---------------------------------------------------------------------------
# 1. Toyota Land Cruiser 70 Pickup — Shas 2026
# ---------------------------------------------------------------------------

def build_shas_2026() -> GlbBuilder:
    b = GlbBuilder()
    add_common_materials(b, (0.96, 0.96, 0.95, 1.0))

    # Sculpted lofted lower hull + hood + cab + bed walls
    hood_loft = make_loft_profile(
        [
            (-2.48, 0.84, 0.64, 0.78, 1.18),
            (-2.32, 0.92, 0.62, 0.86, 1.28),
            (-1.02, 0.94, 0.62, 0.88, 1.34),
            (-0.88, 0.94, 0.62, 0.88, 1.36),
        ],
        bevel_top=0.06,
    )
    hood_bulge = make_loft_profile(
        [
            (-2.36, 0.56, 1.24, 0.46, 1.32),
            (-1.05, 0.62, 1.30, 0.52, 1.40),
        ],
        bevel_top=0.04,
    )
    cab_loft = make_loft_profile(
        [
            (-0.92, 0.93, 0.62, 0.88, 1.34),
            (-0.74, 0.92, 0.62, 0.78, 2.02),
            (0.46, 0.92, 0.62, 0.78, 2.04),
            (0.58, 0.92, 0.62, 0.84, 1.98),
        ],
        bevel_top=0.06,
    )
    # Bed walls & tailgate
    bed_l = make_box(-0.87, 1.12, 1.56, 0.13, 0.62, 2.04)
    bed_r = make_box(0.87, 1.12, 1.56, 0.13, 0.62, 2.04)
    tailgate = make_box(0.0, 1.12, 2.53, 1.86, 0.62, 0.12)
    body_mesh = merge_meshes([hood_loft, hood_bulge, cab_loft, bed_l, bed_r, tailgate])
    b.add_mesh_node("body_paint", [("body_paint", body_mesh)])

    # Glass (Sloped Windshield + Rear Glass + Side Windows proud of cab_loft)
    glass_mesh = merge_meshes(
        [
            make_box(0, 1.68, -0.88, 1.56, 0.60, 0.05, rx=-0.26),
            make_box(0, 1.68, 0.58, 1.48, 0.50, 0.05),
            make_box(-0.91, 1.66, -0.14, 0.05, 0.48, 1.06),
            make_box(0.91, 1.66, -0.14, 0.05, 0.48, 1.06),
        ]
    )
    b.add_mesh_node("cabin_glass", [("glass_tinted", glass_mesh)])

    # Interior Dashboard + Seats (visible in Cockpit/Hood camera!)
    interior_mesh = merge_meshes(
        [
            make_box(0, 1.24, -0.58, 1.54, 0.34, 0.42),
            make_box(-0.42, 1.18, 0.08, 0.54, 0.76, 0.48),
            make_box(0.42, 1.18, 0.08, 0.54, 0.76, 0.48),
        ]
    )
    b.add_mesh_node("interior_cabin", [("interior", interior_mesh)])

    # Steering Wheel (rotates live!)
    sw_mesh = merge_meshes([make_torus_z(0, 0, 0, 0.18, 0.026, u_segs=20, v_segs=8), make_box(0, 0, 0, 0.34, 0.04, 0.03), make_box(0, -0.09, 0, 0.04, 0.18, 0.03)])
    b.add_mesh_node("steering_wheel", [("trim_black", sw_mesh)], translation=(-0.42, 1.38, -0.34))

    # Chassis, Bed Liner, Grille, Fender Flares, Mirrors, Snorkel, Mudflaps
    trim_parts = [
        make_box(0, 0.54, 0.08, 1.72, 0.24, 4.78),
        make_box(0, 0.78, 1.56, 1.72, 0.12, 1.98),
        make_box(0, 0.96, -2.49, 1.08, 0.34, 0.08),  # Grille
        make_box(-1.04, 1.50, -0.68, 0.18, 0.24, 0.12),
        make_box(1.04, 1.50, -0.68, 0.18, 0.24, 0.12),
        make_box(0.98, 1.62, -0.82, 0.11, 1.18, 0.13),  # Snorkel
        make_box(-0.84, 0.34, 2.04, 0.28, 0.30, 0.04),
        make_box(0.84, 0.34, 2.04, 0.28, 0.30, 0.04),
    ]
    for fx, fz in [(-0.96, -1.52), (0.96, -1.52), (-0.96, 1.52), (0.96, 1.52)]:
        trim_parts.append(make_box(fx, 0.88, fz, 0.16, 0.24, 1.02))
    b.add_mesh_node("trim_parts", [("trim_black", merge_meshes(trim_parts))])

    # Chrome Front Bullbar Bumper + Rear Chrome Bumper + Exhaust
    chrome_mesh = merge_meshes(
        [
            make_box(0, 0.64, -2.56, 1.98, 0.24, 0.26),
            make_box(0, 0.94, -2.62, 1.48, 0.07, 0.07),
            make_box(-0.68, 0.78, -2.62, 0.07, 0.34, 0.07),
            make_box(0.68, 0.78, -2.62, 0.07, 0.34, 0.07),
            make_box(0, 0.68, 2.60, 1.96, 0.22, 0.22),
            make_box(0.62, 0.44, 2.52, 0.09, 0.09, 0.36),
        ]
    )
    b.add_mesh_node("chrome_parts", [("chrome", chrome_mesh)])

    # Heritage Yemeni Shas Gold + Red Stripes & Upright Spare Tire + Yellow Bracket
    gold_mesh = merge_meshes(
        [make_box(-0.95, 1.08, 0.22, 0.025, 0.07, 4.18), make_box(0.95, 1.08, 0.22, 0.025, 0.07, 4.18)]
    )
    red_mesh = merge_meshes(
        [make_box(-0.95, 1.01, 0.22, 0.025, 0.05, 4.18), make_box(0.95, 1.01, 0.22, 0.025, 0.05, 4.18)]
    )
    b.add_mesh_node("heritage_stripes", [("gold_stripe", gold_mesh), ("red_stripe", red_mesh)])

    spare_tire = make_torus_x(0, 1.34, 0.96, 0.30, 0.13, u_segs=20, v_segs=10)
    spare_rim = make_cylinder_x(0, 1.34, 0.96, 0.21, 0.16, segs=14)
    bracket = make_box(0, 1.38, 0.82, 0.10, 0.70, 0.10)
    b.add_mesh_node(
        "spare_assembly",
        [("rubber_tire", spare_tire), ("alloy_rim", spare_rim), ("yellow_bracket", bracket)],
    )

    # Named Headlights & Taillights
    b.add_mesh_node("headlight_l", [("headlight", make_box(-0.68, 1.00, -2.50, 0.32, 0.20, 0.07))])
    b.add_mesh_node("headlight_r", [("headlight", make_box(0.68, 1.00, -2.50, 0.32, 0.20, 0.07))])
    b.add_mesh_node("taillight_l", [("taillight", make_box(-0.72, 0.96, 2.59, 0.32, 0.16, 0.06))])
    b.add_mesh_node("taillight_r", [("taillight", make_box(0.72, 0.96, 2.59, 0.32, 0.16, 0.06))])
    b.add_mesh_node(
        "indicators",
        [
            (
                "amber",
                merge_meshes(
                    [
                        make_box(-0.88, 0.96, 2.59, 0.11, 0.16, 0.06),
                        make_box(0.88, 0.96, 2.59, 0.11, 0.16, 0.06),
                        make_box(-0.86, 0.86, -2.48, 0.14, 0.12, 0.07),
                        make_box(0.86, 0.86, -2.48, 0.14, 0.12, 0.07),
                    ]
                ),
            )
        ],
    )

    # Flush Rear Mounting Anchors (zero floating!)
    b.add_empty_node("plate_anchor", (0.0, 0.70, 2.72))
    b.add_empty_node("brand_anchor", (0.0, 1.18, 2.60))

    add_rigged_wheels(
        b,
        [
            ("wheel_fl", -0.95, 0.43, -1.52),
            ("wheel_fr", 0.95, 0.43, -1.52),
            ("wheel_rl", -0.95, 0.43, 1.52),
            ("wheel_rr", 0.95, 0.43, 1.52),
        ],
        tire_r=0.43,
        tire_w=0.28,
    )
    return b


# ---------------------------------------------------------------------------
# 2. Toyota Camry SE — Sculpted Sport Sedan
# ---------------------------------------------------------------------------

def build_camry_se() -> GlbBuilder:
    b = GlbBuilder()
    add_common_materials(b, (0.96, 0.96, 0.97, 1.0))

    # Full aerodynamic lofted sedan body from nose (-2.42) to trunk (+2.38)
    sedan_loft = make_loft_profile(
        [
            (-2.42, 0.82, 0.32, 0.74, 0.68),
            (-2.12, 0.92, 0.28, 0.86, 0.84),
            (-1.12, 0.94, 0.26, 0.88, 0.94),
            (-0.62, 0.94, 0.26, 0.74, 1.42),
            (0.68, 0.94, 0.26, 0.74, 1.41),
            (1.38, 0.93, 0.28, 0.84, 0.98),
            (2.26, 0.89, 0.32, 0.80, 0.94),
            (2.38, 0.82, 0.36, 0.74, 0.84),
        ],
        bevel_top=0.08,
        smooth=False,
    )
    mirrors = merge_meshes(
        [make_box(-0.98, 0.98, -0.78, 0.18, 0.11, 0.16), make_box(0.98, 0.98, -0.78, 0.18, 0.11, 0.16)]
    )
    b.add_mesh_node("body_paint", [("body_paint", merge_meshes([sedan_loft, mirrors]))])

    # Sleek Fastback Glass Greenhouse proud of sedan_loft
    glass_mesh = merge_meshes(
        [
            make_box(0, 1.20, -0.89, 1.44, 0.68, 0.04, rx=0.80),
            make_box(0, 1.21, 1.05, 1.42, 0.72, 0.04, rx=-0.95),
            make_box(-0.91, 1.14, 0.04, 0.05, 0.34, 1.38),
            make_box(0.91, 1.14, 0.04, 0.05, 0.34, 1.38),
        ]
    )
    b.add_mesh_node("cabin_glass", [("glass_tinted", glass_mesh)])

    # Cockpit Steering Wheel
    sw_mesh = merge_meshes([make_torus_z(0, 0, 0, 0.16, 0.022, u_segs=20, v_segs=8), make_box(0, 0, 0, 0.30, 0.035, 0.025), make_box(0, -0.08, 0, 0.035, 0.16, 0.025)])
    b.add_mesh_node("steering_wheel", [("trim_black", sw_mesh)], translation=(-0.38, 0.98, -0.36))

    # Sporty Black Honeycomb Grille + Ducktail Spoiler + Side Skirts + Rear Diffuser
    trim_mesh = merge_meshes(
        [
            make_box(0, 0.48, -2.42, 1.44, 0.28, 0.08),
            make_box(0, 0.98, 2.24, 1.66, 0.06, 0.20),
            make_box(0, 0.34, 2.34, 1.74, 0.16, 0.16),
            make_box(-0.94, 0.28, 0.0, 0.08, 0.12, 2.55),
            make_box(0.94, 0.28, 0.0, 0.08, 0.12, 2.55),
        ]
    )
    b.add_mesh_node("trim_parts", [("trim_black", trim_mesh)])

    # Quad Chrome Exhaust Tips
    chrome_mesh = merge_meshes(
        [
            make_box(-0.62, 0.32, 2.40, 0.09, 0.07, 0.18),
            make_box(-0.48, 0.32, 2.40, 0.09, 0.07, 0.18),
            make_box(0.48, 0.32, 2.40, 0.09, 0.07, 0.18),
            make_box(0.62, 0.32, 2.40, 0.09, 0.07, 0.18),
        ]
    )
    b.add_mesh_node("chrome_parts", [("chrome", chrome_mesh)])

    # Sleek LED Headlights & Wraparound Taillights
    b.add_mesh_node("headlight_l", [("headlight", make_box(-0.66, 0.72, -2.38, 0.42, 0.11, 0.08))])
    b.add_mesh_node("headlight_r", [("headlight", make_box(0.66, 0.72, -2.38, 0.42, 0.11, 0.08))])
    b.add_mesh_node("taillight_l", [("taillight", make_box(-0.64, 0.78, 2.38, 0.48, 0.12, 0.06))])
    b.add_mesh_node("taillight_r", [("taillight", make_box(0.64, 0.78, 2.38, 0.48, 0.12, 0.06))])

    b.add_empty_node("plate_anchor", (0.0, 0.56, 2.40))
    b.add_empty_node("brand_anchor", (0.0, 0.78, 2.40))

    add_rigged_wheels(
        b,
        [
            ("wheel_fl", -0.92, 0.36, -1.46),
            ("wheel_fr", 0.92, 0.36, -1.46),
            ("wheel_rl", -0.92, 0.36, 1.46),
            ("wheel_rr", 0.92, 0.36, 1.46),
        ],
        tire_r=0.36,
        tire_w=0.24,
    )
    return b




# ---------------------------------------------------------------------------
# 2B. Toyota Camry 2005 XV30 Executive — Photo-Projected Real-Texture Edition (٤ | ٢٦٥٥٤)
# ---------------------------------------------------------------------------

def make_uv_quad(
    p0: Tuple[float, float, float],
    p1: Tuple[float, float, float],
    p2: Tuple[float, float, float],
    p3: Tuple[float, float, float],
    u0: float, v0: float, u1: float, v1: float,
    flip_u: bool = False,
) -> Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Build a UV-mapped quad (p0=BL, p1=BR, p2=TR, p3=TL) with outward normal."""
    verts = np.array([p0, p1, p2, p3], dtype=np.float32)
    n = np.cross(verts[1] - verts[0], verts[2] - verts[0])
    nl = np.linalg.norm(n)
    n = n / nl if nl > 1e-8 else np.array([0, 1, 0], dtype=np.float32)
    norms = np.repeat(n[None, :], 4, axis=0).astype(np.float32)
    ua, ub = (u1, u0) if flip_u else (u0, u1)
    # glTF UV origin is TOP-LEFT (v=0 top, v=1 bottom)
    uvs = np.array([[ua, v1], [ub, v1], [ub, v0], [ua, v0]], dtype=np.float32)
    idx = np.array([0, 1, 2, 0, 2, 3], dtype=np.uint32)
    return verts, norms, uvs, idx

def make_uv_disc_x(
    x_offset: float,
    radius: float,
    u_min: float, v_min: float, u_max: float, v_max: float,
    normal_sign: float = 1.0,
    segs: int = 24,
) -> Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Build a UV-mapped circular disc facing +/-X for real-photo 7-spoke alloy wheel faces."""
    uc, vc = 0.5 * (u_min + u_max), 0.5 * (v_min + v_max)
    ur, vr = 0.46 * (u_max - u_min), 0.46 * (v_max - v_min)
    verts = [[x_offset, 0.0, 0.0]]
    uvs = [[uc, vc]]
    for i in range(segs):
        ang = 2.0 * math.pi * i / segs
        cy = math.sin(ang) * radius
        cz = math.cos(ang) * radius
        verts.append([x_offset, cy, cz])
        # Map circle cleanly into tile (v increases downward in glTF)
        uvs.append([uc + math.cos(ang) * ur * normal_sign, vc - math.sin(ang) * vr])
    tris = []
    for i in range(segs):
        nxt = 1 + ((i + 1) % segs)
        if normal_sign > 0:
            tris.extend([0, nxt, 1 + i])
        else:
            tris.extend([0, 1 + i, nxt])
    v_arr = np.array(verts, dtype=np.float32)
    n_arr = np.repeat(np.array([[normal_sign, 0.0, 0.0]], dtype=np.float32), len(verts), axis=0)
    return v_arr, n_arr, np.array(uvs, dtype=np.float32), np.array(tris, dtype=np.uint32)

def merge_uv_meshes(parts: List[Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]]) -> Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    vs, ns, uvs, idxs = [], [], [], []
    off = 0
    for v, n, uv, i in parts:
        vs.append(v); ns.append(n); uvs.append(uv); idxs.append(i + off)
        off += len(v)
    return np.concatenate(vs), np.concatenate(ns), np.concatenate(uvs), np.concatenate(idxs)

def build_camry_2005() -> GlbBuilder:
    b = GlbBuilder()
    # Authentic Ice Silver Metallic (#b8c6cf) matching the real photos seamlessly
    add_common_materials(b, (0.72, 0.78, 0.81, 1.0))

    atlas_path = Path(__file__).resolve().parent / "vehicles" / "camry_2005_atlas.jpg"
    has_atlas = atlas_path.exists()
    if has_atlas:
        b.add_textured_material("camry_photo_atlas", atlas_path.read_bytes(), metallic=0.18, roughness=0.26, clearcoat=0.88)

    # Smooth multi-station sculpted 2005 Toyota Camry XV30 silhouette
    sedan_loft = make_loft_profile(
        [
            (-2.40, 0.78, 0.30, 0.72, 0.64),
            (-2.14, 0.89, 0.27, 0.85, 0.82),
            (-1.60, 0.91, 0.26, 0.87, 0.89),
            (-1.12, 0.92, 0.26, 0.88, 0.95),
            (-0.56, 0.92, 0.26, 0.74, 1.46),
            (0.08,  0.92, 0.26, 0.74, 1.48),
            (0.70,  0.92, 0.26, 0.74, 1.45),
            (1.36,  0.91, 0.28, 0.85, 1.00),
            (1.96,  0.90, 0.30, 0.84, 0.98),
            (2.26,  0.88, 0.31, 0.82, 0.95),
            (2.38,  0.80, 0.34, 0.75, 0.82),
        ],
        bevel_top=0.09,
        smooth=False,
    )

    body_extras = [
        # Side mirrors
        make_box(-0.98, 0.99, -0.74, 0.17, 0.11, 0.15),
        make_box(0.98, 0.99, -0.74, 0.17, 0.11, 0.15),
        # Factory raised curved XV30 rear trunk wing spoiler + dual pedestals
        make_box(0.0, 1.09, 2.18, 1.48, 0.045, 0.17),
        make_box(-0.62, 1.02, 2.18, 0.09, 0.11, 0.14),
        make_box(0.62, 1.02, 2.18, 0.09, 0.11, 0.14),
    ]
    b.add_mesh_node("body_paint", [("body_paint", merge_meshes([sedan_loft] + body_extras))])

    # Photo-Projected Real-Texture Panels (Front Fascia, Rear Fascia, Left/Right Doors & Tinted Windows + Chrome B-Pillar, Real Windshields!)
    if has_atlas:
        uv_parts = [
            # 1. Real Front Fascia (100% proud of front nose cap z=-2.40): real headlights, grille, emblem, plate ٤|٢٦٥٥٤, tow hook
            make_uv_quad(
                (0.79, 0.30, -2.418), (-0.79, 0.30, -2.418),
                (-0.76, 0.72, -2.418), (0.76, 0.72, -2.418),
                0.004, 0.004, 0.496, 0.328,
            ),
            # 2. Real Rear Fascia (100% proud of rear bumper/trunk z=+2.38): real 3-tier taillights, CAMRY/EXECUTIVE, emblem, plate ٤|٢٦٥٥٤
            make_uv_quad(
                (-0.82, 0.33, 2.420), (0.82, 0.33, 2.420),
                (0.79, 0.91, 2.420), (-0.79, 0.91, 2.420),
                0.504, 0.004, 0.996, 0.328,
            ),
            # 3. Real Right Side Doors (+X, proud of hwm=0.9425): real chrome door handles & body rub strip
            make_uv_quad(
                (0.962, 0.34, 1.12), (0.962, 0.34, -0.94),
                (0.960, 0.94, -0.94), (0.960, 0.94, 1.12),
                0.004, 0.336, 0.496, 0.660,
            ),
            # 4. Real Left Side Doors (-X, proud of hwm=0.9425): mirrored cleanly
            make_uv_quad(
                (-0.962, 0.34, -0.94), (-0.962, 0.34, 1.12),
                (-0.960, 0.94, 1.12), (-0.960, 0.94, -0.94),
                0.004, 0.336, 0.496, 0.660, flip_u=True,
            ),
            # 5. Real Right Side Windows + Chrome B-Pillar (+X, flush & proud of sloped cabin)
            make_uv_quad(
                (0.958, 0.97, 0.88), (0.958, 0.97, -0.78),
                (0.818, 1.43, -0.52), (0.818, 1.43, 0.64),
                0.504, 0.336, 0.996, 0.660,
            ),
            # 6. Real Left Side Windows + Chrome B-Pillar (-X, flush & proud of sloped cabin)
            make_uv_quad(
                (-0.958, 0.97, -0.78), (-0.958, 0.97, 0.88),
                (-0.818, 1.43, 0.64), (-0.818, 1.43, -0.52),
                0.504, 0.336, 0.996, 0.660, flip_u=True,
            ),
            # 7. Real Front Windshield (proud of loft slope): real "06" + "ما شاء الله" stickers!
            make_uv_quad(
                (0.76, 0.97, -1.14), (-0.76, 0.97, -1.14),
                (-0.69, 1.45, -0.59), (0.69, 1.45, -0.59),
                0.336, 0.668, 0.662, 0.996,
            ),
            # 8. Real Rear Windshield (proud of loft slope): real "ما شاء الله تبارك" sticker!
            make_uv_quad(
                (-0.75, 1.01, 1.38), (0.75, 1.01, 1.38),
                (0.68, 1.45, 0.73), (-0.68, 1.45, 0.73),
                0.670, 0.668, 0.996, 0.996,
            ),
        ]
        pv, pn, puv, pidx = merge_uv_meshes(uv_parts)
        b.add_uv_mesh_node("camry_photo_skin", "camry_photo_atlas", pv, pn, puv, pidx)

    # Cockpit Steering Wheel (driver-facing torus + 3-spoke hub)
    sw_mesh = merge_meshes(
        [
            make_torus_z(0, 0, 0, 0.16, 0.022, u_segs=20, v_segs=8),
            make_box(0, 0, 0, 0.30, 0.035, 0.025),
            make_box(0, -0.08, 0, 0.035, 0.16, 0.025),
        ]
    )
    b.add_mesh_node("steering_wheel", [("trim_black", sw_mesh)], translation=(-0.38, 0.99, -0.36))

    # Signature 3D details: angled rear-right whip antenna, single right exhaust tip, subtle glowing headlight/taillight accents
    b.add_mesh_node("trim_parts", [("trim_black", make_box(0.79, 1.24, 1.96, 0.014, 0.62, 0.014, rx=0.42))])
    b.add_mesh_node("chrome_parts", [("chrome", make_box(0.54, 0.31, 2.40, 0.10, 0.075, 0.16))])

    # Subtle emissive light strips flush at lenses so braking & night headlights glow realistically
    b.add_mesh_node("headlight_l", [("headlight", make_box(-0.58, 0.63, -2.421, 0.09, 0.035, 0.008))])
    b.add_mesh_node("headlight_r", [("headlight", make_box(0.58, 0.63, -2.421, 0.09, 0.035, 0.008))])
    b.add_mesh_node("taillight_l", [("taillight", make_box(-0.70, 0.75, 2.423, 0.14, 0.04, 0.008))])
    b.add_mesh_node("taillight_r", [("taillight", make_box(0.70, 0.75, 2.423, 0.14, 0.04, 0.008))])

    # 4 Independently Rigged Wheels with smooth 3D torus rubber tires + REAL PHOTO 7-Spoke Toyota Alloy Rim faces!
    tire_r, tire_w = 0.35, 0.23
    minor_r = tire_w * 0.48
    major_r = tire_r - minor_r * 0.85
    tire_mesh = make_torus_x(0, 0, 0, major_r, minor_r, u_segs=24, v_segs=12)
    rim_barrel = make_cylinder_x(0, 0, 0, tire_r * 0.64, tire_w * 0.78, segs=20)
    wheel_coords = [
        ("wheel_fl", -0.90, 0.35, -1.44, -1.0),
        ("wheel_fr",  0.90, 0.35, -1.44,  1.0),
        ("wheel_rl", -0.90, 0.35,  1.44, -1.0),
        ("wheel_rr",  0.90, 0.35,  1.44,  1.0),
    ]
    for wname, wx, wy, wz, side_sign in wheel_coords:
        w_node = b.add_mesh_node(
            wname,
            [("rubber_tire", tire_mesh), ("alloy_rim", rim_barrel)],
            translation=(wx, wy, wz),
        )
        if has_atlas:
            dv, dn, duv, didx = make_uv_disc_x(
                side_sign * (tire_w * 0.44),
                tire_r * 0.88,
                0.004, 0.668, 0.328, 0.996,
                normal_sign=side_sign,
                segs=24,
            )
            b.add_uv_mesh_node(f"{wname}_rim_photo", "camry_photo_atlas", dv, dn, duv, didx, parent_idx=w_node)

    return b


# ---------------------------------------------------------------------------
# 3. Yemeni HiAce Minibus (باص هايس / دباب صنعاء) — AI Traffic
# ---------------------------------------------------------------------------

def build_hiace_bus() -> GlbBuilder:
    b = GlbBuilder()
    add_common_materials(b, (0.95, 0.95, 0.94, 1.0))

    van_loft = make_loft_profile(
        [
            (-2.45, 0.86, 0.42, 0.80, 1.24),
            (-2.05, 0.92, 0.40, 0.82, 2.18),
            (2.25, 0.92, 0.40, 0.84, 2.20),
            (2.42, 0.88, 0.42, 0.82, 2.08),
        ],
        bevel_top=0.06,
    )
    b.add_mesh_node("body_paint", [("body_paint", van_loft)])

    glass_mesh = merge_meshes(
        [
            make_box(0, 1.68, -2.28, 1.54, 0.62, 0.04, rx=0.40),
            make_box(-0.93, 1.58, 0.18, 0.05, 0.52, 3.55),
            make_box(0.93, 1.58, 0.18, 0.05, 0.52, 3.55),
            make_box(0, 1.62, 2.38, 1.44, 0.52, 0.05),
        ]
    )
    b.add_mesh_node("cabin_glass", [("glass_tinted", glass_mesh)])

    # Yemeni Bus Red/Gold Stripe + Roof Rack + Bumpers
    stripe_mesh = merge_meshes(
        [make_box(-0.93, 1.14, 0.0, 0.03, 0.16, 4.45), make_box(0.93, 1.14, 0.0, 0.03, 0.16, 4.45)]
    )
    b.add_mesh_node("bus_stripe", [("red_stripe", stripe_mesh)])

    trim_mesh = merge_meshes(
        [
            make_box(0, 0.54, -2.48, 1.84, 0.24, 0.18),
            make_box(0, 0.54, 2.46, 1.84, 0.24, 0.18),
            make_box(0, 2.26, 0.2, 1.48, 0.08, 3.2),
        ]
    )
    b.add_mesh_node("trim_parts", [("trim_black", trim_mesh)])

    b.add_mesh_node("headlight_l", [("headlight", make_box(-0.64, 0.92, -2.46, 0.34, 0.18, 0.07))])
    b.add_mesh_node("headlight_r", [("headlight", make_box(0.64, 0.92, -2.46, 0.34, 0.18, 0.07))])
    b.add_mesh_node("taillight_l", [("taillight", make_box(-0.76, 0.98, 2.44, 0.16, 0.42, 0.07))])
    b.add_mesh_node("taillight_r", [("taillight", make_box(0.76, 0.98, 2.44, 0.16, 0.42, 0.07))])

    add_rigged_wheels(
        b,
        [
            ("wheel_fl", -0.92, 0.39, -1.48),
            ("wheel_fr", 0.92, 0.39, -1.48),
            ("wheel_rl", -0.92, 0.39, 1.48),
            ("wheel_rr", 0.92, 0.39, 1.48),
        ],
        tire_r=0.39,
        tire_w=0.24,
    )
    return b


# ---------------------------------------------------------------------------
# 4. Sana'a Yellow Taxi (تاكسي صنعاء الأصفر) — AI Traffic
# ---------------------------------------------------------------------------

def build_sanaa_taxi() -> GlbBuilder:
    b = GlbBuilder()
    add_common_materials(b, (0.95, 0.76, 0.10, 1.0))

    taxi_loft = make_loft_profile(
        [
            (-2.22, 0.80, 0.34, 0.74, 0.70),
            (-1.95, 0.88, 0.32, 0.82, 0.86),
            (-1.02, 0.90, 0.30, 0.84, 0.94),
            (-0.56, 0.90, 0.30, 0.72, 1.44),
            (0.62, 0.90, 0.30, 0.72, 1.42),
            (1.26, 0.88, 0.32, 0.80, 0.96),
            (2.16, 0.84, 0.34, 0.76, 0.88),
        ],
        bevel_top=0.06,
    )
    b.add_mesh_node("body_paint", [("body_paint", taxi_loft)])

    glass_mesh = merge_meshes(
        [
            make_box(0, 1.19, -0.84, 1.38, 0.52, 0.05, rx=-0.76),
            make_box(0, 1.19, 0.96, 1.36, 0.54, 0.05, rx=0.78),
            make_box(-0.88, 1.15, 0.04, 0.05, 0.34, 1.24),
            make_box(0.88, 1.15, 0.04, 0.05, 0.34, 1.24),
        ]
    )
    b.add_mesh_node("cabin_glass", [("glass_tinted", glass_mesh)])

    # Iconic Illuminated Rooftop TAXI Sign
    b.add_mesh_node("taxi_sign", [("headlight", make_box(0, 1.54, 0.04, 0.56, 0.16, 0.22))])
    b.add_mesh_node(
        "trim_parts",
        [
            (
                "trim_black",
                merge_meshes(
                    [make_box(0, 0.46, -2.23, 1.34, 0.22, 0.08), make_box(0, 0.42, 2.18, 1.64, 0.16, 0.12)]
                ),
            )
        ],
    )
    b.add_mesh_node("headlight_l", [("headlight", make_box(-0.60, 0.72, -2.20, 0.34, 0.14, 0.07))])
    b.add_mesh_node("headlight_r", [("headlight", make_box(0.60, 0.72, -2.20, 0.34, 0.14, 0.07))])
    b.add_mesh_node("taillight_l", [("taillight", make_box(-0.60, 0.76, 2.17, 0.38, 0.14, 0.06))])
    b.add_mesh_node("taillight_r", [("taillight", make_box(0.60, 0.76, 2.17, 0.38, 0.14, 0.06))])

    add_rigged_wheels(
        b,
        [
            ("wheel_fl", -0.88, 0.35, -1.36),
            ("wheel_fr", 0.88, 0.35, -1.36),
            ("wheel_rl", -0.88, 0.35, 1.36),
            ("wheel_rr", 0.88, 0.35, 1.36),
        ],
        tire_r=0.35,
        tire_w=0.22,
    )
    return b


def main() -> None:
    SHARED_VEHICLES.mkdir(parents=True, exist_ok=True)
    WEB_VEHICLES.mkdir(parents=True, exist_ok=True)

    builders = {
        "shas_2026": build_shas_2026,
        "camry_2005": build_camry_2005,
        "camry_se": build_camry_se,
        "hiace_bus": build_hiace_bus,
        "sanaa_taxi": build_sanaa_taxi,
    }

    report = {}
    for vid, fn in builders.items():
        builder = fn()
        shared_path = SHARED_VEHICLES / f"{vid}.glb"
        web_path = WEB_VEHICLES / f"{vid}.glb"
        size_b = builder.export_glb(shared_path)
        shutil.copy2(shared_path, web_path)

        # Validate Khronos glTF 2.0 header
        raw = shared_path.read_bytes()
        magic, ver, length = struct.unpack("<4sII", raw[:12])
        assert magic == b"glTF" and ver == 2 and length == len(raw), f"Invalid GLB: {vid}"

        node_names = [n["name"] for n in builder.nodes]
        for req in ("body_paint", "wheel_fl", "wheel_fr", "wheel_rl", "wheel_rr"):
            assert req in node_names, f"{vid} missing required rigged node: {req}"

        report[vid] = {
            "glb_path": f"vehicles/{vid}.glb",
            "web_path": f"./assets/vehicles/{vid}.glb",
            "bytes": size_b,
            "triangles": builder.total_tris,
            "nodes": node_names,
            "extensions": sorted(builder.extensions_used),
        }
        print(f"[GLB OK] {vid}.glb | {size_b/1024:.1f} KB | {builder.total_tris} tris | nodes={len(node_names)}")

    # Sync asset_manifest.json (Single Source of Truth for Web & Dormant Godot 4)
    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8")) if MANIFEST_PATH.exists() else {}
    manifest["phase2_glb_vehicles"] = report
    MANIFEST_PATH.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[MANIFEST UPDATED] {MANIFEST_PATH}")


if __name__ == "__main__":
    main()
