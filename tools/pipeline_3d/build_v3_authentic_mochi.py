"""v3 Master Authentic Cloud-3D Mochi Reconstructor, 2048x2048 Albedo Baker & Seamless FacePlate Builder.

Restores 100% of Mochi's authentic hand-painted 2D/Cloud-3D soul (`refs/mochi_apose_*.png` ->
`tencent/Hunyuan3D` `octree_resolution=384, steps=50` blankface `1.1M`-face shape mesh) while achieving
100% porcelain-smooth face close-ups:
  1. High-res `~39,000`-face smooth welded topology (NO 18k low-poly decimation crunch!).
  2. Anatomical 3D Face-Dome Crater Reconstruction + Volume-Preserving Taubin Smoothing (`lambda=0.45, mu=-0.47`),
     eliminating 100% of eye craters/bumps while keeping 100% of her real 3D sculpted hair bangs, hood, & folds!
  3. `2048x2048` ultra-crisp Cycles UV Albedo Bake (`Mat_MochiBody`, `Roughness=0.88`, rich 3D back/bun shading).
  4. Seamless Split `Mat_MochiFacePlate` (Material Slot 1 on the SAME welded mesh -> `0.000mm` gap, shared bone
     weights, shared normals, shared morph targets!) mapped directly to Cell `(0, 0)` (`neutral`) of
     `web/public/models/mochi_face_atlas_<variant>.png` (`2048x1024`, `4x2` authentic hand-painted expressions).
  5. 3 Smooth 3D Morph Targets (`cheek_puff`, `mouth_open`, `ear_droop`), Spherized Soft Face Normals, & sleek
     custom-fitted 3D Pastel Cat-Ear Gaming Headset (`Headset_Prop`).
"""
import json
import math
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Vector

from mochi_v2_upgrades import (
    _add_cat_ear,
    _add_earcup_assembly,
    _add_swept_tube,
    _create_headset_materials,
)

PALETTES = {
    "classic": {
        "hood": (251 / 255.0, 243 / 255.0, 228 / 255.0),     # #FBF3E4 warm cream
        "bun": (158 / 255.0, 107 / 255.0, 75 / 255.0),       # #9E6B4B warm honey-brown
        "bottom": (251 / 255.0, 243 / 255.0, 228 / 255.0),   # long cream hoodie hem
        "skin": (252 / 255.0, 229 / 255.0, 210 / 255.0),     # #FCE5D2 warm peach skin
        "boot": (148 / 255.0, 102 / 255.0, 75 / 255.0),      # #94664B chestnut boot
        "boot_top_zn": 0.118,
        "has_skirt": False,
    },
    "berry": {
        "hood": (247 / 255.0, 198 / 255.0, 206 / 255.0),     # #F7C6CE pastel strawberry pink
        "bun": (158 / 255.0, 107 / 255.0, 75 / 255.0),       # #9E6B4B warm honey-brown
        "bottom": (244 / 255.0, 229 / 255.0, 206 / 255.0),   # #F4E5CE cream pleated skirt
        "skin": (252 / 255.0, 229 / 255.0, 210 / 255.0),     # #FCE5D2 warm peach skin
        "boot": (218 / 255.0, 158 / 255.0, 151 / 255.0),     # #DA9E97 dusty rose boot
        "boot_top_zn": 0.118,
        "has_skirt": True,
    },
    "lavender": {
        "hood": (220 / 255.0, 208 / 255.0, 242 / 255.0),     # #DCD0F2 pastel lavender
        "bun": (158 / 255.0, 107 / 255.0, 75 / 255.0),       # #9E6B4B warm honey-brown
        "bottom": (244 / 255.0, 229 / 255.0, 206 / 255.0),   # #F4E5CE cream shorts
        "skin": (252 / 255.0, 229 / 255.0, 210 / 255.0),     # #FCE5D2 warm peach skin
        "boot": (243 / 255.0, 230 / 255.0, 212 / 255.0),     # #F3E6D4 cream plush slipper
        "boot_top_zn": 0.078,
        "has_skirt": True,
    },
}

TARGET_HEIGHT = 0.9600
TARGET_V3_FACES = 39000
BAKE_RES = 2048


def smoothstep(e0: float, e1: float, x: float) -> float:
    t = max(0.0, min(1.0, (x - e0) / max(e1 - e0, 1e-6)))
    return t * t * (3.0 - 2.0 * t)


def cos_bell(x: float, lo: float, hi: float) -> float:
    if x <= lo or x >= hi:
        return 0.0
    t = (x - lo) / max(hi - lo, 1e-6)
    return 0.5 - 0.5 * math.cos(2.0 * math.pi * t)


def clamp(val: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, val))


def lerp_rgb(c0: tuple[float, float, float], c1: tuple[float, float, float], t: float) -> tuple[float, float, float]:
    return (
        c0[0] + (c1[0] - c0[0]) * t,
        c0[1] + (c1[1] - c0[1]) * t,
        c0[2] + (c1[2] - c0[2]) * t,
    )


def srgb_to_linear(c: float) -> float:
    if c <= 0.04045:
        return c / 12.92
    return ((c + 0.055) / 1.055) ** 2.4


def srgb_tuple_to_linear(rgb: tuple[float, float, float]) -> tuple[float, float, float]:
    return (srgb_to_linear(rgb[0]), srgb_to_linear(rgb[1]), srgb_to_linear(rgb[2]))


def load_grayscale_mask_topdown(png_path: Path) -> np.ndarray:
    """Load 1024x1024 grayscale mask via bpy and flip vertically so row 0 = TOP (matching PIL coordinates!)."""
    img = bpy.data.images.load(str(png_path))
    w, h = img.size[0], img.size[1]
    px = np.array(img.pixels[:], dtype=np.float32).reshape((h, w, 4))[:, :, 0]
    topdown = np.flipud(px).copy()
    bpy.data.images.remove(img)
    return topdown


def build_vertex_adjacency(mesh: bpy.types.Mesh) -> list[list[int]]:
    n_v = len(mesh.vertices)
    adj: list[list[int]] = [[] for _ in range(n_v)]
    for e in mesh.edges:
        u, w = e.vertices[0], e.vertices[1]
        adj[u].append(w)
        adj[w].append(u)
    return adj


def taubin_smooth_masked(
    coords: np.ndarray,
    adj: list[list[int]],
    weights: np.ndarray,
    iterations: int = 8,
    lam: float = 0.45,
    mu: float = -0.47,
) -> np.ndarray:
    """Volume-preserving Taubin (lambda / mu) smoothing weighted per vertex in [0..1]."""
    pos = coords.copy()
    active_idx = np.where(weights > 1e-4)[0]
    if len(active_idx) == 0:
        return pos

    for _ in range(iterations):
        for step_fac in (lam, mu):
            nxt = pos.copy()
            for i in active_idx:
                nbs = adj[i]
                if not nbs:
                    continue
                avg = pos[nbs].mean(axis=0)
                w_i = float(weights[i]) * step_fac
                nxt[i] = pos[i] + w_i * (avg - pos[i])
            pos = nxt
    return pos


def prepare_and_bake_v3_authentic_mochi(variant: str, raw_dir: Path) -> tuple[bpy.types.Object, dict, np.ndarray]:
    """Import high-res v3 cloud shape, decimate cleanly to ~39,000 smooth triangles, reconstruct porcelain
    3D face dome, apply Taubin polish, bake 2048x2048 albedo (`Mat_MochiBody`), and seamlessly assign
    `Mat_MochiFacePlate` onto the face skin oval mapped to Cell `(0, 0)` of `mochi_face_atlas_<variant>.png`!
    """
    tex_dir = raw_dir / "textures"
    manifest_path = raw_dir / "v3_shape_manifest.json"
    crop_meta_path = tex_dir / "v3_face_crop_meta.json"

    if manifest_path.exists():
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        shape_glb = Path(manifest[variant]["shape_glb"])
    else:
        v3_cand = raw_dir / f"shape_v3_{variant}.glb"
        shape_glb = v3_cand if v3_cand.exists() else (raw_dir / f"shape_{variant}.glb")

    crop_all = json.loads(crop_meta_path.read_text(encoding="utf-8"))
    fmeta = crop_all[variant]
    bx0, by0, bx1, by1 = [float(c) for c in fmeta["fg_bbox_1024"]]
    cx0, cy0, cx1, cy1 = [float(c) for c in fmeta["crop_box_1024"]]
    front_2048_png = Path(fmeta["front_2048_path"])
    atlas_png = Path(fmeta["atlas_path"])

    dom_mask = load_grayscale_mask_topdown(tex_dir / f"v3_face_domain_{variant}.png")
    pure_skin_mask = load_grayscale_mask_topdown(tex_dir / f"v3_pure_skin_{variant}.png")
    h_m, w_m = dom_mask.shape

    print(f"[{variant}] Importing cloud shape mesh: {shape_glb.name} ...", flush=True)
    bpy.ops.import_scene.gltf(filepath=str(shape_glb))
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    if not meshes:
        raise RuntimeError(f"No mesh found in {shape_glb}")

    bpy.ops.object.select_all(action="DESELECT")
    for m in meshes:
        m.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1:
        bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    obj.name = f"Mochi_{variant}"
    obj.parent = None

    # Clear any stray non-mesh empties imported from raw shape GLB
    for extra in list(bpy.context.scene.objects):
        if extra != obj:
            bpy.data.objects.remove(extra, do_unlink=True)

    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    # Weld Marching-Cubes vertices
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.remove_doubles(threshold=1e-5)
    bpy.ops.object.mode_set(mode="OBJECT")

    # Decimate gently from ~1.1M -> ~39,000 smooth triangles (2.1x denser than v1's 18.5k!)
    raw_faces = len(obj.data.polygons)
    if raw_faces > TARGET_V3_FACES * 1.06:
        dec = obj.modifiers.new(name="DecimateV3", type="DECIMATE")
        dec.decimate_type = "COLLAPSE"
        dec.ratio = float(TARGET_V3_FACES) / float(raw_faces)
        bpy.ops.object.modifier_apply(modifier=dec.name)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.remove_doubles(threshold=1e-5)
    bpy.ops.object.mode_set(mode="OBJECT")
    print(f"[{variant}] Welded high-res mesh: raw_faces={raw_faces} -> polished_faces={len(obj.data.polygons)}", flush=True)

    # Orient so front faces -Y in Blender (+Z in glTF)
    verts = [v.co.copy() for v in obj.data.vertices]
    zs = [v.z for v in verts]
    ys = [v.y for v in verts]
    zmin_r, zmax_r = min(zs), max(zs)
    h_raw = max(zmax_r - zmin_r, 1e-5)
    foot_ys = [v.y for v in verts if v.z < zmin_r + 0.08 * h_raw]
    if foot_ys and (sum(foot_ys) / len(foot_ys)) > 0.5 * (min(ys) + max(ys)):
        print(f"[{variant}] Rotating 180 deg around Z so front faces -Y", flush=True)
        obj.rotation_euler[2] = math.pi
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=False)

    # Uniform scale to standingHeight = 0.9600m, X & shin-Y centered at 0.0, lowest sole at Z = 0.0000m
    verts = [v.co.copy() for v in obj.data.vertices]
    zmin_r, zmax_r = min(v.z for v in verts), max(v.z for v in verts)
    sc_fac = TARGET_HEIGHT / max(zmax_r - zmin_r, 1e-6)
    obj.scale = (sc_fac, sc_fac, sc_fac)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)

    verts = [v.co.copy() for v in obj.data.vertices]
    xs = [v.x for v in verts]
    ys = [v.y for v in verts]
    zs = [v.z for v in verts]
    zmin0 = min(zs)
    x_center = 0.5 * (min(xs) + max(xs))
    shin_ys = [v.y for v in verts if (zmin0 + 0.08) <= v.z <= (zmin0 + 0.24)]
    y_center_ankle = (sum(shin_ys) / len(shin_ys)) if shin_ys else (0.5 * (min(ys) + max(ys)))
    obj.location = (-x_center, -y_center_ankle, -zmin0)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    mesh = obj.data
    if mesh.has_custom_normals:
        bpy.ops.mesh.customdata_custom_splitnormals_clear()
    if "sharp_edge" in mesh.attributes:
        mesh.attributes.remove(mesh.attributes["sharp_edge"])
    for poly in mesh.polygons:
        poly.use_smooth = True
    bpy.ops.object.shade_smooth()

    # Exact orthographic projection bounds `[xmin, xmax]` & `[zmin, zmax]` matching `fg_bbox_1024`
    n_verts = len(mesh.vertices)
    coords = np.array([[v.co.x, v.co.y, v.co.z] for v in mesh.vertices], dtype=np.float32)
    normals = np.array([[v.normal.x, v.normal.y, v.normal.z] for v in mesh.vertices], dtype=np.float32)

    xmin, xmax = float(coords[:, 0].min()), float(coords[:, 0].max())
    ymin, ymax = float(coords[:, 1].min()), float(coords[:, 1].max())
    zmin, zmax = float(coords[:, 2].min()), float(coords[:, 2].max())
    dx = max(xmax - xmin, 1e-6)
    dz = max(zmax - zmin, 1e-6)
    x_mid = 0.5 * (xmin + xmax)

    # Head front/back split Y center
    head_ys = coords[coords[:, 2] > (zmin + 0.54 * dz), 1]
    y_head_mid = 0.5 * (float(head_ys.min()) + float(head_ys.max())) if len(head_ys) else 0.0

    # Sample `dom_mask` (face skin oval below bangs) and `pure_skin_mask` per front-facing head vertex
    dom_raw = np.zeros(n_verts, dtype=np.float32)
    pure_raw = np.zeros(n_verts, dtype=np.float32)

    for i in range(n_verts):
        x_v, y_v, z_v = float(coords[i, 0]), float(coords[i, 1]), float(coords[i, 2])
        tz = (z_v - zmin) / dz
        if 0.48 <= tz <= 0.86 and y_v < (y_head_mid + 0.012) and normals[i, 1] < -0.12:
            tx = (x_v - xmin) / dx
            px = int(clamp(round(bx0 + tx * (bx1 - bx0)), 0, w_m - 1))
            py = int(clamp(round(by1 - tz * (by1 - by0)), 0, h_m - 1))
            dom_raw[i] = dom_mask[py, px]
            pure_raw[i] = pure_skin_mask[py, px]

    adj = build_vertex_adjacency(mesh)

    # Erode `dom_raw` by 2 mesh-edge rings (~5mm away from 3D hair bang tips & side-locks) before 4-ring feathering
    # so face dome smoothing NEVER pushes skin forward (-Y) in front of overhanging 3D hair bangs or side-locks!
    dom_eroded = (dom_raw > 0.5).astype(np.float32)
    for _ in range(2):
        nxt_e = dom_eroded.copy()
        for i in range(n_verts):
            if nxt_e[i] > 0.5:
                for nb in adj[i]:
                    if dom_eroded[nb] < 0.5:
                        nxt_e[i] = 0.0
                        break
        dom_eroded = nxt_e

    dom_smooth = dom_eroded.copy()
    for _ in range(5):
        nxt_d = dom_smooth.copy()
        for i in range(n_verts):
            nbs = adj[i]
            if nbs:
                nxt_d[i] = 0.52 * dom_smooth[i] + 0.48 * float(dom_smooth[nbs].mean())
        dom_smooth = nxt_d

    # -------------------------------------------------------------------------
    # Anatomical 3D Face-Dome Polish + Volume-Preserving Taubin Smoothing!
    # (`shape_v3_*.glb` is already blankface crater-free at octree_res=384; clamp `y_dome` so skin NEVER
    #  pops forward (-Y) past adjacent 3D sculpted bangs or side-locks!)
    # -------------------------------------------------------------------------
    fit_idx = np.where((pure_raw > 0.5) & (dom_eroded > 0.5) & (normals[:, 1] < -0.45))[0]
    if len(fit_idx) >= 40:
        fx = coords[fit_idx, 0]
        fy = coords[fit_idx, 1]
        fz = coords[fit_idx, 2]

        eye_mid_px = 0.5 * (fmeta["eye_l_1024"][0] + fmeta["eye_r_1024"][0])
        x_face_c = xmin + ((eye_mid_px - bx0) / max(bx1 - bx0, 1.0)) * dx
        z_face_c = float(np.median(fz))
        mouth_py = fmeta["mouth_1024"][1]
        eye_py = 0.5 * (fmeta["eye_l_1024"][1] + fmeta["eye_r_1024"][1])
        nose_py = eye_py + 0.58 * (mouth_py - eye_py)
        z_nose_3d = zmin + ((by1 - nose_py) / max(by1 - by0, 1.0)) * dz

        ux = (fx - x_face_c) / 0.10
        uz = (fz - z_face_c) / 0.10
        A = np.column_stack([
            np.ones_like(ux),
            ux ** 2,
            uz,
            uz ** 2,
            ux ** 4,
            (ux ** 2) * uz,
        ])
        reg = np.diag([0.0, 0.5, 0.2, 0.5, 2.0, 1.0]).astype(np.float32)
        coeffs = np.linalg.solve(A.T @ A + reg, A.T @ fy)
        coeffs[1] = max(float(coeffs[1]), 0.008)

        dome_modified = 0
        for i in range(n_verts):
            ds = float(dom_smooth[i])
            if ds <= 0.08:
                continue
            xv, yv, zv = float(coords[i, 0]), float(coords[i, 1]), float(coords[i, 2])
            uxi = (xv - x_face_c) / 0.10
            uzi = (zv - z_face_c) / 0.10
            y_dome = float(
                coeffs[0]
                + coeffs[1] * (uxi ** 2)
                + coeffs[2] * uzi
                + coeffs[3] * (uzi ** 2)
                + coeffs[4] * (uxi ** 4)
                + coeffs[5] * (uxi ** 2) * uzi
            )
            w_nose = cos_bell(xv - x_face_c, -0.015, 0.015) * cos_bell(zv - z_nose_3d, -0.016, 0.016)
            y_dome -= 0.0014 * w_nose

            # Strictly clamp forward (-Y) displacement to <= 1.2mm so face skin NEVER pokes in front of 3D bangs/side-locks!
            y_clamped = max(y_dome, yv - 0.0012)
            w_b = 0.50 * smoothstep(0.08, 0.72, ds)
            coords[i, 1] = (1.0 - w_b) * yv + w_b * y_clamped
            dome_modified += 1
        print(f"[{variant}] Reconstructed crater-free 3D porcelain face dome across {dome_modified} face vertices!", flush=True)
    else:
        x_face_c = x_mid
        z_nose_3d = zmin + 0.64 * dz

    # Volume-preserving Taubin polish:
    #   Pass 1: 8 gentle passes across entire character (erases Marching-Cubes micro-steps while keeping 100% cloth/hair detail!)
    all_weights = np.ones(n_verts, dtype=np.float32)
    coords = taubin_smooth_masked(coords, adj, all_weights, iterations=8, lam=0.45, mu=-0.47)

    #   Pass 2: 26 boundary-pinned passes strictly inside the eroded face skin oval for glass-smooth cheeks & eye plane!
    face_polish_w = np.array([smoothstep(0.04, 0.50, float(d)) for d in dom_smooth], dtype=np.float32)
    coords = taubin_smooth_masked(coords, adj, face_polish_w, iterations=26, lam=0.48, mu=-0.50)

    # Re-lock exact standing height [0.0000, 0.9600] after Taubin polish
    z_bot_now = float(coords[:, 2].min())
    z_top_now = float(coords[:, 2].max())
    z_gain = TARGET_HEIGHT / max(z_top_now - z_bot_now, 1e-6)
    coords[:, 2] = (coords[:, 2] - z_bot_now) * z_gain
    coords[coords[:, 2] < 0.0008, 2] = 0.0

    for i, v in enumerate(mesh.vertices):
        v.co = (float(coords[i, 0]), float(coords[i, 1]), float(coords[i, 2]))
    mesh.update()
    bpy.ops.object.shade_smooth()

    # Re-read final bounds & normals for 2048x2048 UV baking
    verts_f = [v.co.copy() for v in mesh.vertices]
    xmin, xmax = min(v.x for v in verts_f), max(v.x for v in verts_f)
    ymin, ymax = min(v.y for v in verts_f), max(v.y for v in verts_f)
    zmin, zmax = min(v.z for v in verts_f), max(v.z for v in verts_f)
    dx = max(xmax - xmin, 1e-6)
    dz = max(zmax - zmin, 1e-6)
    x_mid = 0.5 * (xmin + xmax)

    # -------------------------------------------------------------------------
    # Measure 3D Anatomical Landmarks for Clean 3D Back/Bun/Outfit Shading
    # -------------------------------------------------------------------------
    neck_zn = 0.54
    best_neck_w = 1e9
    for k in range(24):
        zn0 = 0.46 + k * 0.005
        s_xs = [abs(v.x - x_mid) for v in verts_f if zn0 <= ((v.z - zmin) / dz) < zn0 + 0.012]
        if len(s_xs) >= 10:
            w_val = max(s_xs)
            if w_val < best_neck_w:
                best_neck_w = w_val
                neck_zn = zn0 + 0.006

    cheek_xs = [abs(v.x - x_mid) for v in verts_f if 0.65 <= ((v.z - zmin) / dz) <= 0.705]
    r_hood = max(cheek_xs) if cheek_xs else (0.39 * dx)

    bun_vs = [v for v in verts_f if 0.73 <= ((v.z - zmin) / dz) <= 0.91 and abs(v.x - x_mid) > 0.38 * dx]
    y_bun_avg = (sum(v.y for v in bun_vs) / len(bun_vs)) if bun_vs else (0.5 * (ymin + ymax))

    crotch_zn = 0.285
    for k in range(36):
        zn0 = 0.14 + k * 0.006
        c_vs = [v for v in verts_f if zn0 <= ((v.z - zmin) / dz) < zn0 + 0.010 and abs(v.x - x_mid) < 0.025 * dx]
        if len(c_vs) > 3:
            crotch_zn = zn0
            break

    # -------------------------------------------------------------------------
    # 2048x2048 Smart-UV Albedo Bake (`Mat_MochiBody`)
    # -------------------------------------------------------------------------
    while len(mesh.uv_layers) > 0:
        mesh.uv_layers.remove(mesh.uv_layers[0])
    uv_main = mesh.uv_layers.new(name="UVMap")
    mesh.uv_layers.active = uv_main

    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=1.1519, island_margin=0.003, correct_aspect=True, scale_to_bounds=False)
    bpy.ops.object.mode_set(mode="OBJECT")

    uv_proj = mesh.uv_layers.new(name="UVProj")
    u0 = bx0 / 1024.0
    u1 = bx1 / 1024.0
    v_top = 1.0 - (by0 / 1024.0)
    v_bot = 1.0 - (by1 / 1024.0)

    for loop in mesh.loops:
        co = mesh.vertices[loop.vertex_index].co
        tx = (co.x - xmin) / dx
        tz = (co.z - zmin) / dz
        uv_proj.data[loop.index].uv = (u0 + tx * (u1 - u0), v_bot + tz * (v_top - v_bot))

    y_center = 0.5 * (ymin + ymax)
    y_half = max(0.5 * (ymax - ymin), 1e-5)

    for cname in ("FrontMask", "BackColor"):
        if cname in mesh.color_attributes:
            mesh.color_attributes.remove(mesh.color_attributes[cname])
    col_mask = mesh.color_attributes.new(name="FrontMask", type="FLOAT_COLOR", domain="POINT")
    col_back = mesh.color_attributes.new(name="BackColor", type="FLOAT_COLOR", domain="POINT")

    pal_srgb = PALETTES[variant]
    pal = {k: (srgb_tuple_to_linear(v) if isinstance(v, tuple) else v) for k, v in pal_srgb.items()}
    hood_c, bun_c, bot_c, skin_c, boot_c = pal["hood"], pal["bun"], pal["bottom"], pal["skin"], pal["boot"]
    boot_top_zn = pal["boot_top_zn"]

    for i, v in enumerate(mesh.vertices):
        zn = (v.co.z - zmin) / dz
        ax = abs(v.co.x - x_mid)
        n_front = -float(v.normal.y)
        depth_front = -float(v.co.y - y_center) / y_half

        w_bun = 0.0
        if zn >= neck_zn + 0.14:
            # Keep round side cheeks of hood 100% clean hood color; paint ONLY the protruding 3D twin hair buns!
            r_hood_outer = 0.985 * r_hood
            t_dome = max(0.0, (zn - 0.73) / 0.255)
            hood_limit_x = r_hood_outer * math.sqrt(max(0.12, 1.0 - min(t_dome * t_dome, 0.88)))
            bun_cx = x_mid + (0.455 * dx if (v.co.x >= x_mid) else -0.455 * dx)
            bun_cz = zmin + 0.825 * dz
            d_bun = math.sqrt(
                ((v.co.x - bun_cx) / (0.105 * dx)) ** 2
                + ((v.co.y - y_bun_avg) / (0.125 * dx)) ** 2
                + ((v.co.z - bun_cz) / (0.095 * dz)) ** 2
            )
            side_back_only = 1.0 - smoothstep(0.14, 0.34, depth_front)
            w_bun_sphere = (1.0 - smoothstep(0.84, 1.04, d_bun)) * smoothstep(0.95 * r_hood, 1.01 * r_hood, ax) * side_back_only
            if 0.725 <= zn <= 0.925 and ax > (hood_limit_x - 0.015 * dx):
                ear_front_suppress = (
                    smoothstep(0.10, 0.28, depth_front)
                    if variant == "berry" and zn > 0.78
                    else smoothstep(0.22, 0.42, depth_front)
                )
                w_bun_dome = smoothstep(hood_limit_x - 0.008 * dx, hood_limit_x + 0.014 * dx, ax)
                w_bun = max(w_bun_dome * (1.0 - ear_front_suppress), w_bun_sphere)

        if zn >= neck_zn:
            # Subtle warm AO shading around bun-to-hood seam & lower hood neck crease for rich painterly 3D back!
            bun_seam_ao = 1.0 - 0.08 * (4.0 * w_bun * (1.0 - w_bun))
            base_c = lerp_rgb(hood_c, bun_c, w_bun)
            base_c = (base_c[0] * bun_seam_ao, base_c[1] * bun_seam_ao, base_c[2] * bun_seam_ao)
        else:
            w_hand = smoothstep(0.35 * dx, 0.38 * dx, ax) * (1.0 - smoothstep(neck_zn - 0.13, neck_zn - 0.09, zn))
            if pal["has_skirt"]:
                skirt_top = crotch_zn + 0.058
                skirt_bot = crotch_zn - 0.006
                w_sweater = smoothstep(skirt_top - 0.012, skirt_top + 0.012, zn)
                w_skirt = (1.0 - w_sweater) * smoothstep(skirt_bot - 0.010, skirt_bot + 0.010, zn)
                w_leg = 1.0 - w_sweater - w_skirt
                torso_leg_c = (
                    hood_c[0] * w_sweater + bot_c[0] * w_skirt + skin_c[0] * w_leg,
                    hood_c[1] * w_sweater + bot_c[1] * w_skirt + skin_c[1] * w_leg,
                    hood_c[2] * w_sweater + bot_c[2] * w_skirt + skin_c[2] * w_leg,
                )
            else:
                hem_zn = crotch_zn + 0.004
                w_sweater = smoothstep(hem_zn - 0.010, hem_zn + 0.010, zn)
                torso_leg_c = lerp_rgb(skin_c, hood_c, w_sweater)

            w_boot = 1.0 - smoothstep(boot_top_zn - 0.010, boot_top_zn + 0.010, zn)
            lower_c = lerp_rgb(torso_leg_c, boot_c, w_boot * (1.0 - w_hand))
            base_c = lerp_rgb(lower_c, skin_c, w_hand)

        px_v = bx0 + ((v.co.x - xmin) / dx) * (bx1 - bx0)
        py_v = by1 - ((v.co.z - zmin) / dz) * (by1 - by0)
        chin_y_px = float(fmeta.get("chin_y_1024", cy1 - 34.0))
        in_face_opening_2d = ((cx0 - 6.0) <= px_v <= (cx1 + 6.0)) and ((cy0 - 6.0) <= py_v <= (chin_y_px - 2.5))
        under_chin_zone = (abs(px_v - 512.0) <= 92.0) and ((chin_y_px - 4.0) <= py_v <= (chin_y_px + 20.0)) and (depth_front > 0.06)

        # Inside the front face/bangs opening (`depth_front > 0.14`), non-front steep 3D bang/side-lock walls use
        # clean region-matched hair-brown or warm peach skin (NEVER cream hood color & NEVER stretched 1px dark lines!)
        if in_face_opening_2d and depth_front > 0.14:
            if float(dom_raw[i]) > 0.22:
                base_c = (skin_c[0] * 0.92, skin_c[1] * 0.90, skin_c[2] * 0.89)
            else:
                base_c = (bun_c[0] * 0.86, bun_c[1] * 0.82, bun_c[2] * 0.78)
        elif under_chin_zone and float(v.normal.z) < -0.18:
            neck_shade = lerp_rgb(hood_c, skin_c, 0.38)
            base_c = (neck_shade[0] * 0.86, neck_shade[1] * 0.84, neck_shade[2] * 0.84)

        # Warm painterly studio normal/vertical shading on back (soft zenith highlight + gentle downward AO)
        up_light = 0.955 + 0.050 * zn + 0.025 * max(-0.5, float(v.normal.z))
        col_back.data[i].color = (
            min(1.0, base_c[0] * up_light),
            min(1.0, base_c[1] * up_light),
            min(1.0, base_c[2] * up_light),
            1.0,
        )

        is_sleeve_or_side = (zn < neck_zn) and (ax > 0.15 * dx)
        if in_face_opening_2d and depth_front > 0.14:
            # Fade out planar -Y projection on steep side/underside 3D bang walls so 1px ink lines never streak!
            down_guard = smoothstep(-0.72, -0.28, float(v.normal.z))
            w_n = smoothstep(0.18, 0.54, n_front) * down_guard
            w_d = smoothstep(0.14, 0.24, depth_front)
        elif under_chin_zone:
            # Prevent downward-facing underside of 3D chin from projecting bright white/cream collar from -Y!
            chin_down_guard = smoothstep(-0.50, -0.08, float(v.normal.z))
            w_n = smoothstep(0.36, 0.64, n_front) * chin_down_guard
            w_d = smoothstep(-0.10, 0.08, depth_front)
        elif is_sleeve_or_side:
            up_ok = smoothstep(-0.32, -0.02, float(v.normal.z))
            w_n = smoothstep(0.48, 0.72, n_front) * up_ok
            w_d = smoothstep(-0.08, 0.10, depth_front)
        else:
            # Also allow steep 3D relief walls on front collar bow / charm / pocket (`depth_front > 0.28`) to keep front color!
            relief_front_boost = smoothstep(0.24, 0.42, depth_front) * smoothstep(-0.20, 0.10, n_front)
            w_n = max(smoothstep(0.32, 0.60, n_front), relief_front_boost)
            w_d = smoothstep(-0.16, 0.04, depth_front)
        bun_suppress = 1.0 - smoothstep(0.20, 0.50, w_bun)
        w_fm = w_n * w_d * bun_suppress
        col_mask.data[i].color = (w_fm, w_fm, w_fm, 1.0)

    # 2-pass attribute smoothing
    for _ in range(2):
        prev_bc = [tuple(col_back.data[i].color) for i in range(n_verts)]
        prev_fm = [float(col_mask.data[i].color[0]) for i in range(n_verts)]
        for i, nbrs in enumerate(adj):
            if not nbrs:
                continue
            inv = 0.35 / len(nbrs)
            col_back.data[i].color = (
                0.65 * prev_bc[i][0] + inv * sum(prev_bc[n][0] for n in nbrs),
                0.65 * prev_bc[i][1] + inv * sum(prev_bc[n][1] for n in nbrs),
                0.65 * prev_bc[i][2] + inv * sum(prev_bc[n][2] for n in nbrs),
                1.0,
            )
            fm = 0.65 * prev_fm[i] + inv * sum(prev_fm[n] for n in nbrs)
            col_mask.data[i].color = (fm, fm, fm, 1.0)

    mat_bake = bpy.data.materials.new(name="BakeMat2048")
    mat_bake.use_nodes = True
    nt = mat_bake.node_tree
    nt.nodes.clear()

    n_uv_proj = nt.nodes.new("ShaderNodeUVMap")
    n_uv_proj.uv_map = "UVProj"
    n_tex_f = nt.nodes.new("ShaderNodeTexImage")
    n_tex_f.image = bpy.data.images.load(str(front_2048_png))
    n_tex_f.extension = "EXTEND"

    n_attr_back = nt.nodes.new("ShaderNodeAttribute")
    n_attr_back.attribute_name = "BackColor"
    n_attr_mask = nt.nodes.new("ShaderNodeAttribute")
    n_attr_mask.attribute_name = "FrontMask"

    n_mix = nt.nodes.new("ShaderNodeMix")
    n_mix.data_type = "RGBA"
    n_mix.blend_type = "MIX"
    n_emit = nt.nodes.new("ShaderNodeEmission")
    n_out = nt.nodes.new("ShaderNodeOutputMaterial")

    bake_img = bpy.data.images.new(name=f"mochi_{variant}_albedo_2048", width=BAKE_RES, height=BAKE_RES, alpha=False)
    n_target = nt.nodes.new("ShaderNodeTexImage")
    n_target.image = bake_img

    nt.links.new(n_uv_proj.outputs["UV"], n_tex_f.inputs["Vector"])
    nt.links.new(n_attr_mask.outputs["Fac"], n_mix.inputs["Factor"])
    nt.links.new(n_attr_back.outputs["Color"], n_mix.inputs[6])
    nt.links.new(n_tex_f.outputs["Color"], n_mix.inputs[7])
    nt.links.new(n_mix.outputs[2], n_emit.inputs["Color"])
    nt.links.new(n_emit.outputs["Emission"], n_out.inputs["Surface"])

    for node in nt.nodes:
        node.select = False
    n_target.select = True
    nt.nodes.active = n_target

    mesh.materials.clear()
    mesh.materials.append(mat_bake)
    mesh.uv_layers.active = uv_main
    mesh.uv_layers.active_index = 0
    uv_main.active_render = True

    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 1
    scene.render.threads_mode = "AUTO"
    scene.render.bake.use_clear = True
    scene.render.bake.margin = 8
    scene.render.bake.margin_type = "EXTEND"

    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj

    print(f"[{variant}] Baking {BAKE_RES}x{BAKE_RES} ultra-crisp UV albedo texture ...", flush=True)
    bpy.ops.object.bake(type="EMIT")

    # 64-pass 8-neighbor dilation across unbaked UV gutter texels
    px = np.array(bake_img.pixels[:], dtype=np.float32).reshape((BAKE_RES, BAKE_RES, 4))
    rgb_px = px[:, :, :3]
    known = rgb_px.max(axis=2) > 0.020
    offsets = [
        (-1, 0, 1.0), (1, 0, 1.0), (0, -1, 1.0), (0, 1, 1.0),
        (-1, -1, 0.7), (-1, 1, 0.7), (1, -1, 0.7), (1, 1, 0.7),
    ]
    for _ in range(64):
        if known.all():
            break
        p_rgb = np.pad(rgb_px, ((1, 1), (1, 1), (0, 0)), mode="edge")
        p_k = np.pad(known.astype(np.float32), 1, mode="constant", constant_values=0.0)
        acc_c = np.zeros_like(rgb_px)
        acc_w = np.zeros(known.shape, dtype=np.float32)
        for dy_o, dx_o, w_o in offsets:
            sy = slice(1 + dy_o, BAKE_RES + 1 + dy_o)
            sx = slice(1 + dx_o, BAKE_RES + 1 + dx_o)
            kw = p_k[sy, sx] * w_o
            acc_c += p_rgb[sy, sx] * kw[:, :, None]
            acc_w += kw
        fill = (~known) & (acc_w > 0.0)
        if not fill.any():
            break
        rgb_px[fill] = acc_c[fill] / acc_w[fill, None]
        known[fill] = True
    if (~known).any():
        rgb_px[~known] = np.array(pal_srgb["hood"], dtype=np.float32)

    px[:, :, :3] = np.clip(rgb_px, 0.0, 1.0)
    px[:, :, 3] = 1.0
    bake_img.pixels[:] = px.ravel().tolist()

    baked_png_path = tex_dir / f"baked_albedo_2048_{variant}.png"
    bake_img.filepath_raw = str(baked_png_path)
    bake_img.file_format = "PNG"
    bake_img.save()

    if "UVProj" in mesh.uv_layers:
        mesh.uv_layers.remove(mesh.uv_layers["UVProj"])
    for cname in ("FrontMask", "BackColor"):
        if cname in mesh.color_attributes:
            try:
                mesh.color_attributes.remove(mesh.color_attributes[cname])
            except RuntimeError:
                pass

    # -------------------------------------------------------------------------
    # Build `Mat_MochiBody` (Slot 0) & Seamless `Mat_MochiFacePlate` (Slot 1)!
    # -------------------------------------------------------------------------
    def make_matte_pbr_mat(mat_name: str, img_path: Path) -> bpy.types.Material:
        m = bpy.data.materials.new(name=mat_name)
        m.use_nodes = True
        mnt = m.node_tree
        mnt.nodes.clear()
        t_node = mnt.nodes.new("ShaderNodeTexImage")
        t_node.image = bpy.data.images.load(str(img_path))
        t_node.interpolation = "Linear"
        t_node.extension = "EXTEND"
        b_node = mnt.nodes.new("ShaderNodeBsdfPrincipled")
        b_node.inputs["Roughness"].default_value = 0.88
        b_node.inputs["Metallic"].default_value = 0.0
        if "Specular IOR Level" in b_node.inputs:
            b_node.inputs["Specular IOR Level"].default_value = 0.15
        elif "Specular" in b_node.inputs:
            b_node.inputs["Specular"].default_value = 0.15
        o_node = mnt.nodes.new("ShaderNodeOutputMaterial")
        mnt.links.new(t_node.outputs["Color"], b_node.inputs["Base Color"])
        mnt.links.new(b_node.outputs["BSDF"], o_node.inputs["Surface"])
        return m

    mat_body = make_matte_pbr_mat("Mat_MochiBody", baked_png_path)
    mat_faceplate = make_matte_pbr_mat("Mat_MochiFacePlate", atlas_png)

    mesh.materials.clear()
    mesh.materials.append(mat_body)       # Slot 0
    mesh.materials.append(mat_faceplate)  # Slot 1

    # Classify the contiguous front Face + Lower-Bangs + Side-Locks window onto Slot 1 (`Mat_MochiFacePlate`):
    #   - Every cell of `mochi_face_atlas_<variant>.png` has 100.00% pixel-identical bangs, side-locks & outer 24px border!
    #   - Placing the `Mat_MochiFacePlate` boundary inside `[cx0 + 12 .. cx1 - 12] x [cy0 + 12 .. chin_y + 4]` (with
    #     `depth_front >= 0.16` and `poly.normal.y < 0.08` so 3D bang undersides are included!) puts 100% of the seam
    #     inside pixel-identical hair bangs, side-locks & chin outline — ZERO zig-zag seam near eyes or bang tips!
    n_polys = len(mesh.polygons)
    is_fp_poly = [False] * n_polys
    chin_y_lim = min(cy1 - 16.0, float(fmeta.get("chin_y_1024", cy1 - 34.0)) - 3.5)

    for pidx, poly in enumerate(mesh.polygons):
        # Strictly exclude steep 3D bang side-cliffs (`normal.y >= -0.44`) & downward under-chin shelves (`normal.z <= -0.56`)
        if float(poly.normal.y) >= -0.44 or float(poly.normal.z) <= -0.56:
            continue
        ok = True
        for vi in poly.vertices:
            v_obj = mesh.vertices[vi]
            co = v_obj.co
            depth_v = -float(co.y - y_center) / y_half
            if depth_v < 0.22 or (-float(v_obj.normal.y)) < 0.32 or float(v_obj.normal.z) <= -0.62:
                ok = False
                break
            px_r = bx0 + ((co.x - xmin) / dx) * (bx1 - bx0)
            py_r = by1 - ((co.z - zmin) / dz) * (by1 - by0)
            if not ((cx0 + 14.0) <= px_r <= (cx1 - 14.0) and (cy0 + 14.0) <= py_r <= chin_y_lim):
                ok = False
                break
        if ok:
            is_fp_poly[pidx] = True

    # 2-pass topological majority cleanup across shared polygon edges so FacePlate boundary is super clean
    edge_to_polys: dict[tuple[int, int], list[int]] = {}
    for pidx, poly in enumerate(mesh.polygons):
        pvs = list(poly.vertices)
        for k in range(len(pvs)):
            ek = (min(pvs[k], pvs[(k + 1) % len(pvs)]), max(pvs[k], pvs[(k + 1) % len(pvs)]))
            edge_to_polys.setdefault(ek, []).append(pidx)

    poly_nbrs: list[list[int]] = [[] for _ in range(n_polys)]
    for plist in edge_to_polys.values():
        if len(plist) == 2:
            poly_nbrs[plist[0]].append(plist[1])
            poly_nbrs[plist[1]].append(plist[0])

    for _ in range(2):
        nxt_fp = list(is_fp_poly)
        for pidx, nbs in enumerate(poly_nbrs):
            if len(nbs) >= 3:
                fp_cnt = sum(1 for nb in nbs if is_fp_poly[nb])
                if is_fp_poly[pidx] and fp_cnt == 0:
                    nxt_fp[pidx] = False
                elif (not is_fp_poly[pidx]) and fp_cnt >= (len(nbs) - 1):
                    # Fill any 1-triangle peninsula/hole surrounded on >=2 of 3 edges by FacePlate (only if forward-facing!)
                    p_cand = mesh.polygons[pidx]
                    if (
                        float(p_cand.normal.y) < -0.40
                        and float(p_cand.normal.z) > -0.56
                        and all((-float(mesh.vertices[vi].co.y - y_center) / y_half) >= 0.20 for vi in p_cand.vertices)
                    ):
                        nxt_fp[pidx] = True
        is_fp_poly = nxt_fp

    # Assign Material Slot 1 & exact orthographic planar UVs into Cell `(col=0, row=0)` (`neutral`) of 2048x1024 atlas!
    # Cell `(0, 0)` top-left `[0..512, 0..512]`:
    #   glTF UV: u in [0.0, 0.25], v_gltf in [0.0, 0.5]
    #   Blender UV: u in [0.0, 0.25], v_blender = 1.0 - v_gltf in [0.5, 1.0]
    uv_data = mesh.uv_layers["UVMap"].data
    fp_poly_count = 0
    c_span_x = max(cx1 - cx0, 1.0)
    c_span_y = max(cy1 - cy0, 1.0)

    for pidx, poly in enumerate(mesh.polygons):
        if not is_fp_poly[pidx]:
            poly.material_index = 0
            continue
        poly.material_index = 1
        fp_poly_count += 1
        for li in poly.loop_indices:
            co = mesh.vertices[mesh.loops[li].vertex_index].co
            px_r = bx0 + ((co.x - xmin) / dx) * (bx1 - bx0)
            py_r = by1 - ((co.z - zmin) / dz) * (by1 - by0)
            tx_c = clamp((px_r - cx0) / c_span_x, 2.0 / 512.0, 510.0 / 512.0)
            ty_c = clamp((py_r - cy0) / c_span_y, 2.0 / 512.0, 510.0 / 512.0)
            u_bl = tx_c * 0.25
            v_bl = 1.0 - (ty_c * 0.50)
            uv_data[li].uv = (u_bl, v_bl)

    if fp_poly_count < 80:
        raise RuntimeError(f"[{variant}] Mat_MochiFacePlate had too few polygons ({fp_poly_count})!")

    # Compute exact 3D eye & mouth positions for headset boom mic & morph targets
    def ref_px_to_3d_xz(px_q: float, py_q: float) -> tuple[float, float]:
        x3 = xmin + ((px_q - bx0) / max(bx1 - bx0, 1.0)) * dx
        z3 = zmin + ((by1 - py_q) / max(by1 - by0, 1.0)) * dz
        return x3, z3

    mx3, mz3 = ref_px_to_3d_xz(fmeta["mouth_1024"][0], fmeta["mouth_1024"][1])
    elx3, elz3 = ref_px_to_3d_xz(fmeta["eye_r_1024"][0], fmeta["eye_r_1024"][1])  # +X char left = viewer right
    erx3, erz3 = ref_px_to_3d_xz(fmeta["eye_l_1024"][0], fmeta["eye_l_1024"][1])  # -X char right = viewer left

    face_meta_out = {
        "variant": variant,
        "face_mode": "SEAMLESS_SPLIT_MAT_MOCHIFACEPLATE_4X2_ATLAS",
        "atlas_file": f"mochi_face_atlas_{variant}.png",
        "atlas_size": [2048, 1024],
        "cell_size": [512, 512],
        "grid_cols_rows": [4, 2],
        "uv_repeat": [0.25, 0.5],
        "cells": fmeta["cells"],
        "crop_box_1024": fmeta["crop_box_1024"],
        "faceplate_polygons": fp_poly_count,
        "total_polygons": n_polys,
        "skin_hex": "#FFE9D1",
        "mouth_3d": Vector((mx3, ymin, mz3)),
        "eye_l_3d": Vector((elx3, ymin, elz3)),
        "eye_r_3d": Vector((erx3, ymin, erz3)),
    }
    print(
        f"[{variant}] Seamless Mat_MochiFacePlate ready: faceplate_tris={fp_poly_count}/{n_polys}, "
        f"atlas={atlas_png.name}, Z=[{zmin:.4f}, {zmax:.4f}]m",
        flush=True,
    )
    return obj, face_meta_out, dom_smooth


def add_v3_morph_targets_and_soft_normals(mesh_obj: bpy.types.Object, face_meta: dict, lm: dict, dom_smooth: np.ndarray):
    """Add `Basis` + `cheek_puff`, `mouth_open`, `ear_droop` Shape Keys on the single welded mesh
    (giving 0.000mm seam continuity between `Mat_MochiBody` & `Mat_MochiFacePlate`!), then apply
    Spherized Soft Face Normals smoothly feathered across the face skin oval!
    """
    mesh = mesh_obj.data
    neck_z = lm["neck_z"]
    mouth_z = face_meta["mouth_3d"].z
    head_vs = [v.co for v in mesh.vertices if v.co.z > neck_z]
    y_head_center = 0.5 * (min(v.y for v in head_vs) + max(v.y for v in head_vs)) if head_vs else 0.01

    if mesh.shape_keys:
        mesh_obj.shape_key_clear()
    sk_basis = mesh_obj.shape_key_add(name="Basis", from_mix=False)
    sk_basis.interpolation = "KEY_LINEAR"

    sk_puff = mesh_obj.shape_key_add(name="cheek_puff", from_mix=False)
    sk_open = mesh_obj.shape_key_add(name="mouth_open", from_mix=False)
    sk_droop = mesh_obj.shape_key_add(name="ear_droop", from_mix=False)

    for idx, v in enumerate(mesh.vertices):
        co = v.co
        ax = abs(co.x)
        sx = 1.0 if co.x >= 0.0 else -1.0
        front_w = smoothstep(y_head_center + 0.02, y_head_center - 0.045, co.y)

        # 1) cheek_puff: chubby lower cheeks puffing outward +22mm smoothly!
        if 0.020 < ax < 0.142 and (mouth_z - 0.046) < co.z < (mouth_z + 0.064) and front_w > 0.0:
            wx = cos_bell(ax, 0.020, 0.142)
            wz = cos_bell(co.z, mouth_z - 0.046, mouth_z + 0.064)
            wp = wx * wz * front_w
            sk_puff.data[idx].co = co + Vector((sx * 0.85, -0.45, -0.10)) * (0.0225 * wp)

        # 2) mouth_open: smooth lower chin/jaw drop (-9.5mm)
        z_jaw_lo = neck_z - 0.015
        z_jaw_hi = mouth_z + 0.008
        if ax < 0.068 and z_jaw_lo < co.z < z_jaw_hi and front_w > 0.0:
            wx_m = cos_bell(ax, -0.068, 0.068)
            wz_m = smoothstep(z_jaw_lo, z_jaw_lo + 0.030, co.z) * (1.0 - smoothstep(mouth_z - 0.015, z_jaw_hi, co.z))
            wm = wx_m * wz_m * front_w
            sk_open.data[idx].co = co + Vector((0.0, 0.0030 * wm, -0.0095 * wm))

        # 3) ear_droop: droop upper 3D hood bear/bunny ears downward & outward (-27mm)
        if co.z > (neck_z + 0.235) and ax > 0.075:
            bun_guard = 1.0 - smoothstep(0.195, 0.245, ax) * (1.0 - smoothstep(0.81, 0.87, co.z))
            we = smoothstep(neck_z + 0.235, 0.93, co.z) * smoothstep(0.075, 0.135, ax) * max(0.0, bun_guard)
            if we > 0.001:
                sk_droop.data[idx].co = co + Vector((sx * 0.014 * we, 0.0, -0.027 * we))

    for sk in (sk_puff, sk_open, sk_droop):
        sk.value = 0.0

    # Spherized Soft Face Normals across the face skin oval (0% at hair/chin seam -> 72% across cheeks & eyes!)
    sphere_center = Vector((0.0, y_head_center + 0.055, mouth_z + 0.045))
    custom_normals = []
    for idx, v in enumerate(mesh.vertices):
        n_geom = v.normal.normalized() if v.normal.length > 1e-6 else Vector((0.0, -1.0, 0.0))
        ds = float(dom_smooth[idx]) if idx < len(dom_smooth) else 0.0
        if ds > 0.04:
            n_sph = (v.co - sphere_center).normalized()
            w_sph = 0.72 * smoothstep(0.04, 0.60, ds)
            n_out = n_geom.lerp(n_sph, w_sph).normalized()
        else:
            n_out = n_geom
        custom_normals.append(n_out)

    mesh.normals_split_custom_set_from_vertices(custom_normals)


def build_v3_sleek_headset_prop(mesh_obj: bpy.types.Object, arm_obj: bpy.types.Object, variant: str, face_meta: dict, lm: dict):
    """Build sleek elliptical-arch 3D Pastel Cat-Ear Gaming Headset (`Headset_Prop`) fitted around the
    authentic Cloud-3D hood (zero waviness over `berry`'s lop-bunny ears, weighted 100% to `Head`).
    """
    neck_z = lm["neck_z"]
    mouth_z = face_meta["mouth_3d"].z
    z_cup = neck_z + 0.132
    # Position headband plane comfortably in front of the rear-side twin hair buns (`y_cup=-0.056, y_crown=-0.098`)
    y_cup = -0.056
    y_crown = -0.098

    n_arch = 37
    raw_radii, dirs, origins_c = [], [], []
    for i in range(n_arch):
        theta = math.radians(-92.0 + (184.0 * i / float(n_arch - 1)))
        y_plane = y_cup + (y_crown - y_cup) * (max(0.0, math.cos(theta)) ** 1.35)
        c_pt = Vector((0.0, y_plane, z_cup))
        d_out = Vector((math.sin(theta), (y_plane - y_cup) * 0.22, math.cos(theta))).normalized()
        origins_c.append(c_pt)
        dirs.append(d_out)

        best_r = 0.200
        hit_any = False
        for dy_probe in (-0.036, -0.018, 0.0, 0.018, 0.036):
            for dth in (-3.5, 0.0, 3.5):
                th_p = theta + math.radians(dth)
                d_probe = Vector((math.sin(th_p), (y_plane - y_cup) * 0.22, math.cos(th_p))).normalized()
                p_c = c_pt + Vector((0.0, dy_probe, 0.0))
                far_pt = p_c + d_probe * 0.52
                hit, loc, _, _ = mesh_obj.ray_cast(far_pt, -d_probe)
                if hit:
                    hit_any = True
                    best_r = max(best_r, (loc - p_c).length)
        raw_radii.append(clamp(best_r, 0.195, 0.350) if hit_any else 0.235)

    # Fit smooth analytical elliptical arch strictly clearing the full raycast envelope + inner pad thickness (`>= 16mm`)
    r_arr = np.array(raw_radii, dtype=np.float32)
    r_side_base = float(max(r_arr[0], r_arr[-1])) + 0.012
    r_crown_req = r_side_base + 0.026
    for i in range(2, n_arch - 2):
        theta = math.radians(-92.0 + (184.0 * i / float(n_arch - 1)))
        c_w = max(0.12, abs(math.cos(theta)) ** 1.15)
        needed = r_side_base + ((float(r_arr[i]) + 0.0165) - r_side_base) / c_w
        r_crown_req = max(r_crown_req, needed)
    r_crown_req = min(r_crown_req, 0.365)

    r_smooth = []
    for i in range(n_arch):
        theta = math.radians(-92.0 + (184.0 * i / float(n_arch - 1)))
        c_w = max(0.0, math.cos(theta)) ** 1.15
        r_smooth.append(r_side_base + (r_crown_req - r_side_base) * c_w)

    arch_outer_pts = [origins_c[i] + dirs[i] * float(r_smooth[i]) for i in range(n_arch)]
    arch_inner_pts = [origins_c[i] + dirs[i] * float(r_smooth[i] - 0.0042) for i in range(n_arch)]

    bm = bmesh.new()
    _add_swept_tube(bm, arch_outer_pts, [(0.015, 0.0055)] * n_arch, mat_index=0, n_ring=12, cap_ends=True)
    _add_swept_tube(bm, arch_inner_pts[3:-3], [(0.0115, 0.0035)] * (n_arch - 6), mat_index=1, n_ring=10, cap_ends=True)

    cup_r_pos = origins_c[0] + dirs[0] * (r_side_base - 0.003)
    cup_l_pos = origins_c[-1] + dirs[-1] * (r_side_base - 0.003)
    _add_earcup_assembly(bm, sign=-1.0, cup_base=cup_r_pos)
    _add_earcup_assembly(bm, sign=+1.0, cup_base=cup_l_pos)

    fwd_ear = Vector((0.0, -1.0, 0.08)).normalized()
    for idx_ear in (int(n_arch * 0.36), int(n_arch * 0.64)):
        base_e = arch_outer_pts[idx_ear] + dirs[idx_ear] * 0.003
        up_out = dirs[idx_ear].normalized()
        tang = (arch_outer_pts[idx_ear + 1] - arch_outer_pts[idx_ear - 1]).normalized()
        _add_cat_ear(bm, base_e, up_out, tang, fwd_ear)

    p0 = cup_l_pos + Vector((0.012, -0.018, -0.022))
    p1 = Vector((cup_l_pos.x - 0.015, -0.105, mouth_z + 0.012))
    p2 = Vector((0.145, -0.156, mouth_z - 0.004))
    p3 = Vector((0.082, -0.160, mouth_z - 0.004))

    boom_pts = []
    for i in range(14):
        t = i / 13.0
        mt = 1.0 - t
        boom_pts.append((mt ** 3) * p0 + 3.0 * (mt ** 2) * t * p1 + 3.0 * mt * (t ** 2) * p2 + (t ** 3) * p3)
    _add_swept_tube(bm, boom_pts, [(0.0038, 0.0038)] * 14, mat_index=0, n_ring=10, cap_ends=True)

    mic_tip_pts = [
        p3 + Vector((0.012, 0.002, 0.0)),
        p3 + Vector((0.004, 0.0, 0.0)),
        p3 + Vector((-0.006, -0.001, 0.0)),
        p3 + Vector((-0.012, -0.001, 0.0)),
    ]
    _add_swept_tube(
        bm, mic_tip_pts,
        [(0.0045, 0.0045), (0.0078, 0.0072), (0.0078, 0.0072), (0.0042, 0.0042)],
        mat_index=2, n_ring=12, cap_ends=True,
    )

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.normal_update()

    hs_mesh = bpy.data.meshes.new(f"Headset_Prop_Mesh_{variant}")
    bm.to_mesh(hs_mesh)
    bm.free()

    for mat in _create_headset_materials():
        hs_mesh.materials.append(mat)

    hs_obj = bpy.data.objects.new("Headset_Prop", hs_mesh)
    bpy.context.collection.objects.link(hs_obj)
    hs_obj.parent = arm_obj
    arm_mod = hs_obj.modifiers.new(name="Armature", type="ARMATURE")
    arm_mod.object = arm_obj
    vg_head = hs_obj.vertex_groups.new(name="Head")
    vg_head.add(list(range(len(hs_mesh.vertices))), 1.0, "REPLACE")

    print(
        f"  [Headset_Prop {variant}] verts={len(hs_mesh.vertices)}, faces={len(hs_mesh.polygons)}, "
        f"cup_x=±{cup_l_pos.x:.3f}m, crown_z={arch_outer_pts[n_arch // 2].z:.3f}m",
        flush=True,
    )
    return hs_obj
