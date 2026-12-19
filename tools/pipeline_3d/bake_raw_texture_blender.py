"""Headless Blender 4.2 script: decimate raw Hunyuan3D shape mesh to ~18,500 faces,
Smart-UV unwrap, bake 1024x1024 normal-aware front + ultra-clean 3D anatomical back/bun albedo texture,
and export raw_<variant>.glb.
"""
import json
import math
import sys
from pathlib import Path
import bpy
import numpy as np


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


def smoothstep(e0: float, e1: float, x: float) -> float:
    t = max(0.0, min(1.0, (x - e0) / max(e1 - e0, 1e-6)))
    return t * t * (3.0 - 2.0 * t)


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


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def main():
    argv = sys.argv
    if "--" not in argv:
        raise RuntimeError("Pass JSON config path after '--'")
    cfg_path = Path(argv[argv.index("--") + 1])
    cfg = json.loads(cfg_path.read_text(encoding="utf-8"))

    variant = cfg["variant"]
    shape_glb = cfg["shape_glb"]
    front_png = cfg["front_png"]
    bbox_2d = cfg["bbox_2d"]  # [x_min, y_min, x_max, y_max] in 1024x1024 image pixels
    out_glb = cfg["out_glb"]
    baked_png = cfg["baked_png"]
    target_faces = int(cfg.get("target_faces", 18500))
    pal_srgb = PALETTES[variant]
    # Note: Blender FLOAT_COLOR vertex attributes store linear RGB; convert exact hex sRGB to linear!
    pal = {
        k: (srgb_tuple_to_linear(v) if isinstance(v, tuple) else v)
        for k, v in pal_srgb.items()
    }

    clear_scene()
    bpy.ops.import_scene.gltf(filepath=shape_glb)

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
    obj.name = f"MochiRaw_{variant}"

    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.remove_doubles(threshold=1e-5)
    bpy.ops.object.mode_set(mode="OBJECT")

    cur_faces = len(obj.data.polygons)
    print(f"[{variant}] Imported faces={cur_faces}, target={target_faces}", flush=True)
    if cur_faces > target_faces * 1.1:
        dec = obj.modifiers.new(name="Decimate", type="DECIMATE")
        dec.decimate_type = "COLLAPSE"
        dec.ratio = float(target_faces) / float(cur_faces)
        bpy.ops.object.modifier_apply(modifier=dec.name)
        print(f"[{variant}] Decimated faces={len(obj.data.polygons)}", flush=True)

    for poly in obj.data.polygons:
        poly.use_smooth = True

    mesh = obj.data

    # Ensure front faces -Y in Blender (glTF +Z)
    verts = [v.co.copy() for v in mesh.vertices]
    xs = [v.x for v in verts]
    ys = [v.y for v in verts]
    zs = [v.z for v in verts]
    xmin, xmax = min(xs), max(xs)
    ymin, ymax = min(ys), max(ys)
    zmin, zmax = min(zs), max(zs)
    h_span = max(zmax - zmin, 1e-5)

    foot_ys = [v.y for v in verts if v.z < zmin + 0.08 * h_span]
    y_mid_body = 0.5 * (ymin + ymax)
    if foot_ys and (sum(foot_ys) / len(foot_ys)) > y_mid_body:
        print(f"[{variant}] Rotating 180 deg around Z so front faces -Y", flush=True)
        obj.rotation_euler[2] = math.pi
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=False)
        verts = [v.co.copy() for v in mesh.vertices]
        xs = [v.x for v in verts]
        ys = [v.y for v in verts]
        zs = [v.z for v in verts]
        xmin, xmax = min(xs), max(xs)
        ymin, ymax = min(ys), max(ys)
        zmin, zmax = min(zs), max(zs)
        h_span = max(zmax - zmin, 1e-5)

    x_mid = 0.5 * (xmin + xmax)
    dx = max(xmax - xmin, 1e-6)
    dz = max(zmax - zmin, 1e-6)

    # Measure 3D anatomical landmarks in normalized height zn in [0, 1]
    # 1) Neck zn: narrowest X-span in zn in [0.46, 0.58]
    neck_zn = 0.54
    best_neck_w = 1e9
    for i in range(24):
        zn0 = 0.46 + i * 0.005
        s_xs = [abs(v.x - x_mid) for v in verts if zn0 <= ((v.z - zmin) / dz) < zn0 + 0.012]
        if len(s_xs) >= 10:
            w_val = max(s_xs)
            if w_val < best_neck_w:
                best_neck_w = w_val
                neck_zn = zn0 + 0.006

    # 2) Hood cheek half-width R_hood in zn in [0.62, 0.68] (strictly below the twin side buns!)
    cheek_xs = [abs(v.x - x_mid) for v in verts if 0.62 <= ((v.z - zmin) / dz) <= 0.68]
    r_hood = max(cheek_xs) if cheek_xs else (0.39 * dx)

    # Measure 3D Twin Side Bun outer centers (+X and -X) in zn in [0.73, 0.91]
    bun_R_vs = [v for v in verts if 0.73 <= ((v.z - zmin) / dz) <= 0.91 and (v.x - x_mid) < -0.38 * dx]
    bun_L_vs = [v for v in verts if 0.73 <= ((v.z - zmin) / dz) <= 0.91 and (v.x - x_mid) > 0.38 * dx]
    y_bun_avg = (
        sum(v.y for v in (bun_L_vs + bun_R_vs)) / len(bun_L_vs + bun_R_vs)
        if (bun_L_vs + bun_R_vs)
        else 0.5 * (ymin + ymax)
    )
    z_bun_avg = (
        sum(v.z for v in (bun_L_vs + bun_R_vs)) / len(bun_L_vs + bun_R_vs)
        if (bun_L_vs + bun_R_vs)
        else (zmin + 0.82 * dz)
    )

    # 3) Crotch / leg-gap top zn
    crotch_zn = 0.285
    for i in range(36):
        zn0 = 0.14 + i * 0.006
        c_vs = [v for v in verts if zn0 <= ((v.z - zmin) / dz) < zn0 + 0.010 and abs(v.x - x_mid) < 0.025 * dx]
        if len(c_vs) > 3:
            crotch_zn = zn0
            break

    print(
        f"[{variant}] 3D Bake Landmarks: neck_zn={neck_zn:.3f}, r_hood={r_hood:.3f}, crotch_zn={crotch_zn:.3f}",
        flush=True,
    )

    # 1. Create active export UV map via Smart UV Project
    while len(mesh.uv_layers) > 0:
        mesh.uv_layers.remove(mesh.uv_layers[0])
    uv_main = mesh.uv_layers.new(name="UVMap")
    mesh.uv_layers.active = uv_main

    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=1.1519, island_margin=0.004, correct_aspect=True, scale_to_bounds=False)
    bpy.ops.object.mode_set(mode="OBJECT")

    # 2. Create temporary UVProj layer mapping 3D (X, Z) -> 2D front image (U, V)
    uv_proj = mesh.uv_layers.new(name="UVProj")
    u0 = bbox_2d[0] / 1024.0
    u1 = bbox_2d[2] / 1024.0
    v_top = 1.0 - (bbox_2d[1] / 1024.0)
    v_bot = 1.0 - (bbox_2d[3] / 1024.0)

    for loop in mesh.loops:
        co = mesh.vertices[loop.vertex_index].co
        tx = (co.x - xmin) / dx
        tz = (co.z - zmin) / dz
        u = u0 + tx * (u1 - u0)
        v = v_bot + tz * (v_top - v_bot)
        uv_proj.data[loop.index].uv = (u, v)

    # 3. Compute FrontMask & ultra-clean 3D BackColor attributes per vertex!
    y_center = 0.5 * (ymin + ymax)
    y_half = max(0.5 * (ymax - ymin), 1e-5)

    for cname in ("FrontMask", "BackColor"):
        if cname in mesh.color_attributes:
            mesh.color_attributes.remove(mesh.color_attributes[cname])
    col_mask = mesh.color_attributes.new(name="FrontMask", type="FLOAT_COLOR", domain="POINT")
    col_back = mesh.color_attributes.new(name="BackColor", type="FLOAT_COLOR", domain="POINT")

    hood_c = pal["hood"]
    bun_c = pal["bun"]
    bot_c = pal["bottom"]
    skin_c = pal["skin"]
    boot_c = pal["boot"]
    boot_top_zn = pal["boot_top_zn"]

    for i, v in enumerate(mesh.vertices):
        zn = (v.co.z - zmin) / dz
        ax = abs(v.co.x - x_mid)
        n_front = -float(v.normal.y)
        depth_front = -float(v.co.y - y_center) / y_half  # +1 at frontmost, -1 at backmost

        # Determine 3D Twin Side Hair Bun weight in head zone:
        # Restrict strictly to the sculpted lateral twin bun protrusions (zero spill onto hood cheeks!)
        w_bun = 0.0
        if zn >= neck_zn - 0.01:
            r_hood_inner = 0.90 * r_hood
            t_dome = max(0.0, (zn - 0.68) / 0.285)
            hood_limit_x = r_hood_inner * math.sqrt(max(0.06, 1.0 - min(t_dome * t_dome, 0.94)))

            # Distance to 3D lateral hair bun center (centered at outer bun sphere ±0.445*dx, zn=0.825)
            bun_cx = x_mid + (0.445 * dx if (v.co.x >= x_mid) else -0.445 * dx)
            bun_cz = zmin + 0.825 * dz
            d_bun = math.sqrt(
                ((v.co.x - bun_cx) / (0.120 * dx)) ** 2
                + ((v.co.y - y_bun_avg) / (0.145 * dx)) ** 2
                + ((v.co.z - bun_cz) / (0.105 * dz)) ** 2
            )
            w_bun_sphere = (1.0 - smoothstep(0.86, 1.06, d_bun)) * smoothstep(0.335 * dx, 0.365 * dx, ax)

            if 0.70 <= zn <= 0.935 and ax > 0.335 * dx:
                ear_front_suppress = (
                    smoothstep(0.18, 0.34, depth_front) * smoothstep(0.28, 0.50, n_front)
                    if variant == "berry" and zn > 0.80
                    else 0.0
                )
                w_bun_dome = smoothstep(hood_limit_x - 0.012 * dx, hood_limit_x + 0.012 * dx, ax)
                w_bun = max(w_bun_dome, w_bun_sphere) * (1.0 - ear_front_suppress)

        # Compute clean 3D Back/Side studio color (zero blotches, zero front-projection artifacts!)
        if zn >= neck_zn:
            base_c = lerp_rgb(hood_c, bun_c, w_bun)
        else:
            # Body below neck: check hands -> sweater -> skirt/shorts -> legs -> boots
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
            # Only apply boot color on legs (not hands!)
            lower_c = lerp_rgb(torso_leg_c, boot_c, w_boot * (1.0 - w_hand))
            base_c = lerp_rgb(lower_c, skin_c, w_hand)

        # Gentle 3% vertical warm studio gradient so back looks plush & volumetric, never muddy
        shade = 0.97 + 0.04 * zn
        col_back.data[i].color = (
            min(1.0, base_c[0] * shade),
            min(1.0, base_c[1] * shade),
            min(1.0, base_c[2] * shade),
            1.0,
        )

        # FrontMask: strictly front hemisphere (-Y in Blender / +Z in glTF).
        # - On twin side buns (w_bun > 0.15): restrict strictly so buns have zero dark 2D swirl blotches.
        # - On sleeves/armpits & inner legs: suppress downward/sideways normals so lifting arms or walking
        #   NEVER reveals dark 2D armpit/contour lines baked onto sleeve undersides!
        is_sleeve_or_side = (zn < neck_zn) and (ax > 0.15 * dx)
        if is_sleeve_or_side:
            up_ok = smoothstep(-0.32, -0.02, float(v.normal.z))
            w_n = smoothstep(0.48, 0.72, n_front) * up_ok
            w_d = smoothstep(-0.08, 0.10, depth_front)
        else:
            w_n = smoothstep(0.34, 0.62, n_front)
            w_d = smoothstep(-0.16, 0.04, depth_front)
        # Suppress 2D front hood/ear overlap projection onto the recessed 3D twin side hair buns!
        bun_suppress = 1.0 - smoothstep(0.20, 0.50, w_bun)
        w = w_n * w_d * bun_suppress
        col_mask.data[i].color = (w, w, w, 1.0)

    # Smooth BackColor & FrontMask slightly across 2 mesh-edge rings for silky transitions
    adj = [[] for _ in range(len(mesh.vertices))]
    for e in mesh.edges:
        u, w_idx = e.vertices[0], e.vertices[1]
        adj[u].append(w_idx)
        adj[w_idx].append(u)
    for _ in range(2):
        prev_bc = [tuple(col_back.data[i].color) for i in range(len(mesh.vertices))]
        prev_fm = [float(col_mask.data[i].color[0]) for i in range(len(mesh.vertices))]
        for i, nbrs in enumerate(adj):
            if not nbrs:
                continue
            inv = 0.35 / len(nbrs)
            r = 0.65 * prev_bc[i][0] + inv * sum(prev_bc[n][0] for n in nbrs)
            g = 0.65 * prev_bc[i][1] + inv * sum(prev_bc[n][1] for n in nbrs)
            b = 0.65 * prev_bc[i][2] + inv * sum(prev_bc[n][2] for n in nbrs)
            col_back.data[i].color = (r, g, b, 1.0)
            fm = 0.65 * prev_fm[i] + inv * sum(prev_fm[n] for n in nbrs)
            col_mask.data[i].color = (fm, fm, fm, 1.0)

    # 4. Build Cycles EMIT bake material mixing 3D BackColor and 2D crisp Front texture
    mat_bake = bpy.data.materials.new(name="BakeMat")
    mat_bake.use_nodes = True
    nt = mat_bake.node_tree
    nt.nodes.clear()

    n_uv_proj = nt.nodes.new("ShaderNodeUVMap")
    n_uv_proj.uv_map = "UVProj"

    img_front = bpy.data.images.load(front_png)
    n_tex_f = nt.nodes.new("ShaderNodeTexImage")
    n_tex_f.image = img_front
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

    bake_img = bpy.data.images.new(name=f"mochi_{variant}_albedo", width=1024, height=1024, alpha=False)
    n_target = nt.nodes.new("ShaderNodeTexImage")
    n_target.image = bake_img

    nt.links.new(n_uv_proj.outputs["UV"], n_tex_f.inputs["Vector"])
    nt.links.new(n_attr_mask.outputs["Fac"], n_mix.inputs["Factor"])
    nt.links.new(n_attr_back.outputs["Color"], n_mix.inputs[6])  # A = Clean 3D BackColor
    nt.links.new(n_tex_f.outputs["Color"], n_mix.inputs[7])      # B = Crisp 2D Front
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
    scene.render.threads_mode = "FIXED"
    scene.render.threads = 1
    scene.render.bake.use_clear = True
    scene.render.bake.margin = 6
    scene.render.bake.margin_type = "EXTEND"

    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj

    print(f"[{variant}] Baking 1024x1024 UV albedo texture (3D clean back + crisp front) ...", flush=True)
    bpy.ops.object.bake(type="EMIT")

    # Inpaint 100% of unbaked (0,0,0) UV crease/gutter texels via 56-pass 8-neighbor dilation
    # so articulating joints (armpits, hips, knees) NEVER expose black background texels!
    px = np.array(bake_img.pixels[:], dtype=np.float32).reshape((1024, 1024, 4))
    rgb_px = px[:, :, :3]
    known = rgb_px.max(axis=2) > 0.020
    offsets = [
        (-1, 0, 1.0), (1, 0, 1.0), (0, -1, 1.0), (0, 1, 1.0),
        (-1, -1, 0.7), (-1, 1, 0.7), (1, -1, 0.7), (1, 1, 0.7),
    ]
    for _ in range(56):
        if known.all():
            break
        p_rgb = np.pad(rgb_px, ((1, 1), (1, 1), (0, 0)), mode="edge")
        p_k = np.pad(known.astype(np.float32), 1, mode="constant", constant_values=0.0)
        acc_c = np.zeros_like(rgb_px)
        acc_w = np.zeros(known.shape, dtype=np.float32)
        for dy_o, dx_o, w_o in offsets:
            sy = slice(1 + dy_o, 1025 + dy_o)
            sx = slice(1 + dx_o, 1025 + dx_o)
            kw = p_k[sy, sx] * w_o
            acc_c += p_rgb[sy, sx] * kw[:, :, None]
            acc_w += kw
        fill = (~known) & (acc_w > 0.0)
        if not fill.any():
            break
        rgb_px[fill] = acc_c[fill] / acc_w[fill, None]
        known[fill] = True
    if (~known).any():
        # Fill remaining unused UV gutter with clean hood sRGB color
        rgb_px[~known] = np.array(pal_srgb["hood"], dtype=np.float32)
    px[:, :, :3] = np.clip(rgb_px, 0.0, 1.0)
    px[:, :, 3] = 1.0
    bake_img.pixels[:] = px.ravel().tolist()

    Path(baked_png).parent.mkdir(parents=True, exist_ok=True)
    bake_img.filepath_raw = baked_png
    bake_img.file_format = "PNG"
    bake_img.save()
    print(f"[{variant}] Saved baked texture: {baked_png}", flush=True)

    if "UVProj" in mesh.uv_layers:
        mesh.uv_layers.remove(mesh.uv_layers["UVProj"])
    for cname in ("FrontMask", "BackColor"):
        if cname in mesh.color_attributes:
            try:
                mesh.color_attributes.remove(mesh.color_attributes[cname])
            except RuntimeError:
                pass

    mat_final = bpy.data.materials.new(name=f"MochiMat_{variant}")
    mat_final.use_nodes = True
    fnt = mat_final.node_tree
    fnt.nodes.clear()

    fn_tex = fnt.nodes.new("ShaderNodeTexImage")
    fn_tex.image = bpy.data.images.load(baked_png)
    fn_bsdf = fnt.nodes.new("ShaderNodeBsdfPrincipled")
    fn_bsdf.inputs["Roughness"].default_value = 0.88
    fn_bsdf.inputs["Metallic"].default_value = 0.0
    if "Specular IOR Level" in fn_bsdf.inputs:
        fn_bsdf.inputs["Specular IOR Level"].default_value = 0.15
    fn_out = fnt.nodes.new("ShaderNodeOutputMaterial")

    fnt.links.new(fn_tex.outputs["Color"], fn_bsdf.inputs["Base Color"])
    fnt.links.new(fn_bsdf.outputs["BSDF"], fn_out.inputs["Surface"])

    mesh.materials.clear()
    mesh.materials.append(mat_final)

    Path(out_glb).parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=out_glb,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
    )
    print(f"[{variant}] Exported textured raw GLB: {out_glb}", flush=True)


if __name__ == "__main__":
    main()
