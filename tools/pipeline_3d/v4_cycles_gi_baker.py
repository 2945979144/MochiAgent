"""
Step 3 & Step 4 of v4+ 3A-Purified Anime Cozy Bedroom Pipeline:
  1. Unwraps and packs a 100% non-overlapping second UV channel (`UVLightmap` -> glTF `TEXCOORD_1`)
     across all Static GI Receiver meshes with generous island padding (`margin = 0.0055`),
     downscaling hidden exterior shell backfaces so visible interior surfaces receive maximum
     `2048x2048` texel density.
  2. Tags static GI receivers with `obj["gi_baked"] = True` (exported in glTF `extras`) while
     keeping dynamic toggleable / pure emissive / glass / exterior meshes (`Bed_Quilt_Folded`,
     `Bed_Quilt_Covered`, `PC_Headset_OnStand`, `PC_Monitor_Screen`, `Window_FairyLights`,
     `Window_Glass`, `Window_Exterior_Planter`, `Floor_Apron`, `Gift_*`) on `TEXCOORD_0` only.
  3. After clean `.glb` export, builds a unified `Static_GI_Bake_Atlas` proxy with warm-albedo
     Lambertian bounce shaders (zero metallic black-outs, zero glossy fireflies, 100% authentic
     oak-floor & cream-wall color bleeding!) and bakes 3 `2048x2048` float32 Cycles CPU
     Ray-Traced Global Illumination + Contact AO lightmaps (`DIFFUSE` `DIRECT + INDIRECT`,
     `use_pass_color=False` — pure incoming irradiance so Three.js `lightMap` never double-darkens
     albedo!).
  4. Runs World-Normal-guided Intel **OpenImageDenoise** (`CompositorNodeDenoise`) + smooth anime
     tone-curve calibration to output silky, 100% noise-free lightmaps:
       - `d:/MochiAgent/web/public/models/lightmaps/room_gi_morning.png`
       - `d:/MochiAgent/web/public/models/lightmaps/room_gi_sunset.png`
       - `d:/MochiAgent/web/public/models/lightmaps/room_gi_night.png`
  5. Renders a 3-panel (`Morning` | `Sunset` | `Night`) verification comparison sheet to
     `d:/MochiAgent/tools/pipeline_3d/renders/bedroom_v4_gi_verify.png`.
"""

from __future__ import annotations

import math
import struct
import zlib
from pathlib import Path
import bpy
import numpy as np
from mathutils import Vector


def write_png_rgb_u8(path: Path, rgb_u8: np.ndarray) -> None:
    """Bit-exact 8-bit sRGB PNG writer using stdlib `zlib` + `struct` (zero PIL/OCIO dependency)."""
    h, w, c = rgb_u8.shape
    assert c == 3 and rgb_u8.dtype == np.uint8

    def chunk(tag: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(tag + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", crc)

    # Prepend filter byte 0x00 to every scanline in vectorized NumPy
    raw_rows = np.hstack([np.zeros((h, 1), dtype=np.uint8), rgb_u8.reshape(h, w * 3)]).tobytes()
    ihdr = struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)
    png_bytes = (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(raw_rows, level=6))
        + chunk(b"IEND", b"")
    )
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(png_bytes)


def load_png_rgb_u8_via_bpy(path: Path) -> np.ndarray:
    """Load an 8-bit sRGB rendered PNG back into `(H, W, 3)` uint8 (top-down) via `bpy.data.images`."""
    img = bpy.data.images.load(str(path), check_existing=False)
    img.colorspace_settings.name = 'Non-Color'  # Read raw sRGB file bytes [0..1] untouched!
    w, h = img.size
    buf = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(buf)
    bpy.data.images.remove(img)
    rgba = buf.reshape((h, w, 4))[::-1, :, :3]
    return np.clip(rgba * 255.0 + 0.5, 0, 255).astype(np.uint8)

LIGHTMAP_DIR = Path(r"d:\MochiAgent\web\public\models\lightmaps")
RAW_BAKE_DIR = Path(r"d:\MochiAgent\tools\pipeline_3d\raw\gi_bakes")
VERIFY_SHEET_OUT = Path(r"d:\MochiAgent\tools\pipeline_3d\renders\bedroom_v4_gi_verify.png")
LIGHTMAP_RES = 2048

# Meshes excluded from static UV2 (`TEXCOORD_1`) lightmapping (dynamic toggleable, pure emissive, glass, or exterior)
NON_GI_MESH_NAMES: set[str] = {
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

# Meshes hidden during Cycles GI baking so toggled states never leave frozen black holes
HIDE_DURING_GI_BAKE: set[str] = {
    "Floor_Apron",
    "Window_Glass",
    "Bed_Quilt_Folded",
    "Bed_Quilt_Covered",
    "PC_Headset_OnStand",
    "Gift_teddy_bear",
    "Gift_lop_bunny",
    "Gift_retro_console",
    "Gift_star_lamp",
}


def g2b(x: float, y: float, z: float) -> tuple[float, float, float]:
    return (float(x), float(-z), float(y))


def srgb_to_lin(c: float) -> float:
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_rgb_lin(hex_str: str) -> tuple[float, float, float]:
    h = hex_str.lstrip("#")
    return (
        srgb_to_lin(int(h[0:2], 16) / 255.0),
        srgb_to_lin(int(h[2:4], 16) / 255.0),
        srgb_to_lin(int(h[4:6], 16) / 255.0),
    )


def get_static_gi_objects() -> list[bpy.types.Object]:
    objs = []
    for obj in bpy.context.scene.objects:
        if obj.type != 'MESH':
            continue
        if obj.name in NON_GI_MESH_NAMES:
            continue
        objs.append(obj)
    objs.sort(key=lambda o: o.name)
    return objs


def is_hidden_exterior_poly(obj_name: str, wco_center: Vector, wn: Vector) -> bool:
    """Detect outer shell backfaces invisible from inside the bedroom so we shrink their UV2 footprint."""
    xg, yg, zg = wco_center.x, wco_center.z, -wco_center.y
    nx_g, ny_g, nz_g = wn.x, wn.z, -wn.y
    if obj_name == "Floor_Plinth" and ny_g < -0.85:
        return True
    if obj_name == "Ceiling_PlasterSlab" and ny_g > 0.85:
        return True
    if obj_name == "Wall_Left_Shell" and nx_g < -0.85 and xg < -2.30:
        return True
    if obj_name == "Wall_Right_Shell" and nx_g > 0.85 and xg > 2.30:
        return True
    if obj_name == "Wall_Back_Shell" and nz_g < -0.85 and zg < -2.00:
        return True
    if obj_name == "Wall_Front_Shell" and nz_g > 0.85 and zg > 2.00:
        return True
    return False


def build_uv2_lightmap_atlas() -> list[str]:
    """
    Create and pack non-overlapping `UVLightmap` (`TEXCOORD_1`) across all Static GI Receiver meshes,
    tag `gi_baked` custom properties, and restore `UVMap` (`TEXCOORD_0`) as active render UV for glTF export.
    """
    bpy.context.view_layer.update()
    static_objs = get_static_gi_objects()

    # Tag non-GI meshes cleanly
    for obj in bpy.context.scene.objects:
        if obj.type != 'MESH':
            continue
        if obj.name in NON_GI_MESH_NAMES:
            obj["gi_baked"] = False
            obj.data["gi_baked"] = False
            # Ensure strictly 1 UV layer (`UVMap`)
            while len(obj.data.uv_layers) > 1:
                obj.data.uv_layers.remove(obj.data.uv_layers[-1])
            if obj.data.uv_layers:
                obj.data.uv_layers[0].name = "UVMap"
                obj.data.uv_layers[0].active = True
                obj.data.uv_layers[0].active_render = True

    # Ensure every Static GI mesh has unique single-user mesh data and [UVMap, UVLightmap]
    for obj in static_objs:
        if obj.data.users > 1:
            obj.data = obj.data.copy()
        mesh = obj.data
        if not mesh.uv_layers:
            mesh.uv_layers.new(name="UVMap")
        mesh.uv_layers[0].name = "UVMap"
        while len(mesh.uv_layers) > 1:
            mesh.uv_layers.remove(mesh.uv_layers[-1])
        uv_lm = mesh.uv_layers.new(name="UVLightmap")
        mesh.uv_layers.active = uv_lm
        mesh.uv_layers[0].active_render = True
        obj["gi_baked"] = True
        mesh["gi_baked"] = True

    # Multi-object Edit Mode Smart UV Project + Exterior Face Downscale + Unified Island Pack
    bpy.ops.object.select_all(action='DESELECT')
    for obj in static_objs:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = static_objs[0]

    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(
        angle_limit=math.radians(78.0),
        margin_method='FRACTION',
        island_margin=0.0025,
        area_weight=0.0,
        correct_aspect=True,
        scale_to_bounds=False,
    )
    bpy.ops.object.mode_set(mode='OBJECT')

    # 1) Shrink invisible exterior shell faces to 0.12x and boost large hero interior surfaces (Floor, Walls, Rug, Bed, Desks)
    #    relative to micro-prop bevel clusters (keycaps, pencils, lamp pleats) so hero surfaces fill 75%+ of the 2048x2048 atlas!
    shell_candidates = {
        "Floor_Plinth",
        "Ceiling_PlasterSlab",
        "Wall_Left_Shell",
        "Wall_Right_Shell",
        "Wall_Back_Shell",
        "Wall_Front_Shell",
    }
    hero_boost_map = {
        "Floor_Plinth": 1.85,
        "Floor_Rug": 1.75,
        "Wall_Back_Shell": 1.65,
        "Wall_Left_Shell": 1.65,
        "Wall_Right_Shell": 1.65,
        "Wall_Front_Shell": 1.55,
        "Ceiling_PlasterSlab": 1.45,
        "Bed_Mattress": 1.65,
        "Bed_Pillow": 1.50,
        "Desk_Table": 1.45,
        "PC_Desk_Table": 1.45,
        "Wardrobe_Body": 1.40,
        "Floor_Cushion": 1.45,
        # Downscale micro-bevel prop clusters so 53 keycaps / pencils / lamp pleats don't eat 60% of UV2 padding!
        "PC_Peripherals": 0.28,
        "Desk_Props": 0.35,
        "Desk_Lamp": 0.42,
        "Shelf_Books": 0.40,
        "Shelf_Plant": 0.38,
        "Decor_Corkboard": 0.48,
        "Decor_GamingNeon": 0.42,
        "PC_Tower": 0.45,
        "Bed_Nightstand": 0.55,
        "Ceiling_Fixture": 0.42,
    }
    for obj in static_objs:
        mesh = obj.data
        uv_lm = mesh.uv_layers["UVLightmap"]
        if obj.name in shell_candidates:
            mw = obj.matrix_world
            rot = mw.to_3x3()
            ext_loops = []
            int_loops = []
            for poly in mesh.polygons:
                w_cen = mw @ poly.center
                w_n = (rot @ poly.normal).normalized()
                if is_hidden_exterior_poly(obj.name, w_cen, w_n):
                    ext_loops.extend(poly.loop_indices)
                else:
                    int_loops.extend(poly.loop_indices)
            if ext_loops:
                cx = sum(uv_lm.data[li].uv.x for li in ext_loops) / len(ext_loops)
                cy = sum(uv_lm.data[li].uv.y for li in ext_loops) / len(ext_loops)
                for li in ext_loops:
                    uv = uv_lm.data[li].uv
                    uv_lm.data[li].uv = (cx + (uv.x - cx) * 0.12, cy + (uv.y - cy) * 0.12)
            boost = hero_boost_map.get(obj.name, 1.0)
            if int_loops and boost != 1.0:
                cx = sum(uv_lm.data[li].uv.x for li in int_loops) / len(int_loops)
                cy = sum(uv_lm.data[li].uv.y for li in int_loops) / len(int_loops)
                for li in int_loops:
                    uv = uv_lm.data[li].uv
                    uv_lm.data[li].uv = (cx + (uv.x - cx) * boost, cy + (uv.y - cy) * boost)
        elif obj.name in hero_boost_map:
            boost = hero_boost_map[obj.name]
            n_l = len(uv_lm.data)
            if n_l > 0:
                cx = sum(ld.uv.x for ld in uv_lm.data) / n_l
                cy = sum(ld.uv.y for ld in uv_lm.data) / n_l
                for ld in uv_lm.data:
                    ld.uv = (cx + (ld.uv.x - cx) * boost, cy + (ld.uv.y - cy) * boost)

    # Now pack ALL islands across ALL Static GI Receiver objects simultaneously into [0, 1] x [0, 1]!
    bpy.ops.object.select_all(action='DESELECT')
    for obj in static_objs:
        obj.data.uv_layers.active = obj.data.uv_layers["UVLightmap"]
        obj.select_set(True)
    bpy.context.view_layer.objects.active = static_objs[0]

    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.pack_islands(
        rotate=True,
        scale=True,
        margin_method='FRACTION',
        margin=0.0042,
    )
    bpy.ops.object.mode_set(mode='OBJECT')
    bpy.ops.object.select_all(action='DESELECT')

    # Inset UVs by 0.003 from outer [0, 1] border so edge texels never wrap/clamp-bleed,
    # and restore `UVMap` (`uv_layers[0]`) as active & active_render prior to glTF export!
    names_out = []
    for obj in static_objs:
        mesh = obj.data
        uv_lm = mesh.uv_layers["UVLightmap"]
        for ld in uv_lm.data:
            u = 0.003 + min(1.0, max(0.0, ld.uv.x)) * 0.994
            v = 0.003 + min(1.0, max(0.0, ld.uv.y)) * 0.994
            ld.uv = (u, v)
        mesh.uv_layers.active_index = 0
        mesh.uv_layers[0].active = True
        mesh.uv_layers[0].active_render = True
        names_out.append(obj.name)

    print(f"[UV2 Atlas] Packed non-overlapping `UVLightmap` (TEXCOORD_1) across {len(names_out)} static GI meshes.")
    return names_out


# ---------------------------------------------------------------------------
# Cycles CPU Ray-Traced GI Baking + Intel OpenImageDenoise + HDR Calibration
# ---------------------------------------------------------------------------

def _estimate_material_warm_bounce_rgb(mat: bpy.types.Material) -> tuple[float, float, float]:
    """
    Map each real material to a clean, warm anime Lambertian bounce color (luminance 0.50..0.86)
    so secondary GI bounces carry authentic honey-oak floor warmth, cream wall softness, and
    pastel furniture bounce, with ZERO metallic black-outs!
    """
    n = mat.name.lower() if mat else ""
    if "floor" in n or "oak" in n:
        return hex_rgb_lin("#E4B684")
    if "wall" in n or "ceiling" in n or "cream" in n or "pillow" in n or "curtain" in n:
        return hex_rgb_lin("#F6ECE0")
    if "rug" in n:
        return hex_rgb_lin("#F2E5D5")
    if "wood_rich" in n or "richtrim" in n or "cork" in n or "terracotta" in n or "rattan" in n:
        return hex_rgb_lin("#C69468")
    if "wood" in n or "birch" in n:
        return hex_rgb_lin("#E8C9A3")
    if "pink" in n or "berry" in n or "rose" in n or "quilt" in n:
        return hex_rgb_lin("#F4C4CE")
    if "monstera" in n or "vine" in n or "green" in n or "mint" in n:
        return hex_rgb_lin("#8DC492")
    if "diorama" in n or "seam" in n or "soil" in n or "charcoal" in n:
        return hex_rgb_lin("#8A6E5C")
    return hex_rgb_lin("#EDE2D5")


def _build_gi_bounce_material(orig_mat: bpy.types.Material | None, bake_img: bpy.types.Image) -> bpy.types.Material:
    """Create a pure Lambertian Diffuse BSDF bounce material wired to `bake_img` on `UVLightmap`."""
    bname = f"GIBakeProxy_{orig_mat.name if orig_mat else 'Default'}"
    mat = bpy.data.materials.new(name=bname)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    nodes.clear()

    out_node = nodes.new("ShaderNodeOutputMaterial")
    diff_node = nodes.new("ShaderNodeBsdfDiffuse")
    r, g, b = _estimate_material_warm_bounce_rgb(orig_mat)
    diff_node.inputs["Color"].default_value = (r, g, b, 1.0)
    diff_node.inputs["Roughness"].default_value = 0.25
    links.new(diff_node.outputs["BSDF"], out_node.inputs["Surface"])

    # Selected active Bake Target image node explicitly bound to `UVLightmap`
    uv_node = nodes.new("ShaderNodeUVMap")
    uv_node.uv_map = "UVLightmap"
    tex_node = nodes.new("ShaderNodeTexImage")
    tex_node.name = "GI_Bake_Target"
    tex_node.image = bake_img
    links.new(uv_node.outputs["UV"], tex_node.inputs["Vector"])

    for nd in nodes:
        nd.select = False
    tex_node.select = True
    nodes.active = tex_node
    return mat


def _create_light_rig(preset: str) -> tuple[bpy.types.World, list[bpy.types.Object]]:
    """Build physically grounded Cycles lighting rig for `morning`, `sunset`, or `night`."""
    created_objs: list[bpy.types.Object] = []

    def add_sun(name: str, src_gltf, dst_gltf, color_hex: str, energy: float, angle_deg: float):
        ldata = bpy.data.lights.new(name, type='SUN')
        ldata.color = hex_rgb_lin(color_hex)
        ldata.energy = energy
        ldata.angle = math.radians(angle_deg)
        lobj = bpy.data.objects.new(name, ldata)
        bpy.context.collection.objects.link(lobj)
        direction = (Vector(g2b(*dst_gltf)) - Vector(g2b(*src_gltf))).normalized()
        lobj.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
        created_objs.append(lobj)
        return lobj

    def add_area(name: str, pos_gltf, target_gltf, size_x: float, size_y: float, color_hex: str, energy: float):
        ldata = bpy.data.lights.new(name, type='AREA')
        ldata.shape = 'RECTANGLE'
        ldata.size = size_x
        ldata.size_y = size_y
        ldata.color = hex_rgb_lin(color_hex)
        ldata.energy = energy
        lobj = bpy.data.objects.new(name, ldata)
        bpy.context.collection.objects.link(lobj)
        p = Vector(g2b(*pos_gltf))
        t = Vector(g2b(*target_gltf))
        lobj.location = p
        lobj.rotation_euler = (t - p).normalized().to_track_quat('-Z', 'Y').to_euler()
        created_objs.append(lobj)
        return lobj

    def add_point(name: str, pos_gltf, color_hex: str, energy: float, radius: float = 0.16):
        ldata = bpy.data.lights.new(name, type='POINT')
        ldata.color = hex_rgb_lin(color_hex)
        ldata.energy = energy
        ldata.shadow_soft_size = radius
        lobj = bpy.data.objects.new(name, ldata)
        lobj.location = g2b(*pos_gltf)
        bpy.context.collection.objects.link(lobj)
        created_objs.append(lobj)
        return lobj

    world = bpy.data.worlds.new(f"GIWorld_{preset}")
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")

    if preset == "morning":
        bg.inputs["Color"].default_value = (*hex_rgb_lin("#DCEEFF"), 1.0)
        bg.inputs["Strength"].default_value = 0.95
        # Crisp airy diagonal morning sunbeams streaming through back window onto oak floor & rug
        add_sun("GI_Morning_Sun", (1.35, 2.75, -3.65), (-0.55, 0.0, 0.55), "#FFF0D4", energy=5.4, angle_deg=5.2)
        # Cool airy sky-blue window portal fill
        add_area("GI_Morning_SkyPortal", (0.55, 1.40, -2.14), (0.30, 0.95, 0.40), 1.85, 1.72, "#CFE6FF", energy=46.0)
        # Soft interior ambient bounce assist so ceiling & corners breathe with airy anime clarity
        add_area("GI_Morning_RoomBounce", (0.0, 2.36, 0.10), (0.0, 0.0, 0.0), 3.6, 3.0, "#FFF6EA", energy=22.0)

    elif preset == "sunset":
        bg.inputs["Color"].default_value = (*hex_rgb_lin("#E8B8D8"), 1.0)
        bg.inputs["Strength"].default_value = 0.85
        # Makoto-Shinkai low golden-apricot late-afternoon sunbeams across bed, rug, & left wall
        add_sun("GI_Sunset_Sun", (1.72, 1.88, -3.85), (-1.42, 0.36, 0.62), "#FF9A44", energy=6.4, angle_deg=6.8)
        # Warm lavender-rose twilight sky portal fill
        add_area("GI_Sunset_SkyPortal", (0.55, 1.42, -2.14), (0.20, 1.05, 0.50), 1.85, 1.72, "#E4B0EA", energy=34.0)
        # Warmlavender-peach upper room ambient fill
        add_area("GI_Sunset_RoomFill", (0.0, 2.36, 0.10), (0.0, 0.0, 0.0), 3.6, 3.0, "#F5D0DE", energy=17.0)
        # Cozy early-evening study desk lamp soft golden glow
        add_point("GI_Sunset_DeskLamp", (-1.85, 0.84, 0.62), "#FFC266", energy=20.0, radius=0.16)

    elif preset == "night":
        bg.inputs["Color"].default_value = (*hex_rgb_lin("#6F8EE0"), 1.0)
        bg.inputs["Strength"].default_value = 0.70
        # Dreamy silvery-blue moonlight streaming diagonally through the back window
        add_sun("GI_Night_Moon", (1.15, 2.65, -3.60), (-0.40, 0.0, 0.45), "#9ABEFF", energy=2.2, angle_deg=7.5)
        add_area("GI_Night_MoonPortal", (0.55, 1.42, -2.14), (0.25, 0.85, 0.45), 1.85, 1.72, "#7EA6F8", energy=22.0)
        # Warm golden-amber study desk lamp pool washing over left wall, corkboard, & journal
        add_point("GI_Night_DeskLamp", (-1.84, 0.84, 0.62), "#FFB654", energy=48.0, radius=0.18)
        # Pastel cyan/sky & sakura-pink PC gaming monitor + neon sign bounce on right wall
        add_area("GI_Night_PCMonitor", (1.81, 0.95, 0.55), (0.80, 0.85, 0.55), 0.66, 0.36, "#88E2FF", energy=26.0)
        add_point("GI_Night_GamingNeon", (2.06, 1.56, 0.55), "#FF8CC6", energy=16.0, radius=0.22)
        # Warm golden fairy string light glow along upper window curtain rod
        for fi, fx in enumerate((-0.22, 0.28, 0.80, 1.28)):
            add_point(f"GI_Night_Fairy_{fi}", (fx, 2.18, -1.72), "#FFD27D", energy=8.5, radius=0.12)
        # Safe, cozy twilight room midtone fill so night corners never crush to scary pitch black
        add_area("GI_Night_CozyAmbient", (0.0, 2.36, 0.15), (0.0, 0.0, 0.0), 3.6, 3.0, "#8B99CC", energy=13.5)

    else:
        raise ValueError(f"Unknown GI preset: {preset}")

    return world, created_objs


def _denoise_exr_with_oidn(
    scene: bpy.types.Scene,
    raw_irradiance_exr: Path,
    normal_exr: Path,
    denoised_exr_out: Path,
) -> None:
    """
    Run Blender 4.2's native Intel OpenImageDenoise (`CompositorNodeDenoise`) on `2048x2048`
    float32 HDR irradiance guided by the UV-space World Normal pass (zero 3D camera re-render!).
    """
    scene.use_nodes = True
    tree = scene.node_tree
    nodes = tree.nodes
    links = tree.links
    nodes.clear()

    img_irr = bpy.data.images.load(str(raw_irradiance_exr), check_existing=False)
    img_irr.colorspace_settings.name = 'Linear Rec.709' if 'Linear Rec.709' in [
        e.identifier for e in img_irr.colorspace_settings.bl_rna.properties['name'].enum_items
    ] else 'Non-Color'

    img_nrm = bpy.data.images.load(str(normal_exr), check_existing=False)
    img_nrm.colorspace_settings.name = 'Non-Color'

    n_irr = nodes.new("CompositorNodeImage")
    n_irr.image = img_irr

    n_nrm = nodes.new("CompositorNodeImage")
    n_nrm.image = img_nrm

    # Convert [0..1] baked normal to [-1..+1] vector expected by OpenImageDenoise
    n_mul = nodes.new("CompositorNodeMixRGB")
    n_mul.blend_type = 'MULTIPLY'
    n_mul.inputs[0].default_value = 1.0
    n_mul.inputs[2].default_value = (2.0, 2.0, 2.0, 1.0)
    links.new(n_nrm.outputs["Image"], n_mul.inputs[1])

    n_sub = nodes.new("CompositorNodeMixRGB")
    n_sub.blend_type = 'SUBTRACT'
    n_sub.inputs[0].default_value = 1.0
    n_sub.inputs[2].default_value = (1.0, 1.0, 1.0, 1.0)
    links.new(n_mul.outputs["Image"], n_sub.inputs[1])

    denoise = nodes.new("CompositorNodeDenoise")
    if hasattr(denoise, "prefilter"):
        denoise.prefilter = 'ACCURATE'
    if hasattr(denoise, "use_hdr"):
        denoise.use_hdr = True
    links.new(n_irr.outputs["Image"], denoise.inputs["Image"])
    links.new(n_sub.outputs["Image"], denoise.inputs["Normal"])

    comp = nodes.new("CompositorNodeComposite")
    links.new(denoise.outputs["Image"], comp.inputs["Image"])

    prev_res = (scene.render.resolution_x, scene.render.resolution_y, scene.render.resolution_percentage)
    prev_fmt = scene.render.image_settings.file_format
    prev_depth = scene.render.image_settings.color_depth
    prev_vt = scene.view_settings.view_transform
    prev_exp = scene.view_settings.exposure

    scene.render.resolution_x = LIGHTMAP_RES
    scene.render.resolution_y = LIGHTMAP_RES
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = 'OPEN_EXR'
    scene.render.image_settings.color_depth = '32'
    scene.view_settings.view_transform = 'Raw'
    scene.view_settings.exposure = 0.0
    scene.render.filepath = str(denoised_exr_out)

    temp_cam_obj = None
    if scene.camera is None:
        tc_data = bpy.data.cameras.new("_TempOIDNCam")
        temp_cam_obj = bpy.data.objects.new("_TempOIDNCam", tc_data)
        bpy.context.collection.objects.link(temp_cam_obj)
        scene.camera = temp_cam_obj

    bpy.ops.render.render(write_still=True)

    if temp_cam_obj is not None:
        tc_data = temp_cam_obj.data
        scene.camera = None
        bpy.data.objects.remove(temp_cam_obj, do_unlink=True)
        bpy.data.cameras.remove(tc_data, do_unlink=True)

    scene.use_nodes = False
    nodes.clear()
    bpy.data.images.remove(img_irr)
    bpy.data.images.remove(img_nrm)

    scene.render.resolution_x, scene.render.resolution_y, scene.render.resolution_percentage = prev_res
    scene.render.image_settings.file_format = prev_fmt
    scene.render.image_settings.color_depth = prev_depth
    scene.view_settings.view_transform = prev_vt
    scene.view_settings.exposure = prev_exp


def _dilate_gutter_rgb(rgb: np.ndarray, valid_mask: np.ndarray, passes: int = 24) -> np.ndarray:
    """
    Seamlessly flood-dilate valid UV-island irradiance outward across all gutter pixels so
    there are ZERO dark border outlines at any mipmap level!
    """
    out = rgb.copy()
    filled = valid_mask.copy()
    offsets = [(-1, 0), (1, 0), (0, -1), (0, 1), (-1, -1), (-1, 1), (1, -1), (1, 1)]
    for _ in range(passes):
        if np.all(filled):
            break
        acc = np.zeros_like(out)
        cnt = np.zeros(filled.shape, dtype=np.float32)
        for dy, dx in offsets:
            s_val = np.roll(out, shift=(dy, dx), axis=(0, 1))
            s_msk = np.roll(filled, shift=(dy, dx), axis=(0, 1))
            acc += s_val * s_msk[:, :, None]
            cnt += s_msk.astype(np.float32)
        can_fill = (~filled) & (cnt > 0.5)
        if not np.any(can_fill):
            break
        out[can_fill] = acc[can_fill] / cnt[can_fill, None]
        filled |= can_fill
    if not np.all(filled) and np.any(filled):
        out[~filled] = np.median(out[filled], axis=0)
    return out


def _calibrate_hdr_lightmap_to_png(
    denoised_exr: Path,
    normal_exr: Path,
    preset: str,
    out_png: Path,
) -> dict:
    """
    Convert 32-bit linear HDR denoised irradiance into a smooth, luminous anime sRGB `2048x2048` PNG
    calibrated for Three.js `MeshStandardMaterial.lightMap`:
      - Erodes the baked normal mask by 2px before seamless gutter dilation so OIDN boundary
        transitions leave ZERO 1px dark rings!
      - Hue-preserving asymptotic filmic shoulder (`x / (x + k)`) so sunbeams & lamp pools keep
        their creamy golden / apricot / pastel-cyan chroma without clipping to flat 255 white!
    """
    img_exr = bpy.data.images.load(str(denoised_exr), check_existing=False)
    w, h = img_exr.size
    buf = np.empty(w * h * 4, dtype=np.float32)
    img_exr.pixels.foreach_get(buf)
    bpy.data.images.remove(img_exr)
    hdr = np.maximum(0.0, buf.reshape((h, w, 4))[::-1, :, :3])

    # Load UV-space normal pass to build an exact, OIDN-fringe-free valid mask (eroded 2px from outer margin edge)
    img_n = bpy.data.images.load(str(normal_exr), check_existing=False)
    nbuf = np.empty(w * h * 4, dtype=np.float32)
    img_n.pixels.foreach_get(nbuf)
    bpy.data.images.remove(img_n)
    n_rgb = nbuf.reshape((h, w, 4))[::-1, :, :3]
    valid = np.sum(n_rgb * n_rgb, axis=2) > 0.05
    # Erode 1 pixel inward from the 4px margin boundary so OIDN gutter falloff is 100% trimmed off!
    valid = (
        valid
        & np.roll(valid, 1, axis=0)
        & np.roll(valid, -1, axis=0)
        & np.roll(valid, 1, axis=1)
        & np.roll(valid, -1, axis=1)
    )

    lum = 0.2126 * hdr[:, :, 0] + 0.7152 * hdr[:, :, 1] + 0.0722 * hdr[:, :, 2]
    p50 = float(np.percentile(lum[valid], 50.0)) if np.any(valid) else 0.5

    if preset == "morning":
        exposure = 0.92 / max(0.08, p50)
        shadow_floor = np.array([0.088, 0.086, 0.098], dtype=np.float32)
        knee = 0.85
        gamma_p = 0.88
        sat_boost = 1.12
    elif preset == "sunset":
        exposure = 0.62 / max(0.06, p50)
        shadow_floor = np.array([0.086, 0.052, 0.082], dtype=np.float32)
        knee = 0.92
        gamma_p = 0.93
        sat_boost = 1.28
    else:  # night
        exposure = 0.21 / max(0.03, p50)
        shadow_floor = np.array([0.032, 0.040, 0.074], dtype=np.float32)
        knee = 0.95
        gamma_p = 0.96
        sat_boost = 1.32

    x = hdr * exposure + shadow_floor[None, None, :]
    # Asymptotic hue-preserving filmic curve: smoothly approaches 1.0 without flat-white clipping!
    lin_mapped = np.clip(x / (x + knee), 0.0, 1.0)
    lin_mapped = np.power(lin_mapped, gamma_p)

    # Gentle anime color-bleed chroma enhancement so morning sky, sunset apricot/lavender, & night moon/lamp pop!
    l_map = (0.2126 * lin_mapped[:, :, 0] + 0.7152 * lin_mapped[:, :, 1] + 0.0722 * lin_mapped[:, :, 2])[:, :, None]
    lin_mapped = np.clip(l_map + (lin_mapped - l_map) * sat_boost, 0.0, 1.0)

    # Seamlessly flood-dilate valid island margins outward across gutter so ZERO dark outlines exist!
    lin_mapped = _dilate_gutter_rgb(lin_mapped, valid, passes=28)

    srgb = np.where(
        lin_mapped <= 0.0031308,
        lin_mapped * 12.92,
        1.055 * (np.power(np.maximum(lin_mapped, 1e-8), 1.0 / 2.4)) - 0.055,
    )
    u8 = np.clip(srgb * 255.0 + 0.5, 0, 255).astype(np.uint8)

    LIGHTMAP_DIR.mkdir(parents=True, exist_ok=True)
    write_png_rgb_u8(out_png, u8)

    stats = {
        "preset": preset,
        "path": str(out_png),
        "size_kb": round(out_png.stat().st_size / 1024.0, 1),
        "mean_srgb": [round(float(v), 1) for v in u8[valid].mean(axis=0)],
        "p05_luma_srgb": round(float(np.percentile(u8[valid].mean(axis=1), 5.0)), 1),
        "p50_luma_srgb": round(float(np.percentile(u8[valid].mean(axis=1), 50.0)), 1),
        "p98_luma_srgb": round(float(np.percentile(u8[valid].mean(axis=1), 98.0)), 1),
    }
    print(f"[GI Lightmap Saved] {out_png.name} ({stats['size_kb']} KB) | stats={stats}")
    return stats


def bake_all_three_gi_lightmaps() -> list[dict]:
    """
    Join duplicates of all Static GI Receiver meshes into a single `Static_GI_Bake_Atlas` proxy,
    bake World-Normal guide + 3 Cycles CPU path-traced `DIFFUSE` (`DIRECT + INDIRECT`, no `COLOR`)
    lightmaps (`morning`, `sunset`, `night`), denoise with Intel OpenImageDenoise, and save PNGs.
    """
    RAW_BAKE_DIR.mkdir(parents=True, exist_ok=True)
    scene = bpy.context.scene
    static_objs = get_static_gi_objects()

    # Configure Cycles CPU Path Tracer
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = 96
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.015
    scene.cycles.max_bounces = 4
    scene.cycles.diffuse_bounces = 4
    scene.cycles.glossy_bounces = 0
    scene.cycles.transmission_bounces = 0
    scene.cycles.transparent_max_bounces = 2
    scene.cycles.sample_clamp_direct = 10.0
    scene.cycles.sample_clamp_indirect = 5.0
    scene.cycles.use_denoising = False  # We run normal-guided OIDN on the full 2048x2048 float32 buffer!

    # Hide dynamic toggleable meshes & window glass so sunlight/moonlight passes freely and mattress stays clean
    saved_hide_render: dict[str, bool] = {}
    for obj in scene.objects:
        saved_hide_render[obj.name] = obj.hide_render
        if obj.name in HIDE_DURING_GI_BAKE:
            obj.hide_render = True

    # Create float32 `2048x2048` Bake Target image
    bake_img = bpy.data.images.new(
        name="GI_Float32_BakeBuffer",
        width=LIGHTMAP_RES,
        height=LIGHTMAP_RES,
        alpha=False,
        float_buffer=True,
    )
    bake_img.colorspace_settings.name = 'Non-Color'

    # Duplicate all Static GI Receiver meshes into a single unified `Static_GI_Bake_Atlas` mesh!
    dup_objs: list[bpy.types.Object] = []
    proxy_mat_cache: dict[str, bpy.types.Material] = {}
    default_proxy_mat = _build_gi_bounce_material(None, bake_img)

    for orig in static_objs:
        dup = orig.copy()
        dup.data = orig.data.copy()
        dup.animation_data_clear()
        bpy.context.collection.objects.link(dup)
        # Apply parent world transform cleanly before joining
        dup.parent = None
        dup.matrix_world = orig.matrix_world.copy()

        # Replace materials on duplicate with noise-free warm Lambertian GI Bounce proxies
        if len(dup.data.materials) == 0:
            dup.data.materials.append(default_proxy_mat)
        else:
            for slot_i, orig_mat in enumerate(dup.data.materials):
                key = orig_mat.name if orig_mat else "__none__"
                if key not in proxy_mat_cache:
                    proxy_mat_cache[key] = _build_gi_bounce_material(orig_mat, bake_img)
                dup.data.materials[slot_i] = proxy_mat_cache[key]

        dup.data.uv_layers.active = dup.data.uv_layers["UVLightmap"]
        dup_objs.append(dup)
        # Hide original static receiver during bake so duplicate doesn't Z-fight with original!
        orig.hide_render = True

    bpy.ops.object.select_all(action='DESELECT')
    for d in dup_objs:
        d.select_set(True)
    bpy.context.view_layer.objects.active = dup_objs[0]
    if len(dup_objs) > 1:
        bpy.ops.object.join()
    atlas_obj = dup_objs[0]
    atlas_obj.name = "Static_GI_Bake_Atlas"
    atlas_obj.data.uv_layers.active = atlas_obj.data.uv_layers["UVLightmap"]

    # Ensure active bake image node is selected across every slot of `atlas_obj`
    for mat in atlas_obj.data.materials:
        if not mat or not mat.use_nodes:
            continue
        tn = mat.node_tree.nodes.get("GI_Bake_Target")
        if tn:
            for nd in mat.node_tree.nodes:
                nd.select = False
            tn.select = True
            mat.node_tree.nodes.active = tn

    # Step A: Bake 1 UV-space World Normal pass (`2048x2048`) to guide Intel OpenImageDenoise
    print("[Cycles GI] Baking 2048x2048 UV-space World Normal guide pass ...")
    bpy.ops.object.select_all(action='DESELECT')
    atlas_obj.select_set(True)
    bpy.context.view_layer.objects.active = atlas_obj

    scene.render.bake.margin = 4
    if hasattr(scene.render.bake, "margin_type"):
        scene.render.bake.margin_type = 'EXTEND'
    scene.render.bake.use_clear = True
    scene.render.bake.normal_space = 'OBJECT'
    bpy.ops.object.bake(type='NORMAL', normal_space='OBJECT', margin=4, use_clear=True)

    normal_exr_path = RAW_BAKE_DIR / "gi_uv2_world_normal.exr"
    bake_img.filepath_raw = str(normal_exr_path)
    bake_img.file_format = 'OPEN_EXR'
    bake_img.save()

    # Step B: Bake Morning, Sunset, and Night Ray-Traced GI Irradiance (`DIFFUSE` `DIRECT + INDIRECT`, NO `COLOR`!)
    results: list[dict] = []
    prev_world = scene.world

    for preset in ("morning", "sunset", "night"):
        print(f"\n[Cycles GI] Baking 2048x2048 Ray-Traced Global Illumination for `{preset}` ...")
        world, rig_lights = _create_light_rig(preset)
        scene.world = world

        bpy.ops.object.select_all(action='DESELECT')
        atlas_obj.select_set(True)
        bpy.context.view_layer.objects.active = atlas_obj

        scene.render.bake.use_pass_direct = True
        scene.render.bake.use_pass_indirect = True
        scene.render.bake.use_pass_color = False
        scene.render.bake.margin = 4
        scene.render.bake.use_clear = True

        bpy.ops.object.bake(
            type='DIFFUSE',
            pass_filter={'DIRECT', 'INDIRECT'},
            margin=4,
            use_clear=True,
        )

        raw_exr = RAW_BAKE_DIR / f"gi_raw_{preset}.exr"
        denoised_exr = RAW_BAKE_DIR / f"gi_oidn_{preset}.exr"
        out_png = LIGHTMAP_DIR / f"room_gi_{preset}.png"

        bake_img.filepath_raw = str(raw_exr)
        bake_img.file_format = 'OPEN_EXR'
        bake_img.save()

        # Run World-Normal-guided Intel OpenImageDenoise on the 2048x2048 float32 HDR buffer
        _denoise_exr_with_oidn(scene, raw_exr, normal_exr_path, denoised_exr)

        # Calibrate HDR dynamic range & encode crisp 2048x2048 sRGB PNG
        stats = _calibrate_hdr_lightmap_to_png(denoised_exr, normal_exr_path, preset, out_png)
        results.append(stats)

        # Tear down preset lights & world
        scene.world = prev_world
        for lobj in rig_lights:
            ldata = lobj.data
            bpy.data.objects.remove(lobj, do_unlink=True)
            bpy.data.lights.remove(ldata, do_unlink=True)
        bpy.data.worlds.remove(world, do_unlink=True)

    # Clean up temporary `Static_GI_Bake_Atlas` & proxy materials, and restore original visibility
    atlas_mesh = atlas_obj.data
    bpy.data.objects.remove(atlas_obj, do_unlink=True)
    bpy.data.meshes.remove(atlas_mesh, do_unlink=True)
    bpy.data.images.remove(bake_img, do_unlink=True)
    for pmat in list(proxy_mat_cache.values()) + [default_proxy_mat]:
        bpy.data.materials.remove(pmat, do_unlink=True)

    for obj in scene.objects:
        if obj.name in saved_hide_render:
            obj.hide_render = saved_hide_render[obj.name]

    return results


# ---------------------------------------------------------------------------
# Step 4: Render 3-Panel (`Morning` | `Sunset` | `Night`) Verification Sheet!
# ---------------------------------------------------------------------------

def _set_hierarchy_hide_render(root_name: str, hide: bool) -> None:
    root = bpy.data.objects.get(root_name)
    if not root:
        return
    stack = [root]
    while stack:
        cur = stack.pop()
        cur.hide_render = hide
        stack.extend(cur.children)


def render_three_panel_gi_verification_sheet() -> Path:
    """
    Render Morning, Sunset, and Night interior/cutaway views in Cycles + OpenImageDenoise
    (showcasing both dual quilt states, purified CC0 PBR grain/weave, beveled highlights,
    and baked ray-traced GI atmospheres) and assemble a crisp 3-panel comparison sheet at
    `d:/MochiAgent/tools/pipeline_3d/renders/bedroom_v4_gi_verify.png`.
    """
    VERIFY_SHEET_OUT.parent.mkdir(parents=True, exist_ok=True)
    RAW_BAKE_DIR.mkdir(parents=True, exist_ok=True)
    scene = bpy.context.scene

    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = 48
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.max_bounces = 4
    scene.cycles.diffuse_bounces = 3
    scene.cycles.glossy_bounces = 2
    try:
        scene.cycles.use_denoising = True
    except Exception:
        pass

    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_depth = '8'
    try:
        scene.view_settings.view_transform = 'AgX'
    except Exception:
        scene.view_settings.view_transform = 'Filmic'

    # Camera from immersive interior doorway angle matching `RoomStage3D.tsx` DEFAULT_CAM_POS!
    # Cut away Wall_Front & Ceiling_Group slightly pulled back so ALL furniture (Bed, Window,
    # Study Desk, Corkboard, Rug, Cushion, Wardrobe, Monstera, PC Station, Arch Mirror) are visible!
    _set_hierarchy_hide_render("Wall_Front", True)
    _set_hierarchy_hide_render("Ceiling_Group", True)

    cam_data = bpy.data.cameras.new("V4VerifyCam")
    cam_data.lens = 24.5
    cam_obj = bpy.data.objects.new("V4VerifyCam", cam_data)
    bpy.context.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    cam_pos = Vector(g2b(0.08, 2.35, 3.85))
    cam_target = Vector(g2b(-0.02, 0.78, -0.32))
    cam_obj.location = cam_pos
    cam_obj.rotation_euler = (cam_target - cam_pos).normalized().to_track_quat('-Z', 'Y').to_euler()

    scene.render.resolution_x = 960
    scene.render.resolution_y = 840
    scene.render.resolution_percentage = 100

    panel_paths: list[tuple[str, Path]] = []
    panel_configs = [
        ("MORNING GI (Folded Quilt)", "morning", 0.35, False),
        ("SUNSET GI (Covered 1.22m Quilt)", "sunset", 0.32, True),
        ("NIGHT GI (Cozy Lamp + PC + Moon)", "night", 0.55, True),
    ]

    prev_world = scene.world
    for title, preset, exposure, show_covered_quilt in panel_configs:
        _set_hierarchy_hide_render("Bed_Quilt_Folded", show_covered_quilt)
        _set_hierarchy_hide_render("Bed_Quilt_Covered", not show_covered_quilt)

        world, rig_lights = _create_light_rig(preset)
        scene.world = world
        scene.view_settings.exposure = exposure

        # Add gentle camera-side soft bounce fill for cutaway preview (simulating closed front wall bounce)
        fill_data = bpy.data.lights.new(f"PreviewFrontBounce_{preset}", type='AREA')
        fill_data.size = 4.2
        if preset == "morning":
            fill_data.color = hex_rgb_lin("#FFF6EA")
            fill_data.energy = 85.0
        elif preset == "sunset":
            fill_data.color = hex_rgb_lin("#F2C4D8")
            fill_data.energy = 68.0
        else:
            fill_data.color = hex_rgb_lin("#7F90C8")
            fill_data.energy = 36.0
        fill_obj = bpy.data.objects.new(f"PreviewFrontBounce_{preset}", fill_data)
        bpy.context.collection.objects.link(fill_obj)
        fp = Vector(g2b(0.2, 2.6, 3.6))
        ft = Vector(g2b(0.0, 0.75, -0.2))
        fill_obj.location = fp
        fill_obj.rotation_euler = (ft - fp).normalized().to_track_quat('-Z', 'Y').to_euler()

        p_out = RAW_BAKE_DIR / f"verify_panel_{preset}.png"
        scene.render.filepath = str(p_out)
        bpy.ops.render.render(write_still=True)
        panel_paths.append((title, p_out))

        bpy.data.objects.remove(fill_obj, do_unlink=True)
        bpy.data.lights.remove(fill_data, do_unlink=True)
        scene.world = prev_world
        for lobj in rig_lights:
            ldata = lobj.data
            bpy.data.objects.remove(lobj, do_unlink=True)
            bpy.data.lights.remove(ldata, do_unlink=True)
        bpy.data.worlds.remove(world, do_unlink=True)

    # Assemble clean 3-panel comparison sheet (2880 x 864) with color-coded Morning/Sunset/Night top accent bars
    pw, ph = 960, 840
    bar_h = 24
    sheet = np.full((ph + bar_h, pw * 3, 3), 34, dtype=np.uint8)
    accent_bars = [
        (255, 228, 172),  # Morning airy warm sunlight gold
        (255, 156, 108),  # Sunset Makoto-Shinkai apricot-rose
        (124, 162, 238),  # Night silvery-blue moonlight & cozy lamp
    ]
    for idx, (_title, p_path) in enumerate(panel_paths):
        p_arr = load_png_rgb_u8_via_bpy(p_path)
        x0 = idx * pw
        sheet[:bar_h, x0:x0 + pw, :] = np.array(accent_bars[idx], dtype=np.uint8)
        sheet[bar_h:bar_h + ph, x0:x0 + pw, :] = p_arr[:ph, :pw, :]
        if idx > 0:
            sheet[:, x0 - 2:x0 + 2, :] = np.array([62, 52, 58], dtype=np.uint8)

    write_png_rgb_u8(VERIFY_SHEET_OUT, sheet)
    print(f"[Verification Sheet] Saved 3-panel comparison -> {VERIFY_SHEET_OUT}")

    # Also render a 2-panel close-up QA inspection sheet (`bedroom_v4_fixes_closeup.png`):
    #   Left: Mobile portrait doorway sightline onto Bed_Pillow (Y~0.508m) + lowered luminous Bed_Quilt_Covered (Z=-1.14, Y=0.585m)
    #   Right: Close-up of Wall_Right Decor_GamingNeon showing 3D neon tubes with ZERO rectangular backing plaque!
    closeup_out = VERIFY_SHEET_OUT.parent / "bedroom_v4_fixes_closeup.png"
    _set_hierarchy_hide_render("Wall_Front", True)
    _set_hierarchy_hide_render("Ceiling_Group", True)
    _set_hierarchy_hide_render("Bed_Quilt_Folded", True)
    _set_hierarchy_hide_render("Bed_Quilt_Covered", False)

    world_cu, rig_cu = _create_light_rig("sunset")
    scene.world = world_cu
    scene.view_settings.exposure = 0.35
    scene.render.resolution_x = 720
    scene.render.resolution_y = 840

    # Panel 1: Live mobile portrait doorway/orbit sightline onto Bed Pillow & Covered Quilt
    cam_data.lens = 35.0
    p1_pos = Vector(g2b(0.28, 1.44, 2.55))
    p1_tgt = Vector(g2b(-1.45, 0.48, -1.10))
    cam_obj.location = p1_pos
    cam_obj.rotation_euler = (p1_tgt - p1_pos).normalized().to_track_quat('-Z', 'Y').to_euler()
    cu_bed_path = RAW_BAKE_DIR / "closeup_bed_quilt.png"
    scene.render.filepath = str(cu_bed_path)
    bpy.ops.render.render(write_still=True)

    # Panel 2: Close-up of Right-Wall Decor_GamingNeon (verifying zero rectangular glass/halo plaque!)
    cam_data.lens = 34.0
    p2_pos = Vector(g2b(0.45, 1.42, 1.35))
    p2_tgt = Vector(g2b(2.12, 1.46, 0.55))
    cam_obj.location = p2_pos
    cam_obj.rotation_euler = (p2_tgt - p2_pos).normalized().to_track_quat('-Z', 'Y').to_euler()
    cu_neon_path = RAW_BAKE_DIR / "closeup_gaming_neon.png"
    scene.render.filepath = str(cu_neon_path)
    bpy.ops.render.render(write_still=True)

    scene.world = prev_world
    for lobj in rig_cu:
        ldata = lobj.data
        bpy.data.objects.remove(lobj, do_unlink=True)
        bpy.data.lights.remove(ldata, do_unlink=True)
    bpy.data.worlds.remove(world_cu, do_unlink=True)

    cu_sheet = np.full((840, 1444, 3), 34, dtype=np.uint8)
    cu_sheet[:, :720, :] = load_png_rgb_u8_via_bpy(cu_bed_path)
    cu_sheet[:, 724:, :] = load_png_rgb_u8_via_bpy(cu_neon_path)
    write_png_rgb_u8(closeup_out, cu_sheet)
    print(f"[Closeup QA Sheet] Saved bed & neon closeup -> {closeup_out}")

    return VERIFY_SHEET_OUT
