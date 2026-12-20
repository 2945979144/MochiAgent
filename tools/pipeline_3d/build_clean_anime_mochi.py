"""Pure Blender 4.2 Catmull-Clark Subdivision-Surface Anime Chibi Character Builder (`派蒙 / 粘土人` Standard).

Builds porcelain-smooth, quad-topology 3D chibi Mochi characters for all 3 outfits:
  - `classic`  : Warm Cream Bear Hoodie + 3D Amber Ribbon Bow + Chestnut Ankle Boots
  - `berry`    : Pastel Pink Lop-Bunny Hoodie + 3D Cream Bow & Red Strawberry Charm + 16-Pleat Cream Skirt + Rose Boots
  - `lavender` : Pastel Lavender Sleepy-Bear Cardigan Hoodie + 3D Gold Moon-Star Charm & Star Buttons + Cream Shorts + Fluffy Slippers

Outputs 4 distinct clean submeshes under the 19-bone Chibi Armature:
  1. `Mochi_Face`  (`Mat_MochiFace`, Subsurf L3, Opaque, Spherized Normals, Direct Canonical Face UVs — ZERO floating overlay!)
  2. `Mochi_Hair`  (`Mat_MochiHair`, Subsurf L2, 9 3D Sculpted Bangs + Cheek Side-Locks + Coiled Twin-Buns)
  3. `Mochi_Body`  (`Mat_MochiBody`, Subsurf L2, Double-Walled Plush Hood + Ears + Hoodie + Charm + Hands + Legs/Boots)
  4. `Headset_Prop` (`Mat_Headset_*`, 3D Pastel Cat-Ear Gaming Headset custom-fitted around smooth Subsurf hood)
"""
import math
from collections import defaultdict
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector

from mochi_anime_textures import (
    paint_anime_hair_texture,
    paint_body_outfit_atlas,
    paint_paimon_face_texture,
    tile_uv_box,
)
from mochi_v2_upgrades import (
    _add_cat_ear,
    _add_earcup_assembly,
    _add_swept_tube,
    _create_headset_materials,
)

# Canonical v2.1 Paimon/Nendoroid Face Coordinate Contract (maps 1:1 to 1024x1024 Three.js MochiFaceCanvas)
Z_CHIN = 0.5480
Z_FOREHEAD = 0.7750
Z_FACE_SPAN = Z_FOREHEAD - Z_CHIN  # 0.2270m
FACE_HALF_U_WIDTH = 0.1500         # u = 0.5 + (x / 0.150) * 0.5
STANDING_HEIGHT = 0.9600

# Part Tags on Mochi_Body for 100% Analytical Cross-Bleed-Free Skinning
PART_HOOD = 1
PART_EAR_L = 2
PART_EAR_R = 3
PART_TORSO = 4
PART_CHARM = 5
PART_SKIRT_SHORTS = 6
PART_ARM_L = 7
PART_ARM_R = 8
PART_LEG_L = 9
PART_LEG_R = 10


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


def cube_to_uniform_sphere(p: Vector) -> Vector:
    """Analytical uniform-aspect-ratio mapping from [-1, 1]^3 cube surface to unit sphere (zero corner bunching!)."""
    x, y, z = clamp(p.x, -1.0, 1.0), clamp(p.y, -1.0, 1.0), clamp(p.z, -1.0, 1.0)
    x2, y2, z2 = x * x, y * y, z * z
    sx = x * math.sqrt(max(0.0, 1.0 - 0.5 * y2 - 0.5 * z2 + (y2 * z2) / 3.0))
    sy = y * math.sqrt(max(0.0, 1.0 - 0.5 * z2 - 0.5 * x2 + (z2 * x2) / 3.0))
    sz = z * math.sqrt(max(0.0, 1.0 - 0.5 * x2 - 0.5 * y2 + (x2 * y2) / 3.0))
    v = Vector((sx, sy, sz))
    return v.normalized() if v.length > 1e-6 else Vector((0.0, -1.0, 0.0))


def make_opaque_textured_material(
    name: str,
    image: bpy.types.Image,
    roughness: float = 0.90,
    specular_ior_level: float = 0.12,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    n_tex = nt.nodes.new("ShaderNodeTexImage")
    n_tex.image = image
    n_tex.interpolation = "Linear"
    n_tex.extension = "EXTEND"

    n_bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    n_bsdf.inputs["Roughness"].default_value = roughness
    n_bsdf.inputs["Metallic"].default_value = 0.0
    if "Specular IOR Level" in n_bsdf.inputs:
        n_bsdf.inputs["Specular IOR Level"].default_value = specular_ior_level
    elif "Specular" in n_bsdf.inputs:
        n_bsdf.inputs["Specular"].default_value = specular_ior_level

    n_out = nt.nodes.new("ShaderNodeOutputMaterial")
    nt.links.new(n_tex.outputs["Color"], n_bsdf.inputs["Base Color"])
    nt.links.new(n_bsdf.outputs["BSDF"], n_out.inputs["Surface"])
    return mat


def apply_subsurf_modifier(obj: bpy.types.Object, levels: int):
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    mod = obj.modifiers.new(name="Subsurf", type="SUBSURF")
    mod.subdivision_type = "CATMULL_CLARK"
    mod.levels = levels
    mod.render_levels = levels
    if hasattr(mod, "uv_smooth"):
        mod.uv_smooth = "PRESERVE_BOUNDARIES"
    bpy.ops.object.modifier_apply(modifier=mod.name)
    for poly in obj.data.polygons:
        poly.use_smooth = True
    bpy.ops.object.shade_smooth()


def assign_box_uv_to_faces(
    faces: list[bmesh.types.BMFace],
    uv_layer,
    tile_rc: tuple[int, int],
    mode: str = "front_xz",
    bounds: tuple[float, float, float, float] = None,
):
    """Map a list of BMesh faces cleanly inside the safe padded interior of a 4x4 atlas tile."""
    u0, v0, u1, v1 = tile_uv_box(tile_rc[0], tile_rc[1])
    uc = 0.5 * (u0 + u1)
    vc = 0.5 * (v0 + v1)
    du = u1 - u0
    dv = v1 - v0

    if mode == "solid":
        for f in faces:
            for loop in f.loops:
                loop[uv_layer].uv = (uc, vc)
        return

    if bounds is None:
        xs, zs = [], []
        for f in faces:
            for loop in f.loops:
                co = loop.vert.co
                if mode == "cyl_z":
                    ang = math.atan2(co.x, -co.y) / (2.0 * math.pi) + 0.5
                    xs.append(ang)
                else:
                    xs.append(co.x)
                zs.append(co.z)
        xmin, xmax = (min(xs), max(xs)) if xs else (-0.1, 0.1)
        zmin, zmax = (min(zs), max(zs)) if zs else (0.0, 0.5)
    else:
        xmin, xmax, zmin, zmax = bounds

    xspan = max(xmax - xmin, 1e-5)
    zspan = max(zmax - zmin, 1e-5)
    for f in faces:
        for loop in f.loops:
            co = loop.vert.co
            if mode == "cyl_z":
                tx = clamp(math.atan2(co.x, -co.y) / (2.0 * math.pi) + 0.5, 0.0, 1.0)
            else:
                tx = clamp((co.x - xmin) / xspan, 0.0, 1.0)
            tz = clamp((co.z - zmin) / zspan, 0.0, 1.0)
            loop[uv_layer].uv = (u0 + tx * du, v0 + tz * dv)


# =============================================================================
# 1. `Mochi_Face`: Subsurf Level-3 Porcelain Nendoroid/Paimon Head + Neck
# =============================================================================
def nendoroid_head_point(s_unit: Vector) -> Vector:
    """Deform unit sphere point (-Y front, +Z up, ±X sides) into True Genshin Paimon / Anime Chibi face contour:
      - z in [0.548, 0.775]: slightly narrower upper temples, swelling gently into plump lower baby-cheeks
        (`婴儿肥下颊苹果肌` around z ~ 0.56..0.61m), tapering into a delicate V-rounded anime chin (`精致微收小圆尖下巴`)!
      - Completely smooth porcelain eye plane (ZERO eye craters or brow ridges!)
      - Subtle 3.5mm central anime nose apex at v_blender = 0.348 (y_canvas = 668/1024, z = 0.6270m)!
    """
    sx, sy, sz = s_unit.x, s_unit.y, s_unit.z
    h = clamp(0.5 * (sz + 1.0), 0.0, 1.0)  # 0 at chin (0.548) -> 1 at crown (0.775)

    # Delicate V-rounded anime chin tip extension at bottom front center (kept strictly >= Z_CHIN = 0.5480)
    v_tip_weight = cos_bell(sx, -0.48, 0.48) * (1.0 - smoothstep(0.0, 0.22, h)) * (0.45 + 0.55 * max(0.0, -sy))
    # Lift outer jaw corners slightly relative to central chin tip so jawline forms a cute anime V-rounded curve!
    jaw_corner_lift = 0.011 * (1.0 - cos_bell(sx, -0.58, 0.58)) * cos_bell(h, 0.00, 0.26) * (0.4 + 0.6 * max(0.0, -sy))
    z = clamp(Z_CHIN + h * Z_FACE_SPAN + jaw_corner_lift - 0.002 * v_tip_weight, Z_CHIN, Z_FOREHEAD)

    # Classic Paimon anime face silhouette:
    #   - Gently tapered upper temples (h > 0.48)
    #   - Plump squishy lower baby-cheeks (`婴儿肥苹果肌`, peaking around h ~ 0.18..0.26 => z ~ 0.58..0.61m)
    #   - Delicate V-rounded chin taper at h < 0.18
    temple_taper = 1.0 - 0.095 * smoothstep(0.46, 0.90, h)
    baby_cheek_swell = 1.0 + 0.145 * cos_bell(h, 0.03, 0.46) * (0.65 + 0.35 * max(0.0, -sy))
    chin_v_taper = 0.76 + 0.24 * smoothstep(0.0, 0.20, h)
    rx = 0.143 * temple_taper * baby_cheek_swell * chin_v_taper
    x = sx * rx

    # Smooth wide porcelain front faceplate curve (C-infinity polynomial flattening on sy < 0)
    y_center = -0.006
    if sy < 0.0:
        sy_shaped = sy * (1.0 + 0.21 * (1.0 - sy * sy))
        ry_front = 0.116 * (1.0 + 0.075 * cos_bell(h, 0.04, 0.48)) * (0.94 + 0.06 * smoothstep(0.0, 0.16, h))
        y = y_center + sy_shaped * ry_front
        # Subtle 3.5mm central anime nose apex at exact v_blender = 0.348 (z_nose = 0.6270m, y_canvas = 668/1024)
        z_nose = Z_CHIN + 0.3477 * Z_FACE_SPAN
        w_nose = cos_bell(x, -0.015, 0.015) * cos_bell(z, z_nose - 0.017, z_nose + 0.017) * smoothstep(-0.02, -0.07, y)
        y -= 0.0041 * w_nose
    else:
        y = y_center + sy * 0.112 * temple_taper

    return Vector((x, y, z))


def build_mochi_face(variant: str, tex_dir: Path) -> tuple[bpy.types.Object, dict]:
    """Build `Mochi_Face` (`Subsurf levels = 3` total) with canonical direct UVs & opaque `Mat_MochiFace`."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=2.0)
    bmesh.ops.subdivide_edges(bm, edges=list(bm.edges), cuts=2, use_grid_fill=True)
    for v in bm.verts:
        s = cube_to_uniform_sphere(v.co)
        v.co = nendoroid_head_point(s)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    head_mesh = bpy.data.meshes.new(f"Mochi_Face_Mesh_{variant}")
    bm.to_mesh(head_mesh)
    bm.free()

    face_obj = bpy.data.objects.new("Mochi_Face", head_mesh)
    bpy.context.collection.objects.link(face_obj)

    apply_subsurf_modifier(face_obj, levels=2)
    z_mid_head = 0.5 * (Z_CHIN + Z_FOREHEAD)
    z_half_head = 0.5 * Z_FACE_SPAN
    for v in face_obj.data.vertices:
        rel = Vector((v.co.x / 0.143, (v.co.y + 0.006) / 0.114, (v.co.z - z_mid_head) / z_half_head))
        if rel.length > 1e-6:
            v.co = nendoroid_head_point(rel.normalized())
    apply_subsurf_modifier(face_obj, levels=1)

    # Append slender quad-subdivided Neck cylinder & cute small side Anime Ears into Mochi_Face
    bm2 = bmesh.new()
    bm2.from_mesh(face_obj.data)
    part_layer = bm2.faces.layers.int.new("face_part")  # 0 = main head, 1 = neck / ears (pure skin UV corner)
    for f in bm2.faces:
        f[part_layer] = 0

    # Neck quad tube (z = 0.486 .. 0.568m, tucked cleanly into lifted z_chin=0.548m & hoodie V-collar)
    n_seg_neck = 24
    neck_stations = [
        (0.486, 0.042, 0.039, -0.004),
        (0.506, 0.034, 0.032, -0.006),
        (0.528, 0.031, 0.029, -0.008),
        (0.548, 0.031, 0.029, -0.010),
        (0.568, 0.035, 0.033, -0.010),
    ]
    neck_rings = []
    for zn, rxn, ryn, ycn in neck_stations:
        ring = []
        for k in range(n_seg_neck):
            ang = (k / float(n_seg_neck)) * 2.0 * math.pi
            # Outward normal when winding counter-clockwise around +Z: (sin(ang), -cos(ang))
            pt = Vector((math.sin(ang) * rxn, ycn - math.cos(ang) * ryn, zn))
            ring.append(bm2.verts.new(pt))
        neck_rings.append(ring)

    for i in range(len(neck_rings) - 1):
        r0, r1 = neck_rings[i], neck_rings[i + 1]
        for k in range(n_seg_neck):
            kn = (k + 1) % n_seg_neck
            f = bm2.faces.new((r0[k], r0[kn], r1[kn], r1[k]))
            f[part_layer] = 1
            f.smooth = True

    # Cute small side Anime Ears peeking subtly behind cheek side-locks (|x| ~ 0.146..0.160m, z ~ 0.625..0.665m)
    for sign in (-1.0, 1.0):
        bm_ear = bmesh.new()
        bmesh.ops.create_cube(bm_ear, size=2.0)
        bmesh.ops.subdivide_edges(bm_ear, edges=list(bm_ear.edges), cuts=2, use_grid_fill=True)
        for v in bm_ear.verts:
            s = cube_to_uniform_sphere(v.co)
            ex = sign * (0.142 + 0.017 * max(-0.4, s.x * sign))
            ey = -0.012 + s.y * 0.012 - 0.004 * max(0.0, s.x * sign)
            ez = 0.644 + s.z * 0.022
            v.co = Vector((ex, ey, ez))
        bmesh.ops.recalc_face_normals(bm_ear, faces=bm_ear.faces)
        vert_map = {}
        for v in bm_ear.verts:
            vert_map[v.index] = bm2.verts.new(v.co)
        for f in bm_ear.faces:
            nf = bm2.faces.new([vert_map[v.index] for v in f.verts])
            nf[part_layer] = 1
            nf.smooth = True
        bm_ear.free()

    # Assign EXACT Canonical Direct Face UVs per polygon (ZERO front-to-back bridging streaks!)
    uv_layer = bm2.loops.layers.uv.verify()
    for f in bm2.faces:
        c = f.calc_center_median()
        if f[part_layer] == 0 and c.y < 0.020:
            for loop in f.loops:
                co = loop.vert.co
                u_b = clamp(0.5 + (co.x / FACE_HALF_U_WIDTH) * 0.5, 0.02, 0.98)
                v_b = clamp((co.z - Z_CHIN) / Z_FACE_SPAN, 0.02, 0.98)
                loop[uv_layer].uv = (u_b, v_b)
        else:
            # Back of head, neck, and small side ears map cleanly to pure #FFF0E2 porcelain skin corner
            for loop in f.loops:
                loop[uv_layer].uv = (0.03, 0.95)

    bm2.normal_update()
    bm2.to_mesh(face_obj.data)
    bm2.free()

    face_img = paint_paimon_face_texture(variant, tex_dir)
    mat_face = make_opaque_textured_material(
        "Mat_MochiFace",
        face_img,
        roughness=0.95,
        specular_ior_level=0.0,
    )
    face_obj.data.materials.clear()
    face_obj.data.materials.append(mat_face)

    # Exact canonical v2.1 UV report matching Three.js 1024x1024 MochiFaceCanvas
    # Eyes at canvas (306, 536) & (718, 536) [rx=142, ry=152], Nose (512, 668), Blush (205/819, 688), Mouth (512, 768)
    u_eye_r = round(306.0 / 1024.0, 4)
    u_eye_l = round(718.0 / 1024.0, 4)
    v_eye_gltf = round(536.0 / 1024.0, 4)
    v_eye_blender = round(1.0 - v_eye_gltf, 4)
    v_nose_gltf = round(668.0 / 1024.0, 4)
    v_mouth_gltf = round(768.0 / 1024.0, 4)
    v_mouth_blender = round(1.0 - v_mouth_gltf, 4)

    z_eye = Z_CHIN + v_eye_blender * Z_FACE_SPAN
    z_mouth = Z_CHIN + v_mouth_blender * Z_FACE_SPAN
    x_eye = (u_eye_l - 0.5) * (2.0 * FACE_HALF_U_WIDTH)

    face_meta = {
        "variant": variant,
        "face_mode": "DIRECT_OPAQUE_MAT_MOCHIFACE_V2_1_PAIMON",
        "skin_hex": "#FFF0E2",
        "z_chin": Z_CHIN,
        "z_forehead": Z_FOREHEAD,
        "u_half_width": FACE_HALF_U_WIDTH,
        "canvas_size": [1024, 1024],
        "canvas_eye_r_px": [306, 536],
        "canvas_eye_l_px": [718, 536],
        "canvas_eye_half_size_px": [142, 152],
        "canvas_eyebrow_y_range_px": [358, 386],
        "canvas_nose_px": [512, 668],
        "canvas_blush_px": [[205, 688], [819, 688]],
        "canvas_mouth_px": [512, 768],
        "uv_gltf_eye_r_viewer_left": [u_eye_r, v_eye_gltf],
        "uv_gltf_eye_l_viewer_right": [u_eye_l, v_eye_gltf],
        "uv_gltf_nose": [0.5000, v_nose_gltf],
        "uv_gltf_mouth": [0.5000, v_mouth_gltf],
        "uv_blender_eye_r_viewer_left": [u_eye_r, v_eye_blender],
        "uv_blender_eye_l_viewer_right": [u_eye_l, v_eye_blender],
        "uv_blender_mouth": [0.5000, v_mouth_blender],
        "mouth_3d": Vector((0.0, -0.120, z_mouth)),
        "eye_r_3d": Vector((-x_eye, -0.112, z_eye)),
        "eye_l_3d": Vector((+x_eye, -0.112, z_eye)),
    }
    print(
        f"  [Mochi_Face {variant}] verts={len(face_obj.data.vertices)}, quads={len(face_obj.data.polygons)} | "
        f"skin=#FFF0E2 | glTF UVs: Eye_R={(u_eye_r, v_eye_gltf)}, Eye_L={(u_eye_l, v_eye_gltf)}, Mouth={(0.5, v_mouth_gltf)}",
        flush=True,
    )
    return face_obj, face_meta


def apply_spherized_face_normals(face_obj: bpy.types.Object):
    """Transfer Genshin-standard Spherized Face Normals radiating from (0.0, +0.035, 0.655) across front face."""
    mesh = face_obj.data
    sphere_center = Vector((0.0, 0.035, 0.655))

    # Read clean base geometric vertex normals first
    if mesh.has_custom_normals:
        bpy.ops.object.select_all(action="DESELECT")
        face_obj.select_set(True)
        bpy.context.view_layer.objects.active = face_obj
        bpy.ops.mesh.customdata_custom_splitnormals_clear()

    custom_normals = []
    for v in mesh.vertices:
        co = v.co
        n_geom = v.normal.normalized() if v.normal.length > 1e-6 else Vector((0.0, -1.0, 0.0))
        n_sph = (co - sphere_center).normalized()
        # 100% spherized across front face (y < -0.025, z > 0.548), blending smoothly to geometric normal on neck/back
        w_front = smoothstep(0.025, -0.030, co.y)
        w_above_neck = smoothstep(0.544, 0.564, co.z)
        w_not_ear = 1.0 - smoothstep(0.136, 0.148, abs(co.x))
        w = w_front * w_above_neck * w_not_ear
        n_final = n_geom.lerp(n_sph, w).normalized()
        custom_normals.append(n_final)

    mesh.normals_split_custom_set_from_vertices(custom_normals)
    if not mesh.has_custom_normals:
        raise RuntimeError("Failed to set spherized custom split normals on Mochi_Face!")


# =============================================================================
# 2. `Mochi_Hair`: 3D Sculpted Layered Bangs, Side-Locks & Braided Twin-Buns
# =============================================================================
def _add_tapered_hair_lock(
    bm: bmesh.types.BMesh,
    uv_layer,
    path_pts: list[Vector],
    widths: list[float],
    thicks: list[float],
    outward_normals: list[Vector],
    u_slot: float,
):
    """Build a 6-sided sculpted lenticular anime hair lock (sharp lateral edges + plump front ridge)
    with longitudinal root-to-tip UVs (`v_blender = 1` at root -> `0` at tip for golden angel-ring highlight!).
    """
    n_pts = len(path_pts)
    n_ring = 6
    # Cross-section unit profile (x_side in [-1, 1], y_out in [-0.45, +1.0] so outer ridge is plump & back is flatter!)
    prof = [
        (-1.00, 0.00, 0.00),   # Left crisp edge
        (-0.48, 0.88, 0.25),   # Front-left ridge
        (0.48, 0.88, 0.50),    # Front-right ridge
        (1.00, 0.00, 0.75),    # Right crisp edge
        (0.45, -0.45, 0.88),   # Back-right
        (-0.45, -0.45, 1.00),  # Back-left
    ]

    rings = []
    for i in range(n_pts):
        p = path_pts[i]
        if i == 0:
            tang = (path_pts[1] - path_pts[0]).normalized()
        elif i == n_pts - 1:
            tang = (path_pts[-1] - path_pts[-2]).normalized()
        else:
            tang = (path_pts[i + 1] - path_pts[i - 1]).normalized()

        n_out = outward_normals[i].normalized()
        side = tang.cross(n_out)
        if side.length < 1e-5:
            side = Vector((1.0, 0.0, 0.0))
        else:
            side.normalize()
        n_ortho = side.cross(tang).normalized()
        if n_ortho.dot(n_out) < 0.0:
            n_ortho = -n_ortho

        hw = 0.5 * widths[i]
        th = thicks[i]
        rvs = []
        for px_s, py_o, _ in prof:
            rvs.append(bm.verts.new(p + side * (px_s * hw) + n_ortho * (py_o * th)))
        rings.append(rvs)

    for i in range(n_pts - 1):
        v_b0 = 1.0 - (i / float(n_pts - 1))
        v_b1 = 1.0 - ((i + 1) / float(n_pts - 1))
        r0, r1 = rings[i], rings[i + 1]
        for k in range(n_ring):
            kn = (k + 1) % n_ring
            f = bm.faces.new((r0[k], r0[kn], r1[kn], r1[k]))
            f.smooth = True
            u_a = clamp(u_slot + prof[k][2] * 0.10, 0.01, 0.99)
            u_b = clamp(u_slot + (1.0 if kn == 0 else prof[kn][2]) * 0.10, 0.01, 0.99)
            f.loops[0][uv_layer].uv = (u_a, v_b0)
            f.loops[1][uv_layer].uv = (u_b, v_b0)
            f.loops[2][uv_layer].uv = (u_b, v_b1)
            f.loops[3][uv_layer].uv = (u_a, v_b1)

    # Clean all-quad end caps (6-vert ring -> two quads: (0,1,2,3) and (0,3,4,5))
    r_root = rings[0]
    for q_idx in ((3, 2, 1, 0), (5, 4, 3, 0)):
        fr = bm.faces.new([r_root[j] for j in q_idx])
        fr.smooth = True
        for lp in fr.loops:
            lp[uv_layer].uv = (u_slot + 0.05, 0.98)

    r_tip = rings[-1]
    for q_idx in ((0, 1, 2, 3), (0, 3, 4, 5)):
        ft = bm.faces.new([r_tip[j] for j in q_idx])
        ft.smooth = True
        for lp in ft.loops:
            lp[uv_layer].uv = (u_slot + 0.05, 0.02)


def build_mochi_hair(face_obj: bpy.types.Object, variant: str, tex_dir: Path) -> bpy.types.Object:
    """Build `Mochi_Hair` (`Subsurf levels = 2`) with inner hair cap, 9 curved 3D front bangs hovering
    4.5–7.5mm in front of `Mochi_Face`, 2 cheek-framing side-locks, and 2 braided twin-buns with wisps!
    """
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.verify()

    # 1. Inner Hair Cap (covers upper crown, temples & back cranium inside hood; stops high above forehead z>0.75m!)
    bm_cap = bmesh.new()
    bmesh.ops.create_cube(bm_cap, size=2.0)
    bmesh.ops.subdivide_edges(bm_cap, edges=list(bm_cap.edges), cuts=3, use_grid_fill=True)
    to_del = []
    for f in bm_cap.faces:
        c = cube_to_uniform_sphere(f.calc_center_median())
        if (c.y < -0.15 and c.z < 0.74) or c.z < -0.45:
            to_del.append(f)
    if to_del:
        bmesh.ops.delete(bm_cap, geom=to_del, context="FACES")

    vmap = {}
    for v in bm_cap.verts:
        s = cube_to_uniform_sphere(v.co)
        p_head = nendoroid_head_point(s)
        # Tuck upper-front/temple hair cap slightly inward so it never grazes the narrowed bell-arched hood wall!
        p_tucked = Vector((p_head.x * 0.90, p_head.y * 0.94, p_head.z))
        n_dir = Vector((s.x * 0.5, max(0.0, s.y), max(0.0, s.z))).normalized() if Vector((s.x * 0.5, max(0.0, s.y), max(0.0, s.z))).length > 1e-5 else Vector((0, 0, 1))
        nv = bm.verts.new(p_tucked + n_dir * 0.0025)
        vmap[v.index] = nv
    for f in bm_cap.faces:
        nf = bm.faces.new([vmap[v.index] for v in f.verts])
        nf.smooth = True
        for lp in nf.loops:
            co = lp.vert.co
            u_c = clamp(0.5 + co.x * 2.2, 0.02, 0.98)
            v_c = clamp((co.z - 0.58) / 0.22, 0.15, 0.98)
            lp[uv_layer].uv = (u_c, v_c)
    bm_cap.free()

    # Helper: smooth front Y envelope of Mochi_Face (tucking cleanly under cozy bell-arched hood rim at z=0.774!)
    def surface_front_y(x_q: float, z_q: float) -> float:
        z_probe = min(z_q, 0.748)
        hit, loc, _, _ = face_obj.ray_cast(Vector((x_q, -0.45, z_probe)), Vector((0.0, 1.0, 0.0)))
        if hit and loc.y < 0.02:
            y_base = float(loc.y)
        else:
            ax_n = clamp(abs(x_q) / 0.144, 0.0, 1.0)
            y_base = -0.116 * math.sqrt(max(0.06, 1.0 - ax_n * ax_n * 0.84))
        if z_q > 0.748:
            t_hood = smoothstep(0.748, 0.792, z_q)
            ax_n = clamp(abs(x_q) / 0.140, 0.0, 1.0)
            y_hood_rim = -0.088 + 0.032 * (ax_n ** 2)
            y_base = y_base * (1.0 - t_hood) + y_hood_rim * t_hood
        return y_base

    # 2a. Continuous Sculpted 3D Upper Bang Fringe Base (`刘海底层柔和发帘`, z = 0.716..0.788m):
    #     Follows the bell-arched upper hood opening so ZERO gaps ever appear between bang roots!
    fringe_cols = 17
    fringe_rows = 6
    bm_fr = bmesh.new()
    uv_fr = bm_fr.loops.layers.uv.verify()
    front_grid, back_grid = [], []
    for jr in range(fringe_rows):
        tf = jr / float(fringe_rows - 1)
        f_row, b_row = [], []
        for ic in range(fringe_cols):
            uf = ic / float(fringe_cols - 1)
            ang_x = (uf - 0.5) * 2.0  # -1 .. +1
            px = ang_x * (0.114 + 0.018 * tf)
            z_root_col = 0.788 - 0.016 * (ang_x ** 2)
            z_hem = 0.718 + 0.010 * math.sin(abs(ang_x) * math.pi) - 0.018 * (abs(ang_x) ** 3)
            pz = z_root_col - (z_root_col - z_hem) * tf
            yf = surface_front_y(px, pz)
            th_curt = 0.0044 * (1.0 - 0.55 * (tf ** 1.6)) * (1.0 - 0.30 * (ang_x ** 4))
            y_back = yf - 0.0018 - 0.0014 * math.sin(tf * math.pi)
            y_front = y_back - th_curt
            f_row.append(bm_fr.verts.new(Vector((px, y_front, pz))))
            b_row.append(bm_fr.verts.new(Vector((px, y_back, pz))))
        front_grid.append(f_row)
        back_grid.append(b_row)

    for jr in range(fringe_rows - 1):
        v0 = 0.92 - 0.44 * (jr / float(fringe_rows - 1))
        v1 = 0.92 - 0.44 * ((jr + 1) / float(fringe_rows - 1))
        for ic in range(fringe_cols - 1):
            u0 = clamp(0.05 + 0.90 * (ic / float(fringe_cols - 1)), 0.02, 0.98)
            u1 = clamp(0.05 + 0.90 * ((ic + 1) / float(fringe_cols - 1)), 0.02, 0.98)
            ff = bm_fr.faces.new((front_grid[jr][ic], front_grid[jr + 1][ic], front_grid[jr + 1][ic + 1], front_grid[jr][ic + 1]))
            ff.smooth = True
            ff.loops[0][uv_fr].uv = (u0, v0)
            ff.loops[1][uv_fr].uv = (u0, v1)
            ff.loops[2][uv_fr].uv = (u1, v1)
            ff.loops[3][uv_fr].uv = (u1, v0)
            fb = bm_fr.faces.new((back_grid[jr][ic], back_grid[jr][ic + 1], back_grid[jr + 1][ic + 1], back_grid[jr + 1][ic]))
            fb.smooth = True
            for lp in fb.loops:
                lp[uv_fr].uv = (0.5, 0.80)

    for ic in range(fringe_cols - 1):
        bm_fr.faces.new((front_grid[0][ic], front_grid[0][ic + 1], back_grid[0][ic + 1], back_grid[0][ic])).smooth = True
        f_bot = bm_fr.faces.new((front_grid[-1][ic + 1], front_grid[-1][ic], back_grid[-1][ic], back_grid[-1][ic + 1]))
        f_bot.smooth = True
        for lp in f_bot.loops:
            lp[uv_fr].uv = (0.5, 0.48)
    for jr in range(fringe_rows - 1):
        bm_fr.faces.new((front_grid[jr + 1][0], front_grid[jr][0], back_grid[jr][0], back_grid[jr + 1][0])).smooth = True
        bm_fr.faces.new((front_grid[jr][fringe_cols - 1], front_grid[jr + 1][fringe_cols - 1], back_grid[jr + 1][fringe_cols - 1], back_grid[jr][fringe_cols - 1])).smooth = True

    bmesh.ops.recalc_face_normals(bm_fr, faces=bm_fr.faces)
    fmap_fr = {v.index: bm.verts.new(v.co) for v in bm_fr.verts}
    for f in bm_fr.faces:
        nf = bm.faces.new([fmap_fr[v.index] for v in f.verts])
        nf.smooth = True
        for k_l, lp in enumerate(nf.loops):
            lp[uv_layer].uv = f.loops[k_l][uv_fr].uv
    bm_fr.free()

    # 2b. Long, Sweeping Asymmetric Layered Paimon/Anime Front Bangs (`长空气中分主发束 + 自然弧度层次刘海`):
    #     - Graceful long central-parted hero lock sweeping down between her brows/eyes to z=0.646m (y_canvas~485px)!
    #     - Varied natural widths, gentle C-curved sweeps, delicate inward-curving tips overlapping outer brow tips!
    # (x_root, x_mid, x_tip, z_root, z_tip, w_max, th_max, mid_arch_mm, tip_taper_pow, u_slot)
    bang_specs = [
        (-0.078, -0.104, -0.114, 0.778, 0.662, 0.048, 0.0066, 0.0050, 1.85, 0.08),  # 1. Left outer brow sweeping lock
        (-0.054, -0.072, -0.080, 0.786, 0.688, 0.054, 0.0070, 0.0055, 2.25, 0.22),  # 2. Left over-eye arched plate
        (-0.028, -0.042, -0.045, 0.790, 0.674, 0.040, 0.0068, 0.0058, 1.95, 0.35),  # 3. Left inner-brow airy sweep
        (-0.007, -0.001, +0.008, 0.792, 0.646, 0.038, 0.0074, 0.0066, 1.55, 0.48),  # 4. HERO Long Central C-Curved Lock (to z=0.646m!)
        (+0.015, +0.024, +0.020, 0.790, 0.664, 0.032, 0.0066, 0.0058, 1.70, 0.58),  # 5. Center-right delicate airy wisp
        (+0.044, +0.062, +0.070, 0.786, 0.688, 0.056, 0.0070, 0.0055, 2.25, 0.72),  # 6. Right over-eye arched plate
        (+0.076, +0.102, +0.112, 0.778, 0.660, 0.050, 0.0066, 0.0050, 1.85, 0.86),  # 7. Right outer brow sweeping lock
    ]

    n_st = 11
    for xr, xm, xt, zr, zt, w_max, th_max, arch_m, t_pow, u_sl in bang_specs:
        pts, ws, ths, norms = [], [], [], []
        for i in range(n_st):
            t = i / float(n_st - 1)
            mt = 1.0 - t
            px = mt * mt * xr + 2.0 * mt * t * xm + t * t * xt
            pz = zr - (zr - zt) * (t ** 0.94)
            yf = surface_front_y(px, pz)
            # Delicate inward-curving anime tip (`内扣发尖`: arches out gently in mid-lock, curves softly inward to +2.2mm at tip!)
            clearance = 0.0026 + arch_m * math.sin(t * math.pi * 0.86) - 0.0008 * (t ** 2.2)
            py = yf - clearance
            pts.append(Vector((px, py, pz)))

            w_t = w_max * (0.90 + 0.14 * math.sin(t * math.pi * 0.65)) * (1.0 - 0.90 * (t ** t_pow))
            th_t = th_max * (0.70 + 0.32 * math.sin(t * math.pi)) * (1.0 - 0.78 * (t ** 1.9))
            ws.append(max(0.0024, w_t))
            ths.append(max(0.0014, th_t))
            norms.append(Vector((px * 2.0, -1.0, 0.14 * (1.0 - t))).normalized())

        _add_tapered_hair_lock(bm, uv_layer, pts, ws, ths, norms, u_sl)

    # 3. Lush, 2.2x Fuller Inward-Curving Cheek-Framing Side-Locks (`饱满内扣姬发鬓角`, |x| ~ 0.104..0.150m):
    #    Eliminates bare white side-face margins inside the hood and cradles her plump baby-cheeks down to z=0.544m!
    def safe_cheek_point(x_target: float, y_target: float, z_target: float, min_clear: float = 0.0055) -> Vector:
        c_axis = Vector((0.0, -0.012, z_target))
        p_des = Vector((x_target, y_target, z_target))
        d_vec = p_des - c_axis
        d_len = d_vec.length
        if d_len < 1e-5:
            return p_des
        d_unit = d_vec / d_len
        hit, loc, _, _ = face_obj.ray_cast(c_axis + d_unit * 0.35, -d_unit)
        if hit:
            r_face = (loc - c_axis).length
            if d_len < r_face + min_clear:
                return c_axis + d_unit * (r_face + min_clear)
        return p_des

    for sign, u_sl in ((-1.0, 0.10), (+1.0, 0.82)):
        side_defs = [
            # 3a) Main wide plush Hime/Paimon cheek-framing curtain lock (w_max = 0.060m, tucked cleanly inside lower hood lip!)
            (
                [
                    (0.096, -0.068, 0.756),
                    (0.114, -0.084, 0.712),
                    (0.124, -0.088, 0.664),
                    (0.123, -0.088, 0.616),
                    (0.112, -0.085, 0.578),
                    (0.094, -0.078, 0.550),  # Graceful inward curve cradling lower cheek cleanly behind lower hood lip!
                ],
                0.060,
                0.0086,
            ),
            # 3b) Overlapping deeper side-temple volume lock (strictly inside outer bell-hood shell in 90-deg side view!)
            (
                [
                    (0.102, -0.048, 0.742),
                    (0.120, -0.060, 0.694),
                    (0.127, -0.064, 0.642),
                    (0.122, -0.066, 0.594),
                    (0.106, -0.068, 0.558),
                ],
                0.038,
                0.0072,
            ),
            # 3c) Delicate playful inner cheek wisp hugging near outer blush!
            (
                [
                    (0.100, -0.080, 0.720),
                    (0.114, -0.092, 0.672),
                    (0.116, -0.093, 0.624),
                    (0.106, -0.090, 0.586),
                ],
                0.025,
                0.0054,
            ),
        ]
        for raw_pts, w_m, th_m in side_defs:
            ns = len(raw_pts)
            pts, ws, ths, norms = [], [], [], []
            for i, (xa, yy, zz) in enumerate(raw_pts):
                t = i / float(ns - 1)
                pts.append(safe_cheek_point(sign * xa, yy, zz, min_clear=0.0055 + th_m * 0.45))
                ws.append(max(0.0036, w_m * (0.94 + 0.10 * math.sin(t * math.pi * 0.7)) * (1.0 - 0.84 * (t ** 1.85))))
                ths.append(max(0.0018, th_m * (1.0 - 0.68 * (t ** 1.8))))
                norms.append(Vector((sign * 0.72, -0.69, 0.0)).normalized())
            _add_tapered_hair_lock(bm, uv_layer, pts, ws, ths, norms, u_sl)

    # 4. Nestled, Fluffy Soft Anime Twisted Twin-Buns (`|x| = 0.168m, z = 0.724m`, ~45% nestled in hood, ZERO dark snail rings!)
    for sign in (-1.0, 1.0):
        bun_c = Vector((sign * 0.168, 0.006, 0.724))

        # Sculpted fluffy 5-lobe twisted cloud bun (cuts=3 quad-sphere, compact radius ~0.064m)
        bm_bun = bmesh.new()
        bmesh.ops.create_cube(bm_bun, size=2.0)
        bmesh.ops.subdivide_edges(bm_bun, edges=list(bm_bun.edges), cuts=3, use_grid_fill=True)
        bmap = {}
        for v in bm_bun.verts:
            s = cube_to_uniform_sphere(v.co)
            ang_yz = math.atan2(s.z, -s.y)
            # Soft diagonal anime hair-twist lobes (gentle pillowy folds, zero protruding horn!)
            fluff = 1.0 + 0.072 * math.cos(5.0 * ang_yz - 2.0 * s.x * sign) * (1.0 - 0.35 * (s.x ** 2))
            pt = bun_c + Vector((s.x * 0.056 * fluff, s.y * 0.065 * fluff, s.z * 0.065 * fluff))
            bmap[v.index] = bm.verts.new(pt)
        for f in bm_bun.faces:
            nf = bm.faces.new([bmap[v.index] for v in f.verts])
            nf.smooth = True
            for lp in nf.loops:
                co = lp.vert.co
                # Map strictly to warm mid-chestnut + soft golden angel-ring sheen [0.32 .. 0.74] (ZERO dark tip/root rings!)
                u_b = clamp(0.5 + (co.y - bun_c.y) * 4.5, 0.06, 0.94)
                v_b = clamp(0.52 + (co.z - bun_c.z) * 3.1, 0.32, 0.74)
                lp[uv_layer].uv = (u_b, v_b)
        bm_bun.free()

        # Cute compact curved flyaway wisp (`小翘毛`) tucked proportionally under nestled bun
        wisp_raw = [
            Vector((sign * 0.168, 0.008, 0.674)),
            Vector((sign * 0.184, 0.004, 0.656)),
            Vector((sign * 0.202, -0.002, 0.648)),
            Vector((sign * 0.220, -0.008, 0.652)),
        ]
        _add_tapered_hair_lock(
            bm,
            uv_layer,
            wisp_raw,
            [0.016, 0.013, 0.008, 0.0024],
            [0.006, 0.005, 0.0035, 0.0014],
            [Vector((0.0, -0.85, -0.52)).normalized() for _ in wisp_raw],
            0.52,
        )

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.normal_update()

    hair_mesh = bpy.data.meshes.new(f"Mochi_Hair_Mesh_{variant}")
    bm.to_mesh(hair_mesh)
    bm.free()

    hair_obj = bpy.data.objects.new("Mochi_Hair", hair_mesh)
    bpy.context.collection.objects.link(hair_obj)
    apply_subsurf_modifier(hair_obj, levels=2)

    hair_img = paint_anime_hair_texture(tex_dir)
    mat_hair = make_opaque_textured_material(
        "Mat_MochiHair",
        hair_img,
        roughness=0.76,
        specular_ior_level=0.18,
    )
    hair_obj.data.materials.clear()
    hair_obj.data.materials.append(mat_hair)

    print(
        f"  [Mochi_Hair {variant}] verts={len(hair_obj.data.vertices)}, quads={len(hair_obj.data.polygons)}",
        flush=True,
    )
    return hair_obj


# =============================================================================
# 3. `Mochi_Body`: Subsurf Level-2 Plush Animal Hoodie, Charm, Skirt/Shorts, Hands & Boots
# =============================================================================
def _append_bmesh_part(
    dst_bm: bmesh.types.BMesh,
    dst_uv,
    dst_part_layer,
    src_bm: bmesh.types.BMesh,
    part_id: int,
    tile_rc: tuple[int, int],
    uv_mode: str = "front_xz",
    uv_bounds: tuple[float, float, float, float] = None,
) -> list[bmesh.types.BMFace]:
    bmesh.ops.recalc_face_normals(src_bm, faces=src_bm.faces)
    vmap = {v.index: dst_bm.verts.new(v.co) for v in src_bm.verts}
    new_faces = []
    for f in src_bm.faces:
        nf = dst_bm.faces.new([vmap[v.index] for v in f.verts])
        nf[dst_part_layer] = part_id
        nf.smooth = True
        new_faces.append(nf)
    assign_box_uv_to_faces(new_faces, dst_uv, tile_rc, mode=uv_mode, bounds=uv_bounds)
    return new_faces


def _build_double_walled_plush_hood(dst_bm: bmesh.types.BMesh, dst_uv, dst_part_layer):
    """Build a pinch-free quad-cube Catmull-Clark double-walled cushioned hood (`帽兜`):
      - Quad-cube outer dome (`cuts=3`) with the front `4x4` aperture opened & extruded inward into
        a thick, plush, rolled cushion rim (`~28mm` thick) and deep inner shadow cavity!
      - Zero polar pinch on top or back of hood (100% velvety smooth in back-view `Lean_Window`!).
    """
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=2.0)
    bmesh.ops.subdivide_edges(bm, edges=list(bm.edges), cuts=3, use_grid_fill=True)

    # Identify and delete the inner 2x2 front faces on the -Y cube face (or entire 3x3 inner window:
    # on cuts=3, each face is 4x4 quads -> inner 2x2 quads has an 8-edge boundary loop, or cuts=4 gives 5x5 -> inner 3x3 = 12-edge loop!)
    bm.free()
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=2.0)
    bmesh.ops.subdivide_edges(bm, edges=list(bm.edges), cuts=5, use_grid_fill=True)
    # On cuts=5, the -Y face (`y ~ -1.0`) is a 6x6 quad grid! Deleting the inner 4x4 quads leaves a clean 16-segment boundary loop!
    front_aperture = [
        f for f in bm.faces
        if f.normal.y < -0.9 and abs(f.calc_center_median().x) < 0.66 and abs(f.calc_center_median().z) < 0.66
    ]
    bmesh.ops.delete(bm, geom=front_aperture, context="FACES")

    def map_outer_hood(s: Vector) -> Vector:
        # Cozy Bell / Soft Teardrop Outer Hood Silhouette:
        #   - Gently tapered upper crown (`h > 0.58`) so nestled twin-buns sit ~45% snugly in the hood slope
        #   - Soft cozy lower-cheek bell swell (`h ~ 0.14..0.52`) framing cheek-framing side-locks before collar V-tuck
        h = clamp(0.5 * (s.z + 1.0), 0.0, 1.0)
        z_base = 0.506 + h * 0.386  # 0.506 .. 0.892m dome
        if s.y < 0.0 and s.z < -0.22:
            v_dip = (1.0 - min(1.0, abs(s.x) / 0.55)) * smoothstep(-0.22, -0.95, s.z) * (-s.y)
            z_base -= 0.022 * v_dip

        bell_profile = (1.0 - 0.11 * smoothstep(0.52, 0.92, h)) * (0.95 + 0.115 * cos_bell(h, 0.08, 0.58))
        rx = 0.200 * bell_profile
        x = s.x * rx
        if s.y < 0.0:
            y = -0.008 + s.y * 0.144
        else:
            y = -0.008 + s.y * 0.172
        return Vector((x, y, z_base))

    # Shape outer hood shell first
    for v in bm.verts:
        s = cube_to_uniform_sphere(v.co)
        v.co = map_outer_hood(s)

    # Shape the 16-edge front opening into a Cozy Bell / Soft Teardrop Arch:
    #   - Hugs closer around upper forehead/bangs at top (`z_top ~ 0.774m`, narrower upper arch)
    #   - Curves softly outward into a cozy bell around her cheek-framing side-locks (`z ~ 0.58..0.64m`)
    #   - Tucks smoothly inward into the V-collar charm (`z ~ 0.500m`)!
    b_edges = [e for e in bm.edges if e.is_boundary]
    b_verts = list({v for e in b_edges for v in e.verts})

    win_center_z = 0.638
    for v in b_verts:
        ang = math.atan2(v.co.x, v.co.z - win_center_z)  # 0 at top forehead, ±pi at bottom V-collar
        abs_a = abs(ang)
        # Teardrop / Bell horizontal half-width: narrower at upper arch (0.128m), swelling softly at lower cheeks (0.165m)!
        bell_w = 0.128 + 0.038 * (math.sin(min(math.pi, abs_a * 0.80)) ** 1.45)
        wx = math.sin(ang) * bell_w
        if abs_a > 2.32:
            t_v = smoothstep(2.32, math.pi, abs_a)
            wz = (win_center_z + math.cos(ang) * 0.136) - 0.016 * t_v
            wy = -0.104 + 0.016 * t_v
        else:
            wz = win_center_z + math.cos(ang) * 0.136  # Top arch at z = 0.638 + 0.136 = 0.774m!
            wy = -0.124 + 0.022 * (math.sin(ang) ** 2)
        v.co = Vector((wx, wy, wz))

    # Smooth 1 ring adjacent to window rim on outer shell so the plush roll transitions organically
    rim_set = set(b_verts)
    for v in bm.verts:
        if v not in rim_set:
            nb_rim = [e.other_vert(v) for e in v.link_edges if e.other_vert(v) in rim_set]
            if nb_rim:
                avg_r = sum((rv.co for rv in nb_rim), Vector((0.0, 0.0, 0.0))) / len(nb_rim)
                # Push first outer ring slightly proud & wider for plush cushioned roll!
                out_dir = Vector((avg_r.x * 1.16, avg_r.y - 0.012, avg_r.z + (0.016 if avg_r.z > win_center_z else -0.010)))
                v.co = v.co.lerp(out_dir, 0.52)

    outer_faces = list(bm.faces)

    # Extrude boundary loop 3 times inward to form:
    #   Ring 1: Rolled inner-front cushion lip (hood fabric Tile (0,0))
    #   Ring 2: Inner hood lining wall (inner shadow Tile (3,0))
    #   Ring 3: Deep inner hood back dome closed cleanly behind Mochi_Hair (Tile (3,0))
    inner_lining_faces = []
    cur_edges = [e for e in bm.edges if e.is_boundary]

    extrude_steps = [
        # (scale_xz, dy_shift, dz_shift, is_lining)
        (0.95, +0.018, 0.000, False),  # Plush rolled cushion lip turn
        (0.93, +0.055, +0.004, True),  # Inner hood shadow wall
        (0.55, +0.115, +0.010, True),  # Deep inner cavity wall behind head
        (0.12, +0.135, +0.012, True),  # Back inner apex ring
    ]
    pivot = Vector((0.0, 0.0, win_center_z))
    last_ring_verts = []
    for sc_xz, dy_s, dz_s, is_lin in extrude_steps:
        res = bmesh.ops.extrude_edge_only(bm, edges=cur_edges)
        geom = res["geom"]
        new_vs = [ele for ele in geom if isinstance(ele, bmesh.types.BMVert)]
        new_fs = [ele for ele in geom if isinstance(ele, bmesh.types.BMFace)]
        cur_edges = [ele for ele in geom if isinstance(ele, bmesh.types.BMEdge)]
        for v in new_vs:
            dx = (v.co.x - pivot.x) * sc_xz
            dz = (v.co.z - pivot.z) * sc_xz + dz_s
            v.co = Vector((pivot.x + dx, -0.105 + dy_s, pivot.z + dz))
        if is_lin:
            inner_lining_faces.extend(new_fs)
        else:
            outer_faces.extend(new_fs)
        last_ring_verts = new_vs

    # Grid-fill or cap the tiny inner back ring inside the hood cavity so mesh is 100% watertight!
    if cur_edges:
        fill_res = bmesh.ops. contextual_create(bm, geom=cur_edges)
        for f in fill_res.get("faces", []):
            inner_lining_faces.append(f)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    vmap = {v.index: dst_bm.verts.new(v.co) for v in bm.verts}
    out_dst, lin_dst = [], []
    lin_set = set(inner_lining_faces)
    for f in bm.faces:
        nf = dst_bm.faces.new([vmap[v.index] for v in f.verts])
        nf[dst_part_layer] = PART_HOOD
        nf.smooth = True
        if f in lin_set:
            lin_dst.append(nf)
        else:
            out_dst.append(nf)
    bm.free()

    assign_box_uv_to_faces(out_dst, dst_uv, (0, 0), mode="cyl_z")
    assign_box_uv_to_faces(lin_dst, dst_uv, (3, 0), mode="solid")


def _build_hood_ears(dst_bm: bmesh.types.BMesh, dst_uv, dst_part_layer, variant: str):
    """Build variant-specific 3D plush hood ears with recessed pink inner ear cups (`Tile (2,0)`):
      - `classic` / `lavender`: Plump rounded 3D Bear Ears perched on upper hood reaching Z = 0.960m!
      - `berry`: Adorable 3D Floppy Drooping Lop-Bunny Ears arching to Z = 0.960m then drooping beside hood!
    """
    for sign in (-1.0, 1.0):
        part_id = PART_EAR_L if sign > 0 else PART_EAR_R

        if variant in ("classic", "lavender"):
            # Plump rounded 3D Bear Ear (quad-cube cuts=3) with recessed front inner pink cup!
            bm = bmesh.new()
            bmesh.ops.create_cube(bm, size=2.0)
            bmesh.ops.subdivide_edges(bm, edges=list(bm.edges), cuts=3, use_grid_fill=True)

            wider = 1.06 if variant == "lavender" else 1.00
            tilt_ang = math.radians(24.0 if variant == "classic" else 28.0) * (-sign)
            rot_m = Euler((math.radians(6.0), tilt_ang, 0.0), "XYZ").to_matrix()
            ear_base = Vector((sign * (0.130 if variant == "classic" else 0.136), -0.024, 0.906))

            inner_cup_faces = []
            outer_ear_faces = []

            for v in bm.verts:
                s = cube_to_uniform_sphere(v.co)
                lx = s.x * 0.056 * wider
                ly = s.y * 0.032
                lz = s.z * 0.058
                # Smooth recessed inner ear cup on front face (s.y < -0.35)
                r_cup = math.sqrt((s.x / 0.66) ** 2 + ((s.z + 0.05) / 0.66) ** 2)
                if s.y < -0.25 and r_cup < 1.0:
                    ly += 0.014 * (0.5 + 0.5 * math.cos(math.pi * r_cup)) * smoothstep(-0.25, -0.75, s.y)
                v.co = ear_base + (rot_m @ Vector((lx, ly, lz)))

            for f in bm.faces:
                # Identify front recessed inner ear cup quads
                c_local = rot_m.inverted() @ (f.calc_center_median() - ear_base)
                r_fc = math.sqrt((c_local.x / (0.034 * wider)) ** 2 + ((c_local.z + 0.003) / 0.035) ** 2)
                if c_local.y < -0.014 and r_fc < 0.98:
                    inner_cup_faces.append(f)
                else:
                    outer_ear_faces.append(f)

            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
            vmap = {v.index: dst_bm.verts.new(v.co) for v in bm.verts}
            cup_set = set(inner_cup_faces)
            dst_cup, dst_out = [], []
            for f in bm.faces:
                nf = dst_bm.faces.new([vmap[v.index] for v in f.verts])
                nf[dst_part_layer] = part_id
                nf.smooth = True
                if f in cup_set:
                    dst_cup.append(nf)
                else:
                    dst_out.append(nf)
            bm.free()
            assign_box_uv_to_faces(dst_out, dst_uv, (0, 0), mode="front_xz")
            assign_box_uv_to_faces(dst_cup, dst_uv, (2, 0), mode="solid")

        else:
            # `berry`: Adorable 3D Floppy Drooping Lop-Bunny Ears (matches refs/mochi_apose_berry.png!)
            # Swept 8-segment lenticular plush ear tube arching up to Z ~ 0.968m (settles to 0.960m after Subsurf)
            # and curving gracefully outward & downward along the upper side of the pink hood!
            bm = bmesh.new()
            stations = [
                # (x_abs, y, z, width, thick, rot_roll_deg)
                (0.104, -0.036, 0.878, 0.044, 0.020, 15.0),
                (0.122, -0.048, 0.946, 0.054, 0.022, 32.0),
                (0.146, -0.058, 0.968, 0.062, 0.021, 68.0),   # Smooth high bunny-ear arch peak!
                (0.174, -0.068, 0.936, 0.068, 0.020, 112.0),  # Drooping outward over hood temple
                (0.198, -0.076, 0.884, 0.068, 0.019, 130.0),
                (0.214, -0.082, 0.834, 0.058, 0.017, 138.0),  # Plump rounded bunny-ear paddle
                (0.218, -0.085, 0.802, 0.034, 0.012, 142.0),  # Rounded tip above twin buns!
            ]
            n_ring = 8
            # 8-point cross-section with gentle front inner pink groove (indices 1, 2)
            prof8 = [
                (-1.00, 0.00),
                (-0.55, -0.55),  # Front-inner groove
                (0.00, -0.35),   # Recessed inner ear center
                (0.55, -0.55),   # Front-outer groove
                (1.00, 0.00),
                (0.70, 0.85),    # Plush rounded outer back of lop ear
                (0.00, 1.00),
                (-0.70, 0.85),
            ]
            pts = [Vector((sign * st[0], st[1], st[2])) for st in stations]
            rings = []
            for i, (xa, yy, zz, w_e, th_e, _) in enumerate(stations):
                p = pts[i]
                if i == 0:
                    tang = (pts[1] - pts[0]).normalized()
                elif i == len(pts) - 1:
                    tang = (pts[-1] - pts[-2]).normalized()
                else:
                    tang = (pts[i + 1] - pts[i - 1]).normalized()
                # Front-facing reference (-Y) so inner groove faces viewer!
                fwd_ref = Vector((0.0, 1.0, 0.0))  # +Y is back, so -Y is py < 0 front groove!
                side_v = tang.cross(fwd_ref).normalized()
                back_v = side_v.cross(tang).normalized()
                if back_v.y < 0.0:
                    back_v = -back_v
                    side_v = -side_v
                rvs = []
                for px_s, py_b in prof8:
                    rvs.append(bm.verts.new(p + side_v * (px_s * 0.5 * w_e) + back_v * (py_b * 0.5 * th_e)))
                rings.append(rvs)

            inner_fs, outer_fs = [], []
            for i in range(len(rings) - 1):
                r0, r1 = rings[i], rings[i + 1]
                for k in range(n_ring):
                    kn = (k + 1) % n_ring
                    f = bm.faces.new((r0[k], r0[kn], r1[kn], r1[k]))
                    f.smooth = True
                    if k in (1, 2) and 1 <= i <= len(rings) - 3:
                        inner_fs.append(f)
                    else:
                        outer_fs.append(f)

            # Quad caps at root & rounded tip (8-vert ring -> three clean quads)
            for cap_r, rev in ((rings[0], True), (rings[-1], False)):
                rv = list(reversed(cap_r)) if rev else cap_r
                for q in ((0, 1, 2, 3), (0, 3, 4, 7), (7, 4, 5, 6)):
                    fc = bm.faces.new([rv[j] for j in q])
                    fc.smooth = True
                    outer_fs.append(fc)

            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
            vmap = {v.index: dst_bm.verts.new(v.co) for v in bm.verts}
            in_set = set(inner_fs)
            d_in, d_out = [], []
            for f in bm.faces:
                nf = dst_bm.faces.new([vmap[v.index] for v in f.verts])
                nf[dst_part_layer] = part_id
                nf.smooth = True
                if f in in_set:
                    d_in.append(nf)
                else:
                    d_out.append(nf)
            bm.free()
            assign_box_uv_to_faces(d_out, dst_uv, (0, 0), mode="front_xz")
            assign_box_uv_to_faces(d_in, dst_uv, (2, 0), mode="solid")


def _build_hoodie_torso_and_bottoms(dst_bm: bmesh.types.BMesh, dst_uv, dst_part_layer, variant: str):
    """Build smooth bell-shaped oversized chibi hoodie torso (`z = 0.264..0.525m`), ribbed hem,
    front kangaroo/patch pockets, 3D collar charm, and variant skirt (`berry`) or pajama shorts (`lavender`).
    """
    # 1. Bell-shaped Oversized Hoodie Torso (24-seg lofted quad cylinder + clean top/bottom quad caps)
    bm = bmesh.new()
    n_seg = 24
    hem_bot = 0.270 if variant in ("berry", "lavender") else 0.262
    stations = [
        # (z, rx, ry, y_center, is_rib_band)
        (hem_bot, 0.130, 0.088, -0.004, True),
        (hem_bot + 0.012, 0.138, 0.094, -0.004, True),   # Raised ribbed hem band
        (hem_bot + 0.032, 0.140, 0.096, -0.004, True),
        (hem_bot + 0.044, 0.150, 0.103, -0.005, False),  # Cute puffy blouson overhang above ribbed hem!
        (0.350, 0.146, 0.102, -0.006, False),
        (0.405, 0.134, 0.095, -0.006, False),
        (0.455, 0.116, 0.085, -0.005, False),
        (0.496, 0.096, 0.072, -0.004, False),            # Soft chibi shoulders
        (0.522, 0.062, 0.054, -0.004, False),            # Tucked cleanly into hood collar base
    ]

    rings = []
    for zt, rxt, ryt, yct, _ in stations:
        r = []
        for k in range(n_seg):
            ang = (k / float(n_seg)) * 2.0 * math.pi
            # ang=0 is -Y (front), ang=pi/2 is +X (left), ang=pi is +Y (back)
            px = math.sin(ang) * rxt
            py = yct - math.cos(ang) * ryt
            r.append(bm.verts.new(Vector((px, py, zt))))
        rings.append(r)

    rib_faces, front_panel_faces, main_cloth_faces = [], [], []
    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        is_rib = stations[i][4] and stations[i + 1][4]
        for k in range(n_seg):
            kn = (k + 1) % n_seg
            f = bm.faces.new((r0[k], r0[kn], r1[kn], r1[k]))
            f.smooth = True
            c = f.calc_center_median()
            if is_rib:
                rib_faces.append(f)
            elif variant == "lavender" and c.y < -0.035 and 0.300 <= c.z <= 0.495:
                front_panel_faces.append(f)
            else:
                main_cloth_faces.append(f)

    # Cap bottom & top with quad-fan (center vertex + quads pairing every 2 segments -> 12 pure quads!)
    for cap_ring, z_c, rev in ((rings[0], hem_bot - 0.003, True), (rings[-1], 0.524, False)):
        cv = bm.verts.new(Vector((0.0, -0.004, z_c)))
        for k in range(0, n_seg, 2):
            k1 = (k + 1) % n_seg
            k2 = (k + 2) % n_seg
            vs = (cv, cap_ring[k2], cap_ring[k1], cap_ring[k]) if rev else (cv, cap_ring[k], cap_ring[k1], cap_ring[k2])
            fc = bm.faces.new(vs)
            fc.smooth = True
            main_cloth_faces.append(fc)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    vmap = {v.index: dst_bm.verts.new(v.co) for v in bm.verts}
    rib_set, fp_set = set(rib_faces), set(front_panel_faces)
    d_rib, d_fp, d_main = [], [], []
    for f in bm.faces:
        nf = dst_bm.faces.new([vmap[v.index] for v in f.verts])
        nf[dst_part_layer] = PART_TORSO
        nf.smooth = True
        if f in rib_set:
            d_rib.append(nf)
        elif f in fp_set:
            d_fp.append(nf)
        else:
            d_main.append(nf)
    bm.free()

    assign_box_uv_to_faces(d_main, dst_uv, (0, 0), mode="cyl_z")
    assign_box_uv_to_faces(d_rib, dst_uv, (0, 3) if variant == "lavender" else (1, 0), mode="cyl_z")
    if d_fp:
        # Map lavender's golden crescent moons & stars tile (1, 0) cleanly onto front cardigan panels!
        assign_box_uv_to_faces(d_fp, dst_uv, (1, 0), mode="front_xz", bounds=(-0.130, 0.130, 0.300, 0.495))

    # 2. Sculpted 3D Front Pockets + Placket
    if variant in ("classic", "berry"):
        # Classic & Berry: Cute trapezoidal 3D Front Kangaroo Pocket (`z = 0.305..0.388m`)
        bm_p = bmesh.new()
        bmesh.ops.create_cube(bm_p, size=2.0)
        bmesh.ops.subdivide_edges(bm_p, edges=list(bm_p.edges), cuts=2, use_grid_fill=True)
        for v in bm_p.verts:
            u_z = 0.5 * (v.co.z + 1.0)  # 0 bottom -> 1 top
            # Slanted kangaroo hand-entry sides: narrower at top (0.062m), wider at bottom (0.094m)
            half_w = 0.094 * (1.0 - 0.34 * u_z)
            px = v.co.x * half_w
            pz = (hem_bot + 0.038) + u_z * 0.082
            # Conform smoothly to curved front belly (-Y)
            belly_y = -0.099 * math.sqrt(max(0.25, 1.0 - (px / 0.152) ** 2))
            py = belly_y - 0.0045 + v.co.y * 0.0055
            v.co = Vector((px, py, pz))
        _append_bmesh_part(dst_bm, dst_uv, dst_part_layer, bm_p, PART_TORSO, (3, 3), uv_mode="front_xz")
        bm_p.free()
    else:
        # Lavender: Raised central cardigan button placket + 2 cute side patch pockets!
        bm_pl = bmesh.new()
        bmesh.ops.create_cube(bm_pl, size=2.0)
        bmesh.ops.subdivide_edges(bm_pl, edges=list(bm_pl.edges), cuts=2, use_grid_fill=True)
        for v in bm_pl.verts:
            u_z = 0.5 * (v.co.z + 1.0)
            pz = hem_bot + 0.004 + u_z * 0.210
            px = v.co.x * 0.014
            # Follow torso front curve from hem to upper chest
            t_up = smoothstep(0.35, 0.49, pz)
            belly_y = -0.104 * (1.0 - 0.24 * t_up)
            py = belly_y - 0.003 + v.co.y * 0.0045
            v.co = Vector((px, py, pz))
        _append_bmesh_part(dst_bm, dst_uv, dst_part_layer, bm_pl, PART_TORSO, (3, 3), uv_mode="front_xz")
        bm_pl.free()

        for sign in (-1.0, 1.0):
            bm_sp = bmesh.new()
            bmesh.ops.create_cube(bm_sp, size=2.0)
            bmesh.ops.subdivide_edges(bm_sp, edges=list(bm_sp.edges), cuts=1, use_grid_fill=True)
            for v in bm_sp.verts:
                px = sign * 0.072 + v.co.x * 0.026
                pz = 0.338 + v.co.z * 0.028
                belly_y = -0.100 * math.sqrt(max(0.2, 1.0 - (px / 0.150) ** 2))
                py = belly_y - 0.0035 + v.co.y * 0.0045
                v.co = Vector((px, py, pz))
            _append_bmesh_part(dst_bm, dst_uv, dst_part_layer, bm_sp, PART_TORSO, (3, 3), uv_mode="front_xz")
            bm_sp.free()

    # 3. 3D Sculpted Collar Charms (`PART_CHARM`)
    def add_plump_ribbon_bow(center: Vector, bow_tile: tuple[int, int], knot_tile: tuple[int, int], with_tails: bool):
        # Left & Right plump pinched bow loops
        for sign in (-1.0, 1.0):
            bm_b = bmesh.new()
            bmesh.ops.create_cube(bm_b, size=2.0)
            bmesh.ops.subdivide_edges(bm_b, edges=list(bm_b.edges), cuts=2, use_grid_fill=True)
            for v in bm_b.verts:
                s = cube_to_uniform_sphere(v.co)
                t_out = 0.5 * (s.x * sign + 1.0)  # 0 at knot -> 1 at outer bow wing
                pinch = 0.32 + 0.82 * (t_out ** 0.72)
                bx = sign * (0.006 + t_out * 0.044)
                bz = s.z * 0.021 * pinch - 0.002 * t_out
                by = s.y * 0.010 * (0.55 + 0.45 * pinch) - 0.004 * t_out
                v.co = center + Vector((bx, by, bz))
            _append_bmesh_part(dst_bm, dst_uv, dst_part_layer, bm_b, PART_CHARM, bow_tile, uv_mode="solid")
            bm_b.free()

            if with_tails:
                bm_t = bmesh.new()
                bmesh.ops.create_cube(bm_t, size=2.0)
                bmesh.ops.subdivide_edges(bm_t, edges=list(bm_t.edges), cuts=1, use_grid_fill=True)
                for v in bm_t.verts:
                    u_d = 0.5 * (1.0 - v.co.z)  # 0 top -> 1 bottom tip
                    tx = sign * (0.008 + u_d * 0.024) + v.co.x * 0.009 * (0.7 + 0.4 * u_d)
                    tz = -0.006 - u_d * 0.036
                    ty = 0.002 + v.co.y * 0.004
                    v.co = center + Vector((tx, ty, tz))
                _append_bmesh_part(dst_bm, dst_uv, dst_part_layer, bm_t, PART_CHARM, bow_tile, uv_mode="solid")
                bm_t.free()

        # Center rounded bow knot pillow
        bm_k = bmesh.new()
        bmesh.ops.create_cube(bm_k, size=2.0)
        bmesh.ops.subdivide_edges(bm_k, edges=list(bm_k.edges), cuts=1, use_grid_fill=True)
        for v in bm_k.verts:
            s = cube_to_uniform_sphere(v.co)
            v.co = center + Vector((s.x * 0.012, s.y * 0.010 - 0.003, s.z * 0.013))
        _append_bmesh_part(dst_bm, dst_uv, dst_part_layer, bm_k, PART_CHARM, knot_tile, uv_mode="solid")
        bm_k.free()

    if variant == "classic":
        # Plump 3D Warm-Amber Ribbon Bow (#EE9E56)
        add_plump_ribbon_bow(Vector((0.0, -0.088, 0.468)), bow_tile=(2, 1), knot_tile=(3, 1), with_tails=False)

    elif variant == "berry":
        # Plump 3D Cream Ribbon Bow + 3D Red Strawberry Charm (#EA4E63 with seeds) + Green Star Calyx!
        add_plump_ribbon_bow(Vector((0.0, -0.088, 0.472)), bow_tile=(3, 1), knot_tile=(3, 1), with_tails=True)

        berry_c = Vector((0.0, -0.098, 0.436))
        bm_sb = bmesh.new()
        bmesh.ops.create_cube(bm_sb, size=2.0)
        bmesh.ops.subdivide_edges(bm_sb, edges=list(bm_sb.edges), cuts=2, use_grid_fill=True)
        for v in bm_sb.verts:
            s = cube_to_uniform_sphere(v.co)
            h_b = 0.5 * (s.z + 1.0)  # 0 pointed strawberry bottom -> 1 plump shoulder
            taper_b = 0.35 + 0.80 * math.sin(0.15 * math.pi + 0.72 * math.pi * h_b)
            v.co = berry_c + Vector((s.x * 0.016 * taper_b, s.y * 0.014 * taper_b, (h_b - 0.5) * 0.032))
        _append_bmesh_part(
            dst_bm, dst_uv, dst_part_layer, bm_sb, PART_CHARM, (2, 1),
            uv_mode="front_xz", uv_bounds=(-0.018, 0.018, 0.418, 0.454),
        )
        bm_sb.free()

        # Cute 5-petal green strawberry calyx cap on top of strawberry (`Tile (1,3)`)
        bm_lf = bmesh.new()
        bmesh.ops.create_cube(bm_lf, size=2.0)
        bmesh.ops.subdivide_edges(bm_lf, edges=list(bm_lf.edges), cuts=2, use_grid_fill=True)
        for v in bm_lf.verts:
            s = cube_to_uniform_sphere(v.co)
            ang = math.atan2(s.x, -s.y)
            star_r = 1.0 + 0.32 * math.cos(5.0 * ang)
            v.co = berry_c + Vector((s.x * 0.013 * star_r, s.y * 0.012 * star_r, 0.016 + s.z * 0.004))
        _append_bmesh_part(dst_bm, dst_uv, dst_part_layer, bm_lf, PART_CHARM, (1, 3), uv_mode="solid")
        bm_lf.free()

    elif variant == "lavender":
        # 3D Pastel-Gold Crescent Moon & Star Collar Charm + 3 Star Cardigan Buttons!
        moon_c = Vector((-0.004, -0.090, 0.466))
        bm_mn = bmesh.new()
        n_m = 11
        m_pts, m_rads = [], []
        for i in range(n_m):
            t = i / float(n_m - 1)
            ang = math.radians(42.0 + t * 245.0)
            rad_c = 0.019
            m_pts.append(moon_c + Vector((math.cos(ang) * rad_c, -0.002, math.sin(ang) * rad_c)))
            th_m = max(0.0018, 0.0068 * math.sin(t * math.pi))
            m_rads.append((th_m, th_m * 0.72))
        _add_swept_tube(bm_mn, m_pts, m_rads, mat_index=0, n_ring=8, cap_ends=False)
        # Close moon tips with clean 4-quad fans
        b_edges = [e for e in bm_mn.edges if e.is_boundary]
        if b_edges:
            bmesh.ops.holes_fill(bm_mn, edges=b_edges, sides=8)
        _append_bmesh_part(dst_bm, dst_uv, dst_part_layer, bm_mn, PART_CHARM, (2, 1), uv_mode="solid")
        bm_mn.free()

        # Cute 3D Gold Stars: 1 nestled inside collar crescent moon + 3 buttons down cardigan placket!
        star_locs = [
            (Vector((0.009, -0.093, 0.470)), 0.0085),
            (Vector((0.0, -0.097, 0.418)), 0.0078),
            (Vector((0.0, -0.103, 0.366)), 0.0078),
            (Vector((0.0, -0.106, 0.316)), 0.0078),
        ]
        for sc_pos, sr in star_locs:
            bm_st = bmesh.new()
            bmesh.ops.create_cube(bm_st, size=2.0)
            bmesh.ops.subdivide_edges(bm_st, edges=list(bm_st.edges), cuts=2, use_grid_fill=True)
            for v in bm_st.verts:
                s = cube_to_uniform_sphere(v.co)
                ang = math.atan2(s.x, s.z)
                r_5 = 0.74 + 0.34 * math.cos(5.0 * ang)
                v.co = sc_pos + Vector((s.x * sr * r_5, s.y * 0.0042, s.z * sr * r_5))
            _append_bmesh_part(dst_bm, dst_uv, dst_part_layer, bm_st, PART_CHARM, (2, 1), uv_mode="solid")
            bm_st.free()

    # 4. Variant Bottoms (`PART_SKIRT_SHORTS`):
    if variant == "berry":
        # 3D Cream Box-Pleated Mini-Skirt (`16` crisp smooth box pleats, z = 0.236 .. 0.286m matching reference sheet!)
        bm_sk = bmesh.new()
        n_pleats = 16
        n_ring_sk = n_pleats * 4  # 64 segments -> 4 vertices per box pleat!
        z_levels = [
            (0.236, 0.158, 0.112, 0.0090),  # Hem with crisp box-pleat modulation
            (0.252, 0.150, 0.106, 0.0075),
            (0.270, 0.140, 0.099, 0.0045),
            (0.288, 0.128, 0.090, 0.0015),  # Tucked under pink hoodie ribbed hem
        ]
        # Inner hem thickness turn so skirt isn't paper-thin from below!
        z_levels_full = [
            (0.242, 0.144, 0.100, 0.0020),  # Inner under-hem tucked inward
            *z_levels,
        ]
        sk_rings = []
        for zs, rxs, rys, amp in z_levels_full:
            rr = []
            for k in range(n_ring_sk):
                ang = (k / float(n_ring_sk)) * 2.0 * math.pi
                # Smooth square-wave box-pleat profile: cos(16*ang) + 0.25*cos(48*ang)
                pleat_dr = amp * (math.cos(n_pleats * ang) + 0.22 * math.cos(3.0 * n_pleats * ang))
                px = math.sin(ang) * (rxs + pleat_dr)
                py = -0.004 - math.cos(ang) * (rys + pleat_dr * 0.85)
                rr.append(bm_sk.verts.new(Vector((px, py, zs))))
            sk_rings.append(rr)

        for i in range(len(sk_rings) - 1):
            r0, r1 = sk_rings[i], sk_rings[i + 1]
            for k in range(n_ring_sk):
                kn = (k + 1) % n_ring_sk
                f = bm_sk.faces.new((r0[k], r0[kn], r1[kn], r1[k]))
                f.smooth = True

        # Close top & inner-bottom so skirt is 100% closed solid
        for cap_r, zc, rev in ((sk_rings[0], 0.230, True), (sk_rings[-1], 0.288, False)):
            cv = bm_sk.verts.new(Vector((0.0, -0.004, zc)))
            for k in range(0, n_ring_sk, 2):
                k1, k2 = (k + 1) % n_ring_sk, (k + 2) % n_ring_sk
                vs = (cv, cap_r[k2], cap_r[k1], cap_r[k]) if rev else (cv, cap_r[k], cap_r[k1], cap_r[k2])
                fc = bm_sk.faces.new(vs)
                fc.smooth = True

        _append_bmesh_part(dst_bm, dst_uv, dst_part_layer, bm_sk, PART_SKIRT_SHORTS, (1, 1), uv_mode="cyl_z")
        bm_sk.free()

    elif variant == "lavender":
        # 3D Cream Cuffed Pajama Shorts (`z = 0.244 .. 0.288m` compact cute peek matching reference sheet!)
        for sign in (-1.0, 1.0):
            bm_sh = bmesh.new()
            n_sh = 16
            sh_stations = [
                (0.246, 0.046, 0.045, sign * 0.056),  # Inner cuff turn
                (0.244, 0.056, 0.055, sign * 0.056),  # Cuffed pajama short hem
                (0.255, 0.058, 0.057, sign * 0.056),  # Rolled cuff ridge
                (0.262, 0.056, 0.055, sign * 0.055),
                (0.275, 0.060, 0.059, sign * 0.050),
                (0.288, 0.062, 0.060, sign * 0.044),  # Tucked under cardigan hem
            ]
            sh_rings = []
            for zsh, rxs, rys, cx_s in sh_stations:
                rr = []
                for k in range(n_sh):
                    ang = (k / float(n_sh)) * 2.0 * math.pi
                    rr.append(bm_sh.verts.new(Vector((cx_s + math.sin(ang) * rxs, -0.004 - math.cos(ang) * rys, zsh))))
                sh_rings.append(rr)
            for i in range(len(sh_rings) - 1):
                r0, r1 = sh_rings[i], sh_rings[i + 1]
                for k in range(n_sh):
                    kn = (k + 1) % n_sh
                    f = bm_sh.faces.new((r0[k], r0[kn], r1[kn], r1[k]))
                    f.smooth = True
            for cap_r, zc, cx_c, rev in ((sh_rings[0], 0.226, sign * 0.056, True), (sh_rings[-1], 0.288, sign * 0.044, False)):
                cv = bm_sh.verts.new(Vector((cx_c, -0.004, zc)))
                for k in range(0, n_sh, 2):
                    k1, k2 = (k + 1) % n_sh, (k + 2) % n_sh
                    vs = (cv, cap_r[k2], cap_r[k1], cap_r[k]) if rev else (cv, cap_r[k], cap_r[k1], cap_r[k2])
                    bm_sh.faces.new(vs).smooth = True
            _append_bmesh_part(dst_bm, dst_uv, dst_part_layer, bm_sh, PART_SKIRT_SHORTS, (1, 1), uv_mode="cyl_z")
            bm_sh.free()


def _build_apose_sleeves_and_chubby_hands(dst_bm: bmesh.types.BMesh, dst_uv, dst_part_layer, variant: str):
    """Build 40° A-pose puffy tapered sleeves with ribbed wrist cuffs + smooth chubby Nendoroid hands!"""
    for sign in (-1.0, 1.0):
        part_id = PART_ARM_L if sign > 0 else PART_ARM_R
        p_sh = Vector((sign * 0.088, -0.005, 0.494))
        p_wr = Vector((sign * 0.228, -0.008, 0.372))
        arm_dir = (p_wr - p_sh).normalized()
        fwd_ref = Vector((0.0, -1.0, 0.0))
        up_ortho = fwd_ref.cross(arm_dir).normalized()
        if up_ortho.z * sign < 0:
            pass
        # Explicit right-handed orthonormal frame along arm_dir:
        # u_fwd points toward -Y (front), u_perp is perpendicular in X-Z plane
        u_fwd = Vector((0.0, -1.0, 0.0))
        u_perp = arm_dir.cross(u_fwd).normalized()

        # 1. Cozy Blouson Puffy Sleeve + Raised Ribbed Wrist Cuff
        bm_sl = bmesh.new()
        n_seg = 16
        arm_len = (p_wr - p_sh).length
        sl_stations = [
            # (t_along, r_fwd, r_perp, is_cuff)
            (-0.04, 0.036, 0.040, False),  # Tucked inside torso shoulder
            (0.08, 0.042, 0.046, False),
            (0.32, 0.044, 0.047, False),
            (0.58, 0.046, 0.048, False),
            (0.80, 0.049, 0.050, False),   # Cute puffy blouson sleeve gather before cuff!
            (0.86, 0.036, 0.037, True),    # Ribbed wrist cuff start
            (0.98, 0.032, 0.033, True),    # Ribbed wrist cuff end
            (1.01, 0.024, 0.025, True),    # Cuff inner turn around wrist
        ]
        sl_rings = []
        for t_a, rf, rp, _ in sl_stations:
            c = p_sh + arm_dir * (t_a * arm_len)
            rr = []
            for k in range(n_seg):
                ang = (k / float(n_seg)) * 2.0 * math.pi
                pt = c + u_fwd * (math.cos(ang) * rf) + u_perp * (math.sin(ang) * rp)
                rr.append(bm_sl.verts.new(pt))
            sl_rings.append(rr)

        cuff_fs, sleeve_fs = [], []
        for i in range(len(sl_rings) - 1):
            r0, r1 = sl_rings[i], sl_rings[i + 1]
            is_cuff = sl_stations[i][3] and sl_stations[i + 1][3]
            for k in range(n_seg):
                kn = (k + 1) % n_seg
                f = bm_sl.faces.new((r0[k], r0[kn], r1[kn], r1[k]))
                f.smooth = True
                if is_cuff:
                    cuff_fs.append(f)
                else:
                    sleeve_fs.append(f)

        for cap_r, t_c, rev in ((sl_rings[0], -0.05, True), (sl_rings[-1], 1.00, False)):
            cv = bm_sl.verts.new(p_sh + arm_dir * (t_c * arm_len))
            for k in range(0, n_seg, 2):
                k1, k2 = (k + 1) % n_seg, (k + 2) % n_seg
                vs = (cv, cap_r[k2], cap_r[k1], cap_r[k]) if rev else (cv, cap_r[k], cap_r[k1], cap_r[k2])
                fc = bm_sl.faces.new(vs)
                fc.smooth = True
                sleeve_fs.append(fc)

        bmesh.ops.recalc_face_normals(bm_sl, faces=bm_sl.faces)
        vmap = {v.index: dst_bm.verts.new(v.co) for v in bm_sl.verts}
        cuff_set = set(cuff_fs)
        d_cuff, d_sl = [], []
        for f in bm_sl.faces:
            nf = dst_bm.faces.new([vmap[v.index] for v in f.verts])
            nf[dst_part_layer] = part_id
            nf.smooth = True
            if f in cuff_set:
                d_cuff.append(nf)
            else:
                d_sl.append(nf)
        bm_sl.free()
        assign_box_uv_to_faces(d_sl, dst_uv, (0, 0), mode="front_xz")
        assign_box_uv_to_faces(d_cuff, dst_uv, (0, 3) if variant == "lavender" else (1, 0), mode="front_xz")

        # 2. Cute Chubby Nendoroid Hand (`#FFF0E2` porcelain palm + distinct rounded chibi thumb, ZERO sharp claws!)
        # Palm + soft rounded finger pad (quad-cube cuts=2)
        bm_hd = bmesh.new()
        bmesh.ops.create_cube(bm_hd, size=2.0)
        bmesh.ops.subdivide_edges(bm_hd, edges=list(bm_hd.edges), cuts=2, use_grid_fill=True)
        hand_tip_fs, hand_skin_fs = [], []
        for v in bm_hd.verts:
            s = cube_to_uniform_sphere(v.co)
            t_h = 0.5 * (s.x * sign + 1.0)  # 0 inside wrist cuff -> 1 fingertips
            w_f = 0.023 * (0.78 + 0.32 * math.sin(t_h * math.pi * 0.85))
            th_p = 0.014 * (1.0 - 0.30 * t_h)
            # Gentle graceful outward flare of cute Nendoroid palm
            flare_up = 0.004 * (t_h ** 1.6)
            pt = (
                (p_wr - arm_dir * 0.008)
                + arm_dir * (t_h * 0.068)
                + u_fwd * (s.y * (-w_f))
                + u_perp * (s.z * th_p * sign + flare_up * sign)
            )
            v.co = pt
        for f in bm_hd.faces:
            c = f.calc_center_median()
            if (c - p_wr).dot(arm_dir) > 0.040:
                hand_tip_fs.append(f)
            else:
                hand_skin_fs.append(f)

        bmesh.ops.recalc_face_normals(bm_hd, faces=bm_hd.faces)
        vmap = {v.index: dst_bm.verts.new(v.co) for v in bm_hd.verts}
        tip_set = set(hand_tip_fs)
        d_tip, d_sk = [], []
        for f in bm_hd.faces:
            nf = dst_bm.faces.new([vmap[v.index] for v in f.verts])
            nf[dst_part_layer] = part_id
            nf.smooth = True
            if f in tip_set:
                d_tip.append(nf)
            else:
                d_sk.append(nf)
        bm_hd.free()
        assign_box_uv_to_faces(d_sk, dst_uv, (0, 1), mode="solid")
        assign_box_uv_to_faces(d_tip, dst_uv, (3, 2), mode="solid")  # Soft rosy fingertip blush!

        # Distinct cute chubby rounded Thumb (`拇指`, quad-cube cuts=1 angling forward -Y)
        bm_th = bmesh.new()
        bmesh.ops.create_cube(bm_th, size=2.0)
        bmesh.ops.subdivide_edges(bm_th, edges=list(bm_th.edges), cuts=1, use_grid_fill=True)
        thumb_dir = (arm_dir * 0.62 + u_fwd * 0.76).normalized()
        thumb_side = thumb_dir.cross(u_perp).normalized()
        thumb_root = p_wr + arm_dir * 0.012 + u_fwd * 0.013
        for v in bm_th.verts:
            s = cube_to_uniform_sphere(v.co)
            t_t = 0.5 * (s.x + 1.0)
            r_t = 0.0085 * (1.0 - 0.22 * t_t)
            v.co = thumb_root + thumb_dir * (t_t * 0.028) + thumb_side * (s.y * r_t) + u_perp * (s.z * r_t)
        _append_bmesh_part(dst_bm, dst_uv, dst_part_layer, bm_th, part_id, (0, 1), uv_mode="solid")
        bm_th.free()


def _build_legs_and_boots(dst_bm: bmesh.types.BMesh, dst_uv, dst_part_layer, variant: str):
    """Build smooth tapered chibi legs (with rosy knees!) + rounded ankle boots or fluffy cloud slippers
    with bottom soles planted flat at `Z = 0.0000m`!
    """
    for sign in (-1.0, 1.0):
        part_id = PART_LEG_L if sign > 0 else PART_LEG_R
        lx = sign * 0.056

        # 1. Smooth Tapered Chibi Leg (`z = 0.050 .. 0.320m`)
        bm_lg = bmesh.new()
        n_seg = 16
        leg_stations = [
            (0.052, 0.029, 0.029, -0.004),
            (0.095, 0.032, 0.032, -0.005),
            (0.140, 0.036, 0.036, -0.006),
            (0.174, 0.038, 0.038, -0.007),  # Cute chubby knee contour
            (0.215, 0.042, 0.042, -0.006),
            (0.265, 0.047, 0.047, -0.005),
            (0.322, 0.050, 0.050, -0.004),  # Tucked cleanly inside hip/skirt/shorts
        ]
        lg_rings = []
        for zl, rxl, ryl, ycl in leg_stations:
            rr = []
            for k in range(n_seg):
                ang = (k / float(n_seg)) * 2.0 * math.pi
                rr.append(bm_lg.verts.new(Vector((lx + math.sin(ang) * rxl, ycl - math.cos(ang) * ryl, zl))))
            lg_rings.append(rr)

        knee_fs, leg_fs = [], []
        for i in range(len(lg_rings) - 1):
            r0, r1 = lg_rings[i], lg_rings[i + 1]
            for k in range(n_seg):
                kn = (k + 1) % n_seg
                f = bm_lg.faces.new((r0[k], r0[kn], r1[kn], r1[k]))
                f.smooth = True
                c = f.calc_center_median()
                if 0.145 <= c.z <= 0.198 and c.y < -0.018:
                    knee_fs.append(f)
                else:
                    leg_fs.append(f)

        for cap_r, zc, rev in ((lg_rings[0], 0.050, True), (lg_rings[-1], 0.324, False)):
            cv = bm_lg.verts.new(Vector((lx, -0.004, zc)))
            for k in range(0, n_seg, 2):
                k1, k2 = (k + 1) % n_seg, (k + 2) % n_seg
                vs = (cv, cap_r[k2], cap_r[k1], cap_r[k]) if rev else (cv, cap_r[k], cap_r[k1], cap_r[k2])
                fc = bm_lg.faces.new(vs)
                fc.smooth = True
                leg_fs.append(fc)

        bmesh.ops.recalc_face_normals(bm_lg, faces=bm_lg.faces)
        vmap = {v.index: dst_bm.verts.new(v.co) for v in bm_lg.verts}
        kn_set = set(knee_fs)
        d_kn, d_lg = [], []
        for f in bm_lg.faces:
            nf = dst_bm.faces.new([vmap[v.index] for v in f.verts])
            nf[dst_part_layer] = part_id
            nf.smooth = True
            if f in kn_set:
                d_kn.append(nf)
            else:
                d_lg.append(nf)
        bm_lg.free()
        assign_box_uv_to_faces(d_lg, dst_uv, (0, 1), mode="solid")
        assign_box_uv_to_faces(d_kn, dst_uv, (3, 2), mode="solid")  # Soft rosy knee blush!

        # 2. Cute Rounded Chibi Ankle Boots (`classic`, `berry`) or Fluffy Pajama Slippers (`lavender`)
        bm_bt = bmesh.new()
        n_b = 20
        is_slipper = (variant == "lavender")
        if not is_slipper:
            # Rounded chibi ankle boot (`z = 0.000 .. 0.114m`, toe protruding to -Y = -0.088m)
            bt_stations = [
                # (z, rx, y_front, y_back, tile_type: 0=main, 1=cuff, 2=sole)
                (0.000, 0.043, -0.086, +0.046, 2),
                (0.004, 0.046, -0.090, +0.049, 2),  # Sole welt crease
                (0.015, 0.046, -0.090, +0.049, 2),
                (0.034, 0.044, -0.087, +0.047, 0),  # Plump rounded Nendoroid boot toe dome!
                (0.056, 0.040, -0.068, +0.044, 0),
                (0.082, 0.038, -0.046, +0.041, 0),
                (0.102, 0.041, -0.048, +0.043, 1),  # Boot top cuff rim
                (0.114, 0.042, -0.049, +0.044, 1),
                (0.108, 0.032, -0.038, +0.034, 1),  # Inner cuff lip hugging shin
            ]
        else:
            # Lavender: Fluffy low-cut cream cloud/bunny pajama slippers (`z = 0.000 .. 0.066m`)
            bt_stations = [
                (0.000, 0.045, -0.088, +0.048, 2),
                (0.004, 0.048, -0.092, +0.050, 2),
                (0.012, 0.048, -0.092, +0.050, 0),
                (0.032, 0.049, -0.090, +0.050, 0),  # Extra plump cloud slipper toe
                (0.050, 0.045, -0.068, +0.047, 1),  # Fluffy scalloped ankle collar
                (0.064, 0.044, -0.052, +0.046, 1),
                (0.058, 0.032, -0.040, +0.034, 1),
            ]

        bt_rings = []
        for idx_s, (zb, rxb, yf, yb, ttype) in enumerate(bt_stations):
            yc = 0.5 * (yf + yb)
            ryb = 0.5 * (yb - yf)
            rr = []
            for k in range(n_b):
                ang = (k / float(n_b)) * 2.0 * math.pi
                # Fluffy cloud modulation on lavender slipper collar!
                puff = (1.0 + 0.055 * math.cos(8.0 * ang)) if (is_slipper and ttype == 1) else 1.0
                px = lx + math.sin(ang) * rxb * puff
                py = yc - math.cos(ang) * ryb * puff
                rr.append(bm_bt.verts.new(Vector((px, py, zb))))
            bt_rings.append(rr)

        sole_fs, cuff_fs, main_bt_fs = [], [], []
        for i in range(len(bt_rings) - 1):
            r0, r1 = bt_rings[i], bt_rings[i + 1]
            tt = bt_stations[i][4]
            for k in range(n_b):
                kn = (k + 1) % n_b
                f = bm_bt.faces.new((r0[k], r0[kn], r1[kn], r1[k]))
                f.smooth = True
                if tt == 2:
                    sole_fs.append(f)
                elif tt == 1:
                    cuff_fs.append(f)
                else:
                    main_bt_fs.append(f)

        # Flat grounded sole bottom cap at Z = 0.000m + top inner cap
        cv_bot = bm_bt.verts.new(Vector((lx, -0.020, 0.000)))
        for k in range(0, n_b, 2):
            k1, k2 = (k + 1) % n_b, (k + 2) % n_b
            fc = bm_bt.faces.new((cv_bot, bt_rings[0][k2], bt_rings[0][k1], bt_rings[0][k]))
            fc.smooth = True
            sole_fs.append(fc)

        cv_top = bm_bt.verts.new(Vector((lx, -0.004, bt_stations[-1][0])))
        for k in range(0, n_b, 2):
            k1, k2 = (k + 1) % n_b, (k + 2) % n_b
            fc = bm_bt.faces.new((cv_top, bt_rings[-1][k], bt_rings[-1][k1], bt_rings[-1][k2]))
            fc.smooth = True
            cuff_fs.append(fc)

        bmesh.ops.recalc_face_normals(bm_bt, faces=bm_bt.faces)
        vmap = {v.index: dst_bm.verts.new(v.co) for v in bm_bt.verts}
        s_set, c_set = set(sole_fs), set(cuff_fs)
        d_s, d_c, d_m = [], [], []
        for f in bm_bt.faces:
            nf = dst_bm.faces.new([vmap[v.index] for v in f.verts])
            nf[dst_part_layer] = part_id
            nf.smooth = True
            if f in s_set:
                d_s.append(nf)
            elif f in c_set:
                d_c.append(nf)
            else:
                d_m.append(nf)
        bm_bt.free()
        assign_box_uv_to_faces(d_m, dst_uv, (0, 2), mode="front_xz")
        assign_box_uv_to_faces(d_c, dst_uv, (1, 2) if variant != "classic" else (0, 2), mode="front_xz")
        assign_box_uv_to_faces(d_s, dst_uv, (2, 2), mode="solid")


def build_mochi_body(variant: str, tex_dir: Path) -> bpy.types.Object:
    """Assemble `Mochi_Body`, apply Catmull-Clark `Subsurf(levels = 2)`, calibrate exact `Z in [0.0000, 0.9600]`!"""
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.verify()
    part_layer = bm.faces.layers.int.new("body_part")

    _build_double_walled_plush_hood(bm, uv_layer, part_layer)
    _build_hood_ears(bm, uv_layer, part_layer, variant)
    _build_hoodie_torso_and_bottoms(bm, uv_layer, part_layer, variant)
    _build_apose_sleeves_and_chubby_hands(bm, uv_layer, part_layer, variant)
    _build_legs_and_boots(bm, uv_layer, part_layer, variant)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.normal_update()

    body_mesh = bpy.data.meshes.new(f"Mochi_Body_Mesh_{variant}")
    bm.to_mesh(body_mesh)
    bm.free()

    body_obj = bpy.data.objects.new("Mochi_Body", body_mesh)
    bpy.context.collection.objects.link(body_obj)

    # Apply Catmull-Clark Subsurf(levels = 2) — face int attribute `body_part` automatically subdivides to all child quads!
    apply_subsurf_modifier(body_obj, levels=2)

    # Enforce strict standing calibration: lowest boot/slipper sole = 0.0000m, highest ear tip = 0.9600m!
    vs = body_obj.data.vertices
    z_min = min(v.co.z for v in vs)
    for v in vs:
        v.co.z -= z_min
        if v.co.z < 0.0035:
            v.co.z = 0.0000

    # Smoothly calibrate upper hood/ears (z > 0.785m) so total character height is strictly 0.9600m
    # without altering Mochi_Face's [0.535, 0.775] canonical coordinate frame!
    z_max = max(v.co.z for v in vs)
    z_pivot = 0.7850
    if abs(z_max - STANDING_HEIGHT) > 1e-5 and z_max > z_pivot + 0.02:
        gain = (STANDING_HEIGHT - z_pivot) / (z_max - z_pivot)
        for v in vs:
            if v.co.z > z_pivot:
                w_top = smoothstep(z_pivot, z_pivot + 0.035, v.co.z)
                z_scaled = z_pivot + (v.co.z - z_pivot) * gain
                v.co.z = v.co.z * (1.0 - w_top) + z_scaled * w_top
        # Snap absolute highest apex strictly to 0.9600m
        z_max2 = max(v.co.z for v in vs)
        if abs(z_max2 - STANDING_HEIGHT) > 1e-5:
            gain2 = (STANDING_HEIGHT - 0.82) / max(z_max2 - 0.82, 1e-5)
            for v in vs:
                if v.co.z > 0.82:
                    v.co.z = 0.82 + (v.co.z - 0.82) * gain2

    body_img = paint_body_outfit_atlas(variant, tex_dir)
    mat_body = make_opaque_textured_material(
        "Mat_MochiBody",
        body_img,
        roughness=0.88,
        specular_ior_level=0.12,
    )
    body_obj.data.materials.clear()
    body_obj.data.materials.append(mat_body)

    zs = [v.co.z for v in body_obj.data.vertices]
    print(
        f"  [Mochi_Body {variant}] verts={len(vs)}, quads={len(body_obj.data.polygons)}, "
        f"Z=[{min(zs):.4f}, {max(zs):.4f}]m",
        flush=True,
    )
    return body_obj


# =============================================================================
# 4. Exact Chibi Landmarks, Analytical Part-Tagged Skinning, Shape Keys & Headset
# =============================================================================
def get_clean_chibi_landmarks(body_obj: bpy.types.Object, variant: str) -> dict:
    """Return exact anatomical joint landmarks matching our sculpted Subsurf geometry & 9 animations."""
    hips_z = 0.312
    neck_z = 0.525
    spine_mid_z = hips_z + 0.46 * (neck_z - hips_z)
    y_torso = -0.005
    shoulder_x = 0.096

    def make_leg(sign: float):
        lx = sign * 0.056
        return {
            "hip": Vector((lx * 0.94, y_torso, hips_z)),
            "knee": Vector((lx, -0.007, 0.172)),
            "ankle": Vector((lx, -0.004, 0.052)),
            "toe": Vector((lx, -0.062, 0.016)),
        }

    def make_arm(sign: float):
        sh = Vector((sign * shoulder_x, y_torso, 0.490))
        wri = Vector((sign * 0.228, -0.008, 0.372))
        elb = sh.lerp(wri, 0.50)
        tip = Vector((sign * 0.278, -0.012, 0.326))
        return {"shoulder": sh, "elbow": elb, "wrist": wri, "tip": tip}

    # Measure ear tip directly from Mochi_Body's PART_EAR_L / PART_EAR_R vertices
    part_attr = body_obj.data.attributes.get("body_part")
    ear_vs_l, ear_vs_r = [], []
    if part_attr:
        for p_idx, poly in enumerate(body_obj.data.polygons):
            pid = part_attr.data[p_idx].value
            if pid == PART_EAR_L:
                for vi in poly.vertices:
                    ear_vs_l.append(body_obj.data.vertices[vi].co)
            elif pid == PART_EAR_R:
                for vi in poly.vertices:
                    ear_vs_r.append(body_obj.data.vertices[vi].co)

    def make_ear(sign: float, evs: list[Vector]):
        if variant == "berry":
            base = Vector((sign * 0.116, -0.044, 0.896))
            tip = Vector((sign * 0.206, -0.080, 0.820))
        else:
            base = Vector((sign * 0.125, -0.024, 0.875))
            if evs:
                top_v = max(evs, key=lambda p: p.z + 0.20 * (p.x * sign))
                tip = Vector((top_v.x, top_v.y, max(top_v.z - 0.006, 0.935)))
            else:
                tip = Vector((sign * 0.155, -0.024, 0.952))
        return {"base": base, "tip": tip}

    return {
        "hips_z": hips_z,
        "spine_mid_z": spine_mid_z,
        "neck_z": neck_z,
        "y_torso": y_torso,
        "shoulder_x": shoulder_x,
        "leg_L": make_leg(+1.0),
        "leg_R": make_leg(-1.0),
        "arm_L": make_arm(+1.0),
        "arm_R": make_arm(-1.0),
        "ear_L": make_ear(+1.0, ear_vs_l),
        "ear_R": make_ear(-1.0, ear_vs_r),
    }


def _bind_object_to_armature(obj: bpy.types.Object, arm_obj: bpy.types.Object, bone_names: list[str]):
    obj.parent = arm_obj
    for mod in list(obj.modifiers):
        if mod.type == "ARMATURE":
            obj.modifiers.remove(mod)
    arm_mod = obj.modifiers.new(name="Armature", type="ARMATURE")
    arm_mod.object = arm_obj
    obj.vertex_groups.clear()
    for bname in bone_names:
        obj.vertex_groups.new(name=bname)


def skin_clean_anime_mochi(parts: dict, arm_obj: bpy.types.Object, deform_bones: list[str]):
    """Assign 100% analytical part-tagged smooth weights across `Mochi_Face`, `Mochi_Hair`, and `Mochi_Body`."""
    face_obj = parts["face_obj"]
    hair_obj = parts["hair_obj"]
    body_obj = parts["body_obj"]
    lm = parts["landmarks"]

    # 1. `Mochi_Hair`: 100.0% rigid on `Head` (zero bang-to-forehead drift!)
    _bind_object_to_armature(hair_obj, arm_obj, ["Head"])
    hair_obj.vertex_groups["Head"].add(list(range(len(hair_obj.data.vertices))), 1.0, "REPLACE")

    # 2. `Mochi_Face`: Main head 100% `Head`; slender neck cylinder smoothly blends `Chest -> Head`!
    _bind_object_to_armature(face_obj, arm_obj, ["Head", "Chest"])
    f_attr = face_obj.data.attributes.get("face_part")
    vert_is_neck = [False] * len(face_obj.data.vertices)
    if f_attr:
        for pidx, poly in enumerate(face_obj.data.polygons):
            if f_attr.data[pidx].value == 1:
                for vi in poly.vertices:
                    if face_obj.data.vertices[vi].co.z < 0.576:
                        vert_is_neck[vi] = True
        face_obj.data.attributes.remove(f_attr)

    for idx, v in enumerate(face_obj.data.vertices):
        if vert_is_neck[idx]:
            w_head = smoothstep(0.492, 0.550, v.co.z)
            w_chest = 1.0 - w_head
            if w_head > 1e-4:
                face_obj.vertex_groups["Head"].add([idx], w_head, "REPLACE")
            if w_chest > 1e-4:
                face_obj.vertex_groups["Chest"].add([idx], w_chest, "REPLACE")
        else:
            face_obj.vertex_groups["Head"].add([idx], 1.0, "REPLACE")

    # 3. `Mochi_Body`: Part-isolated analytical bone weights + 4-pass same-part Laplacian joint smoothing!
    _bind_object_to_armature(body_obj, arm_obj, deform_bones)
    mesh = body_obj.data
    n_verts = len(mesh.vertices)

    p_attr = mesh.attributes.get("body_part")
    vert_parts: list[set[int]] = [set() for _ in range(n_verts)]
    adj_same: list[set[int]] = [set() for _ in range(n_verts)]
    if p_attr:
        for pidx, poly in enumerate(mesh.polygons):
            pid = p_attr.data[pidx].value
            pvs = list(poly.vertices)
            for vi in pvs:
                vert_parts[vi].add(pid)
            for k in range(len(pvs)):
                u_i, w_i = pvs[k], pvs[(k + 1) % len(pvs)]
                adj_same[u_i].add(w_i)
                adj_same[w_i].add(u_i)
        mesh.attributes.remove(p_attr)

    hips_z = lm["hips_z"]
    neck_z = lm["neck_z"]
    sh_l = lm["arm_L"]["shoulder"]
    wr_l = lm["arm_L"]["wrist"]
    elb_l = lm["arm_L"]["elbow"]
    arm_vec_l = wr_l - sh_l
    arm_len_sq = max(arm_vec_l.length_squared, 1e-6)

    ear_b_l, ear_t_l = lm["ear_L"]["base"], lm["ear_L"]["tip"]
    ear_vec_l = ear_t_l - ear_b_l
    ear_len_sq = max(ear_vec_l.length_squared, 1e-6)

    raw_weights: list[dict[str, float]] = []
    for idx, v in enumerate(mesh.vertices):
        co = v.co
        pids = vert_parts[idx]
        pid = next(iter(pids)) if pids else PART_TORSO
        w = defaultdict(float)

        if pid == PART_HOOD:
            wh = smoothstep(0.498, 0.548, co.z)
            w["Head"] = wh
            w["Chest"] = 1.0 - wh

        elif pid in (PART_EAR_L, PART_EAR_R):
            ename = "Ear_L" if pid == PART_EAR_L else "Ear_R"
            co_sym = Vector((abs(co.x), co.y, co.z))
            t_e = clamp((co_sym - ear_b_l).dot(ear_vec_l) / ear_len_sq, 0.0, 1.0)
            we = smoothstep(0.0, 0.42, t_e)
            w[ename] = we
            w["Head"] = 1.0 - we

        elif pid == PART_CHARM:
            w["Chest"] = 0.94
            w["Spine"] = 0.06

        elif pid == PART_TORSO:
            # Smooth vertical spine column blend: Hips (z<=0.32) -> Spine (z~0.38) -> Chest (z>=0.45)
            w_hips = 1.0 - smoothstep(0.305, 0.375, co.z)
            w_chest = smoothstep(0.390, 0.465, co.z)
            w_spine = max(0.0, 1.0 - w_hips - w_chest)

            # Front lower hoodie hem follow-through on Thigh_L/R so lap hem lifts gracefully when sitting!
            lap_follow = (1.0 - smoothstep(0.255, 0.325, co.z)) * smoothstep(0.015, -0.055, co.y) * 0.34
            torso_scale = 1.0 - lap_follow
            w["Hips"] = w_hips * torso_scale
            w["Spine"] = w_spine * torso_scale
            w["Chest"] = w_chest * torso_scale
            if lap_follow > 1e-4:
                t_lr = smoothstep(-0.025, 0.025, co.x)
                w["Thigh_L"] = lap_follow * t_lr
                w["Thigh_R"] = lap_follow * (1.0 - t_lr)

        elif pid == PART_SKIRT_SHORTS:
            # Back stays anchored to Hips so seated bottom rests flush at Y=0.000m; front drapes smoothly with Thigh_L/R!
            front_drape = (1.0 - smoothstep(0.210, 0.288, co.z)) * (0.28 + 0.46 * smoothstep(0.030, -0.045, co.y))
            front_drape = clamp(front_drape, 0.0, 0.68)
            w["Hips"] = 1.0 - front_drape
            t_lr = smoothstep(-0.018, 0.018, co.x)
            w["Thigh_L"] = front_drape * t_lr
            w["Thigh_R"] = front_drape * (1.0 - t_lr)

        elif pid in (PART_ARM_L, PART_ARM_R):
            suf = "_L" if pid == PART_ARM_L else "_R"
            co_sym = Vector((abs(co.x), co.y, co.z))
            t_a = (co_sym - sh_l).dot(arm_vec_l) / arm_len_sq  # 0 at shoulder, 0.5 at elbow, 1.0 at wrist, ~1.35 at hand tip
            w_ch = 1.0 - smoothstep(-0.04, 0.14, t_a)
            w_ua = smoothstep(-0.04, 0.14, t_a) * (1.0 - smoothstep(0.40, 0.60, t_a))
            w_fa = smoothstep(0.40, 0.60, t_a) * (1.0 - smoothstep(0.90, 1.06, t_a))
            w_hd = smoothstep(0.90, 1.06, t_a)
            w["Chest"] = w_ch
            w[f"UpperArm{suf}"] = w_ua
            w[f"ForeArm{suf}"] = w_fa
            w[f"Hand{suf}"] = w_hd

        elif pid in (PART_LEG_L, PART_LEG_R):
            suf = "_L" if pid == PART_LEG_L else "_R"
            z = co.z
            w_hp = smoothstep(0.285, 0.325, z) * 0.35
            w_ft = 1.0 - smoothstep(0.038, 0.072, z)
            w_sh = smoothstep(0.038, 0.072, z) * (1.0 - smoothstep(0.148, 0.198, z))
            w_th = smoothstep(0.148, 0.198, z) * (1.0 - w_hp)
            w["Hips"] = w_hp
            w[f"Thigh{suf}"] = w_th
            w[f"Shin{suf}"] = w_sh
            w[f"Foot{suf}"] = w_ft

        tot = sum(w.values())
        raw_weights.append({k: val / tot for k, val in w.items() if val > 1e-4} if tot > 1e-6 else {"Hips": 1.0})

    # 4-pass same-part Laplacian smoothing for ultra-silky elbow, knee, wrist, and neck bends
    smoothed = raw_weights
    for _ in range(4):
        nxt = []
        for i in range(n_verts):
            nbs = adj_same[i]
            if not nbs:
                nxt.append(smoothed[i])
                continue
            acc = defaultdict(float)
            for k, val in smoothed[i].items():
                acc[k] += 0.60 * val
            inv_n = 0.40 / len(nbs)
            for nb in nbs:
                for k, val in smoothed[nb].items():
                    acc[k] += inv_n * val
            tot = sum(acc.values())
            nxt.append({k: val / tot for k, val in acc.items() if val / tot > 1e-3})
        smoothed = nxt

    unweighted = 0
    for i, wdict in enumerate(smoothed):
        top4 = sorted(wdict.items(), key=lambda kv: kv[1], reverse=True)[:4]
        s = sum(val for _, val in top4)
        if s <= 1e-6:
            unweighted += 1
            body_obj.vertex_groups["Hips"].add([i], 1.0, "REPLACE")
            continue
        for bname, val in top4:
            body_obj.vertex_groups[bname].add([i], val / s, "REPLACE")

    if unweighted != 0:
        raise RuntimeError(f"Mochi_Body had {unweighted} unweighted vertices!")
    print(
        f"  [Skinning] 100.0% analytical part-isolated weights bound across Face({len(face_obj.data.vertices)}), "
        f"Hair({len(hair_obj.data.vertices)}), Body({n_verts})!",
        flush=True,
    )


def add_clean_mochi_shape_keys(parts: dict):
    """Add `Basis` + `cheek_puff`, `mouth_open`, `ear_droop` Shape Keys on `Mochi_Face` & `Mochi_Body`
    (plus subtle `cheek_puff` follow-through on `Mochi_Hair` side-locks), then apply Spherized Face Normals!
    """
    face_obj = parts["face_obj"]
    hair_obj = parts["hair_obj"]
    body_obj = parts["body_obj"]
    mouth_z = parts["face_meta"]["mouth_3d"].z

    # 1. `Mochi_Face` Shape Keys: silky cosine `cheek_puff` (+20mm) & smooth lower-chin `mouth_open` (-9mm)
    if face_obj.data.shape_keys:
        face_obj.shape_key_clear()
    sk_f_basis = face_obj.shape_key_add(name="Basis", from_mix=False)
    sk_f_basis.interpolation = "KEY_LINEAR"
    sk_f_puff = face_obj.shape_key_add(name="cheek_puff", from_mix=False)
    sk_f_open = face_obj.shape_key_add(name="mouth_open", from_mix=False)
    sk_f_droop = face_obj.shape_key_add(name="ear_droop", from_mix=False)

    for idx, v in enumerate(face_obj.data.vertices):
        co = v.co
        ax = abs(co.x)
        sx = 1.0 if co.x >= 0.0 else -1.0
        front_w = smoothstep(0.015, -0.045, co.y) * smoothstep(0.545, 0.560, co.z)

        # a) cheek_puff: plump lower baby-cheeks puffing outward & forward (+20.5mm) like angry Paimon!
        if 0.022 < ax < 0.142 and 0.556 < co.z < 0.654 and front_w > 0.0:
            wx = cos_bell(ax, 0.022, 0.142)
            wz = cos_bell(co.z, 0.556, 0.654)
            wp = wx * wz * front_w
            sk_f_puff.data[idx].co = co + Vector((sx * 0.84, -0.48, -0.08)) * (0.021 * wp)

        # b) mouth_open: smooth -9mm lower chin drop below mouth
        if ax < 0.070 and 0.532 < co.z < (mouth_z + 0.008) and co.y < 0.01:
            wx_m = cos_bell(ax, -0.070, 0.070)
            wz_m = smoothstep(0.532, 0.549, co.z) * (1.0 - smoothstep(mouth_z - 0.016, mouth_z + 0.008, co.z))
            wm = wx_m * wz_m * smoothstep(0.01, -0.04, co.y)
            sk_f_open.data[idx].co = co + Vector((0.0, 0.0028 * wm, -0.0092 * wm))

    sk_f_droop.data[0].co = face_obj.data.vertices[0].co + Vector((0.0, 0.0, -0.00005))
    for sk in (sk_f_puff, sk_f_open, sk_f_droop):
        sk.value = 0.0

    # 1b. `Mochi_Hair` Shape Keys: gentle outward sway on lower cheek-framing side-locks during `cheek_puff`!
    if hair_obj.data.shape_keys:
        hair_obj.shape_key_clear()
    sk_h_basis = hair_obj.shape_key_add(name="Basis", from_mix=False)
    sk_h_basis.interpolation = "KEY_LINEAR"
    sk_h_puff = hair_obj.shape_key_add(name="cheek_puff", from_mix=False)
    sk_h_open = hair_obj.shape_key_add(name="mouth_open", from_mix=False)
    sk_h_droop = hair_obj.shape_key_add(name="ear_droop", from_mix=False)

    for idx, v in enumerate(hair_obj.data.vertices):
        co = v.co
        ax = abs(co.x)
        sx = 1.0 if co.x >= 0.0 else -1.0
        if 0.075 < ax < 0.145 and 0.568 < co.z < 0.654 and co.y < -0.03:
            wz = cos_bell(co.z, 0.568, 0.654)
            wf = smoothstep(-0.03, -0.07, co.y)
            sk_h_puff.data[idx].co = co + Vector((sx * 0.008, 0.001, 0.0)) * (wz * wf)

    sk_h_open.data[0].co = hair_obj.data.vertices[0].co + Vector((0.0, 0.0, 0.00005))
    sk_h_droop.data[0].co = hair_obj.data.vertices[0].co + Vector((0.0, 0.0, 0.00005))
    for sk in (sk_h_puff, sk_h_open, sk_h_droop):
        sk.value = 0.0

    # 2. `Mochi_Body` Shape Keys: smooth `-28mm` downward & `+14mm` outward `ear_droop` on 3D hood ears!
    if body_obj.data.shape_keys:
        body_obj.shape_key_clear()
    sk_b_basis = body_obj.shape_key_add(name="Basis", from_mix=False)
    sk_b_basis.interpolation = "KEY_LINEAR"
    sk_b_puff = body_obj.shape_key_add(name="cheek_puff", from_mix=False)
    sk_b_open = body_obj.shape_key_add(name="mouth_open", from_mix=False)
    sk_b_droop = body_obj.shape_key_add(name="ear_droop", from_mix=False)

    for idx, v in enumerate(body_obj.data.vertices):
        co = v.co
        ax = abs(co.x)
        sx = 1.0 if co.x >= 0.0 else -1.0
        if co.z > 0.785 and ax > 0.095:
            we = smoothstep(0.845, 0.945, co.z) * smoothstep(0.095, 0.145, ax)
            # Also catch drooping lop-bunny ear paddles at |x| > 0.175, z > 0.79
            we_lop = smoothstep(0.165, 0.205, ax) * smoothstep(0.785, 0.855, co.z)
            w_tot = max(we, we_lop)
            if w_tot > 1e-3:
                sk_b_droop.data[idx].co = co + Vector((sx * 0.015 * w_tot, -0.004 * w_tot, -0.0285 * w_tot))

    sk_b_puff.data[0].co = body_obj.data.vertices[0].co + Vector((0.0, 0.0, 0.00005))
    sk_b_open.data[0].co = body_obj.data.vertices[0].co + Vector((0.0, 0.0, 0.00005))
    for sk in (sk_b_puff, sk_b_open, sk_b_droop):
        sk.value = 0.0

    # 3. Apply Spherized Face Normals onto `Mochi_Face`
    apply_spherized_face_normals(face_obj)


def build_fitted_cat_ear_headset(parts: dict, arm_obj: bpy.types.Object, variant: str) -> bpy.types.Object:
    """Build custom-fitted 3D Pastel Cat-Ear Gaming Headset (`Headset_Prop`) weighted 100% to `Head`,
    raycast-fitted cleanly around `Mochi_Body`'s smooth Subsurf hood & `Mochi_Hair`'s twin buns!
    """
    body_obj = parts["body_obj"]
    hair_obj = parts["hair_obj"]
    mouth_z = parts["face_meta"]["mouth_3d"].z

    # Place earcups on smooth lower-side hood cheeks (z = 0.624m, cleanly below twin buns at z ~ 0.742m!)
    # and tilt crown plane forward (y_crown = -0.104m) so headband & cat ears clear all bear/bunny ears cleanly!
    z_cup = 0.624
    y_cup = -0.036
    y_crown = -0.104

    n_arch = 37
    raw_radii, dirs, origins_c = [], [], []
    for i in range(n_arch):
        theta = math.radians(-92.0 + (184.0 * i / float(n_arch - 1)))
        y_plane = y_cup + (y_crown - y_cup) * (max(0.0, math.cos(theta)) ** 1.30)
        c_pt = Vector((0.0, y_plane, z_cup))
        d_out = Vector((math.sin(theta), (y_plane - y_cup) * 0.24, math.cos(theta))).normalized()
        origins_c.append(c_pt)
        dirs.append(d_out)

        best_r = 0.195
        hit_any = False
        for dy_probe in (-0.016, 0.0, 0.016):
            p_c = c_pt + Vector((0.0, dy_probe, 0.0))
            far_pt = p_c + d_out * 0.46
            for target_obj in (body_obj, hair_obj):
                hit, loc, _, _ = target_obj.ray_cast(far_pt, -d_out)
                if hit:
                    hit_any = True
                    best_r = max(best_r, (loc - p_c).length)
        raw_radii.append(clamp(best_r, 0.185, 0.310) if hit_any else 0.215)

    # Fit a sleek, 100% lump-free analytical elliptical headband arch strictly clearing the raycast envelope!
    r_arr = np.array(raw_radii, dtype=np.float32)
    r_side_base = float(max(r_arr[0], r_arr[-1]))
    # Compute minimum crown radius R_crown so R_side + (R_crown - R_side)*cos(theta)^1.15 >= r_arr[i] + 0.0075 everywhere!
    r_crown_req = r_side_base + 0.025
    for i in range(2, n_arch - 2):
        theta = math.radians(-92.0 + (184.0 * i / float(n_arch - 1)))
        c_w = max(0.08, abs(math.cos(theta)) ** 1.15)
        needed = r_side_base + ((float(r_arr[i]) + 0.0080) - r_side_base) / c_w
        r_crown_req = max(r_crown_req, needed)
    r_crown_req = min(r_crown_req, 0.285)

    r_smooth = []
    for i in range(n_arch):
        theta = math.radians(-92.0 + (184.0 * i / float(n_arch - 1)))
        c_w = max(0.0, math.cos(theta)) ** 1.15
        r_smooth.append((r_side_base + 0.0030) + (r_crown_req - r_side_base) * c_w)

    arch_outer_pts = [origins_c[i] + dirs[i] * float(r_smooth[i]) for i in range(n_arch)]
    arch_inner_pts = [origins_c[i] + dirs[i] * float(r_smooth[i] - 0.0040) for i in range(n_arch)]

    bm = bmesh.new()
    _add_swept_tube(bm, arch_outer_pts, [(0.0145, 0.0052)] * n_arch, mat_index=0, n_ring=12, cap_ends=True)
    _add_swept_tube(bm, arch_inner_pts[3:-3], [(0.0110, 0.0034)] * (n_arch - 6), mat_index=1, n_ring=10, cap_ends=True)

    cup_r_pos = origins_c[0] + dirs[0] * (float(r_arr[0]) + 0.0015)
    cup_l_pos = origins_c[-1] + dirs[-1] * (float(r_arr[-1]) + 0.0015)
    _add_earcup_assembly(bm, sign=-1.0, cup_base=cup_r_pos)
    _add_earcup_assembly(bm, sign=+1.0, cup_base=cup_l_pos)

    fwd_ear = Vector((0.0, -1.0, 0.08)).normalized()
    for idx_ear in (int(n_arch * 0.39), int(n_arch * 0.61)):
        base_e = arch_outer_pts[idx_ear] + dirs[idx_ear] * 0.003
        up_out = dirs[idx_ear].normalized()
        tang = (arch_outer_pts[idx_ear + 1] - arch_outer_pts[idx_ear - 1]).normalized()
        _add_cat_ear(bm, base_e, up_out, tang, fwd_ear)

    # Slender curved pastel Boom Microphone curving toward her left cheek (+X, -Y)
    p0 = cup_l_pos + Vector((0.010, -0.018, -0.020))
    p1 = Vector((cup_l_pos.x - 0.012, -0.105, mouth_z + 0.010))
    p2 = Vector((0.138, -0.148, mouth_z - 0.003))
    p3 = Vector((0.078, -0.152, mouth_z - 0.003))

    boom_pts = []
    for i in range(14):
        t = i / 13.0
        mt = 1.0 - t
        boom_pts.append((mt ** 3) * p0 + 3.0 * (mt ** 2) * t * p1 + 3.0 * mt * (t ** 2) * p2 + (t ** 3) * p3)
    _add_swept_tube(bm, boom_pts, [(0.0036, 0.0036)] * 14, mat_index=0, n_ring=10, cap_ends=True)

    mic_tip_pts = [
        p3 + Vector((0.011, 0.002, 0.0)),
        p3 + Vector((0.004, 0.0, 0.0)),
        p3 + Vector((-0.006, -0.001, 0.0)),
        p3 + Vector((-0.011, -0.001, 0.0)),
    ]
    _add_swept_tube(
        bm, mic_tip_pts,
        [(0.0042, 0.0042), (0.0074, 0.0068), (0.0074, 0.0068), (0.0040, 0.0040)],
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
    _bind_object_to_armature(hs_obj, arm_obj, ["Head"])
    hs_obj.vertex_groups["Head"].add(list(range(len(hs_mesh.vertices))), 1.0, "REPLACE")

    print(
        f"  [Headset_Prop {variant}] verts={len(hs_mesh.vertices)}, faces={len(hs_mesh.polygons)}, "
        f"cup_x=±{cup_l_pos.x:.3f}m, crown_z={arch_outer_pts[n_arch // 2].z:.3f}m",
        flush=True,
    )
    return hs_obj


def build_clean_anime_mochi(variant: str, tex_dir: Path) -> dict:
    """Master entry point: sculpt clean Catmull-Clark Subsurf `Mochi_Face`, `Mochi_Hair`, and `Mochi_Body`."""
    tex_dir.mkdir(parents=True, exist_ok=True)
    face_obj, face_meta = build_mochi_face(variant, tex_dir)
    hair_obj = build_mochi_hair(face_obj, variant, tex_dir)
    body_obj = build_mochi_body(variant, tex_dir)
    landmarks = get_clean_chibi_landmarks(body_obj, variant)
    return {
        "face_obj": face_obj,
        "hair_obj": hair_obj,
        "body_obj": body_obj,
        "landmarks": landmarks,
        "face_meta": face_meta,
    }
