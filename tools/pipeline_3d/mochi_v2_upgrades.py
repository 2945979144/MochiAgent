"""Mochi v2 3D Facial Expression Rig, Real 3D Morph Targets, & Cat-Ear Gaming Headset Builder.

Imported by `rig_mochi_blender.py` to upgrade all 3 Mochi variants (`classic`, `berry`, `lavender`):
  1. Clean UV mouth-line feather-inpainting (`mochi_<variant>_albedo_clean.png`)
  2. Conformal curved 26x22 `Mochi_FaceOverlay` submesh (`Mat_FaceOverlay`, alphaMode='BLEND')
  3. 3 real glTF 3D Shape Keys (`cheek_puff`, `mouth_open`, `ear_droop`) on body + face overlay
  4. Wearable 3D Pastel Cat-Ear Gaming Headset (`Headset_Prop`, 100% weighted to `Head` bone)
"""
import math
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.geometry import barycentric_transform


def smoothstep(e0: float, e1: float, x: float) -> float:
    t = max(0.0, min(1.0, (x - e0) / max(e1 - e0, 1e-6)))
    return t * t * (3.0 - 2.0 * t)


def cos_bell(x: float, lo: float, hi: float) -> float:
    """Smooth C1 raised-cosine bell in [lo, hi], peaking at 1.0 at midpoint, 0.0 outside."""
    if x <= lo or x >= hi:
        return 0.0
    t = (x - lo) / max(hi - lo, 1e-6)  # 0 .. 1
    return 0.5 - 0.5 * math.cos(2.0 * math.pi * t)


def measure_face_and_inpaint_mouth(mesh_obj, variant: str, lm: dict, tex_dir: Path) -> dict:
    """Locate exact 3D Eye_L, Eye_R, Mouth centers & cheek skin hex via dense 3D raycast,
    and smoothly feather-inpaint ONLY the static dark baked mouth line to surrounding peach skin.
    """
    src_png = tex_dir / f"baked_albedo_{variant}.png"
    clean_png = tex_dir / f"mochi_{variant}_albedo_clean.png"
    if not src_png.exists():
        raise FileNotFoundError(f"Missing baked albedo texture: {src_png}")

    img = bpy.data.images.load(str(src_png))
    w_im, h_im = img.size[0], img.size[1]
    px = np.array(img.pixels[:], dtype=np.float32).reshape((h_im, w_im, 4))
    rgb = px[:, :, :3].copy()

    mesh = mesh_obj.data
    uv_data = mesh.uv_layers.active.data

    # 1. Dense front-face raycast to measure exact 3D Eye_R (-X), Eye_L (+X), Mouth, and Cheek Skin sRGB
    eye_l_pts, eye_r_pts = [], []
    mouth_pts = []
    cheek_rgbs = []

    for ix in range(141):
        x = -0.14 + ix * 0.002
        for iz in range(131):
            z = 0.54 + iz * 0.002
            hit, loc, norm, fidx = mesh_obj.ray_cast(Vector((x, -0.55, z)), Vector((0.0, 1.0, 0.0)))
            if not hit or norm.y > -0.38:
                continue
            poly = mesh.polygons[fidx]
            if len(poly.vertices) < 3:
                continue
            v0, v1, v2 = [mesh.vertices[poly.vertices[k]].co for k in range(3)]
            uv0, uv1, uv2 = [
                Vector((uv_data[poly.loop_indices[k]].uv.x, uv_data[poly.loop_indices[k]].uv.y, 0.0))
                for k in range(3)
            ]
            uv_p = barycentric_transform(loc, v0, v1, v2, uv0, uv1, uv2)
            tx = min(w_im - 1, max(0, int(uv_p.x * (w_im - 0.1))))
            ty = min(h_im - 1, max(0, int(uv_p.y * (h_im - 0.1))))
            c = rgb[ty, tx]
            lum = float(0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2])

            # Mouth dark smile line sits cleanly isolated around |x| <= 0.028, z in [0.585, 0.628]
            if abs(x) <= 0.028 and 0.585 <= z <= 0.628 and lum < 0.58:
                mouth_pts.append((x, float(loc.y), z))

            # Eyes (dark lashes + iris cluster)
            if 0.040 <= abs(x) <= 0.122 and 0.642 <= z <= 0.724 and lum < 0.36:
                if x > 0:
                    eye_l_pts.append((x, float(loc.y), z))
                else:
                    eye_r_pts.append((x, float(loc.y), z))

            # Clean lower cheek skin surrounding mouth (excluding rosy blush at |x| > 0.048)
            if 0.016 <= abs(x) <= 0.040 and 0.585 <= z <= 0.630 and lum > 0.84:
                cheek_rgbs.append(c)

    if mouth_pts:
        ma = np.array(mouth_pts)
        mouth_center = Vector((float(ma[:, 0].mean()), float(ma[:, 1].mean()), float(ma[:, 2].mean())))
    else:
        mouth_center = Vector((0.0, -0.12, lm["neck_z"] + 0.078))

    if eye_l_pts and eye_r_pts:
        ela = np.array(eye_l_pts)
        era = np.array(eye_r_pts)
        eye_l_center = Vector((float(ela[:, 0].mean()), float(ela[:, 1].mean()), float(ela[:, 2].mean())))
        eye_r_center = Vector((float(era[:, 0].mean()), float(era[:, 1].mean()), float(era[:, 2].mean())))
        eye_l_box = (float(ela[:, 0].min()), float(ela[:, 0].max()), float(ela[:, 2].min()), float(ela[:, 2].max()))
        eye_r_box = (float(era[:, 0].min()), float(era[:, 0].max()), float(era[:, 2].min()), float(era[:, 2].max()))
    else:
        eye_l_center = Vector((0.082, -0.12, 0.690))
        eye_r_center = Vector((-0.082, -0.12, 0.690))
        eye_l_box = (0.046, 0.120, 0.642, 0.722)
        eye_r_box = (-0.120, -0.046, 0.642, 0.722)

    if cheek_rgbs:
        skin_srgb = np.percentile(np.array(cheek_rgbs), 68, axis=0).astype(np.float32)
    else:
        skin_srgb = np.array([0.996, 0.914, 0.824], dtype=np.float32)

    skin_hex = "#{:02X}{:02X}{:02X}".format(
        int(np.clip(round(skin_srgb[0] * 255.0), 0, 255)),
        int(np.clip(round(skin_srgb[1] * 255.0), 0, 255)),
        int(np.clip(round(skin_srgb[2] * 255.0), 0, 255)),
    )
    skin_lum = float(0.299 * skin_srgb[0] + 0.587 * skin_srgb[1] + 0.114 * skin_srgb[2])

    # 2. Smoothly feather-inpaint ONLY the static dark mouth pixels inside UV triangles
    # Mouth window: |x| <= 0.033m, z in [mouth_z - 0.015m, mouth_z + 0.015m] (2cm clear of nose & 2.5cm clear of chin!)
    mz = mouth_center.z
    mx_half = 0.034
    mz_half = 0.015
    inpainted_texels = 0

    for poly in mesh.polygons:
        if poly.normal.y > -0.45:
            continue
        # Triangulate polygon fan in case of quads
        l_indices = list(poly.loop_indices)
        for k in range(1, len(l_indices) - 1):
            tri_loops = (l_indices[0], l_indices[k], l_indices[k + 1])
            pts3 = [mesh.vertices[mesh.loops[li].vertex_index].co for li in tri_loops]
            # Quick 3D AABB reject against mouth window
            if max(p.x for p in pts3) < -mx_half or min(p.x for p in pts3) > mx_half:
                continue
            if max(p.z for p in pts3) < (mz - mz_half) or min(p.z for p in pts3) > (mz + mz_half):
                continue

            uvs = [uv_data[li].uv for li in tri_loops]
            u_min = max(0, int(math.floor(min(u.x for u in uvs) * w_im)) - 1)
            u_max = min(w_im - 1, int(math.ceil(max(u.x for u in uvs) * w_im)) + 1)
            v_min = max(0, int(math.floor(min(u.y for u in uvs) * h_im)) - 1)
            v_max = min(h_im - 1, int(math.ceil(max(u.y for u in uvs) * h_im)) + 1)

            ax, ay = uvs[0].x, uvs[0].y
            bx, by = uvs[1].x, uvs[1].y
            cx, cy = uvs[2].x, uvs[2].y
            denom = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
            if abs(denom) < 1e-10:
                continue

            for py_i in range(v_min, v_max + 1):
                v_f = (py_i + 0.5) / h_im
                for px_i in range(u_min, u_max + 1):
                    u_f = (px_i + 0.5) / w_im
                    w0 = ((by - cy) * (u_f - cx) + (cx - bx) * (v_f - cy)) / denom
                    w1 = ((cy - ay) * (u_f - cx) + (ax - cx) * (v_f - cy)) / denom
                    w2 = 1.0 - w0 - w1
                    if w0 < -0.02 or w1 < -0.02 or w2 < -0.02:
                        continue
                    p3 = w0 * pts3[0] + w1 * pts3[1] + w2 * pts3[2]
                    if abs(p3.x) > mx_half or abs(p3.z - mz) > mz_half:
                        continue

                    cur_c = rgb[py_i, px_i]
                    cur_lum = float(0.299 * cur_c[0] + 0.587 * cur_c[1] + 0.114 * cur_c[2])
                    if cur_lum < skin_lum * 0.965:
                        fx = cos_bell(p3.x, -mx_half, mx_half)
                        fz = cos_bell(p3.z, mz - mz_half, mz + mz_half)
                        # Full replacement in core mouth zone, feathered smoothly at edges
                        feather = min(1.0, (fx * fz) * 2.2)
                        darkness_w = smoothstep(skin_lum * 0.97, skin_lum * 0.86, cur_lum)
                        # Wait: smoothstep(a, b, x) expects a < b; darker means skin_lum - cur_lum > 0:
                        darkness_w = smoothstep(0.015, 0.085, skin_lum - cur_lum)
                        alpha_inpaint = min(1.0, feather * darkness_w)
                        if alpha_inpaint > 0.01:
                            rgb[py_i, px_i] = cur_c * (1.0 - alpha_inpaint) + skin_srgb * alpha_inpaint
                            inpainted_texels += 1

    px[:, :, :3] = np.clip(rgb, 0.0, 1.0)
    out_img = bpy.data.images.new(name=f"mochi_{variant}_albedo_clean", width=w_im, height=h_im, alpha=False)
    out_img.pixels[:] = px.ravel().tolist()
    out_img.filepath_raw = str(clean_png)
    out_img.file_format = "PNG"
    out_img.save()

    # Wire cleaned mouthless albedo image into Mochi_<variant>'s material
    loaded_clean = bpy.data.images.load(str(clean_png))
    for mat in mesh.materials:
        if not mat or not mat.use_nodes:
            continue
        for node in mat.node_tree.nodes:
            if node.type == "TEX_IMAGE":
                node.image = loaded_clean

    eye_z_avg = 0.5 * (eye_l_center.z + eye_r_center.z)
    face_cx = 0.5 * (eye_l_center.x + eye_r_center.x)
    eye_half_dx = max(0.5 * (eye_l_center.x - eye_r_center.x), 0.070)

    # Canonical 2-point affine calibration so ALL 3 variants have IDENTICAL FaceOverlay UVs:
    #   Eye_R (viewer left)  -> u = 0.1900, v = 0.6550
    #   Eye_L (viewer right) -> u = 0.8100, v = 0.6550
    #   Mouth center         -> u = 0.5000, v = 0.2450
    x_half = eye_half_dx / 0.310  # since 0.50 - 0.19 = 0.31 of full width (2 * x_half) -> x_half = eye_half_dx / 0.62
    x_half = eye_half_dx / 0.620
    z_span = max(eye_z_avg - mouth_center.z, 0.065) / (0.6550 - 0.2450)
    z_face_bot = mouth_center.z - 0.2450 * z_span
    z_face_top = z_face_bot + z_span

    def to_overlay_uv(pt_x: float, pt_z: float) -> tuple[float, float]:
        u = ((pt_x - face_cx) + x_half) / (2.0 * x_half)
        v = (pt_z - z_face_bot) / max(z_face_top - z_face_bot, 1e-5)
        return round(float(u), 4), round(float(v), 4)

    uv_mouth = to_overlay_uv(mouth_center.x, mouth_center.z)
    uv_eye_r = to_overlay_uv(eye_r_center.x, eye_r_center.z)
    uv_eye_l = to_overlay_uv(eye_l_center.x, eye_l_center.z)
    uv_eye_r_min = to_overlay_uv(eye_r_box[0], eye_r_box[2])
    uv_eye_r_max = to_overlay_uv(eye_r_box[1], eye_r_box[3])
    uv_eye_l_min = to_overlay_uv(eye_l_box[0], eye_l_box[2])
    uv_eye_l_max = to_overlay_uv(eye_l_box[1], eye_l_box[3])

    face_meta = {
        "variant": variant,
        "skin_hex": skin_hex,
        "skin_srgb": [round(float(x), 4) for x in skin_srgb],
        "inpainted_mouth_texels": inpainted_texels,
        "face_cx": float(face_cx),
        "x_half": float(x_half),
        "z_face_bot": float(z_face_bot),
        "z_face_top": float(z_face_top),
        "mouth_3d": mouth_center,
        "eye_r_3d": eye_r_center,
        "eye_l_3d": eye_l_center,
        "uv_mouth": uv_mouth,
        "uv_eye_r_viewer_left": uv_eye_r,
        "uv_eye_l_viewer_right": uv_eye_l,
        "uv_eye_r_bounds": [uv_eye_r_min, uv_eye_r_max],
        "uv_eye_l_bounds": [uv_eye_l_min, uv_eye_l_max],
    }
    print(
        f"  [FaceRig {variant}] Inpainted {inpainted_texels} mouth texels -> skin={skin_hex} | "
        f"Overlay UVs: Eye_R(viewerL)={uv_eye_r} {face_meta['uv_eye_r_bounds']}, "
        f"Eye_L(viewerR)={uv_eye_l} {face_meta['uv_eye_l_bounds']}, Mouth={uv_mouth}",
        flush=True,
    )
    return face_meta


def build_conformal_face_overlay(mesh_obj, arm_obj, face_meta: dict, tex_dir: Path):
    """Create a 26x22 curved 3D `Mochi_FaceOverlay` submesh conformed +2.5mm proud of the front face,
    parented to `arm_obj` with 100% weight on `Head` and transparent `Mat_FaceOverlay` (alphaMode=BLEND).
    """
    nx, nz = 26, 22
    face_cx = face_meta.get("face_cx", 0.0)
    x_half = face_meta["x_half"]
    z_bot = face_meta["z_face_bot"]
    z_top = face_meta["z_face_top"]
    z_span = z_top - z_bot

    # Sample surface Y and front normal on nx x nz grid
    grid_x = np.zeros((nz, nx), dtype=np.float32)
    grid_z = np.zeros((nz, nx), dtype=np.float32)
    grid_y = np.full((nz, nx), np.nan, dtype=np.float32)
    grid_n = np.zeros((nz, nx, 3), dtype=np.float32)

    for j in range(nz):
        vf = j / float(nz - 1)
        z = z_bot + vf * z_span
        chin_taper = 0.72 + 0.28 * smoothstep(0.0, 0.28, vf)
        for i in range(nx):
            uf = i / float(nx - 1)
            x = face_cx + (-x_half + uf * (2.0 * x_half)) * chin_taper
            grid_x[j, i] = x
            grid_z[j, i] = z

            hit, loc, norm, _ = mesh_obj.ray_cast(Vector((x, -0.60, z)), Vector((0.0, 1.0, 0.0)))
            if hit and loc.y < 0.02 and norm.y < -0.15:
                grid_y[j, i] = float(loc.y)
                grid_n[j, i] = (float(norm.x), float(norm.y), float(norm.z))

    # Fill any missed border samples from nearest valid neighbor in grid
    valid = ~np.isnan(grid_y)
    if not valid.any():
        grid_y[:] = -0.12
        grid_n[:, :] = (0.0, -1.0, 0.0)
    else:
        vy_idx, vx_idx = np.where(valid)
        for j in range(nz):
            for i in range(nx):
                if not valid[j, i]:
                    d2 = (vy_idx - j) ** 2 + (vx_idx - i) ** 2
                    k = int(np.argmin(d2))
                    grid_y[j, i] = grid_y[vy_idx[k], vx_idx[k]]
                    grid_n[j, i] = grid_n[vy_idx[k], vx_idx[k]]

    # Take a local front-most envelope (3x3 soft minimum in Y, since -Y is forward) + smooth pass
    # so bangs/lashes relief never pokes through the overlay shell, then offset +2.5mm along front normal!
    pad_y = np.pad(grid_y, 1, mode="edge")
    min_env_y = np.minimum.reduce([
        pad_y[1:-1, 1:-1],
        pad_y[:-2, 1:-1], pad_y[2:, 1:-1],
        pad_y[1:-1, :-2], pad_y[1:-1, 2:],
    ])
    smooth_y = 0.55 * min_env_y + 0.45 * (
        pad_y[:-2, 1:-1] + pad_y[2:, 1:-1] + pad_y[1:-1, :-2] + pad_y[1:-1, 2:]
    ) * 0.25
    # Ensure strictly in front of actual surface by at least 2.5mm
    final_y = np.minimum(smooth_y, grid_y)

    bm = bmesh.new()
    bm_verts = []
    for j in range(nz):
        row_vs = []
        for i in range(nx):
            n_vec = Vector((float(grid_n[j, i, 0]), float(grid_n[j, i, 1]), float(grid_n[j, i, 2])))
            # Clamp normal predominantly forward (-Y) so grazing edges don't flare sideways
            n_front = Vector((n_vec.x * 0.35, min(-0.75, n_vec.y), n_vec.z * 0.25)).normalized()
            pos = Vector((float(grid_x[j, i]), float(final_y[j, i]), float(grid_z[j, i]))) + n_front * 0.0026
            v = bm.verts.new(pos)
            row_vs.append(v)
        bm_verts.append(row_vs)

    bm.verts.ensure_lookup_table()
    uv_layer = bm.loops.layers.uv.new("UVMap")

    for j in range(nz - 1):
        for i in range(nx - 1):
            # Counter-clockwise when viewed from -Y front (+X right of viewer, +Z up):
            # (i, j) -> (i+1, j) -> (i+1, j+1) -> (i, j+1) gives normal = (+X) x (+Z) = (0, -1, 0) (-Y FRONT!)
            v00 = bm_verts[j][i]
            v10 = bm_verts[j][i + 1]
            v11 = bm_verts[j + 1][i + 1]
            v01 = bm_verts[j + 1][i]
            f = bm.faces.new((v00, v10, v11, v01))
            f.smooth = True
            for loop in f.loops:
                co = loop.vert.co
                u = max(0.0, min(1.0, ((co.x - face_cx) + x_half) / (2.0 * x_half)))
                v = max(0.0, min(1.0, (co.z - z_bot) / max(z_span, 1e-5)))
                loop[uv_layer].uv = (u, v)

    bm.normal_update()
    overlay_mesh = bpy.data.meshes.new("Mochi_FaceOverlay_Mesh")
    bm.to_mesh(overlay_mesh)
    bm.free()

    face_obj = bpy.data.objects.new("Mochi_FaceOverlay", overlay_mesh)
    bpy.context.collection.objects.link(face_obj)

    # Create transparent 64x64 RGBA PNG for Mat_FaceOverlay so default state is 100% invisible (alpha=0)
    empty_png = tex_dir / "face_overlay_empty_rgba.png"
    if not empty_png.exists():
        tmp_im = bpy.data.images.new("face_overlay_empty", width=64, height=64, alpha=True)
        tmp_im.pixels[:] = [1.0, 1.0, 1.0, 0.0] * (64 * 64)
        tmp_im.filepath_raw = str(empty_png)
        tmp_im.file_format = "PNG"
        tmp_im.save()

    mat_ov = bpy.data.materials.new(name="Mat_FaceOverlay")
    mat_ov.use_nodes = True
    mat_ov.use_backface_culling = True
    if hasattr(mat_ov, "blend_method"):
        mat_ov.blend_method = "BLEND"
    if hasattr(mat_ov, "surface_render_method"):
        mat_ov.surface_render_method = "BLENDED"

    nt = mat_ov.node_tree
    nt.nodes.clear()
    n_tex = nt.nodes.new("ShaderNodeTexImage")
    n_tex.image = bpy.data.images.load(str(empty_png))
    n_bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    n_bsdf.inputs["Roughness"].default_value = 0.85
    n_bsdf.inputs["Metallic"].default_value = 0.0
    if "Specular IOR Level" in n_bsdf.inputs:
        n_bsdf.inputs["Specular IOR Level"].default_value = 0.10
    n_out = nt.nodes.new("ShaderNodeOutputMaterial")
    nt.links.new(n_tex.outputs["Color"], n_bsdf.inputs["Base Color"])
    nt.links.new(n_tex.outputs["Alpha"], n_bsdf.inputs["Alpha"])
    nt.links.new(n_bsdf.outputs["BSDF"], n_out.inputs["Surface"])
    overlay_mesh.materials.append(mat_ov)

    # Parent to Armature and weight 100.0% to Head bone
    face_obj.parent = arm_obj
    arm_mod = face_obj.modifiers.new(name="Armature", type="ARMATURE")
    arm_mod.object = arm_obj
    for bname in ("Head",):
        vg = face_obj.vertex_groups.new(name=bname)
        vg.add(list(range(len(overlay_mesh.vertices))), 1.0, "REPLACE")

    return face_obj


def add_mochi_morph_targets(mesh_obj, face_obj, face_meta: dict, lm: dict):
    """Add `Basis` + `cheek_puff`, `mouth_open`, `ear_droop` Shape Keys to BOTH body & face overlay."""
    neck_z = lm["neck_z"]
    mouth_z = face_meta["mouth_3d"].z
    head_vs = [v.co for v in mesh_obj.data.vertices if v.co.z > neck_z]
    y_head_center = (
        0.5 * (min(v.y for v in head_vs) + max(v.y for v in head_vs))
        if head_vs
        else 0.02
    )

    def apply_keys_to_object(target_obj, is_overlay: bool = False):
        if target_obj.data.shape_keys:
            target_obj.shape_key_clear()
        sk_basis = target_obj.shape_key_add(name="Basis", from_mix=False)
        sk_basis.interpolation = "KEY_LINEAR"

        sk_puff = target_obj.shape_key_add(name="cheek_puff", from_mix=False)
        sk_open = target_obj.shape_key_add(name="mouth_open", from_mix=False)
        sk_droop = target_obj.shape_key_add(name="ear_droop", from_mix=False)

        for idx, v in enumerate(target_obj.data.vertices):
            co = v.co
            ax = abs(co.x)
            sx = 1.0 if co.x >= 0.0 else -1.0
            front_w = smoothstep(y_head_center + 0.02, y_head_center - 0.045, co.y)

            # 1) cheek_puff: chubby lower cheeks puffing outward +23mm along (sign(x)*0.85, -0.45, -0.10)
            if 0.020 < ax < 0.142 and (mouth_z - 0.046) < co.z < (mouth_z + 0.062) and front_w > 0.0:
                wx = cos_bell(ax, 0.020, 0.142)
                wz = cos_bell(co.z, mouth_z - 0.046, mouth_z + 0.062)
                wp = wx * wz * front_w
                delta_puff = Vector((sx * 0.85, -0.45, -0.10)) * (0.0235 * wp)
                sk_puff.data[idx].co = co + delta_puff

            # 2) mouth_open: entire lower chin/jaw below mouth drops smoothly (z down to neck_z-0.015 so zero chin crease!)
            z_jaw_lo = neck_z - 0.015
            z_jaw_hi = mouth_z + 0.008
            if ax < 0.068 and z_jaw_lo < co.z < z_jaw_hi and front_w > 0.0:
                wx_m = cos_bell(ax, -0.068, 0.068)
                # Peak drop across chin tip, tapering smoothly to 0 at neck & mouth midline
                wz_m = smoothstep(z_jaw_lo, z_jaw_lo + 0.030, co.z) * (1.0 - smoothstep(mouth_z - 0.015, z_jaw_hi, co.z))
                wm = wx_m * wz_m * front_w
                sk_open.data[idx].co = co + Vector((0.0, 0.0030 * wm, -0.0095 * wm))

            # 3) ear_droop: droop upper hood ears downward & slightly outward (dz=-0.026m, dx=sign(x)*0.014m)
            if not is_overlay and co.z > (neck_z + 0.235) and ax > 0.075:
                # Focus strictly on upper bear/bunny ears (attenuate wide lower hair buns below z=0.84)
                bun_guard = 1.0 - smoothstep(0.195, 0.245, ax) * (1.0 - smoothstep(0.81, 0.87, co.z))
                we = smoothstep(neck_z + 0.235, 0.93, co.z) * smoothstep(0.075, 0.135, ax) * max(0.0, bun_guard)
                if we > 0.001:
                    sk_droop.data[idx].co = co + Vector((sx * 0.014 * we, 0.0, -0.026 * we))

        for sk in (sk_puff, sk_open, sk_droop):
            sk.value = 0.0

    apply_keys_to_object(mesh_obj, is_overlay=False)
    apply_keys_to_object(face_obj, is_overlay=True)


def _create_headset_materials() -> list:
    def get_or_make(name: str, base_rgb: tuple[float, float, float], rough: float, emit_strength: float = 0.0):
        mat = bpy.data.materials.new(name=name)
        mat.use_nodes = True
        nt = mat.node_tree
        bsdf = nt.nodes.get("Principled BSDF")
        bsdf.inputs["Base Color"].default_value = (*base_rgb, 1.0)
        bsdf.inputs["Roughness"].default_value = rough
        bsdf.inputs["Metallic"].default_value = 0.05 if emit_strength == 0.0 else 0.0
        if "Specular IOR Level" in bsdf.inputs:
            bsdf.inputs["Specular IOR Level"].default_value = 0.22
        if emit_strength > 0.0:
            if "Emission Color" in bsdf.inputs:
                bsdf.inputs["Emission Color"].default_value = (*base_rgb, 1.0)
                bsdf.inputs["Emission Strength"].default_value = emit_strength
        return mat

    mat_cream = get_or_make("Mat_Headset_Cream", (0.985, 0.952, 0.902), rough=0.58)
    mat_pink = get_or_make("Mat_Headset_Pink", (0.965, 0.675, 0.755), rough=0.68)
    mat_pink_glow = get_or_make("Mat_Headset_PinkGlow", (1.0, 0.48, 0.72), rough=0.35, emit_strength=1.45)
    mat_cyan_glow = get_or_make("Mat_Headset_CyanGlow", (0.35, 0.93, 1.0), rough=0.30, emit_strength=1.65)
    return [mat_cream, mat_pink, mat_pink_glow, mat_cyan_glow]


def _add_swept_tube(
    bm: bmesh.types.BMesh,
    path_pts: list[Vector],
    radii_xy: list[tuple[float, float]],
    mat_index: int,
    n_ring: int = 12,
    cap_ends: bool = True,
):
    rings = []
    n_pts = len(path_pts)
    for i, p in enumerate(path_pts):
        if i == 0:
            tang = (path_pts[1] - path_pts[0]).normalized()
        elif i == n_pts - 1:
            tang = (path_pts[-1] - path_pts[-2]).normalized()
        else:
            tang = (path_pts[i + 1] - path_pts[i - 1]).normalized()

        # Stable reference normal pointing predominantly toward -Y (front)
        ref = Vector((0.0, -1.0, 0.0))
        if abs(tang.dot(ref)) > 0.92:
            ref = Vector((0.0, 0.0, 1.0))
        binorm = tang.cross(ref).normalized()
        norm = binorm.cross(tang).normalized()

        rx, ry = radii_xy[i]
        ring_vs = []
        for k in range(n_ring):
            ang = (k / float(n_ring)) * 2.0 * math.pi
            offset = binorm * (math.cos(ang) * rx) + norm * (math.sin(ang) * ry)
            ring_vs.append(bm.verts.new(p + offset))
        rings.append(ring_vs)

    for i in range(n_pts - 1):
        r0, r1 = rings[i], rings[i + 1]
        for k in range(n_ring):
            kn = (k + 1) % n_ring
            f = bm.faces.new((r0[k], r0[kn], r1[kn], r1[k]))
            f.material_index = mat_index
            f.smooth = True

    if cap_ends and n_pts >= 2:
        f_start = bm.faces.new(list(reversed(rings[0])))
        f_start.material_index = mat_index
        f_start.smooth = True
        f_end = bm.faces.new(rings[-1])
        f_end.material_index = mat_index
        f_end.smooth = True


def _add_earcup_assembly(bm: bmesh.types.BMesh, sign: float, cup_base: Vector):
    """Build plush pink ear cushion + rounded cream outer cup + glowing cyan LED ring + pink center dome."""
    n_seg = 24
    # Axis points outward along (+sign, 0, 0), slightly tilted to hug lower hood cheek curvature
    out_dir = Vector((sign, -0.04, -0.05)).normalized()
    up_dir = Vector((0.0, 0.0, 1.0))
    fwd_dir = up_dir.cross(out_dir).normalized()
    up_ortho = out_dir.cross(fwd_dir).normalized()

    # Profile stations: (axial_offset, radius_fwd, radius_up, mat_idx)
    # 0=Cream, 1=Pink cushion, 2=PinkGlow, 3=CyanGlow
    stations = [
        (-0.004, 0.046, 0.054, 1),  # Inner rim hugging hood
        (0.008, 0.053, 0.062, 1),   # Plush berry-pink cushion bulge
        (0.017, 0.050, 0.059, 0),   # Pastel cream outer cup base
        (0.030, 0.045, 0.053, 0),   # Cream outer cup wall
        (0.035, 0.038, 0.045, 3),   # Glowing Cyan RGB LED ring!
        (0.038, 0.031, 0.037, 0),   # Cream inner bezel
        (0.041, 0.017, 0.020, 2),   # Glowing Pink center accent!
    ]

    rings = []
    for ax_d, rf, ru, _ in stations:
        c = cup_base + out_dir * ax_d
        rvs = []
        for k in range(n_seg):
            ang = (k / float(n_seg)) * 2.0 * math.pi
            # Flip winding when sign < 0 so normals always point outward!
            ang_s = ang if sign > 0 else -ang
            pt = c + fwd_dir * (math.cos(ang_s) * rf) + up_ortho * (math.sin(ang_s) * ru)
            rvs.append(bm.verts.new(pt))
        rings.append(rvs)

    for i in range(len(stations) - 1):
        r0, r1 = rings[i], rings[i + 1]
        mat_idx = stations[i][3]
        for k in range(n_seg):
            kn = (k + 1) % n_seg
            f = bm.faces.new((r0[k], r0[kn], r1[kn], r1[k]))
            f.material_index = mat_idx
            f.smooth = True

    # Cap inner cushion back and outer glowing pink center dome
    f_in = bm.faces.new(list(reversed(rings[0])))
    f_in.material_index = 1
    f_in.smooth = True

    tip_v = bm.verts.new(cup_base + out_dir * 0.043)
    last_r = rings[-1]
    for k in range(n_seg):
        kn = (k + 1) % n_seg
        f = bm.faces.new((last_r[k], last_r[kn], tip_v))
        f.material_index = 2
        f.smooth = True


def _add_cat_ear(bm: bmesh.types.BMesh, base_center: Vector, up_out: Vector, tang_side: Vector, fwd: Vector):
    """Build a cute stylized 3D triangular gaming-headset cat ear with cream shell & glowing pink inner recess."""
    w_half = 0.038
    h_ear = 0.070
    thick = 0.018

    p_bl_f = base_center - tang_side * w_half + fwd * (thick * 0.5)
    p_br_f = base_center + tang_side * w_half + fwd * (thick * 0.5)
    p_tip_f = base_center + up_out * h_ear + fwd * (thick * 0.22)

    p_bl_b = base_center - tang_side * (w_half * 0.92) - fwd * (thick * 0.6)
    p_br_b = base_center + tang_side * (w_half * 0.92) - fwd * (thick * 0.6)
    p_tip_b = base_center + up_out * (h_ear * 0.96) - fwd * (thick * 0.30)

    # Recessed glowing pink inner triangle on front face (-Y)
    p_il = base_center - tang_side * (w_half * 0.52) + up_out * 0.008 + fwd * (thick * 0.56)
    p_ir = base_center + tang_side * (w_half * 0.52) + up_out * 0.008 + fwd * (thick * 0.56)
    p_it = base_center + up_out * (h_ear * 0.72) + fwd * (thick * 0.36)

    v_bl_f, v_br_f, v_tip_f = bm.verts.new(p_bl_f), bm.verts.new(p_br_f), bm.verts.new(p_tip_f)
    v_bl_b, v_br_b, v_tip_b = bm.verts.new(p_bl_b), bm.verts.new(p_br_b), bm.verts.new(p_tip_b)
    v_il, v_ir, v_it = bm.verts.new(p_il), bm.verts.new(p_ir), bm.verts.new(p_it)

    # Ensure consistent outward normals via bmesh recalc_face_normals at the end
    cream_faces = [
        (v_bl_b, v_br_b, v_tip_b),          # Back cream face
        (v_bl_f, v_bl_b, v_tip_b, v_tip_f), # Left outer bevel
        (v_br_b, v_br_f, v_tip_f, v_tip_b), # Right outer bevel
        (v_bl_b, v_bl_f, v_br_f, v_br_b),   # Bottom base
        # Front cream frame around glowing inner triangle
        (v_bl_f, v_br_f, v_ir, v_il),
        (v_br_f, v_tip_f, v_it, v_ir),
        (v_tip_f, v_bl_f, v_il, v_it),
    ]
    for vs in cream_faces:
        f = bm.faces.new(vs)
        f.material_index = 0
        f.smooth = True

    f_glow = bm.faces.new((v_il, v_ir, v_it))
    f_glow.material_index = 2  # Mat_Headset_PinkGlow
    f_glow.smooth = False


def build_cat_ear_headset_prop(mesh_obj, arm_obj, variant: str, face_meta: dict, lm: dict):
    """Build custom-fitted 3D Pastel Cat-Ear Gaming Headset (`Headset_Prop`) weighted 100% to `Head`."""
    neck_z = lm["neck_z"]
    mouth_z = face_meta["mouth_3d"].z
    # Earcup vertical center sits cleanly on smooth side of hood right below the twin side buns!
    z_cup = neck_z + 0.135
    y_cup = -0.032
    y_crown = -0.068  # Forward-tilted crown plane clears twin buns & bear ears cleanly!
    center_head = Vector((0.0, y_cup, z_cup))

    # Raycast radially inward from 37 angles (-92 deg right earcup .. 0 deg top crown .. +92 deg left earcup)
    n_arch = 37
    raw_radii = []
    dirs = []
    origins_c = []
    for i in range(n_arch):
        theta = math.radians(-92.0 + (184.0 * i / float(n_arch - 1)))  # -92 .. +92 deg
        # Smoothly tilt plane slightly forward at crown (cos theta = 1 at crown, 0 at earcups)
        y_plane = y_cup + (y_crown - y_cup) * (max(0.0, math.cos(theta)) ** 1.4)
        c_pt = Vector((0.0, y_plane, z_cup))
        d_out = Vector((math.sin(theta), (y_plane - y_cup) * 0.22, math.cos(theta))).normalized()
        origins_c.append(c_pt)
        dirs.append(d_out)

        # Multi-slice raycast across y_plane ± 16mm so headband clears thick front hood rims & bunny ears!
        best_r = 0.225
        hit_any = False
        for dy_probe in (-0.016, 0.0, 0.016):
            p_c = c_pt + Vector((0.0, dy_probe, 0.0))
            far_pt = p_c + d_out * 0.48
            hit, loc, _, _ = mesh_obj.ray_cast(far_pt, -d_out)
            if hit:
                hit_any = True
                best_r = max(best_r, (loc - p_c).length)
        raw_radii.append(max(0.19, min(0.34, best_r)) if hit_any else 0.238)

    # Smooth radial arch envelope (5-tap max-smoothed envelope + 8.5mm proud clearance above hood surface!)
    r_arr = np.array(raw_radii, dtype=np.float32)
    r_pad = np.pad(r_arr, 2, mode="edge")
    r_max_env = np.maximum.reduce([r_pad[2:-2], r_pad[1:-3], r_pad[3:-1], r_pad[:-4], r_pad[4:]])
    r_smooth = (
        0.15 * r_pad[:-4] + 0.22 * r_pad[1:-3] + 0.26 * r_max_env + 0.22 * r_pad[3:-1] + 0.15 * r_pad[4:]
    ) + 0.0085

    arch_outer_pts = [origins_c[i] + dirs[i] * float(r_smooth[i]) for i in range(n_arch)]
    arch_inner_pts = [origins_c[i] + dirs[i] * float(r_smooth[i] - 0.0042) for i in range(n_arch)]

    bm = bmesh.new()

    # 1. Outer cream headband arch & inner pink cushion pad
    outer_radii = [(0.015, 0.0055) for _ in range(n_arch)]
    inner_radii = [(0.0115, 0.0035) for _ in range(n_arch)]
    _add_swept_tube(bm, arch_outer_pts, outer_radii, mat_index=0, n_ring=12, cap_ends=True)
    _add_swept_tube(bm, arch_inner_pts[3:-3], inner_radii[3:-3], mat_index=1, n_ring=10, cap_ends=True)

    # 2. Plush Left (+X) & Right (-X) Earcup Assemblies hugging the hood sides
    cup_r_pos = origins_c[0] + dirs[0] * (float(r_arr[0]) + 0.002)
    cup_l_pos = origins_c[-1] + dirs[-1] * (float(r_arr[-1]) + 0.002)
    _add_earcup_assembly(bm, sign=-1.0, cup_base=cup_r_pos)
    _add_earcup_assembly(bm, sign=+1.0, cup_base=cup_l_pos)

    # 3. Two cute glowing Cat Ears perched symmetrically on the headband arch (~ ±26 deg)
    fwd_ear = Vector((0.0, -1.0, 0.08)).normalized()
    for idx_ear in (int(n_arch * 0.34), int(n_arch * 0.66)):
        base_e = arch_outer_pts[idx_ear] + dirs[idx_ear] * 0.003
        up_out = dirs[idx_ear].normalized()
        tang = (arch_outer_pts[idx_ear + 1] - arch_outer_pts[idx_ear - 1]).normalized()
        _add_cat_ear(bm, base_e, up_out, tang, fwd_ear)

    # 4. Slender curved pastel Boom Microphone curving from Left Earcup (+X) toward left cheek!
    p0 = cup_l_pos + Vector((0.012, -0.018, -0.022))
    p1 = Vector((cup_l_pos.x - 0.015, -0.105, mouth_z + 0.012))
    p2 = Vector((0.145, -0.158, mouth_z - 0.004))
    p3 = Vector((0.082, -0.162, mouth_z - 0.004))

    boom_pts = []
    boom_radii = []
    n_boom = 14
    for i in range(n_boom):
        t = i / float(n_boom - 1)
        mt = 1.0 - t
        pt = (mt ** 3) * p0 + 3.0 * (mt ** 2) * t * p1 + 3.0 * mt * (t ** 2) * p2 + (t ** 3) * p3
        boom_pts.append(pt)
        boom_radii.append((0.0038, 0.0038))
    _add_swept_tube(bm, boom_pts, boom_radii, mat_index=0, n_ring=10, cap_ends=True)

    # Cute glowing berry-pink pill mic tip at p3
    mic_tip_pts = [
        p3 + Vector((0.012, 0.002, 0.0)),
        p3 + Vector((0.004, 0.0, 0.0)),
        p3 + Vector((-0.006, -0.001, 0.0)),
        p3 + Vector((-0.012, -0.001, 0.0)),
    ]
    mic_tip_radii = [(0.0045, 0.0045), (0.0078, 0.0072), (0.0078, 0.0072), (0.0042, 0.0042)]
    _add_swept_tube(bm, mic_tip_pts, mic_tip_radii, mat_index=2, n_ring=12, cap_ends=True)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.normal_update()

    hs_mesh = bpy.data.meshes.new(f"Headset_Prop_Mesh_{variant}")
    bm.to_mesh(hs_mesh)
    bm.free()

    for mat in _create_headset_materials():
        hs_mesh.materials.append(mat)

    hs_obj = bpy.data.objects.new("Headset_Prop", hs_mesh)
    bpy.context.collection.objects.link(hs_obj)

    # Parent to Armature and bind 100.0% to Head bone
    hs_obj.parent = arm_obj
    arm_mod = hs_obj.modifiers.new(name="Armature", type="ARMATURE")
    arm_mod.object = arm_obj
    vg_head = hs_obj.vertex_groups.new(name="Head")
    vg_head.add(list(range(len(hs_mesh.vertices))), 1.0, "REPLACE")

    print(
        f"  [Headset_Prop {variant}] Built cat-ear gaming headset: verts={len(hs_mesh.vertices)}, "
        f"faces={len(hs_mesh.polygons)}, cup_x=±{cup_l_pos.x:.3f}m, crown_z={arch_outer_pts[n_arch // 2].z:.3f}m",
        flush=True,
    )
    return hs_obj
