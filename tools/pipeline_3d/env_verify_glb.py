"""
Verify exported v2 glTF 2.0 binary (`d:/MochiAgent/web/public/models/cozy_bedroom.glb`)
against `d:/MochiAgent/tools/pipeline_3d/room_layout.json` using `trimesh`.
Asserts all 4 independent smart-cutaway walls, wood-beam ceiling, exterior window planter & glass,
dual-state bed quilts, right-wall PC gaming station, moved floor cushion, soft decor, and 4 gift props.
"""

import json
from pathlib import Path
import numpy as np
import trimesh

GLB_PATH = Path(r"d:\MochiAgent\web\public\models\cozy_bedroom.glb")
LAYOUT_PATH = Path(r"d:\MochiAgent\tools\pipeline_3d\room_layout.json")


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


def get_node_world_verts(scene: trimesh.Scene, node_name: str):
    graph = scene.graph
    matched = []
    for geom_node in graph.nodes_geometry:
        ancestors = get_ancestors(graph, geom_node)
        if any(a == node_name or a.startswith(node_name + "_") and node_name not in ("Wall_Back", "Wall_Left", "Wall_Right", "Wall_Front", "Bed_Quilt") for a in ancestors) or (node_name in ancestors):
            transform, geom_key = graph[geom_node]
            geom = scene.geometry[geom_key]
            verts_w = trimesh.transformations.transform_points(geom.vertices, transform)
            matched.append(verts_w)
    if not matched:
        return None
    return np.vstack(matched)


def get_exact_subtree_verts(scene: trimesh.Scene, exact_node: str):
    """Collect world vertices strictly under `exact_node` (or primitive children `exact_node_1`...)."""
    graph = scene.graph
    matched = []
    for geom_node in graph.nodes_geometry:
        ancestors = get_ancestors(graph, geom_node)
        if exact_node in ancestors or any(a.startswith(exact_node + "_") and a[len(exact_node) + 1:].isdigit() for a in ancestors):
            transform, geom_key = graph[geom_node]
            geom = scene.geometry[geom_key]
            verts_w = trimesh.transformations.transform_points(geom.vertices, transform)
            matched.append(verts_w)
    if not matched:
        return None
    return np.vstack(matched)


def main():
    assert GLB_PATH.exists(), f"Missing {GLB_PATH}"
    layout = json.loads(LAYOUT_PATH.read_text(encoding="utf-8"))
    scene = trimesh.load(str(GLB_PATH), force="scene")

    size_kb = GLB_PATH.stat().st_size / 1024.0
    total_verts = sum(len(g.vertices) for g in scene.geometry.values())
    total_faces = sum(len(g.faces) for g in scene.geometry.values())
    print(f"=== Loaded {GLB_PATH.name} ({size_kb:.1f} KB | {len(scene.geometry)} meshes | {total_verts} verts | {total_faces} tris) ===")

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

    print("\n=== v2 Spatial & Architectural Contract Assertions ===")
    checks = []

    def check(label: str, actual: float, expected: float, tol: float = 0.015):
        diff = abs(actual - expected)
        ok = diff <= tol
        print(f"[{'PASS' if ok else 'FAIL'}] {label:<46}: actual={actual:+.4f}, expected={expected:+.4f} (diff={diff:.4f})")
        checks.append(ok)

    def check_bool(label: str, cond: bool, detail: str = ""):
        print(f"[{'PASS' if cond else 'FAIL'}] {label:<46} {detail}")
        checks.append(bool(cond))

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
    check("Window_Exterior_Planter min Z", bounds_map["Window_Exterior_Planter"][0][2], -2.260, 0.015)
    check("Window_Exterior_Planter max Z", bounds_map["Window_Exterior_Planter"][1][2], -2.010, 0.015)
    check("Window_Exterior_Planter min Y", bounds_map["Window_Exterior_Planter"][0][1], 0.400, 0.015)
    check("Window_Exterior_Planter max Y", bounds_map["Window_Exterior_Planter"][1][1], 0.740, 0.015)

    # 3) Dual-State Bed Quilts
    check("Bed_Mattress top Y", bounds_map["Bed_Mattress"][1][1], layout["anchors"]["bed"]["mattressHeight"], 0.002)
    check("Bed_Pillow center Z", bounds_map["Bed_Pillow"][2][2], layout["anchors"]["bed"]["pillowZ"], 0.015)
    check("Bed_Quilt_Folded min Z", bounds_map["Bed_Quilt_Folded"][0][2], -0.550, 0.020)
    check("Bed_Quilt_Covered collar min Z (-1.24)", bounds_map["Bed_Quilt_Covered"][0][2], -1.240, 0.020)
    check("Bed_Quilt_Covered foot max Z (-0.02)", bounds_map["Bed_Quilt_Covered"][1][2], -0.020, 0.020)
    check("Bed_Quilt_Covered arch peak Y (~0.61m)", bounds_map["Bed_Quilt_Covered"][1][1], 0.615, 0.015)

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

    # Window opening cutout check on Wall_Back_Shell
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

    print(f"\nPassed {sum(checks)}/{len(checks)} contract checks! All passed: {all(checks)}")
    if not all(checks):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
