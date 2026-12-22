"""
Headless Blender 4.2.8 LTS Builder for MochiAgent's **v4+ 3A-Purified CC0 PBR + Physical-Plausibility
Sculpted + Cycles Ray-Traced Global Illumination Anime Cozy Bedroom**:

  - Exports:
      * `d:/MochiAgent/web/public/models/cozy_bedroom.glb` (< 12 MB, `TEXCOORD_0` = tiled purified
        CC0 PBR Albedo/NormalGL/Roughness, `TEXCOORD_1` = non-overlapping `UVLightmap` + `gi_baked` extras)
  - Bakes 3 `2048x2048` Cycles CPU Ray-Traced GI + Contact AO Lightmaps (with Intel OpenImageDenoise):
      * `d:/MochiAgent/web/public/models/lightmaps/room_gi_morning.png`
      * `d:/MochiAgent/web/public/models/lightmaps/room_gi_sunset.png`
      * `d:/MochiAgent/web/public/models/lightmaps/room_gi_night.png`
  - Renders 3-panel Cycles verification sheet:
      * `d:/MochiAgent/tools/pipeline_3d/renders/bedroom_v4_gi_verify.png`

Coordinate system contract:
  - glTF / Three.js: (X right, Y up, Z forward)
  - Blender (`export_yup=True`): (`x_bl = x_gltf`, `y_bl = -z_gltf`, `z_bl = y_gltf`)
"""

from __future__ import annotations

import json
import math
import sys
from pathlib import Path
import bpy
import bmesh
from mathutils import Vector, Euler

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

import v4_cycles_gi_baker as gi_baker

TEX_DIR = Path(r"d:\MochiAgent\tools\pipeline_3d\env_textures")
PBR_DIR = TEX_DIR / "v4_pbr"
GLB_OUT = Path(r"d:\MochiAgent\web\public\models\cozy_bedroom.glb")
REPORT_OUT = Path(r"d:\MochiAgent\tools\pipeline_3d\raw\v4_bedroom_build_report.json")


# ---------------------------------------------------------------------------
# Coordinate & Scene Helpers
# ---------------------------------------------------------------------------

def g2b(x: float, y: float, z: float) -> tuple[float, float, float]:
    return (float(x), float(-z), float(y))


def gbox_center_size(x0: float, x1: float, y0: float, y1: float, z0: float, z1: float):
    cx = 0.5 * (x0 + x1)
    cy = -0.5 * (z0 + z1)
    cz = 0.5 * (y0 + y1)
    return (cx, cy, cz), (abs(x1 - x0), abs(z1 - z0), abs(y1 - y0))


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = 'METRIC'
    scene.unit_settings.scale_length = 1.0


def make_empty(name: str, parent=None, gltf_pos=(0.0, 0.0, 0.0)):
    obj = bpy.data.objects.new(name, None)
    obj.empty_display_type = 'PLAIN_AXES'
    obj.empty_display_size = 0.15
    obj.location = g2b(*gltf_pos)
    bpy.context.collection.objects.link(obj)
    if parent is not None:
        obj.parent = parent
    return obj


def link_obj(name: str, mesh: bpy.types.Mesh, parent=None, mat=None):
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    if parent is not None:
        obj.parent = parent
    if mat is not None:
        obj.data.materials.append(mat)
    return obj


def shade_smooth_clean(obj: bpy.types.Object, angle_deg: float = 52.0):
    mesh = obj.data
    for poly in mesh.polygons:
        poly.use_smooth = True
    if hasattr(mesh, "set_sharp_from_angle"):
        mesh.set_sharp_from_angle(angle=math.radians(angle_deg))


def apply_all_modifiers(obj: bpy.types.Object):
    bpy.context.view_layer.objects.active = obj
    for mod in list(obj.modifiers):
        bpy.ops.object.modifier_apply(modifier=mod.name)


def enforce_exact_gltf_y_bounds(obj: bpy.types.Object, y_min=None, y_max=None):
    mesh = obj.data
    if not mesh.vertices:
        return
    bpy.context.view_layer.update()
    mw = obj.matrix_world
    mwi = mw.inverted()
    zs = [(mw @ v.co).z for v in mesh.vertices]
    cur_min, cur_max = min(zs), max(zs)
    if cur_max - cur_min < 1e-6:
        return
    new_min = cur_min if y_min is None else float(y_min)
    new_max = cur_max if y_max is None else float(y_max)
    for v in mesh.vertices:
        wco = mw @ v.co
        t = (wco.z - cur_min) / (cur_max - cur_min)
        wco.z = new_min + t * (new_max - new_min)
        v.co = mwi @ wco
    mesh.update()


# ---------------------------------------------------------------------------
# UV0 (`UVMap` = `TEXCOORD_0`) Tiled PBR Mapping Helpers
# ---------------------------------------------------------------------------

def ensure_uv(mesh: bpy.types.Mesh) -> bpy.types.MeshUVLoopLayer:
    if not mesh.uv_layers:
        mesh.uv_layers.new(name="UVMap")
    mesh.uv_layers[0].name = "UVMap"
    return mesh.uv_layers[0]


def uv_box_project(obj: bpy.types.Object, scale: float = 1.2):
    """Triplanar world-space UV projection so wood & fabric grains tile at exact physical scale."""
    mesh = obj.data
    uv_layer = ensure_uv(mesh)
    bpy.context.view_layer.update()
    mw = obj.matrix_world
    rot = mw.to_3x3()
    for poly in mesh.polygons:
        wn = (rot @ poly.normal).normalized()
        ax, ay, az = abs(wn.x), abs(wn.y), abs(wn.z)
        for loop_idx in poly.loop_indices:
            v = mesh.vertices[mesh.loops[loop_idx].vertex_index]
            wco = mw @ v.co
            if az >= ax and az >= ay:
                u = wco.x * scale
                vv = -wco.y * scale
            elif ax >= ay:
                u = -wco.y * scale
                vv = wco.z * scale
            else:
                u = wco.x * scale
                vv = wco.z * scale
            uv_layer.data[loop_idx].uv = (u, vv)


def uv_project_floor_planks(obj: bpy.types.Object, scale_x: float = 0.58, scale_z: float = 0.68):
    """
    Seamless world-space oak plank UV projection shared identically between `Floor_Plinth`
    and `Floor_Apron` so real CC0 oak floorboards (~16cm wide) continue seamlessly across cutaway edges!
    """
    mesh = obj.data
    uv_layer = ensure_uv(mesh)
    bpy.context.view_layer.update()
    mw = obj.matrix_world
    for poly in mesh.polygons:
        for loop_idx in poly.loop_indices:
            wco = mw @ mesh.vertices[mesh.loops[loop_idx].vertex_index].co
            xg, yg, zg = wco.x, wco.z, -wco.y
            u = (xg + 2.20) * scale_x
            v = (zg + 1.90) * scale_z + yg * 0.6
            uv_layer.data[loop_idx].uv = (u, v)


def uv_project_wall_plaster(obj: bpy.types.Object, axis: str, tile_per_meter: float = 0.72):
    """World-space tiled UV for purified matte plaster walls."""
    mesh = obj.data
    uv_layer = ensure_uv(mesh)
    bpy.context.view_layer.update()
    mw = obj.matrix_world
    for poly in mesh.polygons:
        for loop_idx in poly.loop_indices:
            wco = mw @ mesh.vertices[mesh.loops[loop_idx].vertex_index].co
            xg, yg, zg = wco.x, wco.z, -wco.y
            if axis in ("back", "front"):
                u = (xg + 2.20) * tile_per_meter
            else:
                u = (zg + 1.90) * tile_per_meter
            v = yg * tile_per_meter
            uv_layer.data[loop_idx].uv = (u, v)


# ---------------------------------------------------------------------------
# 3A-Purified CC0 PBR Material Builders (Explicitly Bound to `UVMap` TEXCOORD_0)
# ---------------------------------------------------------------------------

def srgb_to_lin(c: float) -> float:
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_rgba(hex_str: str, alpha: float = 1.0):
    h = hex_str.lstrip("#")
    return (
        srgb_to_lin(int(h[0:2], 16) / 255.0),
        srgb_to_lin(int(h[2:4], 16) / 255.0),
        srgb_to_lin(int(h[4:6], 16) / 255.0),
        alpha,
    )


def _load_image_cached(path: Path, is_data: bool = False) -> bpy.types.Image:
    img = bpy.data.images.load(str(path), check_existing=True)
    if is_data:
        img.colorspace_settings.name = 'Non-Color'
    else:
        img.colorspace_settings.name = 'sRGB'
    return img


def make_cc0_pbr_mat(
    name: str,
    albedo_file: str,
    normal_file: str,
    rough_file: str,
    normal_strength: float = 0.55,
    tint_mult: tuple[float, float, float] = (1.0, 1.0, 1.0),
    metallic: float = 0.0,
    emissive_hex: str | None = None,
    emissive_strength: float = 0.0,
) -> bpy.types.Material:
    """
    Build a glTF-2.0 compliant Principled BSDF material wired to real purified CC0
    Albedo + NormalGL + Roughness maps on `UVMap` (`TEXCOORD_0`).
    """
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    bsdf = nodes.get("Principled BSDF")
    bsdf.inputs["Metallic"].default_value = metallic

    uv_node = nodes.new("ShaderNodeUVMap")
    uv_node.uv_map = "UVMap"

    # Base Color
    tex_col = nodes.new("ShaderNodeTexImage")
    tex_col.image = _load_image_cached(PBR_DIR / albedo_file, is_data=False)
    tex_col.extension = 'REPEAT'
    links.new(uv_node.outputs["UV"], tex_col.inputs["Vector"])

    col_out = tex_col.outputs["Color"]
    if tint_mult != (1.0, 1.0, 1.0):
        mix_node = nodes.new("ShaderNodeMix")
        mix_node.data_type = 'RGBA'
        mix_node.blend_type = 'MULTIPLY'
        mix_node.inputs["Factor"].default_value = 1.0
        mix_node.inputs[7].default_value = (tint_mult[0], tint_mult[1], tint_mult[2], 1.0)
        links.new(col_out, mix_node.inputs[6])
        col_out = mix_node.outputs[2]
    links.new(col_out, bsdf.inputs["Base Color"])

    # Roughness
    tex_rgh = nodes.new("ShaderNodeTexImage")
    tex_rgh.image = _load_image_cached(PBR_DIR / rough_file, is_data=True)
    tex_rgh.extension = 'REPEAT'
    links.new(uv_node.outputs["UV"], tex_rgh.inputs["Vector"])
    links.new(tex_rgh.outputs["Color"], bsdf.inputs["Roughness"])

    # OpenGL Normal Map
    tex_nrm = nodes.new("ShaderNodeTexImage")
    tex_nrm.image = _load_image_cached(PBR_DIR / normal_file, is_data=True)
    tex_nrm.extension = 'REPEAT'
    links.new(uv_node.outputs["UV"], tex_nrm.inputs["Vector"])

    nrm_node = nodes.new("ShaderNodeNormalMap")
    nrm_node.uv_map = "UVMap"
    nrm_node.inputs["Strength"].default_value = normal_strength
    links.new(tex_nrm.outputs["Color"], nrm_node.inputs["Color"])
    links.new(nrm_node.outputs["Normal"], bsdf.inputs["Normal"])

    if emissive_hex and emissive_strength > 0.0:
        bsdf.inputs["Emission Color"].default_value = hex_rgba(emissive_hex)
        bsdf.inputs["Emission Strength"].default_value = emissive_strength

    return mat


def make_art_tex_mat(
    name: str,
    tex_filename: str,
    roughness: float = 0.82,
    emissive_strength: float = 0.0,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    bsdf = nodes.get("Principled BSDF")
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = 0.0

    uv_node = nodes.new("ShaderNodeUVMap")
    uv_node.uv_map = "UVMap"

    tex_node = nodes.new("ShaderNodeTexImage")
    tex_node.image = _load_image_cached(TEX_DIR / tex_filename, is_data=False)
    tex_node.extension = 'CLIP'
    links.new(uv_node.outputs["UV"], tex_node.inputs["Vector"])
    links.new(tex_node.outputs["Color"], bsdf.inputs["Base Color"])

    if emissive_strength > 0.0:
        links.new(tex_node.outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = emissive_strength
    return mat


def make_color_mat(
    name: str,
    hex_color: str,
    roughness: float = 0.82,
    metallic: float = 0.0,
    emissive_hex: str | None = None,
    emissive_strength: float = 0.0,
    alpha: float = 1.0,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = hex_rgba(hex_color, alpha)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if alpha < 0.999:
        bsdf.inputs["Alpha"].default_value = alpha
        if hasattr(mat, "blend_method"):
            mat.blend_method = 'BLEND'
        if hasattr(mat, "surface_render_method"):
            mat.surface_render_method = 'BLENDED'
    if emissive_hex and emissive_strength > 0.0:
        bsdf.inputs["Emission Color"].default_value = hex_rgba(emissive_hex)
        bsdf.inputs["Emission Strength"].default_value = emissive_strength
    return mat


def build_materials() -> dict[str, bpy.types.Material]:
    oak_mat = make_cc0_pbr_mat(
        "Mat_Floor_Oak",
        "oak_floor_albedo.jpg", "oak_floor_normal.jpg", "oak_floor_roughness.jpg",
        normal_strength=0.62,
    )
    plaster_wall = make_cc0_pbr_mat(
        "Mat_Wall_Cream",
        "matte_plaster_albedo.jpg", "matte_plaster_normal.jpg", "matte_plaster_roughness.jpg",
        normal_strength=0.40,
    )
    ceiling_mat = make_cc0_pbr_mat(
        "Mat_Ceiling_Cream",
        "matte_plaster_albedo.jpg", "matte_plaster_normal.jpg", "matte_plaster_roughness.jpg",
        normal_strength=0.25, tint_mult=(1.02, 1.01, 0.99),
    )
    birch_mat = make_cc0_pbr_mat(
        "Mat_Wood_Furniture",
        "birch_wood_albedo.jpg", "birch_wood_normal.jpg", "birch_wood_roughness.jpg",
        normal_strength=0.52,
    )
    birch_light = make_cc0_pbr_mat(
        "Mat_Wood_LightBirch",
        "birch_wood_albedo.jpg", "birch_wood_normal.jpg", "birch_wood_roughness.jpg",
        normal_strength=0.45, tint_mult=(1.05, 1.03, 0.99),
    )
    rich_wood = make_cc0_pbr_mat(
        "Mat_Wood_RichTrim",
        "rich_wood_albedo.jpg", "birch_wood_normal.jpg", "birch_wood_roughness.jpg",
        normal_strength=0.55,
    )
    # Dynamic dual-state quilts lack UV2 GI, so give them a warm pastel sakura-peach (#FADCD2) tint
    # + subtle warm self-bounce (`emissive = #F7CFC2`, `emissiveStrength = 0.16`) so they stay soft & luminous!
    quilt_peach = make_cc0_pbr_mat(
        "Mat_Bed_Quilt",
        "cotton_quilt_albedo.jpg", "cotton_quilt_normal.jpg", "cotton_quilt_roughness.jpg",
        normal_strength=0.38,
        emissive_hex="#F7CFC2",
        emissive_strength=0.16,
    )
    quilt_collar_cream = make_cc0_pbr_mat(
        "Mat_Quilt_CollarCream",
        "cotton_cream_albedo.jpg", "cotton_quilt_normal.jpg", "cotton_quilt_roughness.jpg",
        normal_strength=0.36,
        emissive_hex="#FCEAE0",
        emissive_strength=0.15,
    )
    # Static GI floor cushion keeps non-emissive waffle cotton PBR so UV2 GI isn't double-brightened
    cushion_peach = make_cc0_pbr_mat(
        "Mat_Cushion_Peach",
        "cotton_quilt_albedo.jpg", "cotton_quilt_normal.jpg", "cotton_quilt_roughness.jpg",
        normal_strength=0.65,
    )
    cotton_cream = make_cc0_pbr_mat(
        "Mat_Fabric_Cream",
        "cotton_cream_albedo.jpg", "cotton_quilt_normal.jpg", "cotton_quilt_roughness.jpg",
        normal_strength=0.46,
    )
    pillow_linen = make_cc0_pbr_mat(
        "Mat_Fabric_Pillow",
        "cotton_cream_albedo.jpg", "linen_curtain_normal.jpg", "linen_curtain_roughness.jpg",
        normal_strength=0.38, tint_mult=(1.02, 1.01, 0.99),
    )
    curtain_linen = make_cc0_pbr_mat(
        "Mat_Curtain_Cream",
        "linen_curtain_albedo.jpg", "linen_curtain_normal.jpg", "linen_curtain_roughness.jpg",
        normal_strength=0.55,
    )
    boucle_rug = make_cc0_pbr_mat(
        "Mat_Boucle_Rug",
        "boucle_rug_albedo.jpg", "boucle_rug_normal.jpg", "boucle_rug_roughness.jpg",
        normal_strength=0.82,
    )
    cork_mat = make_cc0_pbr_mat(
        "Mat_Warm_Cork",
        "natural_cork_albedo.jpg", "natural_cork_normal.jpg", "natural_cork_roughness.jpg",
        normal_strength=0.68,
    )

    return {
        "oak_floor": oak_mat,
        "oak_floor_apron": oak_mat,  # Share exact data-block for zero seam & compact GLB!
        "cream_wall": plaster_wall,
        "ceiling_plaster": ceiling_mat,
        "wood": birch_mat,
        "wood_light": birch_light,
        "wood_rich": rich_wood,
        "bed_quilt": quilt_peach,
        "quilt_collar": quilt_collar_cream,
        "cushion_peach": cushion_peach,
        "fabric_cream": cotton_cream,
        "fabric_pillow": pillow_linen,
        "curtain_sheer": curtain_linen,
        "boucle_rug": boucle_rug,
        "cork": cork_mat,

        "notebook": make_art_tex_mat("Mat_Notebook_Spread", "notebook_spread.png", roughness=0.86),
        "pc_screen": make_art_tex_mat("Mat_PC_GameScreen", "pc_game_screen.png", roughness=0.38, emissive_strength=0.82),
        "wall_art": make_art_tex_mat("Mat_Wall_PastelArt", "wall_art_pastel.png", roughness=0.82),

        "wood_seam": make_color_mat("Mat_Wood_Seam", "#7A5236", roughness=0.86),
        "diorama_base": make_color_mat("Mat_Diorama_Cocoa", "#4E3629", roughness=0.86),
        "ceiling_milk_glow": make_color_mat("Mat_CeilingLight_Milk", "#FFF8EA", roughness=0.45, emissive_hex="#FFE3B0", emissive_strength=1.85),
        "window_glass": make_color_mat("Mat_Window_Glass", "#EAF6FF", roughness=0.06, metallic=0.0, alpha=0.08),
        "pc_glass": make_color_mat("Mat_PC_TemperedGlass", "#F4FAFF", roughness=0.08, metallic=0.0, alpha=0.18),
        "mirror_glass": make_color_mat("Mat_Mirror_Silver", "#EFF6FB", roughness=0.05, metallic=0.92),

        "curtain_tie": make_color_mat("Mat_Curtain_Tie", "#EAC2AB", roughness=0.84),
        "brass": make_color_mat("Mat_Warm_Brass", "#E8BC70", roughness=0.32, metallic=0.78),
        "lamp_shade": make_color_mat("Mat_DeskLamp_Glow", "#FFE8BE", roughness=0.78, emissive_hex="#FFD494", emissive_strength=1.65),
        "lamp_base": make_color_mat("Mat_Ceramic_Cream", "#F7EAD8", roughness=0.68),
        "fairy_bulb": make_color_mat("Mat_FairyBulb_Glow", "#FFF3D1", roughness=0.38, emissive_hex="#FFD88A", emissive_strength=2.2),
        "fairy_wire": make_color_mat("Mat_FairyWire", "#6E4F3A", roughness=0.82),

        "terracotta": make_color_mat("Mat_Terracotta", "#DF9678", roughness=0.80),
        "rattan_basket": make_color_mat("Mat_Rattan_Basket", "#D8AA78", roughness=0.84),
        "cocoa_drink": make_color_mat("Mat_HotCocoa", "#6E4733", roughness=0.52),
        "plant_green": make_color_mat("Mat_Vine_Green", "#74AD6E", roughness=0.72),
        "monstera_green": make_color_mat("Mat_Monstera_Leaf", "#56965D", roughness=0.62),
        "plant_soil": make_color_mat("Mat_Soil", "#5C4030", roughness=0.92),

        "flower_pink": make_color_mat("Mat_Flower_Pink", "#FAAABD", roughness=0.80),
        "flower_cream": make_color_mat("Mat_Flower_Cream", "#FFF3D1", roughness=0.80),
        "flower_lavender": make_color_mat("Mat_Flower_Lavender", "#CDBAEF", roughness=0.80),
        "pc_cream": make_color_mat("Mat_PC_Cream", "#FFF8F2", roughness=0.58),
        "pc_pink": make_color_mat("Mat_PC_BerryPink", "#F8B7C8", roughness=0.62),
        "pc_mat_berry": make_color_mat("Mat_PC_DeskMat", "#EBA2B6", roughness=0.88),
        "neon_pink": make_color_mat("Mat_Neon_Pink", "#FFD6E8", roughness=0.36, emissive_hex="#FF78B4", emissive_strength=2.3),
        "neon_mint": make_color_mat("Mat_Neon_Mint", "#D6FFF5", roughness=0.36, emissive_hex="#68F2D0", emissive_strength=2.2),
        "neon_gold": make_color_mat("Mat_Neon_Gold", "#FFF5CE", roughness=0.40, emissive_hex="#FFD66B", emissive_strength=2.0),

        "book_sage": make_color_mat("Mat_Book_Sage", "#A7C6A3", roughness=0.80),
        "book_rose": make_color_mat("Mat_Book_Rose", "#E8AAA7", roughness=0.80),
        "book_butter": make_color_mat("Mat_Book_Butter", "#F3D694", roughness=0.80),
        "book_lavender": make_color_mat("Mat_Book_Lavender", "#C8BADC", roughness=0.80),
        "book_apricot": make_color_mat("Mat_Book_Apricot", "#EEB2A0", roughness=0.80),
        "frame_art": make_color_mat("Mat_Frame_Art", "#FCE1C8", roughness=0.82),

        "teddy_fur": make_color_mat("Mat_Teddy_Fur", "#BC7F55", roughness=0.90),
        "teddy_cream": make_color_mat("Mat_Teddy_Cream", "#FAEAD7", roughness=0.90),
        "ribbon_rose": make_color_mat("Mat_Ribbon_Rose", "#E67A7A", roughness=0.78),
        "bunny_pink": make_color_mat("Mat_Bunny_Pink", "#F8C7D0", roughness=0.90),
        "bunny_inner": make_color_mat("Mat_Bunny_Inner", "#FFF3F1", roughness=0.90),
        "plush_eye": make_color_mat("Mat_Plush_Eye", "#311E17", roughness=0.28),
        "console_mint": make_color_mat("Mat_Console_Mint", "#BCE4D2", roughness=0.68),
        "console_btn": make_color_mat("Mat_Console_Coral", "#F3989A", roughness=0.68),
        "console_dpad": make_color_mat("Mat_Console_CreamDark", "#7A6A5E", roughness=0.72),
        "console_screen": make_color_mat("Mat_Console_Screen", "#FFE4EA", roughness=0.55, emissive_hex="#FFB6C6", emissive_strength=1.15),
        "console_heart": make_color_mat("Mat_Console_Heart", "#FF6B88", roughness=0.52, emissive_hex="#FF5E7E", emissive_strength=1.55),
        "star_glow": make_color_mat("Mat_StarLamp_Glow", "#FFF3CA", roughness=0.70, emissive_hex="#FFDF91", emissive_strength=1.75),
    }


# ---------------------------------------------------------------------------
# Physical-Plausibility Beveled & Organic Botanical Primitive Builders
# ---------------------------------------------------------------------------

def create_beveled_box(
    name: str,
    x0: float, x1: float,
    y0: float, y1: float,
    z0: float, z1: float,
    bevel_width: float = 0.012,
    bevel_segments: int = 3,
    mat=None,
    parent=None,
    uv_scale: float = 1.15,
) -> bpy.types.Object:
    """Create a beveled box (ZERO 90-degree razor edges unless explicitly 0 for glass pane)."""
    center_bl, size_bl = gbox_center_size(x0, x1, y0, y1, z0, z1)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co.x = v.co.x * size_bl[0] + center_bl[0]
        v.co.y = v.co.y * size_bl[1] + center_bl[1]
        v.co.z = v.co.z * size_bl[2] + center_bl[2]
    mesh = bpy.data.meshes.new(name + "_Mesh")
    bm.to_mesh(mesh)
    bm.free()

    obj = link_obj(name, mesh, parent=parent, mat=mat)
    if bevel_width > 0.0:
        bev = obj.modifiers.new("Bevel", 'BEVEL')
        bev.width = bevel_width
        bev.segments = bevel_segments
        bev.limit_method = 'ANGLE'
        bev.angle_limit = math.radians(35.0)
        bev.use_clamp_overlap = True
        apply_all_modifiers(obj)

    shade_smooth_clean(obj)
    uv_box_project(obj, scale=uv_scale)
    return obj


def create_cylinder_gltf(
    name: str,
    gx: float, gz: float,
    y0: float, y1: float,
    r_bottom: float,
    r_top: float | None = None,
    segments: int = 28,
    bevel_width: float = 0.006,
    mat=None,
    parent=None,
    cap_tris: bool = False,
) -> bpy.types.Object:
    if r_top is None:
        r_top = r_bottom
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=cap_tris,
        segments=segments,
        radius1=r_bottom,
        radius2=r_top,
        depth=abs(y1 - y0),
    )
    bx, by, bz = g2b(gx, 0.5 * (y0 + y1), gz)
    for v in bm.verts:
        v.co.x += bx
        v.co.y += by
        v.co.z += bz
    mesh = bpy.data.meshes.new(name + "_Mesh")
    bm.to_mesh(mesh)
    bm.free()

    obj = link_obj(name, mesh, parent=parent, mat=mat)
    if bevel_width > 0.0:
        bev = obj.modifiers.new("Bevel", 'BEVEL')
        bev.width = bevel_width
        bev.segments = 3
        bev.limit_method = 'ANGLE'
        bev.angle_limit = math.radians(40.0)
        bev.use_clamp_overlap = True
        apply_all_modifiers(obj)

    enforce_exact_gltf_y_bounds(obj, y_min=y0, y_max=y1)
    shade_smooth_clean(obj)
    uv_box_project(obj, scale=1.4)
    return obj


def create_sphere_gltf(
    name: str,
    gx: float, gy: float, gz: float,
    rx: float, ry: float, rz: float,
    mat=None,
    parent=None,
    u_seg: int = 20,
    v_seg: int = 14,
) -> bpy.types.Object:
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=u_seg, v_segments=v_seg, radius=1.0)
    bx, by, bz = g2b(gx, gy, gz)
    for v in bm.verts:
        v.co = Vector((bx + v.co.x * rx, by - v.co.y * rz, bz + v.co.z * ry))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    m = bpy.data.meshes.new(name + "_Mesh")
    bm.to_mesh(m)
    bm.free()
    obj = link_obj(name, m, parent=parent, mat=mat)
    shade_smooth_clean(obj)
    uv_box_project(obj, scale=2.2)
    return obj


def create_tube_along_gltf_points(
    name: str,
    pts_gltf: list[tuple[float, float, float]],
    radius: float,
    mat,
    ring_sides: int = 12,
    closed: bool = False,
    taper_end: float = 1.0,
) -> bpy.types.Object:
    bm = bmesh.new()
    pts = [Vector(g2b(*p)) for p in pts_gltf]
    n = len(pts)
    rings = []
    for i, p in enumerate(pts):
        if closed:
            t_vec = (pts[(i + 1) % n] - pts[(i - 1) % n]).normalized()
        elif i == 0:
            t_vec = (pts[1] - pts[0]).normalized()
        elif i == n - 1:
            t_vec = (pts[-1] - pts[-2]).normalized()
        else:
            t_vec = (pts[i + 1] - pts[i - 1]).normalized()
        ref = Vector((0.0, 0.0, 1.0)) if abs(t_vec.z) < 0.92 else Vector((1.0, 0.0, 0.0))
        n1 = t_vec.cross(ref).normalized()
        n2 = t_vec.cross(n1).normalized()
        r_cur = radius * (1.0 + (taper_end - 1.0) * (i / max(1, n - 1)))
        ring = []
        for s in range(ring_sides):
            ang = (s / ring_sides) * 2.0 * math.pi
            off = (n1 * math.cos(ang) + n2 * math.sin(ang)) * r_cur
            ring.append(bm.verts.new(p + off))
        rings.append(ring)

    seg_count = n if closed else n - 1
    for i in range(seg_count):
        inext = (i + 1) % n
        for s in range(ring_sides):
            sn = (s + 1) % ring_sides
            bm.faces.new((rings[i][s], rings[i][sn], rings[inext][sn], rings[inext][s]))

    if not closed:
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[-1])

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    m = bpy.data.meshes.new(name + "_Mesh")
    bm.to_mesh(m)
    bm.free()
    obj = link_obj(name, m, mat=mat)
    shade_smooth_clean(obj)
    uv_box_project(obj, scale=2.0)
    return obj


def create_curved_monstera_leaf(
    name: str,
    base_gltf: tuple[float, float, float],
    azimuth_rad: float,
    pitch_deg: float,
    length: float,
    half_width: float,
    mat,
) -> bpy.types.Object:
    """
    Sculpt an authentic 3D botanical Monstera deliciosa leaf blade with:
      - Heart-shaped cordate basal lobes + pointed apex
      - Lateral fenestration clefts indented organically along left & right margins
      - Parabolic gravity droop along the midrib + V-cupped lateral cross-section
      - 3.5 mm physical botanical thickness so edges catch soft rim & GI light!
    """
    bm = bmesh.new()
    nu, nv = 14, 17  # u across width [-1..1], v from petiole base (0) to leaf apex (1)
    grid = []
    for iv in range(nv):
        tv = iv / (nv - 1)
        # Cordate Monstera width envelope: swells rapidly from basal notch, tapers cleanly to apex
        base_width = (math.sin(math.pi * (tv ** 0.68))) ** 0.78
        # 3 lateral fenestration clefts along mid-blade (tv in 0.22..0.78)
        cleft = 0.0
        for c_pos in (0.30, 0.52, 0.72):
            cleft += 0.36 * math.exp(-(((tv - c_pos) / 0.048) ** 2))
        w_factor = max(0.06, base_width * (1.0 - min(0.55, cleft)))

        # Longitudinal midrib arch + gravity tip droop
        local_fwd = (tv - 0.10) * length
        droop_z = 0.032 * math.sin(tv * math.pi * 0.75) - 0.085 * (tv ** 2.15)

        row = []
        for iu in range(nu):
            su = (iu / (nu - 1) - 0.5) * 2.0  # -1..1
            abs_u = abs(su)
            # Deeper cleft indent near outer margin, keeping central midrib solid
            margin_indent = 1.0 - 0.38 * cleft * (abs_u ** 1.4)
            lat_y = su * half_width * base_width * max(0.22, margin_indent)
            # Basal cordate notch behind petiole attachment (tv < 0.14)
            cordate_back = -0.028 * length * (1.0 - min(1.0, tv / 0.16)) * math.sin(abs_u * math.pi * 0.85)
            # V-cupped lateral fold + gentle organic margin undulation
            v_cup = 0.020 * (abs_u ** 1.35) * (1.0 - 0.4 * tv) + 0.005 * math.sin(tv * 11.0) * (abs_u ** 2)
            row.append(bm.verts.new(Vector((local_fwd + cordate_back, lat_y, droop_z + v_cup))))
        grid.append(row)

    for iv in range(nv - 1):
        for iu in range(nu - 1):
            bm.faces.new((grid[iv][iu], grid[iv + 1][iu], grid[iv + 1][iu + 1], grid[iv][iu + 1]))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bmesh.ops.solidify(bm, geom=bm.faces[:] + bm.edges[:] + bm.verts[:], thickness=0.0035)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])

    # Rotate leaf in Blender space: local +X -> radial outward direction (`azimuth_rad`), pitched by `pitch_deg`
    rot = (
        Euler((0.0, 0.0, -azimuth_rad), 'XYZ').to_matrix()
        @ Euler((0.0, math.radians(-pitch_deg), 0.0), 'XYZ').to_matrix()
    )
    origin = Vector(g2b(*base_gltf))
    for v in bm.verts:
        v.co = origin + (rot @ v.co)

    m = bpy.data.meshes.new(name + "_Mesh")
    bm.to_mesh(m)
    bm.free()
    obj = link_obj(name, m, mat=mat)
    shade_smooth_clean(obj, angle_deg=65.0)
    uv_box_project(obj, scale=2.4)
    return obj


def create_curved_heart_leaf(
    name: str,
    pos_gltf: tuple[float, float, float],
    yaw_rad: float,
    tilt_deg: float,
    scale: float,
    mat,
) -> bpy.types.Object:
    """Create a curved 3D heart-shaped trailing ivy / pothos leaf with natural midrib curl."""
    bm = bmesh.new()
    nu, nv = 9, 10
    grid = []
    for iv in range(nv):
        tv = iv / (nv - 1)
        wf = math.sin(math.pi * (tv ** 0.65))
        fwd = (tv - 0.18) * 1.45 * scale
        droop = -0.32 * scale * (tv ** 2.0)
        row = []
        for iu in range(nu):
            su = (iu / (nu - 1) - 0.5) * 2.0
            lat = su * 0.92 * scale * wf
            cup = 0.14 * scale * (abs(su) ** 1.3)
            row.append(bm.verts.new(Vector((fwd, lat, droop + cup))))
        grid.append(row)
    for iv in range(nv - 1):
        for iu in range(nu - 1):
            bm.faces.new((grid[iv][iu], grid[iv + 1][iu], grid[iv + 1][iu + 1], grid[iv][iu + 1]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bmesh.ops.solidify(bm, geom=bm.faces[:] + bm.edges[:] + bm.verts[:], thickness=0.0022)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])

    rot = Euler((0.0, 0.0, yaw_rad), 'XYZ').to_matrix() @ Euler((0.0, math.radians(tilt_deg), 0.0), 'XYZ').to_matrix()
    origin = Vector(g2b(*pos_gltf))
    for v in bm.verts:
        v.co = origin + (rot @ v.co)

    m = bpy.data.meshes.new(name + "_Mesh")
    bm.to_mesh(m)
    bm.free()
    obj = link_obj(name, m, mat=mat)
    shade_smooth_clean(obj, angle_deg=65.0)
    uv_box_project(obj, scale=3.0)
    return obj


def join_objects_into(target_name: str, objs: list[bpy.types.Object], parent=None) -> bpy.types.Object:
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    joined = objs[0]
    joined.name = target_name
    joined.data.name = target_name + "_Mesh"
    if parent is not None:
        bpy.context.view_layer.update()
        mat_w = joined.matrix_world.copy()
        joined.parent = parent
        joined.matrix_world = mat_w
    shade_smooth_clean(joined)
    return joined


# ---------------------------------------------------------------------------
# 1. Floor, 4 Smart-Cutaway Walls (with 3D Wainscot Moldings), Ceiling, & Window
# ---------------------------------------------------------------------------

def build_architecture_and_window(mats: dict):
    shell_grp = make_empty("Room_Shell_Group")

    # Beveled Oak Plank Floor Slab (top strictly Y = 0.000m)
    oak_slab = create_beveled_box(
        "Floor_Oak_Part", -2.20, 2.20, -0.028, 0.000, -1.90, 1.90,
        bevel_width=0.004, bevel_segments=2, mat=mats["oak_floor"],
    )
    enforce_exact_gltf_y_bounds(oak_slab, y_min=-0.028, y_max=0.000)
    uv_project_floor_planks(oak_slab)

    cocoa_base = create_beveled_box(
        "Floor_Cocoa_Part", -2.20, 2.20, -0.140, -0.028, -1.90, 1.90,
        bevel_width=0.006, bevel_segments=2, mat=mats["diorama_base"],
    )
    enforce_exact_gltf_y_bounds(cocoa_base, y_min=-0.140, y_max=-0.028)

    floor_plinth = join_objects_into("Floor_Plinth", [oak_slab, cocoa_base], parent=shell_grp)
    enforce_exact_gltf_y_bounds(floor_plinth, y_min=-0.140, y_max=0.000)

    apron_parts = [
        create_beveled_box("Apron_Left", -6.00, -2.18, -0.028, -0.002, -1.90, 6.20, bevel_width=0.003, mat=mats["oak_floor_apron"]),
        create_beveled_box("Apron_Right", 2.18, 6.00, -0.028, -0.002, -1.90, 6.20, bevel_width=0.003, mat=mats["oak_floor_apron"]),
        create_beveled_box("Apron_Front", -2.18, 2.18, -0.028, -0.002, 1.88, 6.20, bevel_width=0.003, mat=mats["oak_floor_apron"]),
    ]
    floor_apron = join_objects_into("Floor_Apron", apron_parts, parent=shell_grp)
    enforce_exact_gltf_y_bounds(floor_apron, y_min=-0.028, y_max=-0.002)
    uv_project_floor_planks(floor_apron)

    # --- Top-level `Wall_Back` (Window cutout strictly [-0.30, +1.40] x [0.58, 2.22]) ---
    wall_back_grp = make_empty("Wall_Back")
    bw_parts = [
        create_beveled_box("BW_Left", -2.20, -0.30, 0.00, 2.630, -2.04, -1.90, bevel_width=0.005, bevel_segments=2, mat=mats["cream_wall"]),
        create_beveled_box("BW_Right", 1.40, 2.20, 0.00, 2.630, -2.04, -1.90, bevel_width=0.005, bevel_segments=2, mat=mats["cream_wall"]),
        create_beveled_box("BW_Below", -0.30, 1.40, 0.00, 0.58, -2.04, -1.90, bevel_width=0.005, bevel_segments=2, mat=mats["cream_wall"]),
        create_beveled_box("BW_Above", -0.30, 1.40, 2.22, 2.630, -2.04, -1.90, bevel_width=0.005, bevel_segments=2, mat=mats["cream_wall"]),
    ]
    for p in bw_parts:
        uv_project_wall_plaster(p, axis="back")
    join_objects_into("Wall_Back_Shell", bw_parts, parent=wall_back_grp)

    bw_trim = [
        create_beveled_box("BW_Skirt", -2.34, 2.34, -0.14, 0.00, -2.04, -1.90, bevel_width=0.005, mat=mats["diorama_base"]),
        create_beveled_box("BW_Baseboard", -2.198, 2.198, 0.00, 0.100, -1.899, -1.876, bevel_width=0.007, bevel_segments=3, mat=mats["wood_rich"]),
        create_beveled_box("BW_ChairRail_L", -2.198, -0.35, 0.80, 0.834, -1.899, -1.884, bevel_width=0.006, bevel_segments=3, mat=mats["wood_light"]),
        create_beveled_box("BW_ChairRail_R", 1.45, 2.198, 0.80, 0.834, -1.899, -1.884, bevel_width=0.006, bevel_segments=3, mat=mats["wood_light"]),
        create_beveled_box("BW_Cap", -2.34, 2.34, 2.630, 2.650, -2.04, -1.90, bevel_width=0.005, mat=mats["wood_rich"]),
    ]
    join_objects_into("Wall_Back_Trim", bw_trim, parent=wall_back_grp)

    # --- Top-level `Wall_Left` ---
    wall_left_grp = make_empty("Wall_Left")
    wl_shell = create_beveled_box(
        "Wall_Left_Shell", -2.34, -2.20, 0.00, 2.630, -2.04, 1.90,
        bevel_width=0.005, bevel_segments=2, mat=mats["cream_wall"], parent=wall_left_grp,
    )
    uv_project_wall_plaster(wl_shell, axis="left")
    wl_trim = [
        create_beveled_box("WL_Skirt", -2.34, -2.20, -0.14, 0.00, -1.90, 1.90, bevel_width=0.005, mat=mats["diorama_base"]),
        create_beveled_box("WL_Baseboard", -2.199, -2.176, 0.00, 0.100, -1.88, 1.88, bevel_width=0.007, bevel_segments=3, mat=mats["wood_rich"]),
        create_beveled_box("WL_ChairRail", -2.199, -2.184, 0.80, 0.834, -1.88, 1.88, bevel_width=0.006, bevel_segments=3, mat=mats["wood_light"]),
        create_beveled_box("WL_Cap", -2.34, -2.20, 2.630, 2.650, -1.90, 1.90, bevel_width=0.005, mat=mats["wood_rich"]),
    ]
    join_objects_into("Wall_Left_Trim", wl_trim, parent=wall_left_grp)

    # --- Top-level `Wall_Right` ---
    wall_right_grp = make_empty("Wall_Right")
    wr_shell = create_beveled_box(
        "Wall_Right_Shell", 2.20, 2.34, 0.00, 2.630, -2.04, 1.90,
        bevel_width=0.005, bevel_segments=2, mat=mats["cream_wall"], parent=wall_right_grp,
    )
    uv_project_wall_plaster(wr_shell, axis="right")
    wr_trim = [
        create_beveled_box("WR_Baseboard", 2.176, 2.199, 0.00, 0.100, -1.88, 1.88, bevel_width=0.007, bevel_segments=3, mat=mats["wood_rich"]),
        create_beveled_box("WR_ChairRail", 2.184, 2.199, 0.80, 0.834, -1.88, 1.88, bevel_width=0.006, bevel_segments=3, mat=mats["wood_light"]),
        create_beveled_box("WR_Cap", 2.20, 2.34, 2.630, 2.650, -1.90, 1.90, bevel_width=0.005, mat=mats["wood_rich"]),
    ]
    join_objects_into("Wall_Right_Trim", wr_trim, parent=wall_right_grp)

    # --- Top-level `Wall_Front` with Shaker Door & Botanical Welcome Wreath ---
    wall_front_grp = make_empty("Wall_Front")
    wf_shell = create_beveled_box(
        "Wall_Front_Shell", -2.34, 2.34, 0.00, 2.630, 1.90, 2.04,
        bevel_width=0.005, bevel_segments=2, mat=mats["cream_wall"], parent=wall_front_grp,
    )
    uv_project_wall_plaster(wf_shell, axis="front")

    door_parts = [
        create_beveled_box("WF_Base_L", -2.18, -0.71, 0.00, 0.100, 1.876, 1.899, bevel_width=0.007, bevel_segments=3, mat=mats["wood_rich"]),
        create_beveled_box("WF_Base_R", 0.31, 2.18, 0.00, 0.100, 1.876, 1.899, bevel_width=0.007, bevel_segments=3, mat=mats["wood_rich"]),
        create_beveled_box("WF_Chair_L", -2.18, -0.71, 0.80, 0.834, 1.884, 1.899, bevel_width=0.006, bevel_segments=3, mat=mats["wood_light"]),
        create_beveled_box("WF_Chair_R", 0.31, 2.18, 0.80, 0.834, 1.884, 1.899, bevel_width=0.006, bevel_segments=3, mat=mats["wood_light"]),
        create_beveled_box("WF_Cap", -2.34, 2.34, 2.630, 2.650, 1.90, 2.04, bevel_width=0.005, mat=mats["wood_rich"]),
        create_beveled_box("Door_Jamb_L", -0.71, -0.64, 0.00, 2.08, 1.862, 1.905, bevel_width=0.008, bevel_segments=3, mat=mats["wood_rich"]),
        create_beveled_box("Door_Jamb_R", 0.24, 0.31, 0.00, 2.08, 1.862, 1.905, bevel_width=0.008, bevel_segments=3, mat=mats["wood_rich"]),
        create_beveled_box("Door_Header", -0.73, 0.33, 2.03, 2.11, 1.858, 1.905, bevel_width=0.009, bevel_segments=3, mat=mats["wood_rich"]),
        create_beveled_box("Door_Leaf", -0.64, 0.24, 0.005, 2.03, 1.876, 1.902, bevel_width=0.007, bevel_segments=3, mat=mats["wood_light"]),
        create_beveled_box("Door_Panel_Top", -0.54, 0.14, 1.06, 1.89, 1.866, 1.884, bevel_width=0.008, bevel_segments=3, mat=mats["fabric_cream"]),
        create_beveled_box("Door_Panel_Bot", -0.54, 0.14, 0.16, 0.88, 1.866, 1.884, bevel_width=0.008, bevel_segments=3, mat=mats["fabric_cream"]),
        create_beveled_box("Door_Plate", 0.135, 0.185, 0.91, 1.01, 1.866, 1.880, bevel_width=0.004, mat=mats["brass"]),
        create_sphere_gltf("Door_BrassKnob", 0.16, 0.96, 1.840, 0.025, 0.025, 0.023, mat=mats["brass"]),
    ]
    wreath_pts = [
        (-0.20 + math.cos((wi / 28.0) * 2.0 * math.pi) * 0.145, 1.48 + math.sin((wi / 28.0) * 2.0 * math.pi) * 0.145, 1.858)
        for wi in range(28)
    ]
    door_parts.append(create_tube_along_gltf_points("Door_WreathRing", wreath_pts, radius=0.026, mat=mats["rattan_basket"], closed=True))
    for li in range(12):
        ang = (li / 12.0) * 2.0 * math.pi
        door_parts.append(
            create_curved_heart_leaf(
                f"Wreath_Leaf_{li}",
                (-0.20 + math.cos(ang) * 0.15, 1.48 + math.sin(ang) * 0.15, 1.845),
                yaw_rad=ang + 0.8, tilt_deg=18.0, scale=0.038, mat=mats["plant_green"],
            )
        )
    for fi in range(8):
        ang = (fi / 8.0) * 2.0 * math.pi + 0.2
        fmat = mats["flower_pink"] if fi % 3 == 0 else (mats["flower_cream"] if fi % 3 == 1 else mats["flower_lavender"])
        door_parts.append(create_sphere_gltf(f"Wreath_Bloom_{fi}", -0.20 + math.cos(ang) * 0.145, 1.48 + math.sin(ang) * 0.145, 1.830, 0.022, 0.022, 0.015, mat=fmat))
    door_parts.append(create_sphere_gltf("Wreath_BowL", -0.23, 1.63, 1.834, 0.032, 0.019, 0.015, mat=mats["ribbon_rose"]))
    door_parts.append(create_sphere_gltf("Wreath_BowR", -0.17, 1.63, 1.834, 0.032, 0.019, 0.015, mat=mats["ribbon_rose"]))
    join_objects_into("Wall_Front_Door", door_parts, parent=wall_front_grp)

    # --- Top-level `Ceiling_Group` ---
    ceiling_grp = make_empty("Ceiling_Group")
    create_beveled_box(
        "Ceiling_PlasterSlab", -2.34, 2.34, 2.65, 2.76, -2.04, 2.04,
        bevel_width=0.006, bevel_segments=2, mat=mats["ceiling_plaster"], parent=ceiling_grp,
    )
    rafter_parts = [
        create_beveled_box(f"Ceiling_Rafter_{idx}", -2.20, 2.20, 2.535, 2.652, rz - 0.058, rz + 0.058, bevel_width=0.012, bevel_segments=3, mat=mats["wood_rich"])
        for idx, rz in enumerate((-1.35, -0.45, 0.45, 1.35))
    ]
    join_objects_into("Ceiling_Timbers", rafter_parts, parent=ceiling_grp)

    cl_collar = create_cylinder_gltf("Ceiling_LightCollar", 0.0, 0.0, 2.615, 2.652, r_bottom=0.22, r_top=0.23, segments=32, bevel_width=0.007, mat=mats["wood_rich"])
    cl_brass = create_cylinder_gltf("Ceiling_LightRing", 0.0, 0.0, 2.602, 2.618, r_bottom=0.20, r_top=0.205, segments=32, bevel_width=0.004, mat=mats["brass"])
    cl_dome = create_sphere_gltf("Ceiling_MilkDome", 0.0, 2.595, 0.0, 0.185, 0.065, 0.185, mat=mats["ceiling_milk_glow"], u_seg=28, v_seg=18)
    join_objects_into("Ceiling_Fixture", [cl_collar, cl_brass, cl_dome], parent=ceiling_grp)

    # --- Top-level `Window_Group` ---
    win_grp = make_empty("Window_Group")
    sill_main = create_beveled_box(
        "Window_Sill_Slab", -0.37, 1.47, 0.532, 0.580, -2.05, -1.720,
        bevel_width=0.016, bevel_segments=4, mat=mats["wood_rich"],
    )
    enforce_exact_gltf_y_bounds(sill_main, y_min=0.532, y_max=0.580)
    sill_corbel_l = create_beveled_box("Sill_Corbel_L", -0.24, -0.17, 0.455, 0.534, -1.90, -1.77, bevel_width=0.011, bevel_segments=3, mat=mats["wood_rich"])
    sill_corbel_r = create_beveled_box("Sill_Corbel_R", 1.27, 1.34, 0.455, 0.534, -1.90, -1.77, bevel_width=0.011, bevel_segments=3, mat=mats["wood_rich"])
    win_sill = join_objects_into("Window_Sill", [sill_main, sill_corbel_l, sill_corbel_r], parent=win_grp)
    enforce_exact_gltf_y_bounds(win_sill, y_max=0.580)

    frame_parts = [
        create_beveled_box("WF_Trim_L", -0.365, -0.28, 0.58, 2.285, -2.045, -1.880, bevel_width=0.008, bevel_segments=3, mat=mats["wood"]),
        create_beveled_box("WF_Trim_R", 1.38, 1.465, 0.58, 2.285, -2.045, -1.880, bevel_width=0.008, bevel_segments=3, mat=mats["wood"]),
        create_beveled_box("WF_Trim_Top", -0.385, 1.485, 2.20, 2.295, -2.045, -1.876, bevel_width=0.009, bevel_segments=3, mat=mats["wood"]),
        create_beveled_box("WF_Inner_Bot", -0.29, 1.39, 0.580, 0.608, -2.01, -1.91, bevel_width=0.006, bevel_segments=3, mat=mats["wood"]),
        create_beveled_box("WF_Mullion_V1", 0.260, 0.290, 0.60, 2.21, -1.986, -1.934, bevel_width=0.005, bevel_segments=3, mat=mats["wood_light"]),
        create_beveled_box("WF_Mullion_V2", 0.810, 0.840, 0.60, 2.21, -1.986, -1.934, bevel_width=0.005, bevel_segments=3, mat=mats["wood_light"]),
        create_beveled_box("WF_Mullion_H1", -0.29, 1.39, 1.390, 1.420, -1.986, -1.934, bevel_width=0.005, bevel_segments=3, mat=mats["wood_light"]),
    ]
    join_objects_into("Window_Frame", frame_parts, parent=win_grp)

    win_glass = create_beveled_box(
        "Window_Glass", -0.285, 1.385, 0.605, 2.205, -1.964, -1.958,
        bevel_width=0.0, mat=mats["window_glass"], parent=win_grp,
    )
    win_glass.visible_shadow = False

    # Exterior Balcony Flower Box (`Window_Exterior_Planter`) with curved 3D trailing ivy leaves!
    planter_parts = [
        create_beveled_box("Ext_Trough", -0.32, 1.42, 0.43, 0.575, -2.21, -2.01, bevel_width=0.011, bevel_segments=3, mat=mats["wood_rich"]),
        create_beveled_box("Ext_Soil", -0.30, 1.40, 0.54, 0.578, -2.19, -2.03, bevel_width=0.004, mat=mats["plant_soil"]),
        create_beveled_box("Ext_Corbel_1", -0.22, -0.16, 0.40, 0.44, -2.19, -2.01, bevel_width=0.007, mat=mats["wood_rich"]),
        create_beveled_box("Ext_Corbel_2", 0.52, 0.58, 0.40, 0.44, -2.19, -2.01, bevel_width=0.007, mat=mats["wood_rich"]),
        create_beveled_box("Ext_Corbel_3", 1.26, 1.32, 0.40, 0.44, -2.19, -2.01, bevel_width=0.007, mat=mats["wood_rich"]),
        create_beveled_box("Ext_Rail_Top", -0.36, 1.46, 0.648, 0.674, -2.26, -2.23, bevel_width=0.007, mat=mats["fabric_cream"]),
        create_beveled_box("Ext_Rail_Bot", -0.36, 1.46, 0.420, 0.444, -2.26, -2.23, bevel_width=0.006, mat=mats["fabric_cream"]),
        create_beveled_box("Ext_Rail_SideL", -0.36, -0.33, 0.648, 0.674, -2.26, -2.01, bevel_width=0.006, mat=mats["fabric_cream"]),
        create_beveled_box("Ext_Rail_SideR", 1.43, 1.46, 0.648, 0.674, -2.26, -2.01, bevel_width=0.006, mat=mats["fabric_cream"]),
    ]
    for bi in range(13):
        bx_pos = -0.34 + bi * (1.78 / 12.0)
        planter_parts.append(create_cylinder_gltf(f"Ext_Baluster_{bi}", bx_pos, -2.245, 0.435, 0.655, r_bottom=0.009, r_top=0.009, segments=12, bevel_width=0.002, mat=mats["fabric_cream"]))

    for gi in range(14):
        gx_p = -0.25 + gi * (1.60 / 13.0)
        gz_p = -2.12 + 0.03 * math.sin(gi * 1.7)
        gy_p = 0.605 + 0.02 * math.cos(gi * 2.1)
        planter_parts.append(create_sphere_gltf(f"Ext_Bush_{gi}", gx_p, gy_p, gz_p, 0.076, 0.052, 0.066, mat=mats["plant_green"]))
        planter_parts.append(create_curved_heart_leaf(f"Ext_TopLeaf_{gi}", (gx_p, gy_p + 0.045, gz_p), yaw_rad=gi * 0.9, tilt_deg=15.0, scale=0.046, mat=mats["monstera_green"]))
        if gi % 2 == 0:
            planter_parts.append(create_curved_heart_leaf(f"Ext_TrailA_{gi}", (gx_p, 0.545, -2.212), yaw_rad=1.57, tilt_deg=52.0, scale=0.040, mat=mats["plant_green"]))
            planter_parts.append(create_curved_heart_leaf(f"Ext_TrailB_{gi}", (gx_p + 0.018, 0.485, -2.220), yaw_rad=1.45, tilt_deg=64.0, scale=0.034, mat=mats["plant_green"]))

    flower_mats = [mats["flower_pink"], mats["flower_cream"], mats["flower_lavender"]]
    for fl_i in range(22):
        fx_p = -0.26 + fl_i * (1.62 / 21.0)
        fz_p = -2.14 + 0.042 * math.cos(fl_i * 2.3)
        fy_p = 0.658 + 0.042 * abs(math.sin(fl_i * 1.5))
        planter_parts.append(create_sphere_gltf(f"Ext_Bloom_{fl_i}", fx_p, fy_p, fz_p, 0.036, 0.032, 0.036, mat=flower_mats[fl_i % 3]))

    ext_planter = join_objects_into("Window_Exterior_Planter", planter_parts, parent=win_grp)
    enforce_exact_gltf_y_bounds(ext_planter, y_min=0.400, y_max=0.738)

    # --- High-Res Sinusoidal-Pleated Sheer Linen Curtains (`Window_Curtains`) ---
    curtain_parts = []
    bm_rod = bmesh.new()
    bmesh.ops.create_cone(bm_rod, cap_ends=True, cap_tris=False, segments=22, radius1=0.018, radius2=0.018, depth=2.08)
    rot_rod = Euler((0.0, math.radians(90.0), 0.0), 'XYZ').to_matrix()
    center_rod = Vector(g2b(0.55, 2.35, -1.81))
    for v in bm_rod.verts:
        v.co = (rot_rod @ v.co) + center_rod
    bmesh.ops.recalc_face_normals(bm_rod, faces=bm_rod.faces[:])
    m_rod = bpy.data.meshes.new("CurtainRod_Mesh")
    bm_rod.to_mesh(m_rod)
    bm_rod.free()
    rod_obj = link_obj("Curtain_Rod", m_rod, mat=mats["wood_rich"])
    shade_smooth_clean(rod_obj)
    uv_box_project(rod_obj)
    curtain_parts.append(rod_obj)

    for fx in (-0.51, 1.61):
        curtain_parts.append(create_sphere_gltf(f"Finial_{fx}", fx, 2.35, -1.81, 0.034, 0.034, 0.034, mat=mats["wood_rich"]))
    for br_x in (-0.38, 1.44):
        curtain_parts.append(create_beveled_box(f"RodBracket_{br_x}", br_x - 0.017, br_x + 0.017, 2.328, 2.372, -1.90, -1.80, bevel_width=0.005, mat=mats["wood_rich"]))

    def build_sculpted_pleated_curtain(cname: str, cx_center: float, width: float, pull_dir: float):
        nx, ny = 32, 38
        bm_c = bmesh.new()
        grid_verts = []
        for iy in range(ny):
            ty = iy / (ny - 1)
            # Cinched waist around ty = 0.66 (Y ~ 1.09m), flared skirt below cinch!
            cinch = math.exp(-(((ty - 0.66) / 0.16) ** 2))
            lower_flare = 1.0 + 0.16 * max(0.0, (ty - 0.68) / 0.32) ** 1.3
            cur_w = width * (1.0 - 0.38 * cinch) * lower_flare
            shift_x = pull_dir * 0.052 * cinch
            row = []
            for ix in range(nx):
                tx = ix / (nx - 1)
                xg = cx_center + shift_x + (tx - 0.5) * cur_w
                # Multi-harmonic drapery pleats: tighter compressed folds at cinch & rod, deeper billowing folds near hem
                pleat_wave = math.sin(tx * 6.5 * math.pi) + 0.32 * math.sin(tx * 13.0 * math.pi + 0.6)
                pleat_amp = (0.018 + 0.022 * math.sin(ty * math.pi * 0.88)) * (1.0 - 0.42 * cinch)
                hem_sag = -0.014 * (ty ** 2.5) * (0.5 + 0.5 * math.cos(tx * 6.5 * math.pi))
                yg = 2.345 - ty * (2.345 - 0.435) + hem_sag
                zg = -1.80 + pleat_wave * pleat_amp
                row.append(bm_c.verts.new(g2b(xg, yg, zg)))
            grid_verts.append(row)
        for iy in range(ny - 1):
            for ix in range(nx - 1):
                bm_c.faces.new((grid_verts[iy][ix], grid_verts[iy][ix + 1], grid_verts[iy + 1][ix + 1], grid_verts[iy + 1][ix]))
        bmesh.ops.recalc_face_normals(bm_c, faces=bm_c.faces[:])
        bmesh.ops.solidify(bm_c, geom=bm_c.faces[:] + bm_c.edges[:] + bm_c.verts[:], thickness=0.010)
        bmesh.ops.recalc_face_normals(bm_c, faces=bm_c.faces[:])
        mc = bpy.data.meshes.new(cname + "_Mesh")
        bm_c.to_mesh(mc)
        bm_c.free()
        c_obj = link_obj(cname, mc, mat=mats["curtain_sheer"])
        shade_smooth_clean(c_obj, angle_deg=68.0)
        uv_box_project(c_obj, scale=1.8)
        return c_obj

    curtain_parts.append(build_sculpted_pleated_curtain("Curtain_Left", cx_center=-0.38, width=0.26, pull_dir=-1.0))
    curtain_parts.append(build_sculpted_pleated_curtain("Curtain_Right", cx_center=1.43, width=0.22, pull_dir=+1.0))

    # Sculpted Tie-Back Ribbons + Cute 3D Ribbon Bows
    for tag, tx0, tx1, bow_x in [("L", -0.515, -0.340, -0.42), ("R", 1.380, 1.525, 1.45)]:
        curtain_parts.append(create_beveled_box(f"Curtain_Tie_{tag}", tx0, tx1, 1.070, 1.112, -1.845, -1.755, bevel_width=0.014, bevel_segments=3, mat=mats["curtain_tie"]))
        curtain_parts.append(create_sphere_gltf(f"Curtain_BowL_{tag}", bow_x - 0.025, 1.092, -1.748, 0.024, 0.016, 0.012, mat=mats["curtain_tie"]))
        curtain_parts.append(create_sphere_gltf(f"Curtain_BowR_{tag}", bow_x + 0.025, 1.092, -1.748, 0.024, 0.016, 0.012, mat=mats["curtain_tie"]))
    join_objects_into("Window_Curtains", curtain_parts, parent=win_grp)

    # Catenary Fairy String Lights
    fairy_pts = []
    for i in range(44):
        t = i / 43.0
        xg = -0.38 + t * (1.44 - (-0.38))
        sag = 4.0 * t * (1.0 - t)
        fairy_pts.append((xg, 2.32 - 0.19 * sag, -1.78 + 0.016 * sag))
    fairy_parts = [create_tube_along_gltf_points("Fairy_Wire", fairy_pts, radius=0.004, mat=mats["fairy_wire"])]
    for b_idx in range(12):
        t = (b_idx + 0.5) / 12.0
        xg = -0.38 + t * (1.44 - (-0.38))
        sag = 4.0 * t * (1.0 - t)
        yg = 2.32 - 0.19 * sag
        zg = -1.78 + 0.016 * sag
        fairy_parts.append(create_cylinder_gltf(f"FairyCap_{b_idx}", xg, zg, yg - 0.018, yg, r_bottom=0.009, r_top=0.007, segments=12, bevel_width=0.002, mat=mats["brass"]))
        fairy_parts.append(create_sphere_gltf(f"FairyBulb_{b_idx}", xg, yg - 0.036, zg, 0.022, 0.026, 0.022, mat=mats["fairy_bulb"]))
    join_objects_into("Window_FairyLights", fairy_parts, parent=win_grp)

    return wall_back_grp, wall_left_grp, wall_right_grp, wall_front_grp, ceiling_grp


# ---------------------------------------------------------------------------
# 2. Bed + Gravity-Pinched Pillow + Ergonomic `1.22m` VRM Dual-State Quilts!
# ---------------------------------------------------------------------------

def build_bed(mats: dict):
    bed_grp = make_empty("Bed_Group")

    frame_parts = [
        create_cylinder_gltf("Bed_Leg_BL", -2.01, -1.77, 0.00, 0.78, r_bottom=0.036, r_top=0.044, bevel_width=0.008, mat=mats["wood_rich"]),
        create_cylinder_gltf("Bed_Leg_BR", -0.95, -1.77, 0.00, 0.78, r_bottom=0.036, r_top=0.044, bevel_width=0.008, mat=mats["wood_rich"]),
        create_cylinder_gltf("Bed_Leg_FL", -2.01, -0.03, 0.00, 0.31, r_bottom=0.034, r_top=0.042, bevel_width=0.008, mat=mats["wood_rich"]),
        create_cylinder_gltf("Bed_Leg_FR", -0.95, -0.03, 0.00, 0.31, r_bottom=0.034, r_top=0.042, bevel_width=0.008, mat=mats["wood_rich"]),
        create_beveled_box("Bed_Rail_L", -2.06, -1.98, 0.13, 0.275, -1.735, -0.058, bevel_width=0.015, bevel_segments=3, mat=mats["wood"]),
        create_beveled_box("Bed_Rail_R", -0.98, -0.90, 0.13, 0.275, -1.735, -0.058, bevel_width=0.015, bevel_segments=3, mat=mats["wood"]),
        create_beveled_box("Bed_Rail_Foot", -2.06, -0.90, 0.13, 0.315, -0.06, 0.022, bevel_width=0.016, bevel_segments=3, mat=mats["wood"]),
        create_beveled_box("Bed_FootPanel", -1.94, -1.02, 0.16, 0.285, 0.015, 0.028, bevel_width=0.007, bevel_segments=3, mat=mats["wood_light"]),
        create_beveled_box("Bed_Platform", -2.00, -0.96, 0.15, 0.222, -1.735, -0.058, bevel_width=0.009, mat=mats["wood"]),
        create_beveled_box("Bed_HB_Inset", -1.92, -1.04, 0.36, 0.72, -1.742, -1.726, bevel_width=0.010, bevel_segments=3, mat=mats["wood_light"]),
        create_sphere_gltf("BedFinial_L", -2.01, 0.812, -1.77, 0.048, 0.048, 0.048, mat=mats["wood_rich"]),
        create_sphere_gltf("BedFinial_R", -0.95, 0.812, -1.77, 0.048, 0.048, 0.048, mat=mats["wood_rich"]),
    ]

    bm_hb = bmesh.new()
    nx_hb = 29
    front_bot, front_top, back_bot, back_top = [], [], [], []
    for i in range(nx_hb):
        t = i / (nx_hb - 1)
        xg = -2.03 + t * (-0.93 - (-2.03))
        arch_y = 0.74 + 0.175 * math.sin(t * math.pi)
        front_bot.append(bm_hb.verts.new(g2b(xg, 0.22, -1.74)))
        front_top.append(bm_hb.verts.new(g2b(xg, arch_y, -1.74)))
        back_bot.append(bm_hb.verts.new(g2b(xg, 0.22, -1.82)))
        back_top.append(bm_hb.verts.new(g2b(xg, arch_y, -1.82)))
    for i in range(nx_hb - 1):
        bm_hb.faces.new((front_bot[i], front_bot[i + 1], front_top[i + 1], front_top[i]))
        bm_hb.faces.new((back_top[i], back_top[i + 1], back_bot[i + 1], back_bot[i]))
        bm_hb.faces.new((front_top[i], front_top[i + 1], back_top[i + 1], back_top[i]))
        bm_hb.faces.new((back_bot[i], back_bot[i + 1], front_bot[i + 1], front_bot[i]))
    bm_hb.faces.new((back_bot[0], front_bot[0], front_top[0], back_top[0]))
    bm_hb.faces.new((front_bot[-1], back_bot[-1], back_top[-1], front_top[-1]))
    bmesh.ops.recalc_face_normals(bm_hb, faces=bm_hb.faces[:])
    m_hb = bpy.data.meshes.new("Headboard_Mesh")
    bm_hb.to_mesh(m_hb)
    bm_hb.free()
    hb_obj = link_obj("Bed_Headboard", m_hb, mat=mats["wood"])
    bev_hb = hb_obj.modifiers.new("Bevel", 'BEVEL')
    bev_hb.width = 0.017
    bev_hb.segments = 3
    bev_hb.limit_method = 'ANGLE'
    bev_hb.use_clamp_overlap = True
    apply_all_modifiers(hb_obj)
    uv_box_project(hb_obj)
    frame_parts.append(hb_obj)
    join_objects_into("Bed_Frame", frame_parts, parent=bed_grp)

    # Puffed Quilted Mattress + Topper Seam (top surface STRICTLY Y = 0.390m)
    mattress = create_beveled_box(
        "Bed_Mattress", -2.01, -0.95, 0.220, 0.390, -1.73, -0.04,
        bevel_width=0.046, bevel_segments=5, mat=mats["fabric_cream"], parent=bed_grp, uv_scale=1.35,
    )
    enforce_exact_gltf_y_bounds(mattress, y_min=0.220, y_max=0.390)

    # Plump Propped Organic Pillow (`Bed_Pillow`) centered at (-1.48, 0.452, -1.52), top Y ~ 0.508m (center cradle ~ 0.490m)
    bm_p = bmesh.new()
    bmesh.ops.create_cube(bm_p, size=1.0)
    bmesh.ops.subdivide_edges(bm_p, edges=bm_p.edges[:], cuts=7, use_grid_fill=True)
    bx_p, by_p, bz_p = g2b(-1.48, 0.452, -1.52)
    for v in bm_p.verts:
        ux, uy, uz = v.co.x * 2.0, v.co.y * 2.0, v.co.z * 2.0
        r_edge = max(abs(ux), abs(uy))
        corner_flare = 1.0 + 0.08 * (ux * ux) * (uy * uy)
        r2 = min(1.3, 0.52 * (ux * ux + uy * uy))
        puff = max(0.16, (1.0 - 0.48 * (r2 ** 1.15)))
        piping = 1.0 + 0.045 * math.exp(-((uz / 0.18) ** 2)) * (r_edge ** 2)
        head_r2 = (ux / 0.54) ** 2 + (uy / 0.64) ** 2
        head_dimple = 0.014 * math.exp(-head_r2) if uz > 0 else 0.0
        ang = math.atan2(uy, ux)
        wrinkle = 0.0028 * math.cos(8.0 * ang) * math.exp(-((head_r2 - 0.65) ** 2) / 0.35) if uz > 0 else 0.0
        z_local = uz * 0.072 * puff - head_dimple + wrinkle
        if z_local < -0.062:
            z_local = -0.062 + 0.12 * (z_local + 0.062)
        v.co = Vector((
            bx_p + ux * 0.265 * corner_flare * piping,
            by_p + uy * 0.148 * corner_flare * piping,
            bz_p + z_local,
        ))
    bmesh.ops.recalc_face_normals(bm_p, faces=bm_p.faces[:])
    mp = bpy.data.meshes.new("Bed_Pillow_Mesh")
    bm_p.to_mesh(mp)
    bm_p.free()
    pillow = link_obj("Bed_Pillow", mp, parent=bed_grp, mat=mats["fabric_pillow"])
    sub_p = pillow.modifiers.new("Subsurf", 'SUBSURF')
    sub_p.levels = 1
    apply_all_modifiers(pillow)
    enforce_exact_gltf_y_bounds(pillow, y_min=0.390, y_max=0.508)
    shade_smooth_clean(pillow)
    uv_box_project(pillow, scale=2.1)

    # --- State A: `Bed_Quilt_Folded` (Z in [-0.550, 0.000]) with gravity side-pleat folds ---
    bm_qf = bmesh.new()
    nx_q, nz_q = 28, 16
    q_grid = []
    for iz in range(nz_q):
        tz = iz / (nz_q - 1)
        zg = -0.550 + tz * 0.550
        cuff_bump = 0.014 * math.exp(-(((tz - 0.14) / 0.09) ** 2))
        cloth_ripple = 0.004 * math.sin(tz * 3.5 * math.pi)
        end_taper = math.sin(min(1.0, tz * 5.5) * 0.5 * math.pi) * math.sin(min(1.0, (1.0 - tz) * 5.5) * 0.5 * math.pi)
        row = []
        for ix in range(nx_q):
            s = (ix / (nx_q - 1) - 0.5) * 2.0
            abs_s = abs(s)
            if abs_s <= 0.74:
                u_top = s / 0.74
                xg = -1.48 + u_top * 0.542
                yg = 0.422 + (0.014 * (1.0 - u_top * u_top) + cuff_bump + cloth_ripple) * end_taper
            else:
                u_side = (abs_s - 0.74) / 0.26
                sign = 1.0 if s >= 0 else -1.0
                # Gravity drapery pleat wave along hanging skirt!
                drape_fold = 0.010 * math.sin(tz * 4.5 * math.pi) * (u_side ** 0.8)
                xg = -1.48 + sign * (0.542 + 0.026 * math.sin(u_side * 0.5 * math.pi) + drape_fold)
                yg = 0.422 - 0.170 * (u_side ** 1.22)
            row.append(bm_qf.verts.new(g2b(xg, yg, zg)))
        q_grid.append(row)
    for iz in range(nz_q - 1):
        for ix in range(nx_q - 1):
            bm_qf.faces.new((q_grid[iz][ix], q_grid[iz + 1][ix], q_grid[iz + 1][ix + 1], q_grid[iz][ix + 1]))
    bmesh.ops.recalc_face_normals(bm_qf, faces=bm_qf.faces[:])
    bmesh.ops.solidify(bm_qf, geom=bm_qf.faces[:] + bm_qf.edges[:] + bm_qf.verts[:], thickness=0.026)
    bmesh.ops.recalc_face_normals(bm_qf, faces=bm_qf.faces[:])
    mqf = bpy.data.meshes.new("Bed_Quilt_Folded_Mesh")
    bm_qf.to_mesh(mqf)
    bm_qf.free()
    quilt_folded = link_obj("Bed_Quilt_Folded", mqf, parent=bed_grp, mat=mats["bed_quilt"])
    sub_qf = quilt_folded.modifiers.new("Subsurf", 'SUBSURF')
    sub_qf.levels = 1
    apply_all_modifiers(quilt_folded)
    shade_smooth_clean(quilt_folded)
    uv_box_project(quilt_folded, scale=1.15)

    # --- State B: `Bed_Quilt_Covered` (Sightline-Friendly Ergonomic Calibration!) ---
    # Collar fold pulled back to Z = -1.140 (leaving Z = -1.68..-1.15 completely open for pillow, face, & shoulders!),
    # arching down to Z = -0.050 with cozy low outer peak Y = 0.585m (inner clearance Y >= 0.548m >= 0.545m)
    # so camera sightlines from mobile portrait OrbitControls NEVER block Mochi's sleeping face!
    def covered_profile_v4(s: float, tz: float):
        # tz = 0 at Z = -1.140 (chest collar), tz = 1 at Z = -0.050 (foot)
        zg = -1.140 + tz * (-0.050 - (-1.140))
        if tz < 0.16:
            # Gentle front-collar slope so collar sits slightly lower (~0.565m) than mid-quilt peak (0.585m)
            u_col = tz / 0.16
            z_dome = 0.86 + 0.14 * math.sin(u_col * 0.5 * math.pi)
        elif tz <= 0.72:
            u_mid = (tz - 0.16) / 0.56
            z_dome = 0.96 + 0.04 * math.sin(u_mid * math.pi) + 0.012 * math.sin(tz * 5.0 * math.pi)
        else:
            u_foot = (tz - 0.72) / 0.28
            z_dome = 0.96 * (0.5 * (1.0 + math.cos(u_foot * math.pi))) ** 0.82

        abs_s = abs(s)
        if abs_s <= 0.78:
            u_top = s / 0.78
            xg = -1.48 + u_top * 0.530
            x_arch = max(0.0, math.cos(u_top * 0.5 * math.pi)) ** 0.65
            fold_crease = 0.004 * math.cos(u_top * 3.0 * math.pi + tz * 4.0) * (1.0 - abs(u_top) * 0.5)
            # Inner dome crest reaches 0.398 + 0.162 = 0.560m (>= 0.545m inner clearance!)
            yg = 0.398 + 0.162 * x_arch * z_dome + fold_crease
        else:
            u_side = (abs_s - 0.78) / 0.22
            sign = 1.0 if s >= 0 else -1.0
            drape_wave = 0.008 * math.sin(tz * 6.0 * math.pi) * u_side
            xg = -1.48 + sign * (0.530 + 0.025 * math.sin(u_side * 0.5 * math.pi) + drape_wave)
            yg = 0.398 - 0.148 * (u_side ** 1.18)
        return xg, yg, zg

    def build_two_shell_cloth(name_c: str, nx_g: int, nz_g: int, tz0: float, tz1: float, y_lift: float, thick: float, mat_c):
        """Build a manifold 2-shell puffed duvet/cuff mesh directly from `covered_profile_v4` (zero solidify miter spikes!)."""
        bm_s = bmesh.new()
        top_g, bot_g = [], []
        for iz in range(nz_g):
            u_z = iz / (nz_g - 1)
            tz = tz0 + u_z * (tz1 - tz0)
            cuff_extra = (0.008 * math.sin(u_z * math.pi)) if y_lift > 0.0 else 0.0
            r_top, r_bot = [], []
            for ix in range(nx_g):
                s = (ix / (nx_g - 1) - 0.5) * 2.0
                xg, yg, zg = covered_profile_v4(s, tz)
                yg_in = yg + y_lift + cuff_extra
                side_w = max(0.0, (abs(s) - 0.72) / 0.28)
                sign = 1.0 if s >= 0 else -1.0
                dx_out = sign * thick * 0.75 * side_w
                dy_out = thick * (1.0 - 0.55 * side_w)
                r_bot.append(bm_s.verts.new(g2b(xg, yg_in, zg)))
                r_top.append(bm_s.verts.new(g2b(xg + dx_out, yg_in + dy_out, zg)))
            top_g.append(r_top)
            bot_g.append(r_bot)

        for iz in range(nz_g - 1):
            for ix in range(nx_g - 1):
                bm_s.faces.new((top_g[iz][ix], top_g[iz][ix + 1], top_g[iz + 1][ix + 1], top_g[iz + 1][ix]))
                bm_s.faces.new((bot_g[iz][ix + 1], bot_g[iz][ix], bot_g[iz + 1][ix], bot_g[iz + 1][ix + 1]))
        for ix in range(nx_g - 1):
            bm_s.faces.new((bot_g[0][ix], bot_g[0][ix + 1], top_g[0][ix + 1], top_g[0][ix]))
            bm_s.faces.new((top_g[-1][ix], top_g[-1][ix + 1], bot_g[-1][ix + 1], bot_g[-1][ix]))
        for iz in range(nz_g - 1):
            bm_s.faces.new((top_g[iz][0], bot_g[iz][0], bot_g[iz + 1][0], top_g[iz + 1][0]))
            bm_s.faces.new((bot_g[iz][-1], top_g[iz][-1], top_g[iz + 1][-1], bot_g[iz + 1][-1]))

        bmesh.ops.recalc_face_normals(bm_s, faces=bm_s.faces[:])
        ms = bpy.data.meshes.new(name_c + "_Mesh")
        bm_s.to_mesh(ms)
        bm_s.free()
        obj_s = link_obj(name_c, ms, mat=mat_c)
        shade_smooth_clean(obj_s)
        uv_box_project(obj_s, scale=1.2)
        return obj_s

    qc_main = build_two_shell_cloth("QuiltCovered_Main", nx_g=38, nz_g=28, tz0=0.055, tz1=1.000, y_lift=0.000, thick=0.021, mat_c=mats["bed_quilt"])
    qc_cuff = build_two_shell_cloth("QuiltCovered_Cuff", nx_g=36, nz_g=10, tz0=0.000, tz1=0.125, y_lift=0.015, thick=0.012, mat_c=mats["quilt_collar"])

    quilt_covered = join_objects_into("Bed_Quilt_Covered", [qc_main, qc_cuff], parent=bed_grp)
    enforce_exact_gltf_y_bounds(quilt_covered, y_min=0.250, y_max=0.585)


# ---------------------------------------------------------------------------
# 3. Left-Wall Warm Study Desk + Arched Journal + Cushioned Stool (`Desk_Group`)
# ---------------------------------------------------------------------------

def build_desk_area(mats: dict):
    desk_grp = make_empty("Desk_Group")

    top_slab = create_beveled_box(
        "Desk_Top_Part", -2.12, -1.44, 0.576, 0.620, 0.45, 1.55,
        bevel_width=0.016, bevel_segments=4, mat=mats["wood"],
    )
    enforce_exact_gltf_y_bounds(top_slab, y_min=0.576, y_max=0.620)

    desk_parts = [
        top_slab,
        create_cylinder_gltf("Desk_Leg_BL", -2.06, 0.51, 0.00, 0.58, r_bottom=0.022, r_top=0.033, bevel_width=0.006, mat=mats["wood_rich"]),
        create_cylinder_gltf("Desk_Leg_BR", -2.06, 1.49, 0.00, 0.58, r_bottom=0.022, r_top=0.033, bevel_width=0.006, mat=mats["wood_rich"]),
        create_cylinder_gltf("Desk_Leg_FL", -1.50, 0.51, 0.00, 0.58, r_bottom=0.022, r_top=0.033, bevel_width=0.006, mat=mats["wood_rich"]),
        create_cylinder_gltf("Desk_Leg_FR", -1.50, 1.49, 0.00, 0.58, r_bottom=0.022, r_top=0.033, bevel_width=0.006, mat=mats["wood_rich"]),
        create_beveled_box("Desk_Drawer_Box", -2.05, -1.48, 0.455, 0.576, 0.49, 0.80, bevel_width=0.009, bevel_segments=3, mat=mats["wood_light"]),
        create_beveled_box("Desk_Drawer_Face", -1.485, -1.460, 0.465, 0.566, 0.505, 0.785, bevel_width=0.008, bevel_segments=3, mat=mats["wood"]),
        create_beveled_box("Desk_Apron_Front", -1.51, -1.48, 0.535, 0.576, 0.80, 1.49, bevel_width=0.007, bevel_segments=3, mat=mats["wood"]),
        create_beveled_box("Desk_Apron_Back", -2.08, -2.04, 0.510, 0.576, 0.51, 1.49, bevel_width=0.007, bevel_segments=3, mat=mats["wood"]),
        create_sphere_gltf("Desk_BrassPull", -1.450, 0.515, 0.645, 0.016, 0.016, 0.016, mat=mats["brass"]),
    ]
    desk_table = join_objects_into("Desk_Table", desk_parts, parent=desk_grp)
    enforce_exact_gltf_y_bounds(desk_table, y_min=0.000, y_max=0.620)

    # Warm Pleated-Shade Ceramic & Curved-Stem Study Lamp
    stem_pts = [(-1.88, 0.750, 0.62), (-1.895, 0.805, 0.62), (-1.88, 0.865, 0.62)]
    lamp_parts = [
        create_cylinder_gltf("Lamp_WoodFoot", -1.88, 0.62, 0.620, 0.640, r_bottom=0.068, r_top=0.062, mat=mats["wood_rich"]),
        create_cylinder_gltf("Lamp_CeramicBody", -1.88, 0.62, 0.638, 0.755, r_bottom=0.058, r_top=0.032, mat=mats["lamp_base"]),
        create_tube_along_gltf_points("Lamp_BrassNeck", stem_pts, radius=0.011, mat=mats["brass"]),
    ]
    bm_sh = bmesh.new()
    n_pleats = 40
    bot_ring, top_ring = [], []
    bx_l, by_l, _ = g2b(-1.88, 0.0, 0.62)
    for i in range(n_pleats):
        ang = (i / n_pleats) * 2.0 * math.pi
        pleat = 1.0 + 0.055 * (1.0 if i % 2 == 0 else -1.0)
        rb, rt = 0.106 * pleat, 0.062 * pleat
        bot_ring.append(bm_sh.verts.new((bx_l + math.cos(ang) * rb, by_l + math.sin(ang) * rb, 0.825)))
        top_ring.append(bm_sh.verts.new((bx_l + math.cos(ang) * rt, by_l + math.sin(ang) * rt, 0.960)))
    for i in range(n_pleats):
        inext = (i + 1) % n_pleats
        bm_sh.faces.new((bot_ring[i], bot_ring[inext], top_ring[inext], top_ring[i]))
    bmesh.ops.recalc_face_normals(bm_sh, faces=bm_sh.faces[:])
    bmesh.ops.solidify(bm_sh, geom=bm_sh.faces[:] + bm_sh.edges[:] + bm_sh.verts[:], thickness=0.008)
    bmesh.ops.recalc_face_normals(bm_sh, faces=bm_sh.faces[:])
    m_sh = bpy.data.meshes.new("LampShade_Mesh")
    bm_sh.to_mesh(m_sh)
    bm_sh.free()
    lamp_parts.append(link_obj("Lamp_PleatedShade", m_sh, mat=mats["lamp_shade"]))
    desk_lamp = join_objects_into("Desk_Lamp", lamp_parts, parent=desk_grp)
    enforce_exact_gltf_y_bounds(desk_lamp, y_min=0.620, y_max=0.960)

    # Open Two-Page Arched Illustrated Journal (`Desk_Notebook`)
    nb_cover = create_beveled_box("Notebook_Cover", -1.78, -1.52, 0.620, 0.627, 0.83, 1.17, bevel_width=0.003, mat=mats["terracotta"])
    bm_np = bmesh.new()
    nx_np, nz_np = 10, 22
    np_grid = []
    for iz in range(nz_np):
        tz = iz / (nz_np - 1)  # 0..1 across left & right pages
        zg = 0.84 + tz * (1.16 - 0.84)
        # Double-arch open book page curvature dipping gently into center spine (tz = 0.5)
        page_arch = 0.006 * abs(math.sin((tz - 0.5) * 2.0 * math.pi))
        row = []
        for ix in range(nx_np):
            tx = ix / (nx_np - 1)
            xg = -1.77 + tx * (-1.53 - (-1.77))
            row.append(bm_np.verts.new(g2b(xg, 0.631 + page_arch, zg)))
        np_grid.append(row)
    for iz in range(nz_np - 1):
        for ix in range(nx_np - 1):
            bm_np.faces.new((np_grid[iz][ix], np_grid[iz + 1][ix], np_grid[iz + 1][ix + 1], np_grid[iz][ix + 1]))
    bmesh.ops.recalc_face_normals(bm_np, faces=bm_np.faces[:])
    bmesh.ops.solidify(bm_np, geom=bm_np.faces[:] + bm_np.edges[:] + bm_np.verts[:], thickness=0.005)
    bmesh.ops.recalc_face_normals(bm_np, faces=bm_np.faces[:])
    m_np = bpy.data.meshes.new("NotebookPages_Mesh")
    bm_np.to_mesh(m_np)
    bm_np.free()
    nb_pages = link_obj("Notebook_Pages", m_np, mat=mats["notebook"])
    uv_nb = ensure_uv(nb_pages.data)
    mw_nb = nb_pages.matrix_world
    for poly in nb_pages.data.polygons:
        for li in poly.loop_indices:
            wco = mw_nb @ nb_pages.data.vertices[nb_pages.data.loops[li].vertex_index].co
            xg, zg = wco.x, -wco.y
            u = (1.16 - zg) / (1.16 - 0.84)
            v = (-1.53 - xg) / (-1.53 - (-1.77))
            uv_nb.data[li].uv = (max(0.0, min(1.0, u)), max(0.0, min(1.0, v)))
    join_objects_into("Desk_Notebook", [nb_pages, nb_cover], parent=desk_grp)

    # Pen Holder, Colored Pencils, Cork Coaster, & Sculpted-Handle Ceramic Mug
    handle_pts = [
        (-1.94, 0.678, 1.150), (-1.94, 0.676, 1.174),
        (-1.94, 0.656, 1.180), (-1.94, 0.638, 1.172), (-1.94, 0.636, 1.150),
    ]
    prop_parts = [
        create_cylinder_gltf("PenCup_Body", -1.96, 0.84, 0.620, 0.706, r_bottom=0.032, r_top=0.036, bevel_width=0.005, mat=mats["wood_rich"]),
        create_cylinder_gltf("Pencil_1", -1.97, 0.83, 0.64, 0.758, r_bottom=0.0045, r_top=0.0045, segments=12, bevel_width=0.001, mat=mats["book_rose"]),
        create_cylinder_gltf("Pencil_2", -1.95, 0.85, 0.64, 0.768, r_bottom=0.0045, r_top=0.0045, segments=12, bevel_width=0.001, mat=mats["book_sage"]),
        create_cylinder_gltf("Pencil_3", -1.96, 0.835, 0.64, 0.750, r_bottom=0.0045, r_top=0.0045, segments=12, bevel_width=0.001, mat=mats["book_butter"]),
        create_cylinder_gltf("Mug_CorkCoaster", -1.94, 1.12, 0.620, 0.626, r_bottom=0.045, r_top=0.044, segments=28, bevel_width=0.002, mat=mats["cork"]),
        create_cylinder_gltf("Mug_Body", -1.94, 1.12, 0.625, 0.695, r_bottom=0.032, r_top=0.036, bevel_width=0.004, mat=mats["lamp_base"]),
        create_cylinder_gltf("Mug_Cocoa", -1.94, 1.12, 0.678, 0.688, r_bottom=0.030, r_top=0.030, bevel_width=0.001, mat=mats["cocoa_drink"]),
        create_tube_along_gltf_points("Mug_HandleTube", handle_pts, radius=0.0055, mat=mats["lamp_base"]),
    ]
    join_objects_into("Desk_Props", prop_parts, parent=desk_grp)

    # Cushioned Study Stool (`Desk_Stool`, top strictly Y = 0.340m)
    stool_seat = create_cylinder_gltf(
        "Stool_SeatPad", -1.18, 1.00, 0.272, 0.340,
        r_bottom=0.188, r_top=0.184, segments=32, bevel_width=0.026, mat=mats["fabric_cream"],
    )
    enforce_exact_gltf_y_bounds(stool_seat, y_min=0.272, y_max=0.340)
    stool_base_plate = create_cylinder_gltf(
        "Stool_WoodPlate", -1.18, 1.00, 0.246, 0.274,
        r_bottom=0.172, r_top=0.180, segments=32, bevel_width=0.008, mat=mats["wood"],
    )
    stool_parts = [stool_seat, stool_base_plate]
    for leg_i in range(4):
        ang = math.radians(45.0 + leg_i * 90.0)
        p_top = (-1.18 + math.cos(ang) * 0.125, 0.255, 1.00 + math.sin(ang) * 0.125)
        p_bot = (-1.18 + math.cos(ang) * 0.165, 0.004, 1.00 + math.sin(ang) * 0.165)
        stool_parts.append(create_tube_along_gltf_points(f"StoolLeg_{leg_i}", [p_top, p_bot], radius=0.022, mat=mats["wood_rich"], ring_sides=16, taper_end=0.76))
    stool_parts.append(create_cylinder_gltf("Stool_CrossA", -1.18, 1.00, 0.095, 0.115, r_bottom=0.145, r_top=0.145, segments=24, bevel_width=0.006, mat=mats["wood"]))
    desk_stool = join_objects_into("Desk_Stool", stool_parts, parent=desk_grp)
    enforce_exact_gltf_y_bounds(desk_stool, y_min=0.000, y_max=0.340)


# ---------------------------------------------------------------------------
# 4. Right-Wall Pastel PC Gaming Station (`PC_Desk_Group`) with Mechanical Keycap Rows
# ---------------------------------------------------------------------------

def build_pc_gaming_station(mats: dict):
    pc_grp = make_empty("PC_Desk_Group")

    pc_top = create_beveled_box(
        "PC_Desk_TopSlab", 1.46, 2.14, 0.598, 0.640, -0.12, 1.22,
        bevel_width=0.016, bevel_segments=4, mat=mats["pc_cream"],
    )
    enforce_exact_gltf_y_bounds(pc_top, y_min=0.598, y_max=0.640)
    pc_edge_trim = create_beveled_box(
        "PC_Desk_PinkTrim", 1.458, 2.142, 0.606, 0.626, -0.122, 1.222,
        bevel_width=0.006, bevel_segments=3, mat=mats["pc_pink"],
    )
    pc_desk_parts = [
        pc_top, pc_edge_trim,
        create_cylinder_gltf("PC_Leg_FL", 1.53, -0.04, 0.02, 0.60, r_bottom=0.024, r_top=0.028, mat=mats["pc_cream"]),
        create_cylinder_gltf("PC_Leg_BL", 2.07, -0.04, 0.02, 0.60, r_bottom=0.024, r_top=0.028, mat=mats["pc_cream"]),
        create_cylinder_gltf("PC_Leg_FR", 1.53, 1.14, 0.02, 0.60, r_bottom=0.024, r_top=0.028, mat=mats["pc_cream"]),
        create_cylinder_gltf("PC_Leg_BR", 2.07, 1.14, 0.02, 0.60, r_bottom=0.024, r_top=0.028, mat=mats["pc_cream"]),
        create_cylinder_gltf("PC_Foot_FL", 1.53, -0.04, 0.00, 0.022, r_bottom=0.032, r_top=0.030, mat=mats["pc_pink"]),
        create_cylinder_gltf("PC_Foot_BL", 2.07, -0.04, 0.00, 0.022, r_bottom=0.032, r_top=0.030, mat=mats["pc_pink"]),
        create_cylinder_gltf("PC_Foot_FR", 1.53, 1.14, 0.00, 0.022, r_bottom=0.032, r_top=0.030, mat=mats["pc_pink"]),
        create_cylinder_gltf("PC_Foot_BR", 2.07, 1.14, 0.00, 0.022, r_bottom=0.032, r_top=0.030, mat=mats["pc_pink"]),
        create_beveled_box("PC_SideBar_L", 1.53, 2.07, 0.08, 0.11, -0.055, -0.025, bevel_width=0.007, mat=mats["pc_cream"]),
        create_beveled_box("PC_SideBar_R", 1.53, 2.07, 0.08, 0.11, 1.125, 1.155, bevel_width=0.007, mat=mats["pc_cream"]),
    ]
    pc_table = join_objects_into("PC_Desk_Table", pc_desk_parts, parent=pc_grp)
    enforce_exact_gltf_y_bounds(pc_table, y_min=0.000, y_max=0.640)

    # Curved Bezel-less Widescreen Monitor + Vibrant RPG Screen
    mon_parts = [
        create_beveled_box("Mon_StandBase", 1.80, 1.98, 0.640, 0.654, 0.42, 0.68, bevel_width=0.007, bevel_segments=3, mat=mats["pc_pink"]),
        create_cylinder_gltf("Mon_StandNeck", 1.93, 0.55, 0.650, 0.94, r_bottom=0.024, r_top=0.020, mat=mats["pc_cream"]),
        create_beveled_box("Mon_StandArm", 1.86, 1.94, 0.90, 0.95, 0.52, 0.58, bevel_width=0.008, bevel_segments=3, mat=mats["pc_pink"]),
    ]
    bm_mc, bm_ms = bmesh.new(), bmesh.new()
    nz_m, ny_m = 26, 8
    c_front, c_back, s_grid = [], [], []
    for iy in range(ny_m):
        ty = iy / (ny_m - 1)
        yg_c = 0.765 + ty * (1.140 - 0.765)
        yg_s = 0.778 + ty * (1.128 - 0.778)
        rf, rb, rs = [], [], []
        for iz in range(nz_m):
            tz = iz / (nz_m - 1)
            u_z = (tz - 0.5) * 2.0
            zg_c = 0.55 + u_z * 0.345
            zg_s = 0.55 + u_z * 0.334
            curve_x = 1.875 - 0.040 * (u_z * u_z)
            rf.append(bm_mc.verts.new(g2b(curve_x, yg_c, zg_c)))
            rb.append(bm_mc.verts.new(g2b(curve_x + 0.032, yg_c, zg_c)))
            rs.append(bm_ms.verts.new(g2b(curve_x - 0.003, yg_s, zg_s)))
        c_front.append(rf)
        c_back.append(rb)
        s_grid.append(rs)

    for iy in range(ny_m - 1):
        for iz in range(nz_m - 1):
            bm_mc.faces.new((c_front[iy][iz], c_front[iy][iz + 1], c_front[iy + 1][iz + 1], c_front[iy + 1][iz]))
            bm_mc.faces.new((c_back[iy][iz + 1], c_back[iy][iz], c_back[iy + 1][iz], c_back[iy + 1][iz + 1]))
            bm_ms.faces.new((s_grid[iy][iz], s_grid[iy][iz + 1], s_grid[iy + 1][iz + 1], s_grid[iy + 1][iz]))
    for iz in range(nz_m - 1):
        bm_mc.faces.new((c_front[-1][iz], c_front[-1][iz + 1], c_back[-1][iz + 1], c_back[-1][iz]))
        bm_mc.faces.new((c_back[0][iz], c_back[0][iz + 1], c_front[0][iz + 1], c_front[0][iz]))
    for iy in range(ny_m - 1):
        bm_mc.faces.new((c_back[iy][0], c_front[iy][0], c_front[iy + 1][0], c_back[iy + 1][0]))
        bm_mc.faces.new((c_front[iy][-1], c_back[iy][-1], c_back[iy + 1][-1], c_front[iy + 1][-1]))

    bmesh.ops.recalc_face_normals(bm_mc, faces=bm_mc.faces[:])
    for f in bm_ms.faces:
        if f.normal.x > 0:
            f.normal_flip()

    mmc = bpy.data.meshes.new("PC_MonitorChassis_Mesh")
    bm_mc.to_mesh(mmc)
    bm_mc.free()
    mon_chassis = link_obj("Mon_Chassis", mmc, mat=mats["pc_cream"])
    uv_box_project(mon_chassis)
    mon_parts.append(mon_chassis)
    join_objects_into("PC_Monitor", mon_parts, parent=pc_grp)

    mms = bpy.data.meshes.new("PC_Monitor_Screen_Mesh")
    bm_ms.to_mesh(mms)
    bm_ms.free()
    mon_screen = link_obj("PC_Monitor_Screen", mms, parent=pc_grp, mat=mats["pc_screen"])
    shade_smooth_clean(mon_screen)
    uv_ms = ensure_uv(mon_screen.data)
    mw_ms = mon_screen.matrix_world
    for poly in mon_screen.data.polygons:
        for li in poly.loop_indices:
            wco = mw_ms @ mon_screen.data.vertices[mon_screen.data.loops[li].vertex_index].co
            yg, zg = wco.z, -wco.y
            u = (zg - 0.216) / (0.884 - 0.216)
            v = (yg - 0.778) / (1.128 - 0.778)
            uv_ms.data[li].uv = (max(0.0, min(1.0, u)), max(0.0, min(1.0, v)))

    # Mechanical Keyboard with 5 Sculpted Individual Keycap Rows + Desk Mat + Ergonomic Mouse!
    periph_parts = [
        create_beveled_box("PC_DeskMat", 1.50, 1.78, 0.640, 0.644, 0.19, 0.86, bevel_width=0.014, mat=mats["pc_mat_berry"]),
        create_beveled_box("KB_Case", 1.555, 1.690, 0.644, 0.659, 0.275, 0.605, bevel_width=0.006, bevel_segments=3, mat=mats["pc_cream"]),
        create_beveled_box("KB_RGBStrip", 1.553, 1.692, 0.646, 0.650, 0.273, 0.607, bevel_width=0.002, mat=mats["neon_mint"]),
    ]
    # 5 rows x 12 columns of sculpted beveled mechanical keycaps (slight ergonomic stair-step height!)
    for r_i in range(5):
        kx0 = 1.662 - r_i * 0.022
        kx1 = kx0 + 0.018
        ky_top = 0.669 - r_i * 0.0008
        if r_i == 4:
            # Bottom modifier + spacebar row
            for c_i, (z0_k, z1_k, is_acc) in enumerate([
                (0.290, 0.325, True), (0.328, 0.360, False),
                (0.363, 0.502, True),  # Pastel berry-pink spacebar!
                (0.505, 0.542, False), (0.545, 0.590, True),
            ]):
                kmat = mats["pc_pink"] if is_acc else mats["fabric_pillow"]
                periph_parts.append(create_beveled_box(f"KB_Key_R4_{c_i}", kx0, kx1, 0.658, ky_top, z0_k, z1_k, bevel_width=0.0025, bevel_segments=2, mat=kmat))
        else:
            n_keys = 12
            z_span = (0.590 - 0.290) / n_keys
            for c_i in range(n_keys):
                kz0 = 0.290 + c_i * z_span + 0.0015
                kz1 = 0.290 + (c_i + 1) * z_span - 0.0015
                is_accent = (r_i == 0 and c_i == 0) or (r_i == 2 and c_i == 11) or (c_i >= 10 and r_i == 3)
                kmat = mats["pc_pink"] if is_accent else mats["fabric_pillow"]
                periph_parts.append(create_beveled_box(f"KB_Key_{r_i}_{c_i}", kx0, kx1, 0.658, ky_top, kz0, kz1, bevel_width=0.0025, bevel_segments=2, mat=kmat))

    # Ergonomic Wireless Gaming Mouse
    periph_parts.extend([
        create_sphere_gltf("PC_MouseBody", 1.62, 0.653, 0.74, 0.050, 0.021, 0.032, mat=mats["pc_cream"]),
        create_sphere_gltf("PC_MousePalmAccent", 1.602, 0.658, 0.74, 0.026, 0.015, 0.025, mat=mats["pc_pink"]),
        create_sphere_gltf("PC_MouseWheel", 1.648, 0.667, 0.74, 0.010, 0.007, 0.005, mat=mats["pc_pink"]),
    ])
    join_objects_into("PC_Peripherals", periph_parts, parent=pc_grp)

    # Glass-Side Mini-ITX PC Tower (`PC_Tower`)
    tower_parts = [
        create_beveled_box("Tower_Bottom", 1.72, 2.04, 0.640, 0.675, 0.94, 1.12, bevel_width=0.008, bevel_segments=3, mat=mats["pc_cream"]),
        create_beveled_box("Tower_Top", 1.72, 2.04, 0.950, 0.980, 0.94, 1.12, bevel_width=0.008, bevel_segments=3, mat=mats["pc_pink"]),
        create_beveled_box("Tower_BackWall", 1.72, 2.04, 0.670, 0.955, 1.08, 1.12, bevel_width=0.006, mat=mats["pc_cream"]),
        create_beveled_box("Tower_RearIO", 2.00, 2.04, 0.670, 0.955, 0.94, 1.09, bevel_width=0.006, mat=mats["pc_cream"]),
        create_beveled_box("Tower_FrontMesh", 1.72, 1.755, 0.670, 0.955, 0.94, 1.09, bevel_width=0.006, mat=mats["pc_cream"]),
        create_sphere_gltf("Tower_FanPink", 1.745, 0.86, 1.02, 0.012, 0.052, 0.052, mat=mats["neon_pink"]),
        create_sphere_gltf("Tower_FanMint", 1.745, 0.74, 1.02, 0.012, 0.052, 0.052, mat=mats["neon_mint"]),
        create_beveled_box("Tower_GPU", 1.79, 1.98, 0.76, 0.80, 0.98, 1.07, bevel_width=0.005, mat=mats["pc_pink"]),
        create_beveled_box("Tower_CoolerPump", 1.84, 1.90, 0.84, 0.89, 1.04, 1.08, bevel_width=0.005, mat=mats["neon_mint"]),
        create_beveled_box("Tower_RAM1", 1.91, 1.925, 0.83, 0.91, 1.04, 1.07, bevel_width=0.002, mat=mats["neon_pink"]),
        create_beveled_box("Tower_RAM2", 1.935, 1.950, 0.83, 0.91, 1.04, 1.07, bevel_width=0.002, mat=mats["neon_mint"]),
        create_beveled_box("Tower_SideGlass", 1.755, 2.00, 0.675, 0.950, 0.942, 0.950, bevel_width=0.0, mat=mats["pc_glass"]),
    ]
    join_objects_into("PC_Tower", tower_parts, parent=pc_grp)

    # Headphone Stand + Removable `PC_Headset_OnStand`
    stand_parts = [
        create_cylinder_gltf("HS_Base", 1.66, 0.02, 0.640, 0.656, r_bottom=0.058, r_top=0.052, mat=mats["pc_pink"]),
        create_cylinder_gltf("HS_Stem", 1.66, 0.02, 0.654, 0.870, r_bottom=0.010, r_top=0.009, mat=mats["pc_cream"]),
        create_beveled_box("HS_Cradle", 1.635, 1.685, 0.862, 0.880, -0.015, 0.055, bevel_width=0.006, mat=mats["pc_pink"]),
    ]
    hs_stand = join_objects_into("PC_Headset_Stand", stand_parts, parent=pc_grp)

    band_pts = [(1.66, 0.79 + math.sin(math.pi * (bi / 18.0)) * 0.095, 0.02 - math.cos(math.pi * (bi / 18.0)) * 0.072) for bi in range(19)]
    headset_parts = [
        create_tube_along_gltf_points("HSet_Band", band_pts, radius=0.012, mat=mats["pc_cream"]),
        create_sphere_gltf("HSet_CupL", 1.66, 0.765, -0.052, 0.036, 0.046, 0.024, mat=mats["pc_pink"]),
        create_sphere_gltf("HSet_CupR", 1.66, 0.765, 0.092, 0.036, 0.046, 0.024, mat=mats["pc_pink"]),
        create_sphere_gltf("HSet_PadL", 1.66, 0.765, -0.036, 0.032, 0.042, 0.014, mat=mats["pc_cream"]),
        create_sphere_gltf("HSet_PadR", 1.66, 0.765, 0.076, 0.032, 0.042, 0.014, mat=mats["pc_cream"]),
        create_sphere_gltf("HSet_GlowL", 1.66, 0.765, -0.068, 0.022, 0.028, 0.006, mat=mats["neon_pink"]),
        create_sphere_gltf("HSet_GlowR", 1.66, 0.765, 0.108, 0.022, 0.028, 0.006, mat=mats["neon_pink"]),
        create_cylinder_gltf("HSet_CatEarL", 1.66, -0.026, 0.872, 0.924, r_bottom=0.022, r_top=0.003, segments=14, bevel_width=0.002, mat=mats["pc_pink"]),
        create_cylinder_gltf("HSet_CatEarR", 1.66, 0.066, 0.872, 0.924, r_bottom=0.022, r_top=0.003, segments=14, bevel_width=0.002, mat=mats["pc_pink"]),
        create_sphere_gltf("HSet_CatGlowL", 1.646, 0.892, -0.026, 0.006, 0.014, 0.010, mat=mats["neon_pink"]),
        create_sphere_gltf("HSet_CatGlowR", 1.646, 0.892, 0.066, 0.006, 0.014, 0.010, mat=mats["neon_pink"]),
    ]
    join_objects_into("PC_Headset_OnStand", headset_parts, parent=hs_stand)

    # Low-Back Petal Swivel Gaming Chair (`PC_GamingChair`, seat top Y = 0.360m, maxY <= 0.685m)
    chair_seat = create_cylinder_gltf(
        "Chair_SeatCushion", 1.145, 0.55, 0.302, 0.360,
        r_bottom=0.176, r_top=0.204, segments=32, bevel_width=0.024, mat=mats["pc_cream"], cap_tris=True,
    )
    for v in chair_seat.data.vertices:
        if v.co.x > 1.26 and v.co.z < 0.348:
            t_under = (0.348 - v.co.z) / (0.348 - 0.302)
            v.co.x -= 0.022 * max(0.0, min(1.0, t_under))
    chair_seat.data.update()
    enforce_exact_gltf_y_bounds(chair_seat, y_min=0.302, y_max=0.360)

    chair_parts = [
        chair_seat,
        create_cylinder_gltf("Chair_UnderPan", 1.135, 0.55, 0.274, 0.304, r_bottom=0.125, r_top=0.158, mat=mats["pc_pink"]),
        create_cylinder_gltf("Chair_GasLift", 1.145, 0.55, 0.095, 0.278, r_bottom=0.024, r_top=0.022, mat=mats["pc_cream"]),
        create_cylinder_gltf("Chair_Hub", 1.145, 0.55, 0.055, 0.105, r_bottom=0.045, r_top=0.036, mat=mats["pc_pink"]),
    ]
    for li in range(5):
        ang = (li / 5.0) * 2.0 * math.pi
        wx, wz = 1.145 + math.cos(ang) * 0.205, 0.55 + math.sin(ang) * 0.205
        chair_parts.append(create_tube_along_gltf_points(f"Chair_StarLeg_{li}", [(1.145, 0.085, 0.55), (wx, 0.042, wz)], radius=0.015, mat=mats["pc_cream"]))
        chair_parts.append(create_sphere_gltf(f"Chair_Caster_{li}", wx, 0.021, wz, 0.021, 0.021, 0.021, mat=mats["pc_pink"]))

    petal_specs = [
        (0.0, 0.668, 0.112, 0.194, 0.043),
        (-0.58, 0.625, 0.104, 0.202, 0.033),
        (+0.58, 0.625, 0.104, 0.202, 0.033),
    ]
    for pi, (ang_off, top_y, pw, arc_r, thick_x) in enumerate(petal_specs):
        theta = math.pi + ang_off
        px, pz = 1.15 + math.cos(theta) * arc_r, 0.55 + math.sin(theta) * arc_r
        mid_y, half_h = 0.5 * (0.34 + top_y), 0.5 * (top_y - 0.34)
        bm_pt = bmesh.new()
        bmesh.ops.create_uvsphere(bm_pt, u_segments=22, v_segments=16, radius=1.0)
        rot_z = Euler((0.0, 0.0, -ang_off), 'XYZ').to_matrix()
        center_pt = Vector(g2b(px, mid_y, pz))
        for v in bm_pt.verts:
            lx = v.co.x * thick_x - v.co.z * 0.022
            ly = v.co.y * pw
            lz = v.co.z * half_h
            v.co = center_pt + (rot_z @ Vector((lx, ly, lz)))
        bmesh.ops.recalc_face_normals(bm_pt, faces=bm_pt.faces[:])
        mpt = bpy.data.meshes.new(f"Chair_Petal_{pi}_Mesh")
        bm_pt.to_mesh(mpt)
        bm_pt.free()
        p_obj = link_obj(f"Chair_Petal_{pi}", mpt, mat=mats["pc_pink"] if pi == 0 else mats["pc_cream"])
        shade_smooth_clean(p_obj)
        uv_box_project(p_obj)
        chair_parts.append(p_obj)

    pc_chair = join_objects_into("PC_GamingChair", chair_parts, parent=pc_grp)
    enforce_exact_gltf_y_bounds(pc_chair, y_min=0.000)


# ---------------------------------------------------------------------------
# 5. Wardrobe, Floating Shelf, Bouclé Rug, Tufted Cushion, & Sculpted Monstera / Decor
# ---------------------------------------------------------------------------

def build_wardrobe(mats: dict):
    ward_grp = make_empty("Wardrobe_Group")
    w_parts = [
        create_cylinder_gltf("Ward_Foot_1", 1.61, -1.77, 0.00, 0.08, r_bottom=0.028, r_top=0.038, mat=mats["wood_rich"]),
        create_cylinder_gltf("Ward_Foot_2", 2.07, -1.77, 0.00, 0.08, r_bottom=0.028, r_top=0.038, mat=mats["wood_rich"]),
        create_cylinder_gltf("Ward_Foot_3", 1.61, -1.13, 0.00, 0.08, r_bottom=0.028, r_top=0.038, mat=mats["wood_rich"]),
        create_cylinder_gltf("Ward_Foot_4", 2.07, -1.13, 0.00, 0.08, r_bottom=0.028, r_top=0.038, mat=mats["wood_rich"]),
        create_beveled_box("Ward_Plinth", 1.558, 2.136, 0.07, 0.12, -1.835, -1.065, bevel_width=0.011, bevel_segments=3, mat=mats["wood_rich"]),
        create_beveled_box("Ward_Carcass", 1.575, 2.132, 0.12, 1.77, -1.83, -1.07, bevel_width=0.015, bevel_segments=3, mat=mats["wood"]),
        create_beveled_box("Ward_SeamBack", 1.570, 1.578, 0.135, 1.735, -1.805, -1.095, bevel_width=0.003, mat=mats["wood_seam"]),
        create_beveled_box("Ward_BotDrawer", 1.556, 1.576, 0.14, 0.365, -1.80, -1.10, bevel_width=0.009, bevel_segments=3, mat=mats["wood_light"]),
        create_beveled_box("Ward_Door_L", 1.556, 1.576, 0.385, 1.73, -1.80, -1.456, bevel_width=0.009, bevel_segments=3, mat=mats["wood_light"]),
        create_beveled_box("Ward_Door_R", 1.556, 1.576, 0.385, 1.73, -1.444, -1.10, bevel_width=0.009, bevel_segments=3, mat=mats["wood_light"]),
        create_beveled_box("Ward_DoorPanel_L", 1.550, 1.562, 0.455, 1.66, -1.75, -1.505, bevel_width=0.007, bevel_segments=3, mat=mats["wood_rich"]),
        create_beveled_box("Ward_DoorPanel_R", 1.550, 1.562, 0.455, 1.66, -1.395, -1.15, bevel_width=0.007, bevel_segments=3, mat=mats["wood_rich"]),
        create_beveled_box("Ward_SideTrim_Z_Top", 1.62, 2.08, 0.42, 1.69, -1.076, -1.060, bevel_width=0.007, mat=mats["wood_light"]),
        create_beveled_box("Ward_SideTrim_Z_Bot", 1.62, 2.08, 0.16, 0.36, -1.076, -1.060, bevel_width=0.007, mat=mats["wood_light"]),
        create_beveled_box("Ward_SideTrim_X", 2.125, 2.140, 0.20, 1.69, -1.78, -1.12, bevel_width=0.007, mat=mats["wood_light"]),
    ]
    bm_cr = bmesh.new()
    nz_cr = 23
    f_bot, f_top, b_bot, b_top = [], [], [], []
    for i in range(nz_cr):
        t = i / (nz_cr - 1)
        zg = -1.84 + t * (-1.06 - (-1.84))
        arch_y = 1.81 + 0.070 * math.sin(t * math.pi)
        f_bot.append(bm_cr.verts.new(g2b(1.54, 1.76, zg)))
        f_top.append(bm_cr.verts.new(g2b(1.54, arch_y, zg)))
        b_bot.append(bm_cr.verts.new(g2b(2.14, 1.76, zg)))
        b_top.append(bm_cr.verts.new(g2b(2.14, arch_y, zg)))
    for i in range(nz_cr - 1):
        bm_cr.faces.new((f_bot[i], f_bot[i + 1], f_top[i + 1], f_top[i]))
        bm_cr.faces.new((b_top[i], b_top[i + 1], b_bot[i + 1], b_bot[i]))
        bm_cr.faces.new((f_top[i], f_top[i + 1], b_top[i + 1], b_top[i]))
        bm_cr.faces.new((b_bot[i], b_bot[i + 1], f_bot[i + 1], f_bot[i]))
    bm_cr.faces.new((b_bot[0], f_bot[0], f_top[0], b_top[0]))
    bm_cr.faces.new((f_bot[-1], b_bot[-1], b_top[-1], f_top[-1]))
    bmesh.ops.recalc_face_normals(bm_cr, faces=bm_cr.faces[:])
    m_cr = bpy.data.meshes.new("WardCrown_Mesh")
    bm_cr.to_mesh(m_cr)
    bm_cr.free()
    crown_obj = link_obj("Ward_Crown", m_cr, mat=mats["wood_rich"])
    bev_cr = crown_obj.modifiers.new("Bevel", 'BEVEL')
    bev_cr.width = 0.014
    bev_cr.segments = 3
    bev_cr.limit_method = 'ANGLE'
    bev_cr.use_clamp_overlap = True
    apply_all_modifiers(crown_obj)
    uv_box_project(crown_obj)
    w_parts.append(crown_obj)

    for idx, (kx, ky, kz) in enumerate([(1.556, 1.02, -1.500), (1.556, 1.02, -1.400), (1.556, 0.252, -1.62), (1.556, 0.252, -1.28)]):
        w_parts.append(create_sphere_gltf(f"WardKnob_{idx}", kx, ky, kz, 0.018, 0.018, 0.018, mat=mats["brass"]))

    ward_body = join_objects_into("Wardrobe_Body", w_parts, parent=ward_grp)
    enforce_exact_gltf_y_bounds(ward_body, y_min=0.000, y_max=1.880)


def build_shelf(mats: dict):
    shelf_grp = make_empty("Shelf_Group")
    plank = create_beveled_box(
        "Shelf_Plank_Part", -2.199, -1.90, 1.460, 1.500, 0.75, 1.55,
        bevel_width=0.011, bevel_segments=3, mat=mats["wood"],
    )
    enforce_exact_gltf_y_bounds(plank, y_min=1.460, y_max=1.500)
    br_1 = create_beveled_box("Shelf_Bracket_1", -2.199, -1.96, 1.38, 1.462, 0.82, 0.855, bevel_width=0.008, bevel_segments=3, mat=mats["wood_rich"])
    br_2 = create_beveled_box("Shelf_Bracket_2", -2.199, -1.96, 1.38, 1.462, 1.445, 1.48, bevel_width=0.008, bevel_segments=3, mat=mats["wood_rich"])
    shelf_board = join_objects_into("Shelf_Board", [plank, br_1, br_2], parent=shelf_grp)
    enforce_exact_gltf_y_bounds(shelf_board, y_max=1.500)

    book_specs = [
        (-2.16, -1.98, 1.500, 1.675, 0.955, 0.985, "book_sage"),
        (-2.16, -1.99, 1.500, 1.655, 0.987, 1.015, "book_rose"),
        (-2.16, -1.97, 1.500, 1.685, 1.017, 1.049, "book_butter"),
        (-2.16, -2.00, 1.500, 1.645, 1.051, 1.078, "book_lavender"),
    ]
    book_objs = [create_beveled_box(f"Book_{idx}", x0, x1, y0, y1, z0, z1, bevel_width=0.005, bevel_segments=2, mat=mats[mk]) for idx, (x0, x1, y0, y1, z0, z1, mk) in enumerate(book_specs)]
    lean_b = create_beveled_box("Book_Lean", -2.16, -1.99, 1.502, 1.655, 1.095, 1.123, bevel_width=0.005, bevel_segments=2, mat=mats["book_apricot"])
    piv = Vector(g2b(-2.08, 1.502, 1.095))
    rot_m = Euler((math.radians(12.0), 0.0, 0.0), 'XYZ').to_matrix()
    for v in lean_b.data.vertices:
        v.co = piv + rot_m @ (v.co - piv)
    lean_b.data.update()
    book_objs.append(lean_b)
    join_objects_into("Shelf_Books", book_objs, parent=shelf_grp)

    fr_back = create_beveled_box("Frame_Outer", -2.12, -2.085, 1.500, 1.635, 1.155, 1.245, bevel_width=0.006, bevel_segments=3, mat=mats["wood_rich"])
    fr_art = create_beveled_box("Frame_Canvas", -2.088, -2.078, 1.516, 1.619, 1.169, 1.231, bevel_width=0.002, mat=mats["frame_art"])
    join_objects_into("Shelf_Frame", [fr_back, fr_art], parent=shelf_grp)

    # Potted Trailing Pothos Vine with Curved 3D Heart Leaves!
    vine_trail_1 = [(-2.02, 1.61, 0.82), (-1.94, 1.59, 0.80), (-1.89, 1.51, 0.78), (-1.89, 1.35, 0.78)]
    vine_trail_2 = [(-2.02, 1.61, 0.86), (-1.93, 1.58, 0.86), (-1.885, 1.48, 0.855), (-1.89, 1.41, 0.85)]
    plant_parts = [
        create_cylinder_gltf("Vine_Pot", -2.04, 0.84, 1.500, 1.605, r_bottom=0.045, r_top=0.058, bevel_width=0.004, mat=mats["terracotta"]),
        create_cylinder_gltf("Vine_Rim", -2.04, 0.84, 1.588, 1.612, r_bottom=0.061, r_top=0.061, bevel_width=0.004, mat=mats["terracotta"]),
        create_cylinder_gltf("Vine_Soil", -2.04, 0.84, 1.595, 1.606, r_bottom=0.052, r_top=0.052, bevel_width=0.002, mat=mats["plant_soil"]),
        create_tube_along_gltf_points("Vine_Stem1", vine_trail_1, radius=0.0035, mat=mats["plant_green"], taper_end=0.6),
        create_tube_along_gltf_points("Vine_Stem2", vine_trail_2, radius=0.0035, mat=mats["plant_green"], taper_end=0.6),
    ]
    leaf_positions = [
        (-2.04, 1.635, 0.84, 0.045, 0.2, 12.0), (-2.00, 1.625, 0.81, 0.040, 0.8, 18.0),
        (-2.07, 1.628, 0.87, 0.042, 2.3, 15.0), (-2.01, 1.622, 0.87, 0.038, -0.5, 16.0),
        (-1.95, 1.605, 0.81, 0.034, 0.1, 35.0), (-1.90, 1.565, 0.79, 0.032, -0.2, 48.0),
        (-1.885, 1.510, 0.78, 0.030, 0.2, 58.0), (-1.885, 1.445, 0.775, 0.028, -0.1, 64.0),
        (-1.892, 1.375, 0.778, 0.025, 0.15, 68.0), (-1.94, 1.595, 0.865, 0.032, -0.3, 36.0),
        (-1.895, 1.535, 0.86, 0.030, 0.25, 52.0), (-1.888, 1.455, 0.852, 0.026, -0.15, 62.0),
    ]
    for idx, (lx, ly, lz, sc, yaw, tilt) in enumerate(leaf_positions):
        plant_parts.append(create_curved_heart_leaf(f"VineLeaf_{idx}", (lx, ly, lz), yaw_rad=yaw, tilt_deg=tilt, scale=sc, mat=mats["plant_green"]))
    join_objects_into("Shelf_Plant", plant_parts, parent=shelf_grp)


def build_rug_and_cushion(mats: dict):
    cush_grp = make_empty("Cushion_Group")

    # Plush Knitted Wool Bouclé Oval Rug (`Floor_Rug`)
    bm_rug = bmesh.new()
    bmesh.ops.create_cone(bm_rug, cap_ends=True, cap_tris=False, segments=72, radius1=1.0, radius2=0.985, depth=0.008)
    bx_r, by_r, bz_r = g2b(0.20, 0.005, 0.32)
    for v in bm_rug.verts:
        v.co.x = v.co.x * 1.10 + bx_r
        v.co.y = v.co.y * 0.825 + by_r
        v.co.z = v.co.z + bz_r
    m_rug = bpy.data.meshes.new("Floor_Rug_Mesh")
    bm_rug.to_mesh(m_rug)
    bm_rug.free()
    rug = link_obj("Floor_Rug", m_rug, parent=cush_grp, mat=mats["boucle_rug"])
    bev_r = rug.modifiers.new("Bevel", 'BEVEL')
    bev_r.width = 0.0035
    bev_r.segments = 2
    bev_r.limit_method = 'ANGLE'
    bev_r.use_clamp_overlap = True
    apply_all_modifiers(rug)
    enforce_exact_gltf_y_bounds(rug, y_min=0.001, y_max=0.009)
    shade_smooth_clean(rug)
    uv_box_project(rug, scale=1.45)

    # 8-Lobe Tufted Floor Pouf Cushion (`Floor_Cushion`, center [0.36, 0.06, 0.52], top Y = 0.120m)
    bm_c = bmesh.new()
    bmesh.ops.create_uvsphere(bm_c, u_segments=56, v_segments=26, radius=1.0)
    bx_c, by_c, _ = g2b(0.36, 0.0, 0.52)
    for v in bm_c.verts:
        nx, ny, nz = v.co.x, v.co.y, v.co.z
        r_xy = math.hypot(nx, ny)
        ang = math.atan2(ny, nx)
        lobe = 1.0 + 0.036 * math.cos(8.0 * ang) * (r_xy ** 1.45)
        seam_dip = 0.004 * (1.0 - math.cos(8.0 * ang)) * (r_xy ** 1.2)
        rad = 0.315 * lobe
        dimple = 0.020 * math.exp(-((r_xy / 0.22) ** 2)) if nz > 0 else 0.0
        zn = math.copysign(abs(nz) ** 0.62, nz)
        yg = 0.064 + zn * 0.056 - dimple - seam_dip
        v.co = Vector((bx_c + nx * rad, by_c + ny * rad, yg))
    bmesh.ops.recalc_face_normals(bm_c, faces=bm_c.faces[:])
    mc = bpy.data.meshes.new("Floor_Cushion_Mesh")
    bm_c.to_mesh(mc)
    bm_c.free()
    cushion = link_obj("Floor_Cushion_Part", mc, mat=mats["cushion_peach"])
    btn = create_cylinder_gltf("Cushion_Button", 0.36, 0.52, 0.096, 0.112, r_bottom=0.025, r_top=0.022, segments=22, bevel_width=0.004, mat=mats["curtain_tie"])
    floor_cushion = join_objects_into("Floor_Cushion", [cushion, btn], parent=cush_grp)
    enforce_exact_gltf_y_bounds(floor_cushion, y_min=0.008, y_max=0.120)
    uv_box_project(floor_cushion, scale=1.6)


def build_soft_decor(mats: dict, wall_back_grp, wall_left_grp, wall_right_grp):
    decor_grp = make_empty("Decor_Group")

    # 1) `Bed_Nightstand` + Twin-Bell Alarm Clock & Bedtime Mug
    ns_parts = [
        create_beveled_box("NS_Top", -0.86, -0.48, 0.415, 0.450, -1.84, -1.48, bevel_width=0.013, bevel_segments=3, mat=mats["wood"]),
        create_beveled_box("NS_Body", -0.84, -0.50, 0.14, 0.418, -1.82, -1.50, bevel_width=0.011, bevel_segments=3, mat=mats["wood"]),
        create_beveled_box("NS_DrawerFace", -0.82, -0.52, 0.27, 0.395, -1.502, -1.485, bevel_width=0.007, bevel_segments=3, mat=mats["wood_light"]),
        create_beveled_box("NS_CubbyShelf", -0.82, -0.52, 0.155, 0.245, -1.52, -1.495, bevel_width=0.005, mat=mats["wood_seam"]),
        create_sphere_gltf("NS_Knob", -0.67, 0.332, -1.473, 0.014, 0.014, 0.014, mat=mats["brass"]),
        create_cylinder_gltf("NS_Leg1", -0.81, -1.79, 0.00, 0.145, r_bottom=0.018, r_top=0.025, mat=mats["wood_rich"]),
        create_cylinder_gltf("NS_Leg2", -0.53, -1.79, 0.00, 0.145, r_bottom=0.018, r_top=0.025, mat=mats["wood_rich"]),
        create_cylinder_gltf("NS_Leg3", -0.81, -1.53, 0.00, 0.145, r_bottom=0.018, r_top=0.025, mat=mats["wood_rich"]),
        create_cylinder_gltf("NS_Leg4", -0.53, -1.53, 0.00, 0.145, r_bottom=0.018, r_top=0.025, mat=mats["wood_rich"]),
        create_sphere_gltf("Clock_Body", -0.74, 0.495, -1.66, 0.044, 0.044, 0.024, mat=mats["pc_pink"]),
        create_sphere_gltf("Clock_Face", -0.74, 0.495, -1.640, 0.035, 0.035, 0.008, mat=mats["fabric_pillow"]),
        create_sphere_gltf("Clock_BellL", -0.772, 0.540, -1.66, 0.018, 0.014, 0.018, mat=mats["brass"]),
        create_sphere_gltf("Clock_BellR", -0.708, 0.540, -1.66, 0.018, 0.014, 0.018, mat=mats["brass"]),
        create_beveled_box("Clock_HandH", -0.743, -0.737, 0.495, 0.516, -1.633, -1.629, bevel_width=0.001, mat=mats["plush_eye"]),
        create_beveled_box("Clock_HandM", -0.740, -0.720, 0.492, 0.498, -1.633, -1.629, bevel_width=0.001, mat=mats["plush_eye"]),
        create_cylinder_gltf("NS_Mug", -0.58, -1.63, 0.450, 0.515, r_bottom=0.028, r_top=0.032, mat=mats["lamp_base"]),
        create_cylinder_gltf("NS_MugDrink", -0.58, -1.63, 0.502, 0.510, r_bottom=0.026, r_top=0.026, bevel_width=0.001, mat=mats["cocoa_drink"]),
    ]
    join_objects_into("Bed_Nightstand", ns_parts, parent=decor_grp)

    # 2) `Decor_Corkboard` on `Wall_Left` with Real Purified Cork PBR + Pinned Illustrated Polaroids!
    pol1_pic = create_beveled_box("CB_Polaroid1_Pic", -2.168, -2.163, 1.155, 1.275, 0.774, 0.886, bevel_width=0.001, mat=mats["wall_art"])
    uv_p1 = ensure_uv(pol1_pic.data)
    mw_p1 = pol1_pic.matrix_world
    for poly in pol1_pic.data.polygons:
        for li in poly.loop_indices:
            wco = mw_p1 @ pol1_pic.data.vertices[pol1_pic.data.loops[li].vertex_index].co
            u = 0.05 + 0.40 * ((-wco.y - 0.774) / (0.886 - 0.774))
            v = (wco.z - 1.155) / (1.275 - 1.155)
            uv_p1.data[li].uv = (max(0.02, min(0.48, u)), max(0.0, min(1.0, v)))

    pol2_pic = create_beveled_box("CB_Polaroid2_Pic", -2.168, -2.163, 1.125, 1.245, 0.974, 1.086, bevel_width=0.001, mat=mats["wall_art"])
    uv_p2 = ensure_uv(pol2_pic.data)
    mw_p2 = pol2_pic.matrix_world
    for poly in pol2_pic.data.polygons:
        for li in poly.loop_indices:
            wco = mw_p2 @ pol2_pic.data.vertices[pol2_pic.data.loops[li].vertex_index].co
            u = 0.55 + 0.40 * ((-wco.y - 0.974) / (1.086 - 0.974))
            v = (wco.z - 1.125) / (1.245 - 1.125)
            uv_p2.data[li].uv = (max(0.52, min(0.98, u)), max(0.0, min(1.0, v)))

    cb_parts = [
        create_beveled_box("CB_Frame", -2.199, -2.174, 0.96, 1.37, 0.68, 1.42, bevel_width=0.007, bevel_segments=3, mat=mats["wood_rich"]),
        create_beveled_box("CB_Cork", -2.182, -2.170, 0.988, 1.342, 0.708, 1.392, bevel_width=0.003, mat=mats["cork"], uv_scale=1.8),
        create_beveled_box("CB_Polaroid1_Bg", -2.172, -2.166, 1.12, 1.29, 0.76, 0.90, bevel_width=0.002, mat=mats["fabric_pillow"]),
        pol1_pic,
        create_beveled_box("CB_Polaroid2_Bg", -2.172, -2.166, 1.09, 1.26, 0.96, 1.10, bevel_width=0.002, mat=mats["fabric_pillow"]),
        pol2_pic,
        create_beveled_box("CB_Note_Butter", -2.172, -2.165, 1.18, 1.29, 1.16, 1.27, bevel_width=0.002, mat=mats["book_butter"]),
        create_beveled_box("CB_Note_Lav", -2.172, -2.165, 1.03, 1.14, 1.20, 1.31, bevel_width=0.002, mat=mats["book_lavender"]),
        create_beveled_box("CB_Note_Rose", -2.172, -2.165, 1.01, 1.10, 0.81, 0.91, bevel_width=0.002, mat=mats["book_apricot"]),
        create_sphere_gltf("CB_Pin1", -2.161, 1.28, 0.83, 0.007, 0.007, 0.007, mat=mats["ribbon_rose"]),
        create_sphere_gltf("CB_Pin2", -2.161, 1.25, 1.03, 0.007, 0.007, 0.007, mat=mats["book_sage"]),
        create_sphere_gltf("CB_Pin3", -2.161, 1.28, 1.215, 0.007, 0.007, 0.007, mat=mats["ribbon_rose"]),
    ]
    join_objects_into("Decor_Corkboard", cb_parts, parent=wall_left_grp)

    # 3) `Decor_WallArt_Back` on `Wall_Back`
    art1_frame = create_beveled_box("WA_Frame1", -1.88, -1.52, 1.22, 1.66, -1.899, -1.870, bevel_width=0.007, bevel_segments=3, mat=mats["wood_rich"])
    art1_mat = create_beveled_box("WA_Mat1", -1.85, -1.55, 1.25, 1.63, -1.874, -1.867, bevel_width=0.002, mat=mats["fabric_pillow"])
    art1_pic = create_beveled_box("WA_Pic1", -1.82, -1.58, 1.285, 1.595, -1.869, -1.863, bevel_width=0.001, mat=mats["wall_art"])
    uv1 = ensure_uv(art1_pic.data)
    mw1 = art1_pic.matrix_world
    for poly in art1_pic.data.polygons:
        for li in poly.loop_indices:
            wco = mw1 @ art1_pic.data.vertices[art1_pic.data.loops[li].vertex_index].co
            u = 0.02 + 0.46 * ((wco.x - (-1.82)) / 0.24)
            v = (wco.z - 1.285) / (1.595 - 1.285)
            uv1.data[li].uv = (max(0.0, min(0.49, u)), max(0.0, min(1.0, v)))

    art2_frame = create_beveled_box("WA_Frame2", -1.44, -1.12, 1.15, 1.53, -1.899, -1.870, bevel_width=0.007, bevel_segments=3, mat=mats["wood"])
    art2_mat = create_beveled_box("WA_Mat2", -1.41, -1.15, 1.18, 1.50, -1.874, -1.867, bevel_width=0.002, mat=mats["fabric_pillow"])
    art2_pic = create_beveled_box("WA_Pic2", -1.385, -1.175, 1.21, 1.47, -1.869, -1.863, bevel_width=0.001, mat=mats["wall_art"])
    uv2 = ensure_uv(art2_pic.data)
    mw2 = art2_pic.matrix_world
    for poly in art2_pic.data.polygons:
        for li in poly.loop_indices:
            wco = mw2 @ art2_pic.data.vertices[art2_pic.data.loops[li].vertex_index].co
            u = 0.52 + 0.46 * ((wco.x - (-1.385)) / 0.21)
            v = (wco.z - 1.21) / (1.47 - 1.21)
            uv2.data[li].uv = (max(0.51, min(1.0, u)), max(0.0, min(1.0, v)))

    clk_rim = create_sphere_gltf("WA_ClockRim", -1.26, 1.74, -1.885, 0.135, 0.135, 0.022, mat=mats["wood_rich"], u_seg=32, v_seg=16)
    clk_face = create_sphere_gltf("WA_ClockFace", -1.26, 1.74, -1.872, 0.112, 0.112, 0.012, mat=mats["fabric_pillow"], u_seg=32, v_seg=14)
    clk_h = create_beveled_box("WA_ClockH", -1.265, -1.255, 1.738, 1.805, -1.862, -1.856, bevel_width=0.001, mat=mats["wood_seam"])
    clk_m = create_beveled_box("WA_ClockM", -1.260, -1.185, 1.735, 1.745, -1.862, -1.856, bevel_width=0.001, mat=mats["wood_seam"])
    join_objects_into("Decor_WallArt_Back", [art1_frame, art1_mat, art1_pic, art2_frame, art2_mat, art2_pic, clk_rim, clk_face, clk_h, clk_m], parent=wall_back_grp)

    # 4) `Decor_GamingNeon` on `Wall_Right` — 3D neon tubes + discreet wall mounting clips ONLY (ZERO rectangular halo/glass plaque!)
    neon_parts = [
        create_beveled_box("GN_MiniShelf", 2.05, 2.199, 1.265, 1.295, 0.22, 0.88, bevel_width=0.008, bevel_segments=3, mat=mats["pc_cream"]),
        create_sphere_gltf("GN_FigSlime", 2.11, 1.33, 0.36, 0.036, 0.034, 0.036, mat=mats["console_mint"]),
        create_sphere_gltf("GN_FigCat", 2.11, 1.335, 0.55, 0.034, 0.040, 0.034, mat=mats["pc_pink"]),
        create_sphere_gltf("GN_FigStar", 2.11, 1.33, 0.74, 0.032, 0.036, 0.032, mat=mats["neon_gold"]),
        # Discreet opaque ceramic/cream standoff clips mounting 3D neon tubes directly to Wall_Right
        create_tube_along_gltf_points("GN_Clip_H1", [(2.168, 1.66, 0.36), (2.199, 1.66, 0.36)], radius=0.005, mat=mats["pc_cream"], ring_sides=10),
        create_tube_along_gltf_points("GN_Clip_H2", [(2.168, 1.52, 0.43), (2.199, 1.52, 0.43)], radius=0.005, mat=mats["pc_cream"], ring_sides=10),
        create_tube_along_gltf_points("GN_Clip_S1", [(2.168, 1.68, 0.69), (2.199, 1.68, 0.69)], radius=0.005, mat=mats["pc_cream"], ring_sides=10),
        create_tube_along_gltf_points("GN_Clip_S2", [(2.168, 1.53, 0.69), (2.199, 1.53, 0.69)], radius=0.005, mat=mats["pc_cream"], ring_sides=10),
    ]
    heart_neon_pts = [
        (
            2.168,
            1.61 + 0.0075 * (13.0 * math.cos(t) - 5.0 * math.cos(2 * t) - 2.0 * math.cos(3 * t) - math.cos(4 * t)),
            0.43 + 0.0075 * (16.0 * (math.sin(t) ** 3)),
        )
        for t in [(hi / 32.0) * 2.0 * math.pi for hi in range(32)]
    ]
    neon_parts.append(create_tube_along_gltf_points("GN_NeonHeart", heart_neon_pts, radius=0.010, mat=mats["neon_pink"], closed=True))

    star_neon_pts = [
        (2.168, 1.60 - math.sin(ang) * (0.115 if si % 2 == 0 else 0.052), 0.69 + math.cos(ang) * (0.115 if si % 2 == 0 else 0.052))
        for si, ang in [(si, -0.5 * math.pi + (si / 10.0) * 2.0 * math.pi) for si in range(10)]
    ]
    neon_parts.append(create_tube_along_gltf_points("GN_NeonStar", star_neon_pts, radius=0.010, mat=mats["neon_mint"], closed=True))
    join_objects_into("Decor_GamingNeon", neon_parts, parent=wall_right_grp)

    # 5) `Decor_MonsteraPlant`: Woven Seagrass Basket + Curved Fenestrated 3D Botanical Monstera Leaves!
    mon_parts = [
        create_cylinder_gltf("Mon_BasketBot", 1.84, -0.60, 0.000, 0.17, r_bottom=0.145, r_top=0.195, bevel_width=0.006, mat=mats["rattan_basket"]),
        create_cylinder_gltf("Mon_BasketTop", 1.84, -0.60, 0.165, 0.33, r_bottom=0.195, r_top=0.165, bevel_width=0.006, mat=mats["wood"]),
        create_cylinder_gltf("Mon_Soil", 1.84, -0.60, 0.295, 0.315, r_bottom=0.152, r_top=0.152, bevel_width=0.002, mat=mats["plant_soil"]),
    ]
    # 10 lush curved fenestrated 3D Monstera blades on arching S-curve petioles
    leaf_configs = [
        (0.05, 0.15, 1.07, 14.0, 0.26, 0.13),
        (0.72, 0.18, 0.96, 22.0, 0.27, 0.14),
        (1.48, 0.17, 0.89, 26.0, 0.25, 0.13),
        (2.28, 0.19, 1.02, 18.0, 0.28, 0.14),
        (2.98, 0.18, 0.86, 28.0, 0.26, 0.135),
        (3.68, 0.17, 0.95, 22.0, 0.26, 0.13),
        (4.45, 0.18, 0.80, 30.0, 0.25, 0.125),
        (5.22, 0.16, 0.73, 34.0, 0.23, 0.115),
        (2.65, 0.09, 0.65, 32.0, 0.21, 0.105),
        (1.08, 0.10, 0.76, 25.0, 0.22, 0.11),
    ]
    for li, (az, spread, attach_y, pitch_deg, blade_len, half_w) in enumerate(leaf_configs):
        lx = 1.84 + math.cos(az) * spread
        lz = -0.60 + math.sin(az) * spread
        stem_pts = [
            (1.84 + math.cos(az) * 0.02, 0.30, -0.60 + math.sin(az) * 0.02),
            (1.84 + math.cos(az) * spread * 0.38, 0.30 + (attach_y - 0.30) * 0.45, -0.60 + math.sin(az) * spread * 0.38),
            (1.84 + math.cos(az) * spread * 0.78, 0.30 + (attach_y - 0.30) * 0.82, -0.60 + math.sin(az) * spread * 0.78),
            (lx, attach_y, lz),
        ]
        mon_parts.append(create_tube_along_gltf_points(f"Mon_Stem_{li}", stem_pts, radius=0.010, mat=mats["plant_green"], taper_end=0.62))
        mon_parts.append(
            create_curved_monstera_leaf(
                f"Mon_Leaf_{li}",
                base_gltf=(lx, attach_y, lz),
                azimuth_rad=az,
                pitch_deg=pitch_deg,
                length=blade_len,
                half_width=half_w,
                mat=mats["monstera_green"],
            )
        )

    mon_plant = join_objects_into("Decor_MonsteraPlant", mon_parts, parent=decor_grp)
    enforce_exact_gltf_y_bounds(mon_plant, y_min=0.000, y_max=1.148)

    # 6) `Decor_FloorMirror` (Beveled Oak Arch Standing Mirror + Cat-Paw Plush Mat)
    mir_parts = []
    mir_local = [
        create_beveled_box("Mir_FrameRect", -0.23, 0.23, 0.04, 1.24, -0.022, 0.022, bevel_width=0.015, bevel_segments=3, mat=mats["wood_rich"]),
        create_cylinder_gltf("Mir_FrameLegL", -0.20, 0.0, 0.00, 0.06, r_bottom=0.018, r_top=0.022, mat=mats["wood_rich"]),
        create_cylinder_gltf("Mir_FrameLegR", 0.20, 0.0, 0.00, 0.06, r_bottom=0.018, r_top=0.022, mat=mats["wood_rich"]),
        create_beveled_box("Mir_GlassRect", -0.195, 0.195, 0.075, 1.22, -0.025, -0.015, bevel_width=0.002, mat=mats["mirror_glass"]),
        create_sphere_gltf("Mir_ArchTop", 0.0, 1.23, 0.0, 0.23, 0.21, 0.022, mat=mats["wood_rich"], u_seg=32, v_seg=16),
        create_sphere_gltf("Mir_GlassArch", 0.0, 1.22, -0.012, 0.195, 0.18, 0.015, mat=mats["mirror_glass"], u_seg=32, v_seg=16),
        create_tube_along_gltf_points("Mir_EaselL", [(-0.15, 0.88, 0.015), (-0.17, 0.005, 0.17)], radius=0.012, mat=mats["wood"]),
        create_tube_along_gltf_points("Mir_EaselR", [(0.15, 0.88, 0.015), (0.17, 0.005, 0.17)], radius=0.012, mat=mats["wood"]),
        create_tube_along_gltf_points("Mir_EaselBar", [(-0.16, 0.32, 0.11), (0.16, 0.32, 0.11)], radius=0.010, mat=mats["wood"]),
    ]
    rot_mir = Euler((math.radians(-6.0), 0.0, 0.72), 'XYZ').to_matrix()
    mir_origin = Vector(g2b(1.94, 0.005, 1.62))
    for mo in mir_local:
        for v in mo.data.vertices:
            v.co = mir_origin + (rot_mir @ v.co)
        mo.data.update()
        mir_parts.append(mo)

    mir_parts.append(create_cylinder_gltf("PawMat_Main", 1.74, 1.46, 0.001, 0.008, r_bottom=0.20, r_top=0.195, segments=32, bevel_width=0.002, mat=mats["fabric_cream"]))
    mir_parts.append(create_cylinder_gltf("PawMat_PadCenter", 1.77, 1.49, 0.002, 0.010, r_bottom=0.085, r_top=0.082, segments=24, bevel_width=0.002, mat=mats["pc_pink"]))
    for ti, (tx_o, tz_o) in enumerate([(-0.11, -0.02), (-0.07, -0.10), (0.02, -0.12), (0.10, -0.07)]):
        mir_parts.append(create_cylinder_gltf(f"PawMat_Toe_{ti}", 1.74 + tx_o, 1.46 + tz_o, 0.002, 0.010, r_bottom=0.036, r_top=0.034, segments=18, bevel_width=0.002, mat=mats["pc_pink"]))

    mirror_obj = join_objects_into("Decor_FloorMirror", mir_parts, parent=decor_grp)
    enforce_exact_gltf_y_bounds(mirror_obj, y_min=0.001)


# ---------------------------------------------------------------------------
# 6. Four Interactive 3D Gift Props (`Gift_*`)
# ---------------------------------------------------------------------------

def make_ellipsoid_part(name: str, local_gltf_pos, radii_gltf, mat, u_seg=22, v_seg=16) -> bpy.types.Object:
    return create_sphere_gltf(name, local_gltf_pos[0], local_gltf_pos[1], local_gltf_pos[2], radii_gltf[0], radii_gltf[1], radii_gltf[2], mat=mat, u_seg=u_seg, v_seg=v_seg)


def place_and_finalize_gift(gift_name: str, local_parts: list[bpy.types.Object], pos_gltf, rot_y: float, parent) -> bpy.types.Object:
    bpy.ops.object.select_all(action='DESELECT')
    for p in local_parts:
        p.select_set(True)
    bpy.context.view_layer.objects.active = local_parts[0]
    if len(local_parts) > 1:
        bpy.ops.object.join()
    gift = local_parts[0]
    gift.name = gift_name
    gift.data.name = gift_name + "_Mesh"
    if parent is not None:
        gift.parent = parent
    gift.location = g2b(*pos_gltf)
    gift.rotation_euler = Euler((0.0, 0.0, rot_y), 'XYZ')
    gift.scale = (1.0, 1.0, 1.0)
    bpy.context.view_layer.update()
    shade_smooth_clean(gift)
    return gift


def build_gifts(mats: dict):
    gifts_grp = make_empty("Gifts_Group")

    tb_parts = [
        make_ellipsoid_part("TB_Torso", (0.0, 0.045, 0.0), (0.075, 0.080, 0.068), mats["teddy_fur"]),
        make_ellipsoid_part("TB_Belly", (0.0, 0.042, 0.030), (0.048, 0.055, 0.045), mats["teddy_cream"]),
        make_ellipsoid_part("TB_Head", (0.0, 0.165, 0.008), (0.078, 0.072, 0.072), mats["teddy_fur"]),
        make_ellipsoid_part("TB_Snout", (0.0, 0.150, 0.064), (0.034, 0.026, 0.024), mats["teddy_cream"]),
        make_ellipsoid_part("TB_Nose", (0.0, 0.158, 0.086), (0.011, 0.008, 0.008), mats["plush_eye"]),
        make_ellipsoid_part("TB_EyeL", (-0.028, 0.176, 0.070), (0.008, 0.009, 0.006), mats["plush_eye"]),
        make_ellipsoid_part("TB_EyeR", (0.028, 0.176, 0.070), (0.008, 0.009, 0.006), mats["plush_eye"]),
        make_ellipsoid_part("TB_EarL", (-0.062, 0.228, 0.002), (0.028, 0.028, 0.018), mats["teddy_fur"]),
        make_ellipsoid_part("TB_EarR", (0.062, 0.228, 0.002), (0.028, 0.028, 0.018), mats["teddy_fur"]),
        make_ellipsoid_part("TB_EarInL", (-0.062, 0.226, 0.010), (0.017, 0.017, 0.012), mats["teddy_cream"]),
        make_ellipsoid_part("TB_EarInR", (0.062, 0.226, 0.010), (0.017, 0.017, 0.012), mats["teddy_cream"]),
        make_ellipsoid_part("TB_LegL", (-0.048, -0.002, 0.055), (0.030, 0.028, 0.048), mats["teddy_fur"]),
        make_ellipsoid_part("TB_LegR", (0.048, -0.002, 0.055), (0.030, 0.028, 0.048), mats["teddy_fur"]),
        make_ellipsoid_part("TB_PadL", (-0.048, -0.001, 0.098), (0.020, 0.020, 0.010), mats["teddy_cream"]),
        make_ellipsoid_part("TB_PadR", (0.048, -0.001, 0.098), (0.020, 0.020, 0.010), mats["teddy_cream"]),
        make_ellipsoid_part("TB_ArmL", (-0.078, 0.068, 0.025), (0.024, 0.042, 0.026), mats["teddy_fur"]),
        make_ellipsoid_part("TB_ArmR", (0.078, 0.068, 0.025), (0.024, 0.042, 0.026), mats["teddy_fur"]),
        make_ellipsoid_part("TB_BowKnot", (0.0, 0.104, 0.058), (0.012, 0.011, 0.011), mats["ribbon_rose"]),
        make_ellipsoid_part("TB_BowL", (-0.024, 0.104, 0.056), (0.022, 0.015, 0.010), mats["ribbon_rose"]),
        make_ellipsoid_part("TB_BowR", (0.024, 0.104, 0.056), (0.022, 0.015, 0.010), mats["ribbon_rose"]),
    ]
    place_and_finalize_gift("Gift_teddy_bear", tb_parts, [-1.82, 0.42, -1.55], 0.55, gifts_grp)

    lb_parts = [
        make_ellipsoid_part("LB_Torso", (0.0, 0.048, 0.0), (0.072, 0.074, 0.068), mats["bunny_pink"]),
        make_ellipsoid_part("LB_Belly", (0.0, 0.044, 0.028), (0.046, 0.052, 0.044), mats["bunny_inner"]),
        make_ellipsoid_part("LB_Tail", (0.0, 0.020, -0.068), (0.026, 0.026, 0.026), mats["bunny_inner"]),
        make_ellipsoid_part("LB_Head", (0.0, 0.158, 0.010), (0.076, 0.068, 0.070), mats["bunny_pink"]),
        make_ellipsoid_part("LB_Muzzle", (0.0, 0.144, 0.066), (0.028, 0.021, 0.018), mats["bunny_inner"]),
        make_ellipsoid_part("LB_Nose", (0.0, 0.150, 0.082), (0.008, 0.006, 0.006), mats["ribbon_rose"]),
        make_ellipsoid_part("LB_EyeL", (-0.030, 0.166, 0.068), (0.008, 0.009, 0.006), mats["plush_eye"]),
        make_ellipsoid_part("LB_EyeR", (0.030, 0.166, 0.068), (0.008, 0.009, 0.006), mats["plush_eye"]),
        make_ellipsoid_part("LB_LopEarL", (-0.080, 0.125, 0.012), (0.021, 0.072, 0.032), mats["bunny_pink"]),
        make_ellipsoid_part("LB_LopEarR", (0.080, 0.125, 0.012), (0.021, 0.072, 0.032), mats["bunny_pink"]),
        make_ellipsoid_part("LB_FootL", (-0.044, 0.005, 0.052), (0.026, 0.025, 0.045), mats["bunny_pink"]),
        make_ellipsoid_part("LB_FootR", (0.044, 0.005, 0.052), (0.026, 0.025, 0.045), mats["bunny_pink"]),
        make_ellipsoid_part("LB_ArmL", (-0.068, 0.068, 0.026), (0.021, 0.036, 0.024), mats["bunny_pink"]),
        make_ellipsoid_part("LB_ArmR", (0.068, 0.068, 0.026), (0.021, 0.036, 0.024), mats["bunny_pink"]),
    ]
    place_and_finalize_gift("Gift_lop_bunny", lb_parts, [-1.12, 0.41, -1.58], -0.35, gifts_grp)

    rc_parts = [
        create_beveled_box("RC_Shell", -0.088, 0.088, -0.010, 0.018, -0.048, 0.048, bevel_width=0.010, bevel_segments=4, mat=mats["console_mint"]),
        create_beveled_box("RC_ScreenBezel", -0.046, 0.046, 0.015, 0.021, -0.036, 0.036, bevel_width=0.004, mat=mats["console_dpad"]),
        create_beveled_box("RC_ScreenGlow", -0.040, 0.040, 0.018, 0.023, -0.030, 0.030, bevel_width=0.003, mat=mats["console_screen"]),
        make_ellipsoid_part("RC_HeartL", (-0.008, 0.023, -0.005), (0.011, 0.003, 0.011), mats["console_heart"]),
        make_ellipsoid_part("RC_HeartR", (0.008, 0.023, -0.005), (0.011, 0.003, 0.011), mats["console_heart"]),
        make_ellipsoid_part("RC_HeartTip", (0.0, 0.023, 0.006), (0.011, 0.003, 0.012), mats["console_heart"]),
        create_beveled_box("RC_DPad_H", -0.076, -0.054, 0.016, 0.024, -0.005, 0.005, bevel_width=0.002, mat=mats["console_dpad"]),
        create_beveled_box("RC_DPad_V", -0.070, -0.060, 0.016, 0.024, -0.011, 0.011, bevel_width=0.002, mat=mats["console_dpad"]),
        create_cylinder_gltf("RC_BtnA", 0.068, -0.006, 0.016, 0.025, r_bottom=0.007, r_top=0.007, segments=16, bevel_width=0.002, mat=mats["console_btn"]),
        create_cylinder_gltf("RC_BtnB", 0.056, 0.008, 0.016, 0.025, r_bottom=0.007, r_top=0.007, segments=16, bevel_width=0.002, mat=mats["console_btn"]),
    ]
    place_and_finalize_gift("Gift_retro_console", rc_parts, [-1.72, 0.63, 1.32], 0.42, gifts_grp)

    sl_base = create_cylinder_gltf("SL_Base", 0.0, 0.0, 0.000, 0.028, r_bottom=0.058, r_top=0.050, segments=28, bevel_width=0.006, mat=mats["wood_rich"])
    bm_st = bmesh.new()
    bmesh.ops.create_uvsphere(bm_st, u_segments=60, v_segments=28, radius=1.0)
    bx_s, by_s, bz_s = g2b(0.0, 0.126, 0.0)
    for v in bm_st.verts:
        lx, ly, lz = v.co.x, v.co.z, -v.co.y
        theta = math.atan2(ly, lx) - 0.5 * math.pi
        star_mod = 0.74 + 0.28 * math.cos(5.0 * theta)
        r_star = 0.108 * star_mod
        v.co = Vector((bx_s + lx * r_star, by_s - lz * 0.044 * (0.65 + 0.35 * star_mod), bz_s + ly * r_star))
    bmesh.ops.recalc_face_normals(bm_st, faces=bm_st.faces[:])
    m_st = bpy.data.meshes.new("SL_Star_Mesh")
    bm_st.to_mesh(m_st)
    bm_st.free()
    star_body = link_obj("SL_StarBody", m_st, mat=mats["star_glow"])
    shade_smooth_clean(star_body)

    sl_eye_l = make_ellipsoid_part("SL_EyeL", (-0.022, 0.128, 0.041), (0.007, 0.004, 0.004), mats["plush_eye"])
    sl_eye_r = make_ellipsoid_part("SL_EyeR", (0.022, 0.128, 0.041), (0.007, 0.004, 0.004), mats["plush_eye"])
    sl_blush_l = make_ellipsoid_part("SL_BlushL", (-0.036, 0.118, 0.039), (0.009, 0.006, 0.004), mats["ribbon_rose"])
    sl_blush_r = make_ellipsoid_part("SL_BlushR", (0.036, 0.118, 0.039), (0.009, 0.006, 0.004), mats["ribbon_rose"])
    place_and_finalize_gift("Gift_star_lamp", [sl_base, star_body, sl_eye_l, sl_eye_r, sl_blush_l, sl_blush_r], [-2.02, 1.50, 1.36], 1.57, gifts_grp)


# ---------------------------------------------------------------------------
# Export Clean glTF 2.0 (`.glb` < 12 MB) & Invoke Cycles GI Baker + Verification Sheet
# ---------------------------------------------------------------------------

def export_clean_glb():
    GLB_OUT.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(GLB_OUT),
        export_format='GLB',
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_tangents=False,
        export_extras=True,
        export_image_format='JPEG',
        export_jpeg_quality=91,
        export_materials='EXPORT',
        export_cameras=False,
        export_lights=False,
    )
    size_mb = GLB_OUT.stat().st_size / (1024.0 * 1024.0)
    print(f"[GLB Export] Exported {GLB_OUT} ({size_mb:.2f} MB)")
    return size_mb


def main():
    clear_scene()
    mats = build_materials()
    wb, wl, wr, wf, cg = build_architecture_and_window(mats)
    build_bed(mats)
    build_desk_area(mats)
    build_pc_gaming_station(mats)
    build_wardrobe(mats)
    build_shelf(mats)
    build_rug_and_cushion(mats)
    build_soft_decor(mats, wb, wl, wr)
    build_gifts(mats)

    # 1. Pack non-overlapping `UVLightmap` (`TEXCOORD_1`) & tag `gi_baked` extras across static GI meshes
    static_gi_meshes = gi_baker.build_uv2_lightmap_atlas()

    # 2. Export pristine `cozy_bedroom.glb` BEFORE adding temporary bake rigs or cameras!
    glb_size_mb = export_clean_glb()

    lightmap_stats = []
    verify_sheet_path = ""
    if "--skip-gi-bake" not in sys.argv:
        # 3. Bake 3 x 2048x2048 Cycles CPU Ray-Traced GI Lightmaps + Intel OpenImageDenoise!
        lightmap_stats = gi_baker.bake_all_three_gi_lightmaps()

    if "--skip-verify-render" not in sys.argv:
        # 4. Render 3-panel (Morning | Sunset | Night) Cycles comparison sheet!
        verify_sheet_path = str(gi_baker.render_three_panel_gi_verification_sheet())

    REPORT_OUT.parent.mkdir(parents=True, exist_ok=True)
    report = {
        "glb_path": str(GLB_OUT),
        "glb_size_mb": round(glb_size_mb, 3),
        "texcoord_1_static_gi_meshes": static_gi_meshes,
        "non_gi_dynamic_meshes": sorted(gi_baker.NON_GI_MESH_NAMES),
        "lightmaps": lightmap_stats,
        "verification_render": verify_sheet_path,
    }
    REPORT_OUT.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"[Build Complete] Saved summary report -> {REPORT_OUT}")


if __name__ == "__main__":
    main()
