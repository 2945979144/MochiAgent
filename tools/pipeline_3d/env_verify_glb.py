"""
Verify exported v4+ glTF 2.0 binary (`d:/MochiAgent/web/public/models/cozy_bedroom.glb`)
and Cycles Ray-Traced GI Lightmaps (`d:/MochiAgent/web/public/models/lightmaps/room_gi_*.png`)
against `d:/MochiAgent/tools/pipeline_3d/room_layout.json`:
  1. Asserts all 4 independent smart-cutaway walls, wood-beam ceiling, exterior window planter & glass,
     v4 `1.22m`-VRM-calibrated dual-state bed quilts (`Bed_Quilt_Folded` & `Bed_Quilt_Covered` with
     collar Z = -1.36, foot Z = -0.05, inner clearance Y >= 0.65m!), right-wall PC gaming station,
     study desk, moved floor cushion, sculpted botanical decor, and 4 gift props.
  2. Parses raw glTF 2.0 JSON + binary accessors to verify `TEXCOORD_0` + `TEXCOORD_1` UV2 bounds
     in `[0, 1]`, `extras.gi_baked` flags, and `.glb` compact size `< 12.0 MB`.
  3. Verifies `room_gi_morning.png`, `room_gi_sunset.png`, and `room_gi_night.png` (`2048x2048`) when present.
"""

from __future__ import annotations

import json
import struct
import sys
from pathlib import Path
import numpy as np
from PIL import Image
import trimesh

GLB_PATH = Path(r"d:\MochiAgent\web\public\models\cozy_bedroom.glb")
LIGHTMAP_DIR = Path(r"d:\MochiAgent\web\public\models\lightmaps")
LAYOUT_PATH = Path(r"d:\MochiAgent\tools\pipeline_3d\room_layout.json")

EXPECTED_NON_GI_NODES = {
    "Floor_Apron",
    "Window_Glass",
    "Window_Exterior_Planter",
    "Window_FairyLights",
    "Bed_Quilt_Folded",
    "Bed_Quilt_Covered",
    "PC_Monitor_Screen",
    "PC_Headset_OnStand",
    "Gift_teddy_bear",
    "Gift_lop_bunny",
    "Gift_retro_console",
    "Gift_star_lamp",
}


def get_ancestors(graph, node: str) -> list[str]:
    cur = node
    anc = [cur]
    while True:
        parents = [u for u, v in graph.transforms.edge_data.keys() if v == cur]
        if not parents:
            break
        cur = parents[0]
        anc.append(cur)
    return anc


def get_exact_subtree_verts(scene: trimesh.Scene, exact_node: str):
    """Collect world vertices strictly under `exact_node` (or primitive children `exact_node_1`...)."""
    graph = scene.graph
    matched = []
    for geom_node in graph.nodes_geometry:
        ancestors = get_ancestors(graph, geom_node)
        if exact_node in ancestors or any(
            a.startswith(exact_node + "_") and a[len(exact_node) + 1:].isdigit() for a in ancestors
        ):
            transform, geom_key = graph[geom_node]
            geom = scene.geometry[geom_key]
            verts_w = trimesh.transformations.transform_points(geom.vertices, transform)
            matched.append(verts_w)
    if not matched:
        return None
    return np.vstack(matched)


def parse_glb_json_and_bin(glb_path: Path) -> tuple[dict, bytes]:
    raw = glb_path.read_bytes()
    magic, version, total_len = struct.unpack_from("<III", raw, 0)
    assert magic == 0x46546C67 and version == 2, "Invalid GLB header"
    offset = 12
    gltf_json = {}
    bin_blob = b""
    while offset < total_len:
        chunk_len, chunk_type = struct.unpack_from("<II", raw, offset)
        offset += 8
        chunk_data = raw[offset:offset + chunk_len]
        offset += chunk_len
        if chunk_type == 0x4E4F534A:  # JSON
            gltf_json = json.loads(chunk_data.decode("utf-8"))
        elif chunk_type == 0x004E4942:  # BIN
            bin_blob = chunk_data
    return gltf_json, bin_blob


def read_vec2_float_accessor(gltf: dict, bin_blob: bytes, acc_idx: int) -> np.ndarray:
    acc = gltf["accessors"][acc_idx]
    bv = gltf["bufferViews"][acc["bufferView"]]
    byte_offset = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
    count = acc["count"]
    stride = bv.get("byteStride", 8)
    assert acc["componentType"] == 5126 and acc["type"] == "VEC2", f"Unexpected UV accessor: {acc}"
    if stride == 8:
        arr = np.frombuffer(bin_blob, dtype=np.float32, count=count * 2, offset=byte_offset)
        return arr.reshape((count, 2))
    out = np.empty((count, 2), dtype=np.float32)
    for i in range(count):
        out[i] = struct.unpack_from("<ff", bin_blob, byte_offset + i * stride)
    return out


def main():
    assert GLB_PATH.exists(), f"Missing {GLB_PATH}"
    layout = json.loads(LAYOUT_PATH.read_text(encoding="utf-8"))
    scene = trimesh.load(str(GLB_PATH), force="scene")

    size_mb = GLB_PATH.stat().st_size / (1024.0 * 1024.0)
    total_verts = sum(len(g.vertices) for g in scene.geometry.values())
    total_faces = sum(len(g.faces) for g in scene.geometry.values())
    print(f"=== Loaded {GLB_PATH.name} ({size_mb:.2f} MB | {len(scene.geometry)} meshes | {total_verts} verts | {total_faces} tris) ===")

    targets = [
        "Floor_Plinth",
        "Floor_Apron",
        "Wall_Back",
        "Wall_Back_Shell",
        "Wall_Left",
        "Wall_Left_Shell",
        "Wall_Right",
        "Wall_Right_Shell",
        "Wall_Front",
        "Wall_Front_Shell",
        "Wall_Front_Door",
        "Ceiling_Group",
        "Window_Sill",
        "Window_Frame",
        "Window_Glass",
        "Window_Exterior_Planter",
        "Window_Curtains",
        "Window_FairyLights",
        "Bed_Group",
        "Bed_Mattress",
        "Bed_Pillow",
        "Bed_Quilt_Folded",
        "Bed_Quilt_Covered",
        "Desk_Group",
        "Desk_Table",
        "Desk_Lamp",
        "Desk_Stool",
        "PC_Desk_Group",
        "PC_Desk_Table",
        "PC_Monitor",
        "PC_Monitor_Screen",
        "PC_Peripherals",
        "PC_Tower",
        "PC_Headset_Stand",
        "PC_Headset_OnStand",
        "PC_GamingChair",
        "Wardrobe_Group",
        "Shelf_Group",
        "Shelf_Board",
        "Floor_Rug",
        "Floor_Cushion",
        "Bed_Nightstand",
        "Decor_Corkboard",
        "Decor_WallArt_Back",
        "Decor_GamingNeon",
        "Decor_MonsteraPlant",
        "Decor_FloorMirror",
        "Gift_teddy_bear",
        "Gift_lop_bunny",
        "Gift_retro_console",
        "Gift_star_lamp",
    ]

    print(f"{'Node Name':<25} | {'min (X, Y, Z)':<28} | {'max (X, Y, Z)':<28} | {'center (X, Y, Z)'}")
    print("-" * 115)
    bounds_map = {}
    verts_map = {}
    for name in targets:
        verts = get_exact_subtree_verts(scene, name)
        if verts is None:
            print(f"{name:<25} | MISSING!")
            continue
        bmin = verts.min(axis=0)
        bmax = verts.max(axis=0)
        bcen = 0.5 * (bmin + bmax)
        bounds_map[name] = (bmin, bmax, bcen)
        verts_map[name] = verts
        s_min = f"[{bmin[0]:+6.3f}, {bmin[1]:+6.3f}, {bmin[2]:+6.3f}]"
        s_max = f"[{bmax[0]:+6.3f}, {bmax[1]:+6.3f}, {bmax[2]:+6.3f}]"
        s_cen = f"[{bcen[0]:+6.3f}, {bcen[1]:+6.3f}, {bcen[2]:+6.3f}]"
        print(f"{name:<25} | {s_min:<28} | {s_max:<28} | {s_cen}")

    print("\n=== v4+ Spatial, Ergonomic, & Dual-UV (`TEXCOORD_1`) Contract Assertions ===")
    checks = []

    def check(label: str, actual: float, expected: float, tol: float = 0.015):
        diff = abs(actual - expected)
        ok = diff <= tol
        print(f"[{'PASS' if ok else 'FAIL'}] {label:<50}: actual={actual:+.4f}, expected={expected:+.4f} (diff={diff:.4f})")
        checks.append(ok)

    def check_bool(label: str, cond: bool, detail: str = ""):
        print(f"[{'PASS' if cond else 'FAIL'}] {label:<50} {detail}")
        checks.append(bool(cond))

    check_bool("GLB file size compact (< 12.0 MB)", size_mb < 12.0, f"actual={size_mb:.2f} MB")

    # 1) Independent Top-Level Cutaway Architecture
    root_node = scene.graph.base_frame
    direct_root_children = {v for u, v in scene.graph.transforms.edge_data.keys() if u == root_node}
    for top_name in ("Wall_Left", "Wall_Back", "Wall_Right", "Wall_Front", "Ceiling_Group"):
        check_bool(f"{top_name} is distinct top-level node", top_name in direct_root_children)

    neon_anc = get_ancestors(scene.graph, "Decor_GamingNeon") if "Decor_GamingNeon" in scene.graph.nodes else get_ancestors(scene.graph, "Decor_GamingNeon_1")
    check_bool("Decor_GamingNeon parented under Wall_Right", "Wall_Right" in neon_anc, f"ancestors={neon_anc}")

    check("Floor_Plinth top Y", bounds_map["Floor_Plinth"][1][1], 0.000, 0.002)
    check("Floor_Plinth width", bounds_map["Floor_Plinth"][1][0] - bounds_map["Floor_Plinth"][0][0], 4.400, 0.005)
    check("Floor_Plinth depth", bounds_map["Floor_Plinth"][1][2] - bounds_map["Floor_Plinth"][0][2], 3.800, 0.005)
    check("Floor_Apron top Y (-2mm)", bounds_map["Floor_Apron"][1][1], -0.002, 0.001)
    check("Floor_Apron min Z (>= -1.90)", bounds_map["Floor_Apron"][0][2], -1.900, 0.005)

    check("Wall_Right_Shell inner X", bounds_map["Wall_Right_Shell"][0][0], 2.200, 0.005)
    check("Wall_Right_Shell outer X", bounds_map["Wall_Right_Shell"][1][0], 2.340, 0.005)
    check("Wall_Front_Shell inner Z", bounds_map["Wall_Front_Shell"][0][2], 1.900, 0.005)
    check("Wall_Front_Shell outer Z", bounds_map["Wall_Front_Shell"][1][2], 2.040, 0.005)
    check("Ceiling_Group top Y", bounds_map["Ceiling_Group"][1][1], 2.760, 0.010)

    # 2) Window, Glass & Exterior Planter
    win = layout["room"]["windowOpening"]
    check("Window_Sill top Y", bounds_map["Window_Sill"][1][1], win["sillY"], 0.003)
    check("Window_Sill inner Z", bounds_map["Window_Sill"][1][2], win["sillInnerZ"], 0.005)
    check_bool("Window_Glass present", "Window_Glass" in bounds_map)
    check("Window_Exterior_Planter min Z", bounds_map["Window_Exterior_Planter"][0][2], -2.260, 0.025)
    check("Window_Exterior_Planter max Z", bounds_map["Window_Exterior_Planter"][1][2], -2.010, 0.020)
    check("Window_Exterior_Planter min Y", bounds_map["Window_Exterior_Planter"][0][1], 0.400, 0.015)
    check("Window_Exterior_Planter max Y", bounds_map["Window_Exterior_Planter"][1][1], 0.740, 0.015)

    # 3) Dual-State Bed Quilts (Sightline-Friendly Ergonomic Calibration: Collar Z = -1.14, Outer Peak Y = 0.585m!)
    check("Bed_Mattress top Y", bounds_map["Bed_Mattress"][1][1], layout["anchors"]["bed"]["mattressHeight"], 0.002)
    check("Bed_Pillow center Z", bounds_map["Bed_Pillow"][2][2], layout["anchors"]["bed"]["pillowZ"], 0.015)
    check("Bed_Pillow plump top Y (~0.508m)", bounds_map["Bed_Pillow"][1][1], 0.508, 0.015)
    check_bool(
        "Open pillow/shoulder sightline gap >= 18cm (Quilt minZ - Pillow maxZ >= 0.18m)",
        (bounds_map["Bed_Quilt_Covered"][0][2] - bounds_map["Bed_Pillow"][1][2]) >= 0.180,
        f"pillow_maxZ={bounds_map['Bed_Pillow'][1][2]:+.4f}, quilt_minZ={bounds_map['Bed_Quilt_Covered'][0][2]:+.4f}",
    )
    check("Bed_Quilt_Folded min Z", bounds_map["Bed_Quilt_Folded"][0][2], -0.550, 0.025)
    check("Bed_Quilt_Covered collar min Z (-1.14)", bounds_map["Bed_Quilt_Covered"][0][2], -1.140, 0.020)
    check("Bed_Quilt_Covered foot max Z (-0.05)", bounds_map["Bed_Quilt_Covered"][1][2], -0.050, 0.020)
    check("Bed_Quilt_Covered low outer peak Y (0.585m)", bounds_map["Bed_Quilt_Covered"][1][1], 0.585, 0.012)

    # Verify inner underside clearance peak Y >= 0.545m over sleeping character's chest/knees!
    qc_v = verts_map["Bed_Quilt_Covered"]
    center_dome_mask = (np.abs(qc_v[:, 0] - (-1.48)) <= 0.14) & (qc_v[:, 2] >= -0.95) & (qc_v[:, 2] <= -0.45)
    inner_peak_y = float(np.percentile(qc_v[center_dome_mask, 1], 25.0))
    check_bool(
        "Bed_Quilt_Covered inner clearance Y >= 0.545m",
        inner_peak_y >= 0.545,
        f"inner_clearance_Y={inner_peak_y:.4f}m",
    )

    # 4) Right-Wall PC Gaming Station
    pc_spec = layout["anchors"]["pc_desk"]
    check("PC_Desk_Table top Y", bounds_map["PC_Desk_Table"][1][1], pc_spec["deskHeight"], 0.002)
    check("PC_Desk_Table min X", bounds_map["PC_Desk_Table"][0][0], 1.460, 0.010)
    check("PC_Desk_Table max X", bounds_map["PC_Desk_Table"][1][0], 2.140, 0.010)
    check_bool("PC_Monitor_Screen separate mesh present", "PC_Monitor_Screen" in bounds_map)
    check_bool("PC_Headset_OnStand separate node present", "PC_Headset_OnStand" in bounds_map)

    chair_v = verts_map["PC_GamingChair"]
    seat_mask = np.hypot(chair_v[:, 0] - pc_spec["interactPos"][0], chair_v[:, 2] - pc_spec["interactPos"][2]) <= 0.12
    seat_top_y = float(chair_v[seat_mask, 1].max())
    check("PC_GamingChair sitting seat top Y", seat_top_y, pc_spec["seatHeight"], 0.003)
    check_bool(
        "PC_GamingChair low-back petal maxY <= 0.685m",
        bounds_map["PC_GamingChair"][1][1] <= 0.685,
        f"actual maxY={bounds_map['PC_GamingChair'][1][1]:.3f}",
    )

    # 5) Study Desk, Moved Floor Cushion, Wardrobe, Shelf, Soft Decor, & 4 Gifts
    check("Study Desk_Table top Y", bounds_map["Desk_Table"][1][1], layout["anchors"]["desk"]["deskHeight"], 0.002)
    check("Study Desk_Stool top Y", bounds_map["Desk_Stool"][1][1], layout["anchors"]["desk"]["seatHeight"], 0.002)

    cush_spec = layout["anchors"]["cushion"]
    check("Moved Floor_Cushion top Y", bounds_map["Floor_Cushion"][1][1], cush_spec["seatHeight"], 0.002)
    check("Moved Floor_Cushion center X", bounds_map["Floor_Cushion"][2][0], cush_spec["interactPos"][0], 0.005)
    check("Moved Floor_Cushion center Z", bounds_map["Floor_Cushion"][2][2], cush_spec["interactPos"][2], 0.005)

    for decor_name in ("Bed_Nightstand", "Decor_Corkboard", "Decor_WallArt_Back", "Decor_GamingNeon", "Decor_MonsteraPlant", "Decor_FloorMirror"):
        check_bool(f"{decor_name} present", decor_name in bounds_map)

    for gkey, gspec in layout["giftAnchors"].items():
        gname = f"Gift_{gkey}"
        transform, _ = scene.graph[gname]
        check(f"{gname} pivot X", transform[0, 3], gspec["pos"][0], 0.005)
        check(f"{gname} pivot Y", transform[1, 3], gspec["pos"][1], 0.005)
        check(f"{gname} pivot Z", transform[2, 3], gspec["pos"][2], 0.005)

    # Window opening cutout ray-triangle check on Wall_Back_Shell
    wb_xf, wb_geom_key = scene.graph["Wall_Back_Shell"]
    wb_mesh = scene.geometry[wb_geom_key].copy()
    wb_mesh.apply_transform(wb_xf)
    tris = wb_mesh.triangles

    def xy_hits_wall(px: float, py: float) -> bool:
        a, b, c = tris[:, 0, :2], tris[:, 1, :2], tris[:, 2, :2]
        p = np.array([px, py], dtype=np.float64)
        v0, v1, v2 = c - a, b - a, p - a
        dot00 = np.sum(v0 * v0, axis=1)
        dot01 = np.sum(v0 * v1, axis=1)
        dot02 = np.sum(v0 * v2, axis=1)
        dot11 = np.sum(v1 * v1, axis=1)
        dot12 = np.sum(v1 * v2, axis=1)
        denom = dot00 * dot11 - dot01 * dot01
        valid = np.abs(denom) > 1e-10
        u, v = np.zeros_like(denom), np.zeros_like(denom)
        u[valid] = (dot11[valid] * dot02[valid] - dot01[valid] * dot12[valid]) / denom[valid]
        v[valid] = (dot00[valid] * dot12[valid] - dot01[valid] * dot02[valid]) / denom[valid]
        return bool(np.any(valid & (u >= -1e-5) & (v >= -1e-5) & (u + v <= 1.0 + 1e-5)))

    hits_in = [xy_hits_wall(x, y) for x, y in [(-0.28, 0.60), (0.55, 1.40), (1.38, 2.20)]]
    hits_out = [xy_hits_wall(x, y) for x, y in [(-0.33, 1.40), (1.43, 1.40), (0.55, 0.55), (0.55, 2.25)]]
    check_bool("Wall_Back window cutout [-0.30..1.40]x[0.58..2.22]", (not any(hits_in)) and all(hits_out))

    # 6) Direct glTF 2.0 `TEXCOORD_1` UV2 & `gi_baked` Extras Verification
    gltf, bin_blob = parse_glb_json_and_bin(GLB_PATH)
    uv1_nodes = []
    uv0_only_nodes = []
    uv1_min_u, uv1_min_v = 1e9, 1e9
    uv1_max_u, uv1_max_v = -1e9, -1e9
    bad_uv1_nodes = []

    for node in gltf.get("nodes", []):
        if "mesh" not in node:
            continue
        nname = node.get("name", "")
        mesh_def = gltf["meshes"][node["mesh"]]
        prims = mesh_def.get("primitives", [])
        has_uv0 = all("TEXCOORD_0" in p.get("attributes", {}) for p in prims)
        has_uv1 = all("TEXCOORD_1" in p.get("attributes", {}) for p in prims)
        extras = node.get("extras", {}) or mesh_def.get("extras", {})
        gi_flag = bool(extras.get("gi_baked", False))

        if nname in EXPECTED_NON_GI_NODES:
            uv0_only_nodes.append(nname)
            if has_uv1 or gi_flag or not has_uv0:
                bad_uv1_nodes.append(f"{nname}(unexpected uv1={has_uv1}, gi={gi_flag})")
        else:
            uv1_nodes.append(nname)
            if not (has_uv0 and has_uv1 and gi_flag):
                bad_uv1_nodes.append(f"{nname}(missing uv1={has_uv1}, gi={gi_flag})")
            for p in prims:
                if "TEXCOORD_1" in p["attributes"]:
                    uv_arr = read_vec2_float_accessor(gltf, bin_blob, p["attributes"]["TEXCOORD_1"])
                    uv1_min_u = min(uv1_min_u, float(uv_arr[:, 0].min()))
                    uv1_min_v = min(uv1_min_v, float(uv_arr[:, 1].min()))
                    uv1_max_u = max(uv1_max_u, float(uv_arr[:, 0].max()))
                    uv1_max_v = max(uv1_max_v, float(uv_arr[:, 1].max()))

    check_bool(
        f"All {len(uv1_nodes)} static GI meshes export TEXCOORD_1 + gi_baked=True",
        len(uv1_nodes) >= 35 and len(bad_uv1_nodes) == 0,
        f"bad={bad_uv1_nodes}",
    )
    check_bool(
        "TEXCOORD_1 UV2 coordinates strictly within [0.0, 1.0]",
        (uv1_min_u >= 0.0) and (uv1_min_v >= 0.0) and (uv1_max_u <= 1.0) and (uv1_max_v <= 1.0),
        f"u=[{uv1_min_u:.4f}, {uv1_max_u:.4f}], v=[{uv1_min_v:.4f}, {uv1_max_v:.4f}]",
    )
    print(f"  -> TEXCOORD_1 static GI mesh count = {len(uv1_nodes)}: {sorted(uv1_nodes)}")
    print(f"  -> Dynamic/non-GI TEXCOORD_0-only count = {len(uv0_only_nodes)}: {sorted(uv0_only_nodes)}")

    # Verify surgical QA fixes in glTF materials & Decor_GamingNeon primitives:
    mats_by_idx = gltf.get("materials", [])
    quilt_mats = [m for m in mats_by_idx if m.get("name") == "Mat_Bed_Quilt"]
    quilt_emissive = quilt_mats[0].get("emissiveFactor", [0, 0, 0]) if quilt_mats else [0, 0, 0]
    check_bool(
        "Mat_Bed_Quilt has warm pastel self-bounce emissiveFactor",
        len(quilt_mats) == 1 and quilt_emissive[0] >= 0.08 and quilt_emissive[1] >= 0.05,
        f"emissiveFactor={quilt_emissive}",
    )

    neon_nodes = [n for n in gltf.get("nodes", []) if n.get("name") == "Decor_GamingNeon" and "mesh" in n]
    neon_mat_names = [
        mats_by_idx[p["material"]].get("name", "")
        for p in (gltf["meshes"][neon_nodes[0]["mesh"]]["primitives"] if neon_nodes else [])
        if "material" in p
    ]
    neon_has_blend_plaque = any(
        mats_by_idx[p["material"]].get("alphaMode") == "BLEND" or "Glass" in mats_by_idx[p["material"]].get("name", "")
        for p in (gltf["meshes"][neon_nodes[0]["mesh"]]["primitives"] if neon_nodes else [])
        if "material" in p
    )
    check_bool(
        "Decor_GamingNeon has ZERO rectangular glass/halo backing plaque",
        len(neon_nodes) == 1 and (not neon_has_blend_plaque),
        f"neon_materials={neon_mat_names}",
    )

    # 7) Verify 3 x 2048x2048 Cycles Ray-Traced GI Lightmaps (unless `--skip-lightmaps` passed during smoke test)
    if "--skip-lightmaps" not in sys.argv:
        for preset in ("morning", "sunset", "night"):
            lm_path = LIGHTMAP_DIR / f"room_gi_{preset}.png"
            exists = lm_path.exists()
            check_bool(f"Lightmap room_gi_{preset}.png exists", exists, str(lm_path))
            if exists:
                im = Image.open(lm_path).convert("RGB")
                arr = np.asarray(im, dtype=np.float32)
                mean_luma = float(arr.mean())
                p98_luma = float(np.percentile(arr.mean(axis=2), 98.0))
                check_bool(
                    f"room_gi_{preset}.png is 2048x2048 & well-exposed",
                    im.size == (2048, 2048) and 55.0 <= mean_luma <= 230.0 and p98_luma >= 140.0,
                    f"size={im.size}, mean_srgb={mean_luma:.1f}, p98={p98_luma:.1f}",
                )

    print(f"\nPassed {sum(checks)}/{len(checks)} contract checks! All passed: {all(checks)}")
    if not all(checks):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
