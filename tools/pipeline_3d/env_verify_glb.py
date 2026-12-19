"""
Verify exported glTF 2.0 binary (`d:/MochiAgent/web/public/models/cozy_bedroom.glb`)
against `d:/MochiAgent/tools/pipeline_3d/room_layout.json` using `trimesh`.
Prints exact glTF world-space min/max (X, Y, Z) bounding boxes and node transforms.
"""

import json
from pathlib import Path
import numpy as np
import trimesh

GLB_PATH = Path(r"d:\MochiAgent\web\public\models\cozy_bedroom.glb")
LAYOUT_PATH = Path(r"d:\MochiAgent\tools\pipeline_3d\room_layout.json")


def get_node_world_bounds(scene: trimesh.Scene, node_name: str):
    """Collect world-space bounds across all geometry instances matching or under node_name."""
    graph = scene.graph
    # Find matching node or nodes starting with node_name
    matched_geoms = []
    for geom_node in graph.nodes_geometry:
        # Walk parents up to world
        cur = geom_node
        ancestors = [cur]
        while True:
            parents = [u for u, v in graph.transforms.edge_data.keys() if v == cur]
            if not parents:
                break
            cur = parents[0]
            ancestors.append(cur)
        if node_name in ancestors or any(a.startswith(node_name) for a in ancestors):
            transform, geom_key = graph[geom_node]
            geom = scene.geometry[geom_key]
            verts_w = trimesh.transformations.transform_points(geom.vertices, transform)
            matched_geoms.append(verts_w)

    if not matched_geoms:
        return None
    all_v = np.vstack(matched_geoms)
    return all_v.min(axis=0), all_v.max(axis=0)


def main():
    assert GLB_PATH.exists(), f"Missing {GLB_PATH}"
    layout = json.loads(LAYOUT_PATH.read_text(encoding="utf-8"))
    scene = trimesh.load(str(GLB_PATH), force="scene")

    size_kb = GLB_PATH.stat().st_size / 1024.0
    total_verts = sum(len(g.vertices) for g in scene.geometry.values())
    total_faces = sum(len(g.faces) for g in scene.geometry.values())
    print(f"=== Loaded {GLB_PATH.name} ({size_kb:.1f} KB | {len(scene.geometry)} meshes | {total_verts} verts | {total_faces} tris) ===")
    print("Graph nodes:", sorted(list(scene.graph.nodes)))
    print()

    targets = [
        "Floor_Plinth",
        "Floor_Apron",
        "Wall_Back",
        "Wall_Left",
        "Window_Sill",
        "Window_Frame",
        "Window_Curtains",
        "Window_FairyLights",
        "Bed_Group",
        "Bed_Frame",
        "Bed_Mattress",
        "Bed_Pillow",
        "Bed_Quilt",
        "Desk_Group",
        "Desk_Table",
        "Desk_Lamp",
        "Desk_Notebook",
        "Desk_Stool",
        "Wardrobe_Group",
        "Shelf_Group",
        "Shelf_Board",
        "Floor_Rug",
        "Floor_Cushion",
        "Gift_teddy_bear",
        "Gift_lop_bunny",
        "Gift_retro_console",
        "Gift_star_lamp",
    ]

    print(f"{'Node Name':<22} | {'min (X, Y, Z)':<28} | {'max (X, Y, Z)':<28} | {'center (X, Y, Z)'}")
    print("-" * 112)
    bounds_map = {}
    for name in targets:
        res = get_node_world_bounds(scene, name)
        if res is None:
            print(f"{name:<22} | MISSING!")
            continue
        bmin, bmax = res
        bcen = 0.5 * (bmin + bmax)
        bounds_map[name] = (bmin, bmax, bcen)
        s_min = f"[{bmin[0]:+6.3f}, {bmin[1]:+6.3f}, {bmin[2]:+6.3f}]"
        s_max = f"[{bmax[0]:+6.3f}, {bmax[1]:+6.3f}, {bmax[2]:+6.3f}]"
        s_cen = f"[{bcen[0]:+6.3f}, {bcen[1]:+6.3f}, {bcen[2]:+6.3f}]"
        print(f"{name:<22} | {s_min:<28} | {s_max:<28} | {s_cen}")

    print("\n=== Contract Assertions Against room_layout.json ===")
    checks = []

    def check(label: str, actual: float, expected: float, tol: float = 0.015):
        diff = abs(actual - expected)
        ok = diff <= tol
        status = "PASS" if ok else "FAIL"
        print(f"[{status}] {label:<42}: actual={actual:+.4f}, expected={expected:+.4f} (diff={diff:.4f})")
        checks.append(ok)

    # Floor & Extended Subfloor Apron
    check("Floor top surface Y", bounds_map["Floor_Plinth"][1][1], layout["room"]["floorY"], 0.002)
    check("Floor plinth bottom Y", bounds_map["Floor_Plinth"][0][1], -0.140, 0.002)
    check("Floor width (maxX - minX)", bounds_map["Floor_Plinth"][1][0] - bounds_map["Floor_Plinth"][0][0], 4.40, 0.005)
    check("Floor depth (maxZ - minZ)", bounds_map["Floor_Plinth"][1][2] - bounds_map["Floor_Plinth"][0][2], 3.80, 0.005)
    check("Floor_Apron min X", bounds_map["Floor_Apron"][0][0], -6.000, 0.005)
    check("Floor_Apron max X", bounds_map["Floor_Apron"][1][0], +6.000, 0.005)
    check("Floor_Apron bottom Y", bounds_map["Floor_Apron"][0][1], -0.028, 0.002)
    check("Floor_Apron top Y (-2mm below 0)", bounds_map["Floor_Apron"][1][1], -0.002, 0.001)
    check("Floor_Apron min Z (clear behind -1.90)", bounds_map["Floor_Apron"][0][2], -1.900, 0.005)
    check("Floor_Apron max Z", bounds_map["Floor_Apron"][1][2], +6.200, 0.005)

    # Window sill
    win = layout["room"]["windowOpening"]
    check("Window sill top Y", bounds_map["Window_Sill"][1][1], win["sillY"], 0.003)
    check("Window sill inner Z", bounds_map["Window_Sill"][1][2], win["sillInnerZ"], 0.005)

    # Bed mattress & pillow
    check("Bed mattress top Y", bounds_map["Bed_Mattress"][1][1], layout["anchors"]["bed"]["mattressHeight"], 0.002)
    check("Bed center X", bounds_map["Bed_Mattress"][2][0], layout["anchors"]["bed"]["interactPos"][0], 0.015)
    check("Bed pillow center Z", bounds_map["Bed_Pillow"][2][2], layout["anchors"]["bed"]["pillowZ"], 0.015)
    check("Bed quilt min Z (leaves -0.82 clear)", bounds_map["Bed_Quilt"][0][2], -0.55, 0.025)

    # Desk & Stool
    check("Desk tabletop top Y", bounds_map["Desk_Table"][1][1], layout["anchors"]["desk"]["deskHeight"], 0.002)
    check("Stool seat top Y", bounds_map["Desk_Stool"][1][1], layout["anchors"]["desk"]["seatHeight"], 0.002)
    check("Stool center X", bounds_map["Desk_Stool"][2][0], layout["anchors"]["desk"]["interactPos"][0], 0.005)
    check("Stool center Z", bounds_map["Desk_Stool"][2][2], layout["anchors"]["desk"]["interactPos"][2], 0.005)

    # Cushion & Rug
    check("Floor cushion sitting top Y", bounds_map["Floor_Cushion"][1][1], layout["anchors"]["cushion"]["seatHeight"], 0.002)
    check("Floor cushion center X", bounds_map["Floor_Cushion"][2][0], layout["anchors"]["cushion"]["interactPos"][0], 0.005)
    check("Floor cushion center Z", bounds_map["Floor_Cushion"][2][2], layout["anchors"]["cushion"]["interactPos"][2], 0.005)

    # Wardrobe
    check("Wardrobe min X", bounds_map["Wardrobe_Group"][0][0], 1.54, 0.01)
    check("Wardrobe max X", bounds_map["Wardrobe_Group"][1][0], 2.14, 0.01)
    check("Wardrobe max Y", bounds_map["Wardrobe_Group"][1][1], 1.88, 0.005)

    # Floating shelf & Gift anchors
    check("Floating shelf top Y", bounds_map["Shelf_Board"][1][1], 1.50, 0.003)

    for gkey, gspec in layout["giftAnchors"].items():
        gname = f"Gift_{gkey}"
        transform, _ = scene.graph[gname]
        tx, ty, tz = transform[0, 3], transform[1, 3], transform[2, 3]
        check(f"{gname} node pivot X", tx, gspec["pos"][0], 0.005)
        check(f"{gname} node pivot Y", ty, gspec["pos"][1], 0.005)
        check(f"{gname} node pivot Z", tz, gspec["pos"][2], 0.005)

    # Window opening check on Wall_Back using pure NumPy triangle XY intersection (no rtree needed)
    wb_xf, wb_geom_key = scene.graph["Wall_Back"]
    wb_mesh = scene.geometry[wb_geom_key].copy()
    wb_mesh.apply_transform(wb_xf)
    tris = wb_mesh.triangles  # (N, 3, 3)

    def xy_hits_wall(px: float, py: float) -> bool:
        # Barycentric 2D point-in-triangle test in XY plane
        a = tris[:, 0, :2]
        b = tris[:, 1, :2]
        c = tris[:, 2, :2]
        p = np.array([px, py], dtype=np.float64)
        v0 = c - a
        v1 = b - a
        v2 = p - a
        dot00 = np.sum(v0 * v0, axis=1)
        dot01 = np.sum(v0 * v1, axis=1)
        dot02 = np.sum(v0 * v2, axis=1)
        dot11 = np.sum(v1 * v1, axis=1)
        dot12 = np.sum(v1 * v2, axis=1)
        denom = dot00 * dot11 - dot01 * dot01
        valid = np.abs(denom) > 1e-10
        u = np.zeros_like(denom)
        v = np.zeros_like(denom)
        u[valid] = (dot11[valid] * dot02[valid] - dot01[valid] * dot12[valid]) / denom[valid]
        v[valid] = (dot00[valid] * dot12[valid] - dot01[valid] * dot02[valid]) / denom[valid]
        return bool(np.any(valid & (u >= -1e-5) & (v >= -1e-5) & (u + v <= 1.0 + 1e-5)))

    inside_pts = [(-0.28, 0.60), (0.55, 1.40), (1.38, 2.20)]
    outside_pts = [(-0.33, 1.40), (1.43, 1.40), (0.55, 0.55), (0.55, 2.25)]
    hits_in = [xy_hits_wall(x, y) for x, y in inside_pts]
    hits_out = [xy_hits_wall(x, y) for x, y in outside_pts]
    win_clear_ok = (not any(hits_in)) and all(hits_out)
    print(
        f"[{'PASS' if win_clear_ok else 'FAIL'}] Window opening cutout X=[-0.30..+1.40], Y=[0.58..2.22] @ Z=-1.90 "
        f"(inside blocked={hits_in}, surrounding wall solid={hits_out})"
    )
    checks.append(win_clear_ok)

    print("\nAll contract checks passed:", all(checks))
    if not all(checks):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
