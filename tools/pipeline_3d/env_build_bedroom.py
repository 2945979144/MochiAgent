"""
Headless Blender 4.2 LTS builder for MochiAgent's v2 World-Class Cozy Living Bedroom:
  - Exports: d:/MochiAgent/web/public/models/cozy_bedroom.glb
  - Renders verification previews:
      * d:/MochiAgent/tools/pipeline_3d/renders/bedroom_verify.png (3/4 cutaway hero render)
      * d:/MochiAgent/tools/pipeline_3d/renders/bedroom_interior_verify.png (interior 4-wall + ceiling + PC desk render)

Coordinate system contract:
  - glTF / Three.js: (X right, Y up, Z forward)
  - Blender (export_yup=True): (x_bl = x_gltf, y_bl = -z_gltf, z_bl = y_gltf)
  - Rotation around glTF +Y (rotY) == Rotation around Blender +Z (rotZ = rotY)
"""

import math
import sys
from pathlib import Path
import bpy
import bmesh
from mathutils import Vector, Euler

TEX_DIR = Path(r"d:\MochiAgent\tools\pipeline_3d\env_textures")
GLB_OUT = Path(r"d:\MochiAgent\web\public\models\cozy_bedroom.glb")
RENDER_OUT = Path(r"d:\MochiAgent\tools\pipeline_3d\renders\bedroom_verify.png")
INTERIOR_RENDER_OUT = Path(r"d:\MochiAgent\tools\pipeline_3d\renders\bedroom_interior_verify.png")


# ---------------------------------------------------------------------------
# Coordinate & Scene Helpers
# ---------------------------------------------------------------------------

def g2b(x: float, y: float, z: float) -> tuple[float, float, float]:
    """Convert glTF (X, Y, Z) point to Blender (X, Y, Z)."""
    return (float(x), float(-z), float(y))


def gbox_center_size(x0: float, x1: float, y0: float, y1: float, z0: float, z1: float):
    """Return Blender (center, size) for a glTF axis-aligned box [x0,x1]x[y0,y1]x[z0,z1]."""
    cx = 0.5 * (x0 + x1)
    cy = -0.5 * (z0 + z1)
    cz = 0.5 * (y0 + y1)
    sx = abs(x1 - x0)
    sy = abs(z1 - z0)
    sz = abs(y1 - y0)
    return (cx, cy, cz), (sx, sy, sz)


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
    """Snap world-space Blender Z (== glTF Y) min/max of mesh vertices to exact contract values."""
    mesh = obj.data
    if not mesh.vertices:
        return
    bpy.context.view_layer.update()
    mw = obj.matrix_world
    mwi = mw.inverted()
    zs = [(mw @ v.co).z for v in mesh.vertices]
    cur_min = min(zs)
    cur_max = max(zs)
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
# UV Mapping Helpers (Pure Python on Mesh Loops — 100% Headless Safe)
# ---------------------------------------------------------------------------

def ensure_uv(mesh: bpy.types.Mesh) -> bpy.types.MeshUVLoopLayer:
    if not mesh.uv_layers:
        mesh.uv_layers.new(name="UVMap")
    return mesh.uv_layers.active


def uv_box_project(obj: bpy.types.Object, scale: float = 1.2):
    """Clean triplanar world-space UV projection so wood/fabric grains never stretch."""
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


def uv_project_floor(obj: bpy.types.Object):
    """Exact room floor UV: u = (X + 2.2)/4.4, v = (Z + 1.9)/3.8."""
    mesh = obj.data
    uv_layer = ensure_uv(mesh)
    bpy.context.view_layer.update()
    mw = obj.matrix_world
    for poly in mesh.polygons:
        for loop_idx in poly.loop_indices:
            wco = mw @ mesh.vertices[mesh.loops[loop_idx].vertex_index].co
            xg = wco.x
            zg = -wco.y
            u = (xg + 2.20) / 4.40
            v = (zg + 1.90) / 3.80
            uv_layer.data[loop_idx].uv = (u, v)


def uv_project_wall(obj: bpy.types.Object, axis: str):
    """Seamless world-space wall UV matching cream_wall.png wainscot & corner AO."""
    mesh = obj.data
    uv_layer = ensure_uv(mesh)
    bpy.context.view_layer.update()
    mw = obj.matrix_world
    for poly in mesh.polygons:
        for loop_idx in poly.loop_indices:
            wco = mw @ mesh.vertices[mesh.loops[loop_idx].vertex_index].co
            xg = wco.x
            yg = wco.z
            zg = -wco.y
            if axis == "back":
                u = (xg + 2.20) / 4.40
            elif axis == "front":
                u = (2.20 - xg) / 4.40
            elif axis == "left":
                u = (zg + 1.90) / 3.80
            else:  # right
                u = (1.90 - zg) / 3.80
            v = max(0.0, min(1.0, yg / 2.65))
            uv_layer.data[loop_idx].uv = (max(0.0, min(1.0, u)), v)


def uv_project_top_bounds(obj: bpy.types.Object, x0: float, x1: float, z0: float, z1: float, flip_v: bool = False):
    """Map world glTF [x0,x1] x [z0,z1] onto [0,1] x [0,1] UVs."""
    mesh = obj.data
    uv_layer = ensure_uv(mesh)
    bpy.context.view_layer.update()
    mw = obj.matrix_world
    dx = max(1e-6, x1 - x0)
    dz = max(1e-6, z1 - z0)
    for poly in mesh.polygons:
        for loop_idx in poly.loop_indices:
            wco = mw @ mesh.vertices[mesh.loops[loop_idx].vertex_index].co
            xg = wco.x
            zg = -wco.y
            u = (xg - x0) / dx
            v = (zg - z0) / dz
            if flip_v:
                v = 1.0 - v
            uv_layer.data[loop_idx].uv = (u, v)


# ---------------------------------------------------------------------------
# PBR Material Builders
# ---------------------------------------------------------------------------

def srgb_to_lin(c: float) -> float:
    if c <= 0.04045:
        return c / 12.92
    return ((c + 0.055) / 1.055) ** 2.4


def hex_rgba(hex_str: str, alpha: float = 1.0):
    h = hex_str.lstrip("#")
    r = srgb_to_lin(int(h[0:2], 16) / 255.0)
    g = srgb_to_lin(int(h[2:4], 16) / 255.0)
    b = srgb_to_lin(int(h[4:6], 16) / 255.0)
    return (r, g, b, alpha)


def make_color_mat(
    name: str,
    hex_color: str,
    roughness: float = 0.86,
    metallic: float = 0.0,
    emissive_hex: str | None = None,
    emissive_strength: float = 0.0,
    alpha: float = 1.0,
):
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


def make_tex_mat(
    name: str,
    tex_filename: str,
    roughness: float = 0.85,
    metallic: float = 0.0,
    tint_mult=(1.0, 1.0, 1.0),
    emissive_strength: float = 0.0,
):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    bsdf = nodes.get("Principled BSDF")
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic

    tex_node = nodes.new("ShaderNodeTexImage")
    img_path = str(TEX_DIR / tex_filename)
    img = bpy.data.images.load(img_path, check_existing=True)
    tex_node.image = img
    tex_node.extension = 'REPEAT'

    color_out = tex_node.outputs["Color"]
    if tint_mult != (1.0, 1.0, 1.0):
        mix_node = nodes.new("ShaderNodeMix")
        mix_node.data_type = 'RGBA'
        mix_node.blend_type = 'MULTIPLY'
        mix_node.inputs["Factor"].default_value = 1.0
        mix_node.inputs[7].default_value = (tint_mult[0], tint_mult[1], tint_mult[2], 1.0)
        links.new(color_out, mix_node.inputs[6])
        color_out = mix_node.outputs[2]

    links.new(color_out, bsdf.inputs["Base Color"])
    if emissive_strength > 0.0:
        links.new(color_out, bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = emissive_strength

    return mat


def build_materials() -> dict[str, bpy.types.Material]:
    mats = {
        "oak_floor": make_tex_mat("Mat_Floor_Oak", "oak_floor.png", roughness=0.80),
        "oak_floor_apron": make_tex_mat("Mat_Floor_OakApron", "oak_floor_tile.png", roughness=0.80),
        "cream_wall": make_tex_mat("Mat_Wall_Cream", "cream_wall.png", roughness=0.90),
        "bed_quilt": make_tex_mat("Mat_Bed_Quilt", "bed_quilt.png", roughness=0.92, tint_mult=(1.0, 0.93, 0.88)),
        "boucle_rug": make_tex_mat("Mat_Boucle_Rug", "boucle_rug.png", roughness=0.95),
        "wood": make_tex_mat("Mat_Wood_Furniture", "wood_furniture.png", roughness=0.78),
        "wood_rich": make_tex_mat("Mat_Wood_RichTrim", "wood_furniture.png", roughness=0.78, tint_mult=(0.82, 0.71, 0.60)),
        "wood_light": make_tex_mat("Mat_Wood_LightBirch", "wood_furniture.png", roughness=0.80, tint_mult=(1.05, 1.02, 0.96)),
        "wood_seam": make_color_mat("Mat_Wood_Seam", "#7A5236", roughness=0.88),
        "notebook": make_tex_mat("Mat_Notebook_Spread", "notebook_spread.png", roughness=0.88),
        "pc_screen": make_tex_mat("Mat_PC_GameScreen", "pc_game_screen.png", roughness=0.45, tint_mult=(0.92, 0.92, 0.95), emissive_strength=0.72),
        "wall_art": make_tex_mat("Mat_Wall_PastelArt", "wall_art_pastel.png", roughness=0.85),

        "diorama_base": make_color_mat("Mat_Diorama_Cocoa", "#4A3327", roughness=0.88),
        "ceiling_plaster": make_color_mat("Mat_Ceiling_Cream", "#FCF5EA", roughness=0.92),
        "ceiling_milk_glow": make_color_mat("Mat_CeilingLight_Milk", "#FFF7E6", roughness=0.55, emissive_hex="#FFE3B0", emissive_strength=1.85),
        "window_glass": make_color_mat("Mat_Window_Glass", "#EAF6FF", roughness=0.08, metallic=0.0, alpha=0.08),
        "pc_glass": make_color_mat("Mat_PC_TemperedGlass", "#F4FAFF", roughness=0.10, metallic=0.0, alpha=0.18),
        "mirror_glass": make_color_mat("Mat_Mirror_Silver", "#EEF5FA", roughness=0.06, metallic=0.92),

        "fabric_cream": make_color_mat("Mat_Fabric_Cream", "#FAF0E2", roughness=0.92),
        "fabric_pillow": make_color_mat("Mat_Fabric_Pillow", "#FFF6EA", roughness=0.91),
        "curtain_sheer": make_color_mat("Mat_Curtain_Cream", "#FFF6E8", roughness=0.90),
        "curtain_tie": make_color_mat("Mat_Curtain_Tie", "#EAC2AB", roughness=0.88),
        "brass": make_color_mat("Mat_Warm_Brass", "#E7BA6D", roughness=0.35, metallic=0.75),

        "lamp_shade": make_color_mat("Mat_DeskLamp_Glow", "#FFE6BA", roughness=0.82, emissive_hex="#FFD59A", emissive_strength=1.55),
        "lamp_base": make_color_mat("Mat_Ceramic_Cream", "#F5E7D3", roughness=0.78),
        "fairy_bulb": make_color_mat("Mat_FairyBulb_Glow", "#FFF1CC", roughness=0.45, emissive_hex="#FFD788", emissive_strength=2.1),
        "fairy_wire": make_color_mat("Mat_FairyWire", "#6B4C38", roughness=0.85),

        "terracotta": make_color_mat("Mat_Terracotta", "#DD9577", roughness=0.84),
        "rattan_basket": make_color_mat("Mat_Rattan_Basket", "#D6A876", roughness=0.88),
        "cork": make_color_mat("Mat_Warm_Cork", "#C99668", roughness=0.92),
        "cocoa_drink": make_color_mat("Mat_HotCocoa", "#6E4733", roughness=0.65),
        "plant_green": make_color_mat("Mat_Vine_Green", "#78AE72", roughness=0.80),
        "monstera_green": make_color_mat("Mat_Monstera_Leaf", "#5B9A62", roughness=0.72),
        "plant_soil": make_color_mat("Mat_Soil", "#5C4030", roughness=0.94),

        # Flower & PC Gaming Pastel Palette
        "flower_pink": make_color_mat("Mat_Flower_Pink", "#F9A8BC", roughness=0.84),
        "flower_cream": make_color_mat("Mat_Flower_Cream", "#FFF2CF", roughness=0.84),
        "flower_lavender": make_color_mat("Mat_Flower_Lavender", "#CBB8EC", roughness=0.84),
        "pc_cream": make_color_mat("Mat_PC_Cream", "#FFF7F0", roughness=0.72),
        "pc_pink": make_color_mat("Mat_PC_BerryPink", "#F7B5C6", roughness=0.76),
        "pc_mat_berry": make_color_mat("Mat_PC_DeskMat", "#EAA0B4", roughness=0.90),
        "pc_dark": make_color_mat("Mat_PC_Charcoal", "#443B42", roughness=0.68),
        "neon_pink": make_color_mat("Mat_Neon_Pink", "#FFD4E6", roughness=0.40, emissive_hex="#FF78B4", emissive_strength=2.3),
        "neon_mint": make_color_mat("Mat_Neon_Mint", "#D4FFF4", roughness=0.40, emissive_hex="#68F2D0", emissive_strength=2.2),
        "neon_gold": make_color_mat("Mat_Neon_Gold", "#FFF4CC", roughness=0.45, emissive_hex="#FFD66B", emissive_strength=2.0),

        "book_sage": make_color_mat("Mat_Book_Sage", "#A7C5A3", roughness=0.85),
        "book_rose": make_color_mat("Mat_Book_Rose", "#E7A8A5", roughness=0.85),
        "book_butter": make_color_mat("Mat_Book_Butter", "#F2D592", roughness=0.85),
        "book_lavender": make_color_mat("Mat_Book_Lavender", "#C7B9DA", roughness=0.85),
        "book_apricot": make_color_mat("Mat_Book_Apricot", "#EDB09E", roughness=0.85),
        "frame_art": make_color_mat("Mat_Frame_Art", "#FCE0C6", roughness=0.86),

        # Gift materials
        "teddy_fur": make_color_mat("Mat_Teddy_Fur", "#BA7D53", roughness=0.93),
        "teddy_cream": make_color_mat("Mat_Teddy_Cream", "#F9E9D5", roughness=0.92),
        "ribbon_rose": make_color_mat("Mat_Ribbon_Rose", "#E47878", roughness=0.84),
        "bunny_pink": make_color_mat("Mat_Bunny_Pink", "#F7C5CE", roughness=0.93),
        "bunny_inner": make_color_mat("Mat_Bunny_Inner", "#FFF2F0", roughness=0.92),
        "plush_eye": make_color_mat("Mat_Plush_Eye", "#311E17", roughness=0.32),
        "console_mint": make_color_mat("Mat_Console_Mint", "#BBE3D1", roughness=0.78),
        "console_btn": make_color_mat("Mat_Console_Coral", "#F29698", roughness=0.78),
        "console_dpad": make_color_mat("Mat_Console_CreamDark", "#7A6A5E", roughness=0.80),
        "console_screen": make_color_mat("Mat_Console_Screen", "#FFE3E9", roughness=0.65, emissive_hex="#FFB6C6", emissive_strength=1.15),
        "console_heart": make_color_mat("Mat_Console_Heart", "#FF6B88", roughness=0.60, emissive_hex="#FF5E7E", emissive_strength=1.55),
        "star_glow": make_color_mat("Mat_StarLamp_Glow", "#FFF2C8", roughness=0.76, emissive_hex="#FFDF91", emissive_strength=1.75),
    }
    return mats


# ---------------------------------------------------------------------------
# Geometry Primitive Builders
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
    uv_scale: float = 1.2,
) -> bpy.types.Object:
    """Create a beveled box at exact glTF bounds [x0,x1] x [y0,y1] x [z0,z1]."""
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
    """Create a vertical (along glTF Y) cylinder/cone at glTF (gx, y0..y1, gz)."""
    if r_top is None:
        r_top = r_bottom
    bm = bmesh.new()
    depth = abs(y1 - y0)
    bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=cap_tris,
        segments=segments,
        radius1=r_bottom,
        radius2=r_top,
        depth=depth,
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
    uv_box_project(obj, scale=1.5)
    return obj


def create_sphere_gltf(
    name: str,
    gx: float, gy: float, gz: float,
    rx: float, ry: float, rz: float,
    mat=None,
    parent=None,
    u_seg: int = 18,
    v_seg: int = 14,
) -> bpy.types.Object:
    """Create a world-placed smooth ellipsoid at glTF (gx, gy, gz) with radii (rx, ry, rz)."""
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
    uv_box_project(obj, scale=2.5)
    return obj


def create_tube_along_gltf_points(name: str, pts_gltf: list[tuple[float, float, float]], radius: float, mat, ring_sides: int = 10, closed: bool = False):
    """Sweep a circular tube of given radius along a 3D polyline in glTF coordinates."""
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
        ring = []
        for s in range(ring_sides):
            ang = (s / ring_sides) * 2.0 * math.pi
            off = (n1 * math.cos(ang) + n2 * math.sin(ang)) * radius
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


def join_objects_into(target_name: str, objs: list[bpy.types.Object], parent=None) -> bpy.types.Object:
    """Join multiple mesh objects into a single clean multi-material mesh object."""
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
# 1. Floor, 4 Independent Smart-Cutaway Walls, Wood-Beam Ceiling, & Window
# ---------------------------------------------------------------------------

def build_architecture_and_window(mats: dict):
    # --- Top-level Floor Group (never cuts away) ---
    shell_grp = make_empty("Room_Shell_Group")

    oak_slab = create_beveled_box(
        "Floor_Oak_Part", -2.20, 2.20, -0.028, 0.000, -1.90, 1.90,
        bevel_width=0.0, bevel_segments=1, mat=mats["oak_floor"],
    )
    enforce_exact_gltf_y_bounds(oak_slab, y_min=-0.028, y_max=0.000)
    uv_project_floor(oak_slab)

    cocoa_base = create_beveled_box(
        "Floor_Cocoa_Part", -2.20, 2.20, -0.140, -0.028, -1.90, 1.90,
        bevel_width=0.006, bevel_segments=2, mat=mats["diorama_base"],
    )
    enforce_exact_gltf_y_bounds(cocoa_base, y_min=-0.140, y_max=-0.028)

    floor_plinth = join_objects_into("Floor_Plinth", [oak_slab, cocoa_base], parent=shell_grp)
    enforce_exact_gltf_y_bounds(floor_plinth, y_min=-0.140, y_max=0.000)

    apron_parts = [
        create_beveled_box("Apron_Left", -6.00, -2.18, -0.028, -0.002, -1.90, 6.20, bevel_width=0.0, mat=mats["oak_floor_apron"]),
        create_beveled_box("Apron_Right", 2.18, 6.00, -0.028, -0.002, -1.90, 6.20, bevel_width=0.0, mat=mats["oak_floor_apron"]),
        create_beveled_box("Apron_Front", -2.18, 2.18, -0.028, -0.002, 1.88, 6.20, bevel_width=0.0, mat=mats["oak_floor_apron"]),
    ]
    floor_apron = join_objects_into("Floor_Apron", apron_parts, parent=shell_grp)
    enforce_exact_gltf_y_bounds(floor_apron, y_min=-0.028, y_max=-0.002)
    uv_project_floor(floor_apron)

    # --- Top-level `Wall_Back` (Z in [-2.04, -1.90], Window cutout strictly [-0.30, +1.40] x [0.58, 2.22]) ---
    wall_back_grp = make_empty("Wall_Back")
    bw_parts = [
        create_beveled_box("BW_Left", -2.20, -0.30, 0.00, 2.630, -2.04, -1.90, bevel_width=0.004, bevel_segments=2, mat=mats["cream_wall"]),
        create_beveled_box("BW_Right", 1.40, 2.20, 0.00, 2.630, -2.04, -1.90, bevel_width=0.004, bevel_segments=2, mat=mats["cream_wall"]),
        create_beveled_box("BW_Below", -0.30, 1.40, 0.00, 0.58, -2.04, -1.90, bevel_width=0.004, bevel_segments=2, mat=mats["cream_wall"]),
        create_beveled_box("BW_Above", -0.30, 1.40, 2.22, 2.630, -2.04, -1.90, bevel_width=0.004, bevel_segments=2, mat=mats["cream_wall"]),
    ]
    for p in bw_parts:
        uv_project_wall(p, axis="back")
    join_objects_into("Wall_Back_Shell", bw_parts, parent=wall_back_grp)

    bw_trim = [
        create_beveled_box("BW_Skirt", -2.34, 2.34, -0.14, 0.00, -2.04, -1.90, bevel_width=0.004, mat=mats["diorama_base"]),
        create_beveled_box("BW_Baseboard", -2.20, 2.20, 0.00, 0.095, -1.90, -1.878, bevel_width=0.006, mat=mats["wood_rich"]),
        create_beveled_box("BW_Cap", -2.34, 2.34, 2.630, 2.650, -2.04, -1.90, bevel_width=0.004, mat=mats["wood_rich"]),
    ]
    join_objects_into("Wall_Back_Trim", bw_trim, parent=wall_back_grp)

    # --- Top-level `Wall_Left` (X in [-2.34, -2.20], Z in [-2.04, +1.90], Y in [0.00, 2.65]) ---
    wall_left_grp = make_empty("Wall_Left")
    wl_shell = create_beveled_box(
        "Wall_Left_Shell", -2.34, -2.20, 0.00, 2.630, -2.04, 1.90,
        bevel_width=0.005, bevel_segments=2, mat=mats["cream_wall"], parent=wall_left_grp,
    )
    uv_project_wall(wl_shell, axis="left")
    wl_trim = [
        create_beveled_box("WL_Skirt", -2.34, -2.20, -0.14, 0.00, -1.90, 1.90, bevel_width=0.004, mat=mats["diorama_base"]),
        create_beveled_box("WL_Baseboard", -2.20, -2.178, 0.00, 0.095, -1.88, 1.88, bevel_width=0.006, mat=mats["wood_rich"]),
        create_beveled_box("WL_Cap", -2.34, -2.20, 2.630, 2.650, -1.90, 1.90, bevel_width=0.004, mat=mats["wood_rich"]),
    ]
    join_objects_into("Wall_Left_Trim", wl_trim, parent=wall_left_grp)

    # --- Top-level `Wall_Right` (X in [+2.20, +2.34], Z in [-2.04, +1.90], Y in [0.00, 2.65]) ---
    wall_right_grp = make_empty("Wall_Right")
    wr_shell = create_beveled_box(
        "Wall_Right_Shell", 2.20, 2.34, 0.00, 2.630, -2.04, 1.90,
        bevel_width=0.005, bevel_segments=2, mat=mats["cream_wall"], parent=wall_right_grp,
    )
    uv_project_wall(wr_shell, axis="right")
    wr_trim = [
        create_beveled_box("WR_Baseboard", 2.178, 2.20, 0.00, 0.095, -1.88, 1.88, bevel_width=0.006, mat=mats["wood_rich"]),
        create_beveled_box("WR_Cap", 2.20, 2.34, 2.630, 2.650, -1.90, 1.90, bevel_width=0.004, mat=mats["wood_rich"]),
    ]
    join_objects_into("Wall_Right_Trim", wr_trim, parent=wall_right_grp)

    # --- Top-level `Wall_Front` (Z in [+1.90, +2.04], X in [-2.34, +2.34], Y in [0.00, 2.65]) ---
    # With paneled cream-oak bedroom door, brass knob, hanging welcome wreath, & interior baseboard!
    wall_front_grp = make_empty("Wall_Front")
    wf_shell = create_beveled_box(
        "Wall_Front_Shell", -2.34, 2.34, 0.00, 2.630, 1.90, 2.04,
        bevel_width=0.005, bevel_segments=2, mat=mats["cream_wall"], parent=wall_front_grp,
    )
    uv_project_wall(wf_shell, axis="front")

    # Paneled cream-oak bedroom door at X in [-0.65, +0.25] (center X = -0.20, Y in [0.00, 2.04])
    door_parts = [
        # Interior baseboard left & right of door casing
        create_beveled_box("WF_Base_L", -2.18, -0.71, 0.00, 0.095, 1.878, 1.90, bevel_width=0.006, mat=mats["wood_rich"]),
        create_beveled_box("WF_Base_R", 0.31, 2.18, 0.00, 0.095, 1.878, 1.90, bevel_width=0.006, mat=mats["wood_rich"]),
        create_beveled_box("WF_Cap", -2.34, 2.34, 2.630, 2.650, 1.90, 2.04, bevel_width=0.004, mat=mats["wood_rich"]),
        # Honey-oak door casing jambs & header
        create_beveled_box("Door_Jamb_L", -0.71, -0.64, 0.00, 2.08, 1.865, 1.905, bevel_width=0.007, mat=mats["wood_rich"]),
        create_beveled_box("Door_Jamb_R", 0.24, 0.31, 0.00, 2.08, 1.865, 1.905, bevel_width=0.007, mat=mats["wood_rich"]),
        create_beveled_box("Door_Header", -0.73, 0.33, 2.03, 2.11, 1.860, 1.905, bevel_width=0.008, mat=mats["wood_rich"]),
        # Cream-birch door leaf + raised upper & lower Shaker panels
        create_beveled_box("Door_Leaf", -0.64, 0.24, 0.005, 2.03, 1.878, 1.902, bevel_width=0.006, mat=mats["wood_light"]),
        create_beveled_box("Door_Panel_Top", -0.54, 0.14, 1.06, 1.89, 1.868, 1.884, bevel_width=0.006, mat=mats["fabric_cream"]),
        create_beveled_box("Door_Panel_Bot", -0.54, 0.14, 0.16, 0.88, 1.868, 1.884, bevel_width=0.006, mat=mats["fabric_cream"]),
        # Brass doorknob & rosette plate on interior face (-Z)
        create_beveled_box("Door_Plate", 0.135, 0.185, 0.91, 1.01, 1.868, 1.880, bevel_width=0.004, mat=mats["brass"]),
        create_sphere_gltf("Door_BrassKnob", 0.16, 0.96, 1.842, 0.024, 0.024, 0.022, mat=mats["brass"]),
    ]

    # Cute Hanging Botanical Welcome Wreath centered at (X = -0.20, Y = 1.48, Z = 1.855)
    wreath_pts = []
    for wi in range(24):
        ang = (wi / 24.0) * 2.0 * math.pi
        wreath_pts.append((-0.20 + math.cos(ang) * 0.145, 1.48 + math.sin(ang) * 0.145, 1.858))
    door_parts.append(create_tube_along_gltf_points("Door_WreathRing", wreath_pts, radius=0.028, mat=mats["plant_green"], closed=True))
    # Wreath flowers & top ribbon bow
    for fi in range(8):
        ang = (fi / 8.0) * 2.0 * math.pi + 0.2
        fx = -0.20 + math.cos(ang) * 0.145
        fy = 1.48 + math.sin(ang) * 0.145
        fmat = mats["flower_pink"] if fi % 3 == 0 else (mats["flower_cream"] if fi % 3 == 1 else mats["flower_lavender"])
        door_parts.append(create_sphere_gltf(f"Wreath_Bloom_{fi}", fx, fy, 1.832, 0.022, 0.022, 0.014, mat=fmat))
    door_parts.append(create_sphere_gltf("Wreath_BowL", -0.23, 1.63, 1.835, 0.030, 0.018, 0.014, mat=mats["ribbon_rose"]))
    door_parts.append(create_sphere_gltf("Wreath_BowR", -0.17, 1.63, 1.835, 0.030, 0.018, 0.014, mat=mats["ribbon_rose"]))
    join_objects_into("Wall_Front_Door", door_parts, parent=wall_front_grp)

    # --- Top-level `Ceiling_Group` (Y in [2.65, 2.76], X in [-2.34, +2.34], Z in [-2.04, +2.04]) ---
    # Note: Avoid "beam"/"glow" in solid rafter mesh names so BedroomModel3D keeps castShadow=True on rafters!
    ceiling_grp = make_empty("Ceiling_Group")
    create_beveled_box(
        "Ceiling_PlasterSlab", -2.34, 2.34, 2.65, 2.76, -2.04, 2.04,
        bevel_width=0.006, bevel_segments=2, mat=mats["ceiling_plaster"], parent=ceiling_grp,
    )
    rafter_parts = []
    for idx, rz in enumerate((-1.35, -0.45, 0.45, 1.35)):
        rafter_parts.append(
            create_beveled_box(f"Ceiling_Rafter_{idx}", -2.20, 2.20, 2.54, 2.652, rz - 0.055, rz + 0.055, bevel_width=0.010, mat=mats["wood_rich"])
        )
    join_objects_into("Ceiling_Timbers", rafter_parts, parent=ceiling_grp)

    # Warm glowing flush-mount milk-glass ceiling light at (0.0, 2.60, 0.0)
    cl_collar = create_cylinder_gltf("Ceiling_LightCollar", 0.0, 0.0, 2.615, 2.652, r_bottom=0.22, r_top=0.23, segments=32, bevel_width=0.006, mat=mats["wood_rich"])
    cl_brass = create_cylinder_gltf("Ceiling_LightRing", 0.0, 0.0, 2.602, 2.618, r_bottom=0.20, r_top=0.205, segments=32, bevel_width=0.004, mat=mats["brass"])
    cl_dome = create_sphere_gltf("Ceiling_MilkDome", 0.0, 2.595, 0.0, 0.185, 0.065, 0.185, mat=mats["ceiling_milk_glow"], u_seg=28, v_seg=18)
    join_objects_into("Ceiling_Fixture", [cl_collar, cl_brass, cl_dome], parent=ceiling_grp)

    # --- `Window_Group`: Sill, Mullion Frame, Subtle Glass, Exterior Flower Planter + Balcony Rail, Curtains, Fairy Lights ---
    win_grp = make_empty("Window_Group")

    sill_main = create_beveled_box(
        "Window_Sill_Slab", -0.37, 1.47, 0.534, 0.580, -2.05, -1.720,
        bevel_width=0.014, bevel_segments=4, mat=mats["wood_rich"],
    )
    enforce_exact_gltf_y_bounds(sill_main, y_min=0.534, y_max=0.580)
    sill_corbel_l = create_beveled_box("Sill_Corbel_L", -0.24, -0.17, 0.455, 0.536, -1.90, -1.77, bevel_width=0.010, mat=mats["wood_rich"])
    sill_corbel_r = create_beveled_box("Sill_Corbel_R", 1.27, 1.34, 0.455, 0.536, -1.90, -1.77, bevel_width=0.010, mat=mats["wood_rich"])
    win_sill = join_objects_into("Window_Sill", [sill_main, sill_corbel_l, sill_corbel_r], parent=win_grp)
    enforce_exact_gltf_y_bounds(win_sill, y_max=0.580)

    frame_parts = [
        create_beveled_box("WF_Trim_L", -0.36, -0.28, 0.58, 2.28, -2.045, -1.882, bevel_width=0.007, mat=mats["wood"]),
        create_beveled_box("WF_Trim_R", 1.38, 1.46, 0.58, 2.28, -2.045, -1.882, bevel_width=0.007, mat=mats["wood"]),
        create_beveled_box("WF_Trim_Top", -0.38, 1.48, 2.20, 2.29, -2.045, -1.878, bevel_width=0.008, mat=mats["wood"]),
        create_beveled_box("WF_Inner_Bot", -0.29, 1.39, 0.580, 0.608, -2.01, -1.91, bevel_width=0.005, mat=mats["wood"]),
        create_beveled_box("WF_Mullion_V1", 0.262, 0.288, 0.60, 2.21, -1.985, -1.935, bevel_width=0.004, mat=mats["wood_light"]),
        create_beveled_box("WF_Mullion_V2", 0.812, 0.838, 0.60, 2.21, -1.985, -1.935, bevel_width=0.004, mat=mats["wood_light"]),
        create_beveled_box("WF_Mullion_H1", -0.29, 1.39, 1.392, 1.418, -1.985, -1.935, bevel_width=0.004, mat=mats["wood_light"]),
    ]
    join_objects_into("Window_Frame", frame_parts, parent=win_grp)

    # Subtle translucent glass panes (`Window_Glass`, alpha = 0.08, low roughness)
    create_beveled_box(
        "Window_Glass", -0.285, 1.385, 0.605, 2.205, -1.964, -1.958,
        bevel_width=0.0, mat=mats["window_glass"], parent=win_grp,
    )

    # Near-Layer 3D Exterior Window Planter & Balcony Railing (`Window_Exterior_Planter`)
    # Z in [-2.26, -2.01], X in [-0.36, +1.46], Y in [0.40, 0.74]
    planter_parts = [
        # Wooden flower trough & corbel supports outside window
        create_beveled_box("Ext_Trough", -0.32, 1.42, 0.43, 0.575, -2.21, -2.01, bevel_width=0.010, mat=mats["wood_rich"]),
        create_beveled_box("Ext_Soil", -0.30, 1.40, 0.54, 0.578, -2.19, -2.03, bevel_width=0.004, mat=mats["plant_soil"]),
        create_beveled_box("Ext_Corbel_1", -0.22, -0.16, 0.40, 0.44, -2.19, -2.01, bevel_width=0.006, mat=mats["wood_rich"]),
        create_beveled_box("Ext_Corbel_2", 0.52, 0.58, 0.40, 0.44, -2.19, -2.01, bevel_width=0.006, mat=mats["wood_rich"]),
        create_beveled_box("Ext_Corbel_3", 1.26, 1.32, 0.40, 0.44, -2.19, -2.01, bevel_width=0.006, mat=mats["wood_rich"]),
        # Charming low balcony guard rail wrapping Z = -2.25, X in [-0.36, +1.46], Y up to 0.67
        create_beveled_box("Ext_Rail_Top", -0.36, 1.46, 0.648, 0.674, -2.26, -2.23, bevel_width=0.007, mat=mats["fabric_cream"]),
        create_beveled_box("Ext_Rail_Bot", -0.36, 1.46, 0.420, 0.444, -2.26, -2.23, bevel_width=0.006, mat=mats["fabric_cream"]),
        create_beveled_box("Ext_Rail_SideL", -0.36, -0.33, 0.648, 0.674, -2.26, -2.01, bevel_width=0.006, mat=mats["fabric_cream"]),
        create_beveled_box("Ext_Rail_SideR", 1.43, 1.46, 0.648, 0.674, -2.26, -2.01, bevel_width=0.006, mat=mats["fabric_cream"]),
    ]
    for bi in range(13):
        bx_pos = -0.34 + bi * (1.78 / 12.0)
        planter_parts.append(
            create_cylinder_gltf(f"Ext_Baluster_{bi}", bx_pos, -2.245, 0.435, 0.655, r_bottom=0.009, r_top=0.009, segments=10, bevel_width=0.001, mat=mats["fabric_cream"])
        )

    # Lush foliage mounds, trailing ivy leaves, & colorful pastel pink/cream/lavender blooms (Y up to 0.735)
    for gi in range(14):
        gx_p = -0.25 + gi * (1.60 / 13.0)
        gz_p = -2.12 + 0.03 * math.sin(gi * 1.7)
        gy_p = 0.605 + 0.02 * math.cos(gi * 2.1)
        planter_parts.append(create_sphere_gltf(f"Ext_Bush_{gi}", gx_p, gy_p, gz_p, 0.078, 0.055, 0.068, mat=mats["plant_green"]))
        # Trailing ivy leaf hanging over trough front
        if gi % 2 == 0:
            planter_parts.append(create_sphere_gltf(f"Ext_TrailA_{gi}", gx_p, 0.535, -2.215, 0.028, 0.032, 0.018, mat=mats["plant_green"]))
            planter_parts.append(create_sphere_gltf(f"Ext_TrailB_{gi}", gx_p + 0.015, 0.480, -2.222, 0.022, 0.026, 0.015, mat=mats["plant_green"]))

    flower_mats = [mats["flower_pink"], mats["flower_cream"], mats["flower_lavender"]]
    for fl_i in range(21):
        fx_p = -0.26 + fl_i * (1.62 / 20.0)
        fz_p = -2.15 + 0.045 * math.cos(fl_i * 2.3)
        fy_p = 0.655 + 0.045 * abs(math.sin(fl_i * 1.5))
        f_mat = flower_mats[fl_i % 3]
        planter_parts.append(create_sphere_gltf(f"Ext_Bloom_{fl_i}", fx_p, fy_p, fz_p, 0.038, 0.034, 0.038, mat=f_mat))

    ext_planter = join_objects_into("Window_Exterior_Planter", planter_parts, parent=win_grp)
    enforce_exact_gltf_y_bounds(ext_planter, y_min=0.400, y_max=0.738)

    # --- Curtains & 12 Warm Emissive Fairy Lights ---
    curtain_parts = []
    bm_rod = bmesh.new()
    bmesh.ops.create_cone(bm_rod, cap_ends=True, cap_tris=False, segments=20, radius1=0.017, radius2=0.017, depth=2.06)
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

    for fx in (-0.50, 1.60):
        curtain_parts.append(create_sphere_gltf(f"Finial_{fx}", fx, 2.35, -1.81, 0.032, 0.032, 0.032, mat=mats["wood_rich"]))
    for br_x in (-0.38, 1.44):
        curtain_parts.append(create_beveled_box(f"RodBracket_{br_x}", br_x - 0.016, br_x + 0.016, 2.33, 2.37, -1.90, -1.80, bevel_width=0.004, mat=mats["wood_rich"]))

    def build_pleated_curtain(cname: str, cx_center: float, width: float, pull_dir: float):
        nx, ny = 28, 34
        bm_c = bmesh.new()
        grid_verts = []
        for iy in range(ny):
            ty = iy / (ny - 1)
            yg = 2.34 - ty * (2.34 - 0.45)
            cinch = math.exp(-(((ty - 0.66) / 0.18) ** 2))
            cur_w = width * (1.0 - 0.34 * cinch)
            shift_x = pull_dir * 0.045 * cinch
            row = []
            for ix in range(nx):
                tx = ix / (nx - 1)
                xg = cx_center + shift_x + (tx - 0.5) * cur_w
                pleat_amp = 0.016 + 0.018 * math.sin(ty * math.pi * 0.85) * (1.0 - 0.45 * cinch)
                zg = -1.80 + math.sin(tx * 4.5 * math.pi) * pleat_amp
                row.append(bm_c.verts.new(g2b(xg, yg, zg)))
            grid_verts.append(row)
        for iy in range(ny - 1):
            for ix in range(nx - 1):
                bm_c.faces.new((grid_verts[iy][ix], grid_verts[iy][ix + 1], grid_verts[iy + 1][ix + 1], grid_verts[iy + 1][ix]))
        geom = bm_c.faces[:] + bm_c.edges[:] + bm_c.verts[:]
        bmesh.ops.solidify(bm_c, geom=geom, thickness=0.012)
        mc = bpy.data.meshes.new(cname + "_Mesh")
        bm_c.to_mesh(mc)
        bm_c.free()
        c_obj = link_obj(cname, mc, mat=mats["curtain_sheer"])
        uv_box_project(c_obj, scale=2.0)
        return c_obj

    curtain_parts.append(build_pleated_curtain("Curtain_Left", cx_center=-0.38, width=0.25, pull_dir=-1.0))
    curtain_parts.append(build_pleated_curtain("Curtain_Right", cx_center=1.43, width=0.21, pull_dir=+1.0))
    curtain_parts.append(create_beveled_box("Curtain_Tie_L", -0.51, -0.34, 1.07, 1.11, -1.84, -1.76, bevel_width=0.012, mat=mats["curtain_tie"]))
    curtain_parts.append(create_beveled_box("Curtain_Tie_R", 1.38, 1.52, 1.07, 1.11, -1.84, -1.76, bevel_width=0.012, mat=mats["curtain_tie"]))
    join_objects_into("Window_Curtains", curtain_parts, parent=win_grp)

    fairy_pts = []
    for i in range(40):
        t = i / 39.0
        xg = -0.38 + t * (1.44 - (-0.38))
        sag = 4.0 * t * (1.0 - t)
        fairy_pts.append((xg, 2.32 - 0.19 * sag, -1.78 + 0.015 * sag))
    fairy_parts = [create_tube_along_gltf_points("Fairy_Wire", fairy_pts, radius=0.004, mat=mats["fairy_wire"])]
    for b_idx in range(12):
        t = (b_idx + 0.5) / 12.0
        xg = -0.38 + t * (1.44 - (-0.38))
        sag = 4.0 * t * (1.0 - t)
        yg = 2.32 - 0.19 * sag
        zg = -1.78 + 0.015 * sag
        fairy_parts.append(create_cylinder_gltf(f"FairyCap_{b_idx}", xg, zg, yg - 0.018, yg, r_bottom=0.009, r_top=0.007, segments=12, bevel_width=0.002, mat=mats["brass"]))
        fairy_parts.append(create_sphere_gltf(f"FairyBulb_{b_idx}", xg, yg - 0.036, zg, 0.022, 0.026, 0.022, mat=mats["fairy_bulb"]))
    join_objects_into("Window_FairyLights", fairy_parts, parent=win_grp)

    return wall_back_grp, wall_left_grp, wall_right_grp, wall_front_grp, ceiling_grp


# ---------------------------------------------------------------------------
# 2. Cozy Single Bed with Dual-State Quilts (`Bed_Quilt_Folded` & `Bed_Quilt_Covered`)
# ---------------------------------------------------------------------------

def build_bed(mats: dict):
    bed_grp = make_empty("Bed_Group")

    frame_parts = [
        create_cylinder_gltf("Bed_Leg_BL", -2.01, -1.77, 0.00, 0.78, r_bottom=0.036, r_top=0.044, mat=mats["wood_rich"]),
        create_cylinder_gltf("Bed_Leg_BR", -0.95, -1.77, 0.00, 0.78, r_bottom=0.036, r_top=0.044, mat=mats["wood_rich"]),
        create_cylinder_gltf("Bed_Leg_FL", -2.01, -0.03, 0.00, 0.30, r_bottom=0.034, r_top=0.042, mat=mats["wood_rich"]),
        create_cylinder_gltf("Bed_Leg_FR", -0.95, -0.03, 0.00, 0.30, r_bottom=0.034, r_top=0.042, mat=mats["wood_rich"]),
        create_beveled_box("Bed_Rail_L", -2.06, -1.98, 0.13, 0.27, -1.735, -0.062, bevel_width=0.014, mat=mats["wood"]),
        create_beveled_box("Bed_Rail_R", -0.98, -0.90, 0.13, 0.27, -1.735, -0.062, bevel_width=0.014, mat=mats["wood"]),
        create_beveled_box("Bed_Rail_Foot", -2.06, -0.90, 0.13, 0.31, -0.06, 0.02, bevel_width=0.016, mat=mats["wood"]),
        create_beveled_box("Bed_Platform", -2.00, -0.96, 0.15, 0.22, -1.735, -0.062, bevel_width=0.008, mat=mats["wood"]),
        create_beveled_box("Bed_HB_Inset", -1.92, -1.04, 0.36, 0.72, -1.742, -1.728, bevel_width=0.008, mat=mats["wood_light"]),
        create_sphere_gltf("BedFinial_L", -2.01, 0.81, -1.77, 0.048, 0.048, 0.048, mat=mats["wood_rich"]),
        create_sphere_gltf("BedFinial_R", -0.95, 0.81, -1.77, 0.048, 0.048, 0.048, mat=mats["wood_rich"]),
    ]

    bm_hb = bmesh.new()
    nx_hb = 25
    front_bot, front_top, back_bot, back_top = [], [], [], []
    for i in range(nx_hb):
        t = i / (nx_hb - 1)
        xg = -2.03 + t * (-0.93 - (-2.03))
        arch_y = 0.74 + 0.17 * math.sin(t * math.pi)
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
    bev_hb.width = 0.016
    bev_hb.segments = 3
    bev_hb.limit_method = 'ANGLE'
    bev_hb.use_clamp_overlap = True
    apply_all_modifiers(hb_obj)
    uv_box_project(hb_obj)
    frame_parts.append(hb_obj)
    join_objects_into("Bed_Frame", frame_parts, parent=bed_grp)

    # Mattress top surface STRICTLY at Y = 0.390m
    mattress = create_beveled_box(
        "Bed_Mattress", -2.01, -0.95, 0.220, 0.390, -1.73, -0.04,
        bevel_width=0.042, bevel_segments=5, mat=mats["fabric_cream"], parent=bed_grp,
    )
    enforce_exact_gltf_y_bounds(mattress, y_min=0.220, y_max=0.390)

    # Plump Rounded Pillow centered at (-1.48, 0.44, -1.52)
    bm_p = bmesh.new()
    bmesh.ops.create_cube(bm_p, size=1.0)
    bmesh.ops.subdivide_edges(bm_p, edges=bm_p.edges[:], cuts=3, use_grid_fill=True)
    bx_p, by_p, bz_p = g2b(-1.48, 0.44, -1.52)
    for v in bm_p.verts:
        nx_l, ny_l, nz_l = v.co.x * 2.0, v.co.y * 2.0, v.co.z * 2.0
        r2 = min(1.0, 0.5 * (nx_l * nx_l + ny_l * ny_l))
        puff = 1.0 - 0.35 * r2
        v.co = Vector((bx_p + nx_l * 0.22, by_p + ny_l * 0.145, bz_p + nz_l * 0.052 * puff))
    mp = bpy.data.meshes.new("Bed_Pillow_Mesh")
    bm_p.to_mesh(mp)
    bm_p.free()
    pillow = link_obj("Bed_Pillow", mp, parent=bed_grp, mat=mats["fabric_pillow"])
    sub_p = pillow.modifiers.new("Subsurf", 'SUBSURF')
    sub_p.levels = 2
    apply_all_modifiers(pillow)
    shade_smooth_clean(pillow)
    uv_box_project(pillow, scale=2.0)

    # --- State A: `Bed_Quilt_Folded` (foot-of-bed folded quilt, Z in [-0.55, 0.00]) ---
    bm_qf = bmesh.new()
    nx_q, nz_q = 34, 18
    q_grid = []
    for iz in range(nz_q):
        tz = iz / (nz_q - 1)
        zg = -0.55 + tz * 0.55
        cuff_bump = 0.010 * math.exp(-(((tz - 0.12) / 0.10) ** 2))
        end_taper = math.sin(min(1.0, tz * 6.0) * 0.5 * math.pi) * math.sin(min(1.0, (1.0 - tz) * 6.0) * 0.5 * math.pi)
        row = []
        for ix in range(nx_q):
            s = (ix / (nx_q - 1) - 0.5) * 2.0
            abs_s = abs(s)
            if abs_s <= 0.74:
                u_top = s / 0.74
                xg = -1.48 + u_top * 0.54
                yg = 0.418 + (0.010 * (1.0 - u_top * u_top) + cuff_bump) * end_taper
            else:
                u_side = (abs_s - 0.74) / 0.26
                sign = 1.0 if s >= 0 else -1.0
                xg = -1.48 + sign * (0.54 + 0.024 * math.sin(u_side * 0.5 * math.pi))
                yg = 0.418 - 0.165 * (u_side ** 1.25)
            row.append(bm_qf.verts.new(g2b(xg, yg, zg)))
        q_grid.append(row)
    for iz in range(nz_q - 1):
        for ix in range(nx_q - 1):
            bm_qf.faces.new((q_grid[iz][ix], q_grid[iz + 1][ix], q_grid[iz + 1][ix + 1], q_grid[iz][ix + 1]))
    bmesh.ops.recalc_face_normals(bm_qf, faces=bm_qf.faces[:])
    bmesh.ops.solidify(bm_qf, geom=bm_qf.faces[:] + bm_qf.edges[:] + bm_qf.verts[:], thickness=0.024)
    mqf = bpy.data.meshes.new("Bed_Quilt_Folded_Mesh")
    bm_qf.to_mesh(mqf)
    bm_qf.free()
    quilt_folded = link_obj("Bed_Quilt_Folded", mqf, parent=bed_grp, mat=mats["bed_quilt"])
    sub_qf = quilt_folded.modifiers.new("Subsurf", 'SUBSURF')
    sub_qf.levels = 1
    apply_all_modifiers(quilt_folded)
    shade_smooth_clean(quilt_folded)
    uv_box_project(quilt_folded, scale=0.95)

    # --- State B: `Bed_Quilt_Covered` (puffy sleeping duvet + cream top-sheet cuff, Z in [-1.24, -0.02], X in [-2.03, -0.93]) ---
    # Arches smoothly up to Y = 0.61m over Mochi's sleeping torso/legs (Z in [-1.20, -0.52]),
    # tapers to Y = 0.25m on side skirts, and stops cleanly at Z = -1.24 so pillow & head stay 100% uncovered!
    def covered_profile(s: float, tz: float):
        # tz = 0 at Z = -1.24 (collar over shoulders), tz = 1 at Z = -0.02 (foot of bed)
        zg = -1.24 + tz * (-0.02 - (-1.24))
        # Longitudinal body-dome envelope: full 1.0 across torso/legs (Z in [-1.24, -0.50] -> tz in [0.0, 0.61]),
        # then smoothly tapering down toward mattress top at foot of bed (tz -> 1.0)
        if tz <= 0.61:
            # Subtle natural duvet puff wave (shoulder arch + cozy knee/toe puff)
            z_dome = 0.96 + 0.04 * math.sin((tz / 0.61) * math.pi)
        else:
            u_foot = (tz - 0.61) / 0.39
            z_dome = 0.96 * (0.5 * (1.0 + math.cos(u_foot * math.pi))) ** 0.85

        abs_s = abs(s)
        if abs_s <= 0.78:
            u_top = s / 0.78  # -1..1 across mattress width [-2.00..-0.96]
            xg = -1.48 + u_top * 0.525
            # Wide spacious cosine-plateau arch so Mochi's torso & arms (|x + 1.48| <= 0.24) have >= 0.595m inner clearance!
            x_arch = max(0.0, math.cos(u_top * 0.5 * math.pi)) ** 0.72
            yg = 0.402 + 0.194 * x_arch * z_dome
        else:
            u_side = (abs_s - 0.78) / 0.22  # 0..1 draping down left & right sides to X = -2.03 / -0.93, Y = 0.25
            sign = 1.0 if s >= 0 else -1.0
            xg = -1.48 + sign * (0.525 + 0.025 * math.sin(u_side * 0.5 * math.pi))
            yg = 0.402 - 0.152 * (u_side ** 1.2)
        return xg, yg, zg

    # Main diamond-quilted duvet shell (Z in [-1.18, -0.02])
    bm_qc = bmesh.new()
    nx_c, nz_c = 40, 28
    c_grid = []
    for iz in range(nz_c):
        tz = 0.045 + (iz / (nz_c - 1)) * 0.955  # starts slightly behind cream collar cuff (-1.185..-0.02)
        row = []
        for ix in range(nx_c):
            s = (ix / (nx_c - 1) - 0.5) * 2.0
            xg, yg, zg = covered_profile(s, tz)
            row.append(bm_qc.verts.new(g2b(xg, yg, zg)))
        c_grid.append(row)
    for iz in range(nz_c - 1):
        for ix in range(nx_c - 1):
            # Winding so normal points UP/OUTWARD (+Y_gltf), then solidify outward (-0.020) so inner clearance stays untouched!
            bm_qc.faces.new((c_grid[iz][ix], c_grid[iz][ix + 1], c_grid[iz + 1][ix + 1], c_grid[iz + 1][ix]))
    bmesh.ops.recalc_face_normals(bm_qc, faces=bm_qc.faces[:])
    # Ensure top normals face +Z_bl (+Y_gltf) before outward solidify
    for f in bm_qc.faces:
        if f.normal.z < 0:
            f.normal_flip()
    bmesh.ops.solidify(bm_qc, geom=bm_qc.faces[:] + bm_qc.edges[:] + bm_qc.verts[:], thickness=-0.020)
    bmesh.ops.recalc_face_normals(bm_qc, faces=bm_qc.faces[:])
    mqc = bpy.data.meshes.new("QuiltCoveredMain_Mesh")
    bm_qc.to_mesh(mqc)
    bm_qc.free()
    qc_main = link_obj("QuiltCovered_Main", mqc, mat=mats["bed_quilt"])
    uv_box_project(qc_main, scale=0.95)

    # Turned-back plump cream top-sheet collar cuff along Z in [-1.24, -1.11]
    bm_cf = bmesh.new()
    nx_cf, nz_cf = 36, 9
    cf_grid = []
    for iz in range(nz_cf):
        u_cuff = iz / (nz_cf - 1)  # 0 at Z = -1.24, 1 at Z = -1.11
        tz = u_cuff * 0.106
        cuff_puff = 0.012 * math.sin(u_cuff * math.pi)
        row = []
        for ix in range(nx_cf):
            s = (ix / (nx_cf - 1) - 0.5) * 2.0
            xg, yg, zg = covered_profile(s, tz)
            row.append(bm_cf.verts.new(g2b(xg, yg + 0.016 + cuff_puff, zg)))
        cf_grid.append(row)
    for iz in range(nz_cf - 1):
        for ix in range(nx_cf - 1):
            bm_cf.faces.new((cf_grid[iz][ix], cf_grid[iz][ix + 1], cf_grid[iz + 1][ix + 1], cf_grid[iz + 1][ix]))
    for f in bm_cf.faces:
        if f.normal.z < 0:
            f.normal_flip()
    bmesh.ops.solidify(bm_cf, geom=bm_cf.faces[:] + bm_cf.edges[:] + bm_cf.verts[:], thickness=-0.014)
    bmesh.ops.recalc_face_normals(bm_cf, faces=bm_cf.faces[:])
    mcf = bpy.data.meshes.new("QuiltCoveredCuff_Mesh")
    bm_cf.to_mesh(mcf)
    bm_cf.free()
    qc_cuff = link_obj("QuiltCovered_Cuff", mcf, mat=mats["fabric_cream"])
    uv_box_project(qc_cuff, scale=1.5)

    quilt_covered = join_objects_into("Bed_Quilt_Covered", [qc_main, qc_cuff], parent=bed_grp)
    enforce_exact_gltf_y_bounds(quilt_covered, y_min=0.250, y_max=0.615)


# ---------------------------------------------------------------------------
# 3. Left-Wall Warm Writing Desk + Cushioned Study Stool (`Desk_Group`)
# ---------------------------------------------------------------------------

def build_desk_area(mats: dict):
    desk_grp = make_empty("Desk_Group")

    top_slab = create_beveled_box(
        "Desk_Top_Part", -2.12, -1.44, 0.576, 0.620, 0.45, 1.55,
        bevel_width=0.015, bevel_segments=4, mat=mats["wood"],
    )
    enforce_exact_gltf_y_bounds(top_slab, y_min=0.576, y_max=0.620)

    desk_parts = [
        top_slab,
        create_cylinder_gltf("Desk_Leg_BL", -2.06, 0.51, 0.00, 0.58, r_bottom=0.022, r_top=0.032, mat=mats["wood_rich"]),
        create_cylinder_gltf("Desk_Leg_BR", -2.06, 1.49, 0.00, 0.58, r_bottom=0.022, r_top=0.032, mat=mats["wood_rich"]),
        create_cylinder_gltf("Desk_Leg_FL", -1.50, 0.51, 0.00, 0.58, r_bottom=0.022, r_top=0.032, mat=mats["wood_rich"]),
        create_cylinder_gltf("Desk_Leg_FR", -1.50, 1.49, 0.00, 0.58, r_bottom=0.022, r_top=0.032, mat=mats["wood_rich"]),
        create_beveled_box("Desk_Drawer_Box", -2.05, -1.48, 0.455, 0.576, 0.49, 0.80, bevel_width=0.008, mat=mats["wood_light"]),
        create_beveled_box("Desk_Drawer_Face", -1.485, -1.462, 0.465, 0.566, 0.505, 0.785, bevel_width=0.007, mat=mats["wood"]),
        create_beveled_box("Desk_Apron_Front", -1.51, -1.48, 0.535, 0.576, 0.80, 1.49, bevel_width=0.006, mat=mats["wood"]),
        create_beveled_box("Desk_Apron_Back", -2.08, -2.04, 0.510, 0.576, 0.51, 1.49, bevel_width=0.006, mat=mats["wood"]),
        create_sphere_gltf("Desk_BrassPull", -1.452, 0.515, 0.645, 0.016, 0.016, 0.016, mat=mats["brass"]),
    ]
    desk_table = join_objects_into("Desk_Table", desk_parts, parent=desk_grp)
    enforce_exact_gltf_y_bounds(desk_table, y_min=0.000, y_max=0.620)

    lamp_parts = [
        create_cylinder_gltf("Lamp_WoodFoot", -1.88, 0.62, 0.620, 0.640, r_bottom=0.068, r_top=0.062, mat=mats["wood_rich"]),
        create_cylinder_gltf("Lamp_CeramicBody", -1.88, 0.62, 0.638, 0.755, r_bottom=0.058, r_top=0.032, mat=mats["lamp_base"]),
        create_cylinder_gltf("Lamp_BrassStem", -1.88, 0.62, 0.750, 0.855, r_bottom=0.011, r_top=0.011, mat=mats["brass"]),
    ]
    bm_sh = bmesh.new()
    n_pleats = 36
    bot_ring, top_ring = [], []
    bx_l, by_l, _ = g2b(-1.88, 0.0, 0.62)
    for i in range(n_pleats):
        ang = (i / n_pleats) * 2.0 * math.pi
        pleat = 1.0 + 0.055 * (1.0 if i % 2 == 0 else -1.0)
        rb = 0.105 * pleat
        rt = 0.062 * pleat
        bot_ring.append(bm_sh.verts.new((bx_l + math.cos(ang) * rb, by_l + math.sin(ang) * rb, 0.825)))
        top_ring.append(bm_sh.verts.new((bx_l + math.cos(ang) * rt, by_l + math.sin(ang) * rt, 0.960)))
    for i in range(n_pleats):
        inext = (i + 1) % n_pleats
        bm_sh.faces.new((bot_ring[i], bot_ring[inext], top_ring[inext], top_ring[i]))
    bmesh.ops.recalc_face_normals(bm_sh, faces=bm_sh.faces[:])
    bmesh.ops.solidify(bm_sh, geom=bm_sh.faces[:] + bm_sh.edges[:] + bm_sh.verts[:], thickness=0.008)
    m_sh = bpy.data.meshes.new("LampShade_Mesh")
    bm_sh.to_mesh(m_sh)
    bm_sh.free()
    lamp_parts.append(link_obj("Lamp_PleatedShade", m_sh, mat=mats["lamp_shade"]))
    desk_lamp = join_objects_into("Desk_Lamp", lamp_parts, parent=desk_grp)
    enforce_exact_gltf_y_bounds(desk_lamp, y_min=0.620, y_max=0.960)

    nb_cover = create_beveled_box("Notebook_Cover", -1.78, -1.52, 0.620, 0.627, 0.83, 1.17, bevel_width=0.003, mat=mats["terracotta"])
    nb_pages = create_beveled_box("Notebook_Pages", -1.77, -1.53, 0.626, 0.635, 0.84, 1.16, bevel_width=0.003, mat=mats["notebook"])
    mesh_nb = nb_pages.data
    uv_nb = ensure_uv(mesh_nb)
    mw_nb = nb_pages.matrix_world
    for poly in mesh_nb.polygons:
        for loop_idx in poly.loop_indices:
            wco = mw_nb @ mesh_nb.vertices[mesh_nb.loops[loop_idx].vertex_index].co
            xg, zg = wco.x, -wco.y
            u = (1.16 - zg) / (1.16 - 0.84)
            v = (-1.53 - xg) / (-1.53 - (-1.77))
            uv_nb.data[loop_idx].uv = (max(0.0, min(1.0, u)), max(0.0, min(1.0, v)))
    join_objects_into("Desk_Notebook", [nb_pages, nb_cover], parent=desk_grp)

    prop_parts = [
        create_cylinder_gltf("PenCup_Body", -1.96, 0.84, 0.620, 0.705, r_bottom=0.032, r_top=0.035, mat=mats["wood_rich"]),
        create_cylinder_gltf("Pencil_1", -1.97, 0.83, 0.64, 0.755, r_bottom=0.0045, r_top=0.0045, segments=10, bevel_width=0.001, mat=mats["book_rose"]),
        create_cylinder_gltf("Pencil_2", -1.95, 0.85, 0.64, 0.765, r_bottom=0.0045, r_top=0.0045, segments=10, bevel_width=0.001, mat=mats["book_sage"]),
        create_cylinder_gltf("Pencil_3", -1.96, 0.835, 0.64, 0.748, r_bottom=0.0045, r_top=0.0045, segments=10, bevel_width=0.001, mat=mats["book_butter"]),
        create_cylinder_gltf("Mug_Body", -1.94, 1.12, 0.620, 0.692, r_bottom=0.032, r_top=0.036, mat=mats["lamp_base"]),
        create_cylinder_gltf("Mug_Cocoa", -1.94, 1.12, 0.675, 0.686, r_bottom=0.030, r_top=0.030, bevel_width=0.001, mat=mats["cocoa_drink"]),
        create_beveled_box("Mug_Handle", -1.95, -1.93, 0.638, 0.678, 1.152, 1.174, bevel_width=0.006, mat=mats["lamp_base"]),
    ]
    join_objects_into("Desk_Props", prop_parts, parent=desk_grp)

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
        p_top = Vector(g2b(-1.18 + math.cos(ang) * 0.125, 0.255, 1.00 + math.sin(ang) * 0.125))
        p_bot = Vector(g2b(-1.18 + math.cos(ang) * 0.165, 0.000, 1.00 + math.sin(ang) * 0.165))
        mid = 0.5 * (p_top + p_bot)
        vec = p_top - p_bot
        bm_leg = bmesh.new()
        bmesh.ops.create_cone(bm_leg, cap_ends=True, cap_tris=False, segments=16, radius1=0.017, radius2=0.024, depth=vec.length)
        rot_q = Vector((0.0, 0.0, 1.0)).rotation_difference(vec.normalized())
        for v in bm_leg.verts:
            v.co = (rot_q @ v.co) + mid
        ml = bpy.data.meshes.new(f"StoolLeg_{leg_i}_Mesh")
        bm_leg.to_mesh(ml)
        bm_leg.free()
        leg_obj = link_obj(f"StoolLeg_{leg_i}", ml, mat=mats["wood_rich"])
        uv_box_project(leg_obj)
        stool_parts.append(leg_obj)
    stool_parts.append(create_cylinder_gltf("Stool_CrossA", -1.18, 1.00, 0.095, 0.115, r_bottom=0.145, r_top=0.145, segments=24, bevel_width=0.005, mat=mats["wood"]))
    desk_stool = join_objects_into("Desk_Stool", stool_parts, parent=desk_grp)
    enforce_exact_gltf_y_bounds(desk_stool, y_min=0.000, y_max=0.340)


# ---------------------------------------------------------------------------
# 4. NEW Right-Wall Pastel PC Gaming Station (`PC_Desk_Group`)
# ---------------------------------------------------------------------------

def build_pc_gaming_station(mats: dict):
    pc_grp = make_empty("PC_Desk_Group")

    # --- Gaming Desk: X in [+1.46, +2.14], Z in [-0.12, +1.22], tabletop strictly at Y = 0.640m ---
    pc_top = create_beveled_box(
        "PC_Desk_TopSlab", 1.46, 2.14, 0.598, 0.640, -0.12, 1.22,
        bevel_width=0.016, bevel_segments=4, mat=mats["pc_cream"],
    )
    enforce_exact_gltf_y_bounds(pc_top, y_min=0.598, y_max=0.640)
    pc_edge_trim = create_beveled_box(
        "PC_Desk_PinkTrim", 1.458, 2.142, 0.606, 0.626, -0.122, 1.222,
        bevel_width=0.005, mat=mats["pc_pink"],
    )
    pc_desk_parts = [
        pc_top,
        pc_edge_trim,
        # Sleek rounded pastel-cream steel legs + floor foot glides
        create_cylinder_gltf("PC_Leg_FL", 1.53, -0.04, 0.02, 0.60, r_bottom=0.024, r_top=0.028, mat=mats["pc_cream"]),
        create_cylinder_gltf("PC_Leg_BL", 2.07, -0.04, 0.02, 0.60, r_bottom=0.024, r_top=0.028, mat=mats["pc_cream"]),
        create_cylinder_gltf("PC_Leg_FR", 1.53, 1.14, 0.02, 0.60, r_bottom=0.024, r_top=0.028, mat=mats["pc_cream"]),
        create_cylinder_gltf("PC_Leg_BR", 2.07, 1.14, 0.02, 0.60, r_bottom=0.024, r_top=0.028, mat=mats["pc_cream"]),
        create_cylinder_gltf("PC_Foot_FL", 1.53, -0.04, 0.00, 0.022, r_bottom=0.032, r_top=0.030, mat=mats["pc_pink"]),
        create_cylinder_gltf("PC_Foot_BL", 2.07, -0.04, 0.00, 0.022, r_bottom=0.032, r_top=0.030, mat=mats["pc_pink"]),
        create_cylinder_gltf("PC_Foot_FR", 1.53, 1.14, 0.00, 0.022, r_bottom=0.032, r_top=0.030, mat=mats["pc_pink"]),
        create_cylinder_gltf("PC_Foot_BR", 2.07, 1.14, 0.00, 0.022, r_bottom=0.032, r_top=0.030, mat=mats["pc_pink"]),
        create_beveled_box("PC_SideBar_L", 1.53, 2.07, 0.08, 0.11, -0.055, -0.025, bevel_width=0.006, mat=mats["pc_cream"]),
        create_beveled_box("PC_SideBar_R", 1.53, 2.07, 0.08, 0.11, 1.125, 1.155, bevel_width=0.006, mat=mats["pc_cream"]),
    ]
    pc_table = join_objects_into("PC_Desk_Table", pc_desk_parts, parent=pc_grp)
    enforce_exact_gltf_y_bounds(pc_table, y_min=0.000, y_max=0.640)

    # --- Curved Widescreen Gaming Monitor (`PC_Monitor`) + Emissive Screen (`PC_Monitor_Screen`) ---
    # Centered at X = +1.86, Z = +0.55, Y = 0.64..1.14, facing -X
    mon_parts = [
        create_beveled_box("Mon_StandBase", 1.80, 1.98, 0.640, 0.654, 0.42, 0.68, bevel_width=0.006, mat=mats["pc_pink"]),
        create_cylinder_gltf("Mon_StandNeck", 1.93, 0.55, 0.650, 0.94, r_bottom=0.024, r_top=0.020, mat=mats["pc_cream"]),
        create_beveled_box("Mon_StandArm", 1.86, 1.94, 0.90, 0.95, 0.52, 0.58, bevel_width=0.008, mat=mats["pc_pink"]),
    ]

    # Curved ultrawide chassis & separate curved screen quad-grid (Z in [+0.21, +0.89], Y in [0.77, 1.14])
    bm_mc = bmesh.new()
    bm_ms = bmesh.new()
    nz_m, ny_m = 24, 6
    c_front, c_back, s_grid = [], [], []
    for iy in range(ny_m):
        ty = iy / (ny_m - 1)
        yg_c = 0.765 + ty * (1.140 - 0.765)
        yg_s = 0.782 + ty * (1.124 - 0.782)
        rf, rb, rs = [], [], []
        for iz in range(nz_m):
            tz = iz / (nz_m - 1)
            u_z = (tz - 0.5) * 2.0  # -1..1
            zg_c = 0.55 + u_z * 0.345
            zg_s = 0.55 + u_z * 0.330
            # Gentle ergonomic curve wrapping toward viewer (-X at ends)
            curve_x = 1.875 - 0.038 * (u_z * u_z)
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
    # Ensure PC_Monitor_Screen normals face -X (toward Mochi & room interior)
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
    # Exact right-side-up UV mapping when facing +X: Left is minZ (0.22 -> u=0), Right is maxZ (0.88 -> u=1), Bottom is minY (0.782 -> v=0)
    uv_ms = ensure_uv(mon_screen.data)
    mw_ms = mon_screen.matrix_world
    for poly in mon_screen.data.polygons:
        for loop_idx in poly.loop_indices:
            wco = mw_ms @ mon_screen.data.vertices[mon_screen.data.loops[loop_idx].vertex_index].co
            yg, zg = wco.z, -wco.y
            u = (zg - 0.22) / (0.88 - 0.22)
            v = (yg - 0.782) / (1.124 - 0.782)
            uv_ms.data[loop_idx].uv = (max(0.0, min(1.0, u)), max(0.0, min(1.0, v)))

    # --- Pastel Berry-Pink Desk Mat + Mechanical RGB Keyboard (X=1.62, Z=0.44) + Cute Mouse (X=1.62, Z=0.74) ---
    periph_parts = [
        create_beveled_box("PC_DeskMat", 1.50, 1.78, 0.640, 0.644, 0.19, 0.86, bevel_width=0.014, mat=mats["pc_mat_berry"]),
        # Mechanical RGB Keyboard
        create_beveled_box("KB_Base", 1.555, 1.685, 0.644, 0.658, 0.275, 0.605, bevel_width=0.006, mat=mats["pc_cream"]),
        create_beveled_box("KB_RGBStrip", 1.552, 1.688, 0.645, 0.650, 0.273, 0.607, bevel_width=0.002, mat=mats["neon_mint"]),
        create_beveled_box("KB_KeysMain", 1.570, 1.665, 0.656, 0.666, 0.295, 0.545, bevel_width=0.004, mat=mats["fabric_pillow"]),
        create_beveled_box("KB_KeysAccent", 1.570, 1.665, 0.656, 0.666, 0.550, 0.590, bevel_width=0.004, mat=mats["pc_pink"]),
        create_beveled_box("KB_Spacebar", 1.558, 1.580, 0.656, 0.667, 0.365, 0.495, bevel_width=0.004, mat=mats["pc_pink"]),
        # Cute Mouse at (X = +1.62, Z = +0.74)
        create_sphere_gltf("PC_MouseBody", 1.62, 0.652, 0.74, 0.048, 0.020, 0.032, mat=mats["pc_cream"]),
        create_sphere_gltf("PC_MouseWheel", 1.645, 0.666, 0.74, 0.010, 0.007, 0.005, mat=mats["pc_pink"]),
    ]
    join_objects_into("PC_Peripherals", periph_parts, parent=pc_grp)

    # --- Glass-Side Mini PC Tower (`PC_Tower`) at X = +1.88, Z = +1.03, Y = 0.64..0.98 ---
    tower_parts = [
        create_beveled_box("Tower_Bottom", 1.72, 2.04, 0.640, 0.675, 0.94, 1.12, bevel_width=0.008, mat=mats["pc_cream"]),
        create_beveled_box("Tower_Top", 1.72, 2.04, 0.950, 0.980, 0.94, 1.12, bevel_width=0.008, mat=mats["pc_pink"]),
        create_beveled_box("Tower_BackWall", 1.72, 2.04, 0.670, 0.955, 1.08, 1.12, bevel_width=0.006, mat=mats["pc_cream"]),
        create_beveled_box("Tower_RearIO", 2.00, 2.04, 0.670, 0.955, 0.94, 1.09, bevel_width=0.006, mat=mats["pc_cream"]),
        create_beveled_box("Tower_FrontMesh", 1.72, 1.755, 0.670, 0.955, 0.94, 1.09, bevel_width=0.006, mat=mats["pc_cream"]),
        # Glowing pastel pink & mint RGB cooling fan rings visible inside!
        create_sphere_gltf("Tower_FanPink", 1.745, 0.86, 1.02, 0.012, 0.052, 0.052, mat=mats["neon_pink"]),
        create_sphere_gltf("Tower_FanMint", 1.745, 0.74, 1.02, 0.012, 0.052, 0.052, mat=mats["neon_mint"]),
        create_beveled_box("Tower_GPU", 1.79, 1.98, 0.76, 0.80, 0.98, 1.07, bevel_width=0.004, mat=mats["pc_pink"]),
        create_beveled_box("Tower_RAM1", 1.88, 1.90, 0.83, 0.91, 1.04, 1.07, bevel_width=0.002, mat=mats["neon_pink"]),
        create_beveled_box("Tower_RAM2", 1.91, 1.93, 0.83, 0.91, 1.04, 1.07, bevel_width=0.002, mat=mats["neon_mint"]),
        create_beveled_box("Tower_SideGlass", 1.755, 2.00, 0.675, 0.950, 0.942, 0.950, bevel_width=0.0, mat=mats["pc_glass"]),
    ]
    join_objects_into("PC_Tower", tower_parts, parent=pc_grp)

    # --- Headphone Stand (`PC_Headset_Stand`) at X=+1.66, Z=+0.02, Y=0.64..0.88 + `PC_Headset_OnStand` ---
    stand_parts = [
        create_cylinder_gltf("HS_Base", 1.66, 0.02, 0.640, 0.656, r_bottom=0.058, r_top=0.052, mat=mats["pc_pink"]),
        create_cylinder_gltf("HS_Stem", 1.66, 0.02, 0.654, 0.870, r_bottom=0.010, r_top=0.009, mat=mats["pc_cream"]),
        create_beveled_box("HS_Cradle", 1.635, 1.685, 0.862, 0.880, -0.015, 0.055, bevel_width=0.006, mat=mats["pc_pink"]),
    ]
    hs_stand = join_objects_into("PC_Headset_Stand", stand_parts, parent=pc_grp)

    # Separate distinct child node `PC_Headset_OnStand` (cute cream & berry-pink cat-ear gaming headset!)
    band_pts = []
    for bi in range(19):
        ang = math.pi * (bi / 18.0)  # 0..pi arch in XY plane around (1.66, 0.80, 0.02)
        hx = 1.66
        hz = 0.02 - math.cos(ang) * 0.072
        hy = 0.79 + math.sin(ang) * 0.095
        band_pts.append((hx, hy, hz))
    headset_parts = [
        create_tube_along_gltf_points("HSet_Band", band_pts, radius=0.012, mat=mats["pc_cream"]),
        # Plump cream & berry-pink earcups + glowing LED ring
        create_sphere_gltf("HSet_CupL", 1.66, 0.765, -0.052, 0.036, 0.046, 0.024, mat=mats["pc_pink"]),
        create_sphere_gltf("HSet_CupR", 1.66, 0.765, 0.092, 0.036, 0.046, 0.024, mat=mats["pc_pink"]),
        create_sphere_gltf("HSet_PadL", 1.66, 0.765, -0.036, 0.032, 0.042, 0.014, mat=mats["pc_cream"]),
        create_sphere_gltf("HSet_PadR", 1.66, 0.765, 0.076, 0.032, 0.042, 0.014, mat=mats["pc_cream"]),
        create_sphere_gltf("HSet_GlowL", 1.66, 0.765, -0.068, 0.022, 0.028, 0.006, mat=mats["neon_pink"]),
        create_sphere_gltf("HSet_GlowR", 1.66, 0.765, 0.108, 0.022, 0.028, 0.006, mat=mats["neon_pink"]),
        # Two adorable pointed cat ears perched atop headband!
        create_cylinder_gltf("HSet_CatEarL", 1.66, -0.026, 0.872, 0.924, r_bottom=0.022, r_top=0.003, segments=12, bevel_width=0.002, mat=mats["pc_pink"]),
        create_cylinder_gltf("HSet_CatEarR", 1.66, 0.066, 0.872, 0.924, r_bottom=0.022, r_top=0.003, segments=12, bevel_width=0.002, mat=mats["pc_pink"]),
        create_sphere_gltf("HSet_CatGlowL", 1.646, 0.892, -0.026, 0.006, 0.014, 0.010, mat=mats["neon_pink"]),
        create_sphere_gltf("HSet_CatGlowR", 1.646, 0.892, 0.066, 0.006, 0.014, 0.010, mat=mats["neon_pink"]),
    ]
    join_objects_into("PC_Headset_OnStand", headset_parts, parent=hs_stand)

    # --- Cute Low-Back Petal Swivel Gaming Chair (`PC_GamingChair`) ---
    # Seat top STRICTLY at Y = 0.360m across (1.16..1.22, 0.55); front-bottom underside waterfall-tapered
    # back by ~4.5cm so Mochi's dangling shins/boots at interactPos=[1.22, 0.36, 0.55] have generous clearance!
    chair_seat = create_cylinder_gltf(
        "Chair_SeatCushion", 1.145, 0.55, 0.302, 0.360,
        r_bottom=0.176, r_top=0.204, segments=32, bevel_width=0.024, mat=mats["pc_cream"], cap_tris=True,
    )
    # Extra ergonomic waterfall taper on front-bottom (+X) rim of seat cushion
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

    # 5-star swivel caster legs + cute round twin casters resting at Y = 0.000
    for li in range(5):
        ang = (li / 5.0) * 2.0 * math.pi
        wx = 1.145 + math.cos(ang) * 0.205
        wz = 0.55 + math.sin(ang) * 0.205
        leg_pts = [(1.145, 0.085, 0.55), (wx, 0.042, wz)]
        chair_parts.append(create_tube_along_gltf_points(f"Chair_StarLeg_{li}", leg_pts, radius=0.015, mat=mats["pc_cream"]))
        chair_parts.append(create_sphere_gltf(f"Chair_Caster_{li}", wx, 0.021, wz, 0.021, 0.021, 0.021, mat=mats["pc_pink"]))

    # Cute 3-Petal Low-Mid Curved Scalloped Backrest wrapping behind -X (Y = 0.34..0.668m <= 0.68m!).
    # Center pink petal is offset 7-9mm thicker/proud relative to side cream petals so there is ZERO coplanar Z-fighting!
    petal_specs = [
        (0.0, 0.668, 0.112, 0.194, 0.043),     # Center pink petal: slightly prouder thickness (0.043 vs 0.033) & radius 0.194
        (-0.58, 0.625, 0.104, 0.202, 0.033),   # Left cream side petal: thinner shell (0.033) at radius 0.202 -> >7mm surface offset!
        (+0.58, 0.625, 0.104, 0.202, 0.033),   # Right cream side petal: thinner shell (0.033) at radius 0.202 -> >7mm surface offset!
    ]
    for pi, (ang_off, top_y, pw, arc_r, thick_x) in enumerate(petal_specs):
        theta = math.pi + ang_off
        px = 1.15 + math.cos(theta) * arc_r
        pz = 0.55 + math.sin(theta) * arc_r
        mid_y = 0.5 * (0.34 + top_y)
        half_h = 0.5 * (top_y - 0.34)
        bm_pt = bmesh.new()
        bmesh.ops.create_uvsphere(bm_pt, u_segments=20, v_segments=14, radius=1.0)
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
# 5. Wardrobe, Floating Wall Shelf, Moved Cushion, & Lived-In Soft Decor
# ---------------------------------------------------------------------------

def build_wardrobe(mats: dict):
    ward_grp = make_empty("Wardrobe_Group")
    w_parts = [
        create_cylinder_gltf("Ward_Foot_1", 1.61, -1.77, 0.00, 0.08, r_bottom=0.028, r_top=0.038, mat=mats["wood_rich"]),
        create_cylinder_gltf("Ward_Foot_2", 2.07, -1.77, 0.00, 0.08, r_bottom=0.028, r_top=0.038, mat=mats["wood_rich"]),
        create_cylinder_gltf("Ward_Foot_3", 1.61, -1.13, 0.00, 0.08, r_bottom=0.028, r_top=0.038, mat=mats["wood_rich"]),
        create_cylinder_gltf("Ward_Foot_4", 2.07, -1.13, 0.00, 0.08, r_bottom=0.028, r_top=0.038, mat=mats["wood_rich"]),
        create_beveled_box("Ward_Plinth", 1.558, 2.136, 0.07, 0.12, -1.835, -1.065, bevel_width=0.010, mat=mats["wood_rich"]),
        create_beveled_box("Ward_Carcass", 1.575, 2.132, 0.12, 1.77, -1.83, -1.07, bevel_width=0.014, mat=mats["wood"]),
        create_beveled_box("Ward_SeamBack", 1.570, 1.578, 0.135, 1.735, -1.805, -1.095, bevel_width=0.003, mat=mats["wood_seam"]),
        create_beveled_box("Ward_BotDrawer", 1.558, 1.576, 0.14, 0.365, -1.80, -1.10, bevel_width=0.008, mat=mats["wood_light"]),
        create_beveled_box("Ward_Door_L", 1.558, 1.576, 0.385, 1.73, -1.80, -1.456, bevel_width=0.008, mat=mats["wood_light"]),
        create_beveled_box("Ward_Door_R", 1.558, 1.576, 0.385, 1.73, -1.444, -1.10, bevel_width=0.008, mat=mats["wood_light"]),
        create_beveled_box("Ward_DoorPanel_L", 1.552, 1.562, 0.455, 1.66, -1.75, -1.505, bevel_width=0.005, mat=mats["wood_rich"]),
        create_beveled_box("Ward_DoorPanel_R", 1.552, 1.562, 0.455, 1.66, -1.395, -1.15, bevel_width=0.005, mat=mats["wood_rich"]),
        create_beveled_box("Ward_SideTrim_Z_Top", 1.62, 2.08, 0.42, 1.69, -1.076, -1.060, bevel_width=0.007, mat=mats["wood_light"]),
        create_beveled_box("Ward_SideTrim_Z_Bot", 1.62, 2.08, 0.16, 0.36, -1.076, -1.060, bevel_width=0.007, mat=mats["wood_light"]),
        create_beveled_box("Ward_SideTrim_X", 2.125, 2.140, 0.20, 1.69, -1.78, -1.12, bevel_width=0.007, mat=mats["wood_light"]),
    ]

    bm_cr = bmesh.new()
    nz_cr = 21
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

    for idx, (kx, ky, kz) in enumerate([(1.558, 1.02, -1.500), (1.558, 1.02, -1.400), (1.558, 0.252, -1.62), (1.558, 0.252, -1.28)]):
        w_parts.append(create_sphere_gltf(f"WardKnob_{idx}", kx, ky, kz, 0.018, 0.018, 0.018, mat=mats["brass"]))

    ward_body = join_objects_into("Wardrobe_Body", w_parts, parent=ward_grp)
    enforce_exact_gltf_y_bounds(ward_body, y_min=0.000, y_max=1.880)


def build_shelf(mats: dict):
    shelf_grp = make_empty("Shelf_Group")
    plank = create_beveled_box(
        "Shelf_Plank_Part", -2.20, -1.90, 1.460, 1.500, 0.75, 1.55,
        bevel_width=0.010, bevel_segments=3, mat=mats["wood"],
    )
    enforce_exact_gltf_y_bounds(plank, y_min=1.460, y_max=1.500)
    br_1 = create_beveled_box("Shelf_Bracket_1", -2.20, -1.96, 1.38, 1.462, 0.82, 0.855, bevel_width=0.007, mat=mats["wood_rich"])
    br_2 = create_beveled_box("Shelf_Bracket_2", -2.20, -1.96, 1.38, 1.462, 1.445, 1.48, bevel_width=0.007, mat=mats["wood_rich"])
    shelf_board = join_objects_into("Shelf_Board", [plank, br_1, br_2], parent=shelf_grp)
    enforce_exact_gltf_y_bounds(shelf_board, y_max=1.500)

    book_specs = [
        (-2.16, -1.98, 1.500, 1.675, 0.955, 0.985, "book_sage"),
        (-2.16, -1.99, 1.500, 1.655, 0.987, 1.015, "book_rose"),
        (-2.16, -1.97, 1.500, 1.685, 1.017, 1.049, "book_butter"),
        (-2.16, -2.00, 1.500, 1.645, 1.051, 1.078, "book_lavender"),
    ]
    book_objs = [create_beveled_box(f"Book_{idx}", x0, x1, y0, y1, z0, z1, bevel_width=0.004, mat=mats[mk]) for idx, (x0, x1, y0, y1, z0, z1, mk) in enumerate(book_specs)]
    lean_b = create_beveled_box("Book_Lean", -2.16, -1.99, 1.502, 1.655, 1.095, 1.123, bevel_width=0.004, mat=mats["book_apricot"])
    piv = Vector(g2b(-2.08, 1.502, 1.095))
    rot_m = Euler((math.radians(12.0), 0.0, 0.0), 'XYZ').to_matrix()
    for v in lean_b.data.vertices:
        v.co = piv + rot_m @ (v.co - piv)
    lean_b.data.update()
    book_objs.append(lean_b)
    join_objects_into("Shelf_Books", book_objs, parent=shelf_grp)

    fr_back = create_beveled_box("Frame_Outer", -2.12, -2.085, 1.500, 1.635, 1.155, 1.245, bevel_width=0.005, mat=mats["wood_rich"])
    fr_art = create_beveled_box("Frame_Canvas", -2.088, -2.078, 1.516, 1.619, 1.169, 1.231, bevel_width=0.002, mat=mats["frame_art"])
    join_objects_into("Shelf_Frame", [fr_back, fr_art], parent=shelf_grp)

    plant_parts = [
        create_cylinder_gltf("Vine_Pot", -2.04, 0.84, 1.500, 1.605, r_bottom=0.045, r_top=0.058, mat=mats["terracotta"]),
        create_cylinder_gltf("Vine_Rim", -2.04, 0.84, 1.588, 1.612, r_bottom=0.061, r_top=0.061, mat=mats["terracotta"]),
        create_cylinder_gltf("Vine_Soil", -2.04, 0.84, 1.595, 1.606, r_bottom=0.052, r_top=0.052, bevel_width=0.002, mat=mats["plant_soil"]),
    ]
    leaf_positions = [
        (-2.04, 1.635, 0.84, 0.042), (-2.00, 1.625, 0.81, 0.036), (-2.07, 1.628, 0.87, 0.038),
        (-2.01, 1.622, 0.87, 0.034), (-2.07, 1.620, 0.81, 0.035),
        (-1.95, 1.605, 0.81, 0.028), (-1.90, 1.565, 0.79, 0.027), (-1.885, 1.510, 0.78, 0.026),
        (-1.885, 1.450, 0.775, 0.024), (-1.890, 1.390, 0.775, 0.022), (-1.895, 1.335, 0.78, 0.019),
        (-1.94, 1.595, 0.865, 0.026), (-1.895, 1.545, 0.86, 0.025), (-1.885, 1.485, 0.855, 0.023), (-1.890, 1.425, 0.85, 0.020),
    ]
    for idx, (lx, ly, lz, lr) in enumerate(leaf_positions):
        plant_parts.append(create_sphere_gltf(f"VineLeaf_{idx}", lx, ly, lz, lr, lr * 0.68, lr, mat=mats["plant_green"]))
    join_objects_into("Shelf_Plant", plant_parts, parent=shelf_grp)


def build_rug_and_cushion(mats: dict):
    cush_grp = make_empty("Cushion_Group")

    bm_rug = bmesh.new()
    bmesh.ops.create_cone(bm_rug, cap_ends=True, cap_tris=False, segments=64, radius1=1.0, radius2=0.985, depth=0.008)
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
    bev_r.width = 0.003
    bev_r.segments = 2
    bev_r.limit_method = 'ANGLE'
    bev_r.use_clamp_overlap = True
    apply_all_modifiers(rug)
    enforce_exact_gltf_y_bounds(rug, y_min=0.001, y_max=0.009)
    shade_smooth_clean(rug)
    uv_project_top_bounds(rug, 0.20 - 1.10, 0.20 + 1.10, 0.32 - 0.825, 0.32 + 0.825)

    # Moved `Floor_Cushion` centered STRICTLY at glTF [0.36, 0.06, 0.52], top strictly Y = 0.120m!
    bm_c = bmesh.new()
    bmesh.ops.create_uvsphere(bm_c, u_segments=48, v_segments=24, radius=1.0)
    bx_c, by_c, _ = g2b(0.36, 0.0, 0.52)
    for v in bm_c.verts:
        nx, ny, nz = v.co.x, v.co.y, v.co.z
        r_xy = math.hypot(nx, ny)
        ang = math.atan2(ny, nx)
        lobe = 1.0 + 0.032 * math.cos(8.0 * ang) * (r_xy ** 1.5)
        rad = 0.315 * lobe
        dimple = 0.018 * math.exp(-((r_xy / 0.22) ** 2)) if nz > 0 else 0.0
        zn = math.copysign(abs(nz) ** 0.62, nz)
        yg = 0.064 + zn * 0.056 - dimple
        v.co = Vector((bx_c + nx * rad, by_c + ny * rad, yg))
    mc = bpy.data.meshes.new("Floor_Cushion_Mesh")
    bm_c.to_mesh(mc)
    bm_c.free()
    cushion = link_obj("Floor_Cushion_Part", mc, mat=mats["bed_quilt"])
    btn = create_cylinder_gltf("Cushion_Button", 0.36, 0.52, 0.098, 0.112, r_bottom=0.024, r_top=0.022, segments=20, bevel_width=0.004, mat=mats["curtain_tie"])
    floor_cushion = join_objects_into("Floor_Cushion", [cushion, btn], parent=cush_grp)
    enforce_exact_gltf_y_bounds(floor_cushion, y_min=0.008, y_max=0.120)
    uv_box_project(floor_cushion, scale=1.5)


def build_soft_decor(mats: dict, wall_back_grp, wall_left_grp, wall_right_grp):
    decor_grp = make_empty("Decor_Group")

    # 1) `Bed_Nightstand` (X in [-0.86, -0.48], Z in [-1.84, -1.48], Y = 0..0.45) + twin-bell alarm clock & mug
    ns_parts = [
        create_beveled_box("NS_Top", -0.86, -0.48, 0.415, 0.450, -1.84, -1.48, bevel_width=0.012, mat=mats["wood"]),
        create_beveled_box("NS_Body", -0.84, -0.50, 0.14, 0.418, -1.82, -1.50, bevel_width=0.010, mat=mats["wood"]),
        create_beveled_box("NS_DrawerFace", -0.82, -0.52, 0.27, 0.395, -1.502, -1.486, bevel_width=0.006, mat=mats["wood_light"]),
        create_beveled_box("NS_CubbyShelf", -0.82, -0.52, 0.155, 0.245, -1.52, -1.495, bevel_width=0.004, mat=mats["wood_seam"]),
        create_sphere_gltf("NS_Knob", -0.67, 0.332, -1.474, 0.014, 0.014, 0.014, mat=mats["brass"]),
        create_cylinder_gltf("NS_Leg1", -0.81, -1.79, 0.00, 0.145, r_bottom=0.018, r_top=0.024, mat=mats["wood_rich"]),
        create_cylinder_gltf("NS_Leg2", -0.53, -1.79, 0.00, 0.145, r_bottom=0.018, r_top=0.024, mat=mats["wood_rich"]),
        create_cylinder_gltf("NS_Leg3", -0.81, -1.53, 0.00, 0.145, r_bottom=0.018, r_top=0.024, mat=mats["wood_rich"]),
        create_cylinder_gltf("NS_Leg4", -0.53, -1.53, 0.00, 0.145, r_bottom=0.018, r_top=0.024, mat=mats["wood_rich"]),
        # Cute Twin-Bell Pastel Alarm Clock on nightstand top (Y = 0.45..0.555)
        create_sphere_gltf("Clock_Body", -0.74, 0.495, -1.66, 0.044, 0.044, 0.024, mat=mats["pc_pink"]),
        create_sphere_gltf("Clock_Face", -0.74, 0.495, -1.640, 0.035, 0.035, 0.008, mat=mats["fabric_pillow"]),
        create_sphere_gltf("Clock_BellL", -0.772, 0.540, -1.66, 0.018, 0.014, 0.018, mat=mats["brass"]),
        create_sphere_gltf("Clock_BellR", -0.708, 0.540, -1.66, 0.018, 0.014, 0.018, mat=mats["brass"]),
        create_beveled_box("Clock_HandH", -0.743, -0.737, 0.495, 0.516, -1.633, -1.629, bevel_width=0.001, mat=mats["plush_eye"]),
        create_beveled_box("Clock_HandM", -0.740, -0.720, 0.492, 0.498, -1.633, -1.629, bevel_width=0.001, mat=mats["plush_eye"]),
        # Warm ceramic bedtime mug
        create_cylinder_gltf("NS_Mug", -0.58, -1.63, 0.450, 0.515, r_bottom=0.028, r_top=0.032, mat=mats["lamp_base"]),
        create_cylinder_gltf("NS_MugDrink", -0.58, -1.63, 0.502, 0.510, r_bottom=0.026, r_top=0.026, bevel_width=0.001, mat=mats["cocoa_drink"]),
    ]
    join_objects_into("Bed_Nightstand", ns_parts, parent=decor_grp)

    # 2) `Decor_Corkboard` on `Wall_Left` above study desk (parented under `Wall_Left`)
    # Positioned cleanly at X in [-2.20, -2.172], Y in [0.96, 1.37], Z in [0.68, 1.42] below Shelf_Board (Y=1.46)
    cb_parts = [
        create_beveled_box("CB_Frame", -2.20, -2.176, 0.96, 1.37, 0.68, 1.42, bevel_width=0.006, mat=mats["wood_rich"]),
        create_beveled_box("CB_Cork", -2.182, -2.172, 0.988, 1.342, 0.708, 1.392, bevel_width=0.002, mat=mats["cork"]),
        # Polaroid photos & colorful sticky memo notes + pushpins
        create_beveled_box("CB_Polaroid1_Bg", -2.173, -2.167, 1.12, 1.29, 0.76, 0.90, bevel_width=0.002, mat=mats["fabric_pillow"]),
        create_beveled_box("CB_Polaroid1_Pic", -2.168, -2.164, 1.155, 1.275, 0.774, 0.886, bevel_width=0.001, mat=mats["flower_pink"]),
        create_beveled_box("CB_Polaroid2_Bg", -2.173, -2.167, 1.09, 1.26, 0.96, 1.10, bevel_width=0.002, mat=mats["fabric_pillow"]),
        create_beveled_box("CB_Polaroid2_Pic", -2.168, -2.164, 1.125, 1.245, 0.974, 1.086, bevel_width=0.001, mat=mats["console_mint"]),
        create_beveled_box("CB_Note_Butter", -2.173, -2.166, 1.18, 1.29, 1.16, 1.27, bevel_width=0.002, mat=mats["book_butter"]),
        create_beveled_box("CB_Note_Lav", -2.173, -2.166, 1.03, 1.14, 1.20, 1.31, bevel_width=0.002, mat=mats["book_lavender"]),
        create_beveled_box("CB_Note_Rose", -2.173, -2.166, 1.01, 1.10, 0.81, 0.91, bevel_width=0.002, mat=mats["book_apricot"]),
        create_sphere_gltf("CB_Pin1", -2.162, 1.28, 0.83, 0.007, 0.007, 0.007, mat=mats["ribbon_rose"]),
        create_sphere_gltf("CB_Pin2", -2.162, 1.25, 1.03, 0.007, 0.007, 0.007, mat=mats["book_sage"]),
        create_sphere_gltf("CB_Pin3", -2.162, 1.28, 1.215, 0.007, 0.007, 0.007, mat=mats["ribbon_rose"]),
    ]
    join_objects_into("Decor_Corkboard", cb_parts, parent=wall_left_grp)

    # 3) `Decor_WallArt_Back` on `Wall_Back` above bed headboard (parented under `Wall_Back`)
    # 2 framed pastel illustrations (mapped to left/right halves of wall_art_pastel.png) + wooden round wall clock
    art1_frame = create_beveled_box("WA_Frame1", -1.88, -1.52, 1.22, 1.66, -1.90, -1.872, bevel_width=0.006, mat=mats["wood_rich"])
    art1_mat = create_beveled_box("WA_Mat1", -1.85, -1.55, 1.25, 1.63, -1.875, -1.868, bevel_width=0.002, mat=mats["fabric_pillow"])
    art1_pic = create_beveled_box("WA_Pic1", -1.82, -1.58, 1.285, 1.595, -1.870, -1.864, bevel_width=0.001, mat=mats["wall_art"])
    uv1 = ensure_uv(art1_pic.data)
    mw1 = art1_pic.matrix_world
    for poly in art1_pic.data.polygons:
        for li in poly.loop_indices:
            wco = mw1 @ art1_pic.data.vertices[art1_pic.data.loops[li].vertex_index].co
            u = 0.02 + 0.46 * ((wco.x - (-1.82)) / 0.24)
            v = (wco.z - 1.285) / (1.595 - 1.285)
            uv1.data[li].uv = (max(0.0, min(0.49, u)), max(0.0, min(1.0, v)))

    art2_frame = create_beveled_box("WA_Frame2", -1.44, -1.12, 1.15, 1.53, -1.90, -1.872, bevel_width=0.006, mat=mats["wood"])
    art2_mat = create_beveled_box("WA_Mat2", -1.41, -1.15, 1.18, 1.50, -1.875, -1.868, bevel_width=0.002, mat=mats["fabric_pillow"])
    art2_pic = create_beveled_box("WA_Pic2", -1.385, -1.175, 1.21, 1.47, -1.870, -1.864, bevel_width=0.001, mat=mats["wall_art"])
    uv2 = ensure_uv(art2_pic.data)
    mw2 = art2_pic.matrix_world
    for poly in art2_pic.data.polygons:
        for li in poly.loop_indices:
            wco = mw2 @ art2_pic.data.vertices[art2_pic.data.loops[li].vertex_index].co
            u = 0.52 + 0.46 * ((wco.x - (-1.385)) / 0.21)
            v = (wco.z - 1.21) / (1.47 - 1.21)
            uv2.data[li].uv = (max(0.51, min(1.0, u)), max(0.0, min(1.0, v)))

    # Cute Wooden Round Wall Clock at (-1.26, 1.74, -1.88)
    clk_rim = create_sphere_gltf("WA_ClockRim", -1.26, 1.74, -1.885, 0.135, 0.135, 0.022, mat=mats["wood_rich"], u_seg=28, v_seg=16)
    clk_face = create_sphere_gltf("WA_ClockFace", -1.26, 1.74, -1.872, 0.112, 0.112, 0.012, mat=mats["fabric_pillow"], u_seg=28, v_seg=14)
    clk_h = create_beveled_box("WA_ClockH", -1.265, -1.255, 1.738, 1.805, -1.862, -1.856, bevel_width=0.001, mat=mats["wood_seam"])
    clk_m = create_beveled_box("WA_ClockM", -1.260, -1.185, 1.735, 1.745, -1.862, -1.856, bevel_width=0.001, mat=mats["wood_seam"])
    join_objects_into("Decor_WallArt_Back", [art1_frame, art1_mat, art1_pic, art2_frame, art2_mat, art2_pic, clk_rim, clk_face, clk_h, clk_m], parent=wall_back_grp)

    # 4) `Decor_GamingNeon` on `Wall_Right` (X = +2.18, Y = 1.52, Z = +0.55), parented under `Wall_Right`!
    neon_parts = [
        # Mini floating figurine shelf at Y = 1.28, Z in [0.22, 0.88]
        create_beveled_box("GN_MiniShelf", 2.05, 2.20, 1.265, 1.295, 0.22, 0.88, bevel_width=0.008, mat=mats["pc_cream"]),
        # 3 adorable mini blind-box figurines on the shelf
        create_sphere_gltf("GN_FigSlime", 2.11, 1.33, 0.36, 0.036, 0.034, 0.036, mat=mats["console_mint"]),
        create_sphere_gltf("GN_FigCat", 2.11, 1.335, 0.55, 0.034, 0.040, 0.034, mat=mats["pc_pink"]),
        create_sphere_gltf("GN_FigStar", 2.11, 1.33, 0.74, 0.032, 0.036, 0.032, mat=mats["neon_gold"]),
        # Frosted backing plaque for neon sign (Y in [1.42, 1.78], Z in [0.26, 0.84])
        create_beveled_box("GN_Plaque", 2.182, 2.198, 1.42, 1.78, 0.26, 0.84, bevel_width=0.006, mat=mats["pc_glass"]),
    ]
    # Glowing pastel pink neon HEART outline at Z = 0.43, Y = 1.60
    heart_neon_pts = []
    for hi in range(28):
        t = (hi / 28.0) * 2.0 * math.pi
        hz = 0.43 + 0.0075 * (16.0 * (math.sin(t) ** 3))
        hy = 1.61 + 0.0075 * (13.0 * math.cos(t) - 5.0 * math.cos(2 * t) - 2.0 * math.cos(3 * t) - math.cos(4 * t))
        heart_neon_pts.append((2.168, hy, hz))
    neon_parts.append(create_tube_along_gltf_points("GN_NeonHeart", heart_neon_pts, radius=0.010, mat=mats["neon_pink"], closed=True))

    # Glowing pastel cyan-mint 5-pointed STAR neon sign at Z = 0.69, Y = 1.60
    star_neon_pts = []
    for si in range(10):
        ang = -0.5 * math.pi + (si / 10.0) * 2.0 * math.pi
        rad_s = 0.115 if si % 2 == 0 else 0.052
        star_neon_pts.append((2.168, 1.60 - math.sin(ang) * rad_s, 0.69 + math.cos(ang) * rad_s))
    neon_parts.append(create_tube_along_gltf_points("GN_NeonStar", star_neon_pts, radius=0.010, mat=mats["neon_mint"], closed=True))
    join_objects_into("Decor_GamingNeon", neon_parts, parent=wall_right_grp)

    # 5) `Decor_MonsteraPlant` (woven seagrass basket + lush monstera foliage at X = +1.84, Z = -0.60, Y = 0..1.15)
    mon_parts = [
        create_cylinder_gltf("Mon_BasketBot", 1.84, -0.60, 0.000, 0.17, r_bottom=0.145, r_top=0.195, mat=mats["rattan_basket"]),
        create_cylinder_gltf("Mon_BasketTop", 1.84, -0.60, 0.165, 0.33, r_bottom=0.195, r_top=0.165, mat=mats["wood"]),
        create_cylinder_gltf("Mon_Soil", 1.84, -0.60, 0.295, 0.315, r_bottom=0.152, r_top=0.152, bevel_width=0.002, mat=mats["plant_soil"]),
    ]
    # 9 lush fanning Monstera leaves on curved botanical stems reaching Y = 1.14m
    leaf_Configs = [
        (0.0, 0.24, 1.12, 0.14, 0.18),
        (0.75, 0.26, 0.98, 0.15, 0.19),
        (1.55, 0.25, 0.92, 0.14, 0.18),
        (2.35, 0.27, 1.04, 0.15, 0.19),
        (3.15, 0.26, 0.88, 0.15, 0.18),
        (3.95, 0.24, 0.96, 0.14, 0.18),
        (4.75, 0.25, 0.82, 0.14, 0.17),
        (5.50, 0.22, 0.74, 0.13, 0.16),
        (2.80, 0.14, 0.66, 0.12, 0.15),
    ]
    for li, (az, spread, top_y, lw, ll) in enumerate(leaf_Configs):
        lx = 1.84 + math.cos(az) * spread
        lz = -0.60 + math.sin(az) * spread
        stem_pts = [(1.84, 0.30, -0.60), (1.84 + math.cos(az) * spread * 0.55, 0.30 + (top_y - 0.30) * 0.62, -0.60 + math.sin(az) * spread * 0.55), (lx, top_y, lz)]
        mon_parts.append(create_tube_along_gltf_points(f"Mon_Stem_{li}", stem_pts, radius=0.011, mat=mats["plant_green"]))

        bm_ml = bmesh.new()
        bmesh.ops.create_uvsphere(bm_ml, u_segments=16, v_segments=12, radius=1.0)
        rot_leaf = Euler((math.radians(28.0), 0.0, -az), 'XYZ').to_matrix()
        c_leaf = Vector(g2b(lx, top_y, lz))
        for v in bm_ml.verts:
            loc = Vector((v.co.x * ll, v.co.y * lw, v.co.z * 0.016))
            v.co = c_leaf + (rot_leaf @ loc)
        bmesh.ops.recalc_face_normals(bm_ml, faces=bm_ml.faces[:])
        mml = bpy.data.meshes.new(f"Mon_Leaf_{li}_Mesh")
        bm_ml.to_mesh(mml)
        bm_ml.free()
        lf_obj = link_obj(f"Mon_Leaf_{li}", mml, mat=mats["monstera_green"])
        shade_smooth_clean(lf_obj)
        uv_box_project(lf_obj)
        mon_parts.append(lf_obj)

    mon_plant = join_objects_into("Decor_MonsteraPlant", mon_parts, parent=decor_grp)
    enforce_exact_gltf_y_bounds(mon_plant, y_min=0.000, y_max=1.148)

    # 6) `Decor_FloorMirror` (rounded oak arch standing mirror + cute cat-paw mini mat in front-right corner X=+1.88, Z=+1.56)
    mir_parts = []
    # Build arched mirror in local space, then rotate 40 deg toward room center (-X, -Z) & place at (1.92, 0.0, 1.60)
    mir_local = [
        create_beveled_box("Mir_FrameRect", -0.23, 0.23, 0.04, 1.24, -0.022, 0.022, bevel_width=0.014, mat=mats["wood_rich"]),
        create_cylinder_gltf("Mir_FrameLegL", -0.20, 0.0, 0.00, 0.06, r_bottom=0.018, r_top=0.022, mat=mats["wood_rich"]),
        create_cylinder_gltf("Mir_FrameLegR", 0.20, 0.0, 0.00, 0.06, r_bottom=0.018, r_top=0.022, mat=mats["wood_rich"]),
        create_beveled_box("Mir_GlassRect", -0.195, 0.195, 0.075, 1.22, -0.025, -0.015, bevel_width=0.002, mat=mats["mirror_glass"]),
        create_sphere_gltf("Mir_ArchTop", 0.0, 1.23, 0.0, 0.23, 0.21, 0.022, mat=mats["wood_rich"], u_seg=28, v_seg=16),
        create_sphere_gltf("Mir_GlassArch", 0.0, 1.22, -0.012, 0.195, 0.18, 0.015, mat=mats["mirror_glass"], u_seg=28, v_seg=16),
        # Slender A-frame rear easel prop struts (delicate & open from 3/4 cutaway angles!)
        create_tube_along_gltf_points("Mir_EaselL", [(-0.15, 0.88, 0.015), (-0.17, 0.005, 0.17)], radius=0.012, mat=mats["wood"]),
        create_tube_along_gltf_points("Mir_EaselR", [(0.15, 0.88, 0.015), (0.17, 0.005, 0.17)], radius=0.012, mat=mats["wood"]),
        create_tube_along_gltf_points("Mir_EaselBar", [(-0.16, 0.32, 0.11), (0.16, 0.32, 0.11)], radius=0.010, mat=mats["wood"]),
    ]
    # Rotate mirror assembly so front (-Z local) faces (-X, -Z) into room center (rotY = +0.72 rad, slight 6 deg backward tilt)
    rot_mir = Euler((math.radians(-6.0), 0.0, 0.72), 'XYZ').to_matrix()
    mir_origin = Vector(g2b(1.94, 0.005, 1.62))
    for mo in mir_local:
        for v in mo.data.vertices:
            v.co = mir_origin + (rot_mir @ v.co)
        mo.data.update()
        mir_parts.append(mo)

    # Cute Cat-Paw Mini Mat resting flat on floor right in front of the mirror (X = +1.74, Z = +1.46)
    mir_parts.append(create_cylinder_gltf("PawMat_Main", 1.74, 1.46, 0.001, 0.008, r_bottom=0.20, r_top=0.195, segments=32, bevel_width=0.002, mat=mats["fabric_cream"]))
    mir_parts.append(create_cylinder_gltf("PawMat_PadCenter", 1.77, 1.49, 0.002, 0.010, r_bottom=0.085, r_top=0.082, segments=24, bevel_width=0.002, mat=mats["pc_pink"]))
    for ti, (tx_o, tz_o) in enumerate([(-0.11, -0.02), (-0.07, -0.10), (0.02, -0.12), (0.10, -0.07)]):
        mir_parts.append(create_cylinder_gltf(f"PawMat_Toe_{ti}", 1.74 + tx_o, 1.46 + tz_o, 0.002, 0.010, r_bottom=0.036, r_top=0.034, segments=18, bevel_width=0.002, mat=mats["pc_pink"]))

    mirror_obj = join_objects_into("Decor_FloorMirror", mir_parts, parent=decor_grp)
    enforce_exact_gltf_y_bounds(mirror_obj, y_min=0.001)


# ---------------------------------------------------------------------------
# 6. Four Named 3D Gift Props (`Gift_teddy_bear`, `Gift_lop_bunny`, `Gift_retro_console`, `Gift_star_lamp`)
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
        R_star = 0.108 * star_mod
        v.co = Vector((bx_s + lx * R_star, by_s - lz * 0.044 * (0.65 + 0.35 * star_mod), bz_s + ly * R_star))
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
# Export Clean glTF (.glb) & Render Verification Previews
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
        export_materials='EXPORT',
        export_cameras=False,
        export_lights=False,
    )
    print(f"Exported clean glTF binary -> {GLB_OUT}")


def set_hierarchy_hide_render(root_name: str, hide: bool):
    root = bpy.data.objects.get(root_name)
    if not root:
        return
    stack = [root]
    while stack:
        cur = stack.pop()
        cur.hide_render = hide
        stack.extend(cur.children)


def render_verification_preview():
    """Render 3/4 smart-cutaway hero preview AND full 4-wall + ceiling interior preview (after GLB export!)."""
    RENDER_OUT.parent.mkdir(parents=True, exist_ok=True)
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = 48
    scene.cycles.use_adaptive_sampling = True
    try:
        scene.cycles.use_denoising = True
    except Exception:
        scene.cycles.use_denoising = False

    scene.render.image_settings.file_format = 'PNG'
    try:
        scene.view_settings.view_transform = 'AgX'
    except Exception:
        scene.view_settings.view_transform = 'Filmic'
    scene.view_settings.exposure = 0.22

    world = bpy.data.worlds.new("PreviewWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = hex_rgba("#F7E6D4")
    bg.inputs["Strength"].default_value = 0.78

    sky_mat = make_color_mat("Preview_SkyGlow", "#DCE8FA", roughness=1.0, emissive_hex="#FFE8D2", emissive_strength=1.15)
    create_beveled_box("Preview_SkyCard", -0.90, 2.00, 0.30, 2.55, -2.95, -2.90, bevel_width=0.0, mat=sky_mat)

    sun_data = bpy.data.lights.new("Sun_Window", type='SUN')
    sun_data.energy = 3.4
    sun_data.color = hex_rgba("#FFDCA8")[:3]
    sun_data.angle = math.radians(4.5)
    sun_obj = bpy.data.objects.new("Sun_Window", sun_data)
    bpy.context.collection.objects.link(sun_obj)
    sun_dir = (Vector(g2b(-0.9, 0.15, 0.45)) - Vector(g2b(1.15, 2.35, -3.2))).normalized()
    sun_obj.rotation_euler = sun_dir.to_track_quat('-Z', 'Y').to_euler()

    fill_data = bpy.data.lights.new("Area_KeyFill", type='AREA')
    fill_data.energy = 190.0
    fill_data.size = 4.5
    fill_data.color = hex_rgba("#FFF4E6")[:3]
    fill_obj = bpy.data.objects.new("Area_KeyFill", fill_data)
    bpy.context.collection.objects.link(fill_obj)
    fill_pos = Vector(g2b(0.5, 3.6, 4.4))
    fill_target = Vector(g2b(0.0, 0.75, -0.1))
    fill_obj.location = fill_pos
    fill_obj.rotation_euler = (fill_target - fill_pos).normalized().to_track_quat('-Z', 'Y').to_euler()

    for lname, lpos, lenergy, lcol in [
        ("Pt_DeskLamp", (-1.88, 0.90, 0.62), 26.0, "#FFC97C"),
        ("Pt_PCMonitor", (1.72, 0.92, 0.55), 18.0, "#FFD4EC"),
        ("Pt_CeilingLight", (0.0, 2.42, 0.0), 42.0, "#FFE8C2"),
        ("Pt_StarLamp", (-2.02, 1.62, 1.36), 16.0, "#FFDA8E"),
    ]:
        pdata = bpy.data.lights.new(lname, type='POINT')
        pdata.energy = lenergy
        pdata.shadow_soft_size = 0.22
        pdata.color = hex_rgba(lcol)[:3]
        pobj = bpy.data.objects.new(lname, pdata)
        pobj.location = g2b(*lpos)
        bpy.context.collection.objects.link(pobj)

    cam_data = bpy.data.cameras.new("VerifyCam")
    cam_obj = bpy.data.objects.new("VerifyCam", cam_data)
    bpy.context.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    # Render 1: 3/4 Smart-Cutaway Hero Render (`bedroom_verify.png`)
    # Simulate Three.js smart cutaway from front-slightly-left/center (+Z) so Wall_Left, Wall_Back, AND Wall_Right + PC_Desk_Group
    # are all visible at once, with Wall_Front & Ceiling_Group cut away, and Bed_Quilt_Covered active!
    set_hierarchy_hide_render("Wall_Front", True)
    set_hierarchy_hide_render("Ceiling_Group", True)
    set_hierarchy_hide_render("Bed_Quilt_Folded", True)
    set_hierarchy_hide_render("Bed_Quilt_Covered", False)

    scene.render.resolution_x = 1440
    scene.render.resolution_y = 1080
    scene.render.filepath = str(RENDER_OUT)
    cam_data.lens = 27.0
    cam_pos = Vector(g2b(-0.18, 2.95, 4.75))
    cam_target = Vector(g2b(0.02, 0.88, -0.15))
    cam_obj.location = cam_pos
    cam_obj.rotation_euler = (cam_target - cam_pos).normalized().to_track_quat('-Z', 'Y').to_euler()
    bpy.ops.render.render(write_still=True)
    print(f"Rendered 3/4 smart-cutaway hero preview -> {RENDER_OUT}")

    # Render 2: Interior Full 4-Wall + Wood-Beam Ceiling + Front Door Wreath Verification (`bedroom_interior_verify.png`)
    set_hierarchy_hide_render("Wall_Front", False)
    set_hierarchy_hide_render("Ceiling_Group", False)
    fill_obj.hide_render = True
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 960
    scene.render.filepath = str(INTERIOR_RENDER_OUT)
    cam_data.lens = 19.0
    icam_pos = Vector(g2b(-1.35, 1.48, -1.20))
    icam_target = Vector(g2b(0.85, 1.22, 1.15))
    cam_obj.location = icam_pos
    cam_obj.rotation_euler = (icam_target - icam_pos).normalized().to_track_quat('-Z', 'Y').to_euler()
    bpy.ops.render.render(write_still=True)
    print(f"Rendered full 4-wall + ceiling interior preview -> {INTERIOR_RENDER_OUT}")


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

    # Export clean GLB with ALL 4 walls, ceiling, dual quilts, & headset visible BEFORE preview camera/lights
    export_clean_glb()

    if "--skip-render" not in sys.argv:
        # Render Cycles verification previews
        render_verification_preview()


if __name__ == "__main__":
    main()
