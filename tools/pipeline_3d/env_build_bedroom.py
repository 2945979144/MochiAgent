"""
Headless Blender 4.2 LTS builder for MochiAgent's 3D Cutaway Cozy Bedroom:
  - Exports: d:/MochiAgent/web/public/models/cozy_bedroom.glb
  - Renders verification preview: d:/MochiAgent/tools/pipeline_3d/renders/bedroom_verify.png

Coordinate system contract:
  - glTF / Three.js: (X right, Y up, Z forward)
  - Blender (export_yup=True): (x_bl = x_gltf, y_bl = -z_gltf, z_bl = y_gltf)
  - Rotation around glTF +Y (rotY) == Rotation around Blender +Z (rotZ = rotY)
"""

import math
from pathlib import Path
import bpy
import bmesh
from mathutils import Vector, Euler

TEX_DIR = Path(r"d:\MochiAgent\tools\pipeline_3d\env_textures")
GLB_OUT = Path(r"d:\MochiAgent\web\public\models\cozy_bedroom.glb")
RENDER_OUT = Path(r"d:\MochiAgent\tools\pipeline_3d\renders\bedroom_verify.png")
PORTRAIT_RENDER_OUT = Path(r"d:\MochiAgent\tools\pipeline_3d\renders\bedroom_portrait_verify.png")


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
    mw = obj.matrix_world
    rot = mw.to_3x3()
    for poly in mesh.polygons:
        wn = (rot @ poly.normal).normalized()
        ax, ay, az = abs(wn.x), abs(wn.y), abs(wn.z)
        for loop_idx in poly.loop_indices:
            v = mesh.vertices[mesh.loops[loop_idx].vertex_index]
            wco = mw @ v.co
            # Align vertical grain along longest natural direction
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
    """Exact room floor UV: u = (X + 2.2)/4.4, v = (Z + 1.9)/3.8 on top faces."""
    mesh = obj.data
    uv_layer = ensure_uv(mesh)
    mw = obj.matrix_world
    for poly in mesh.polygons:
        for loop_idx in poly.loop_indices:
            wco = mw @ mesh.vertices[mesh.loops[loop_idx].vertex_index].co
            xg = wco.x
            zg = -wco.y
            u = (xg + 2.20) / 4.40
            v = (zg + 1.90) / 3.80
            uv_layer.data[loop_idx].uv = (u, v)


def uv_project_wall(obj: bpy.types.Object, is_back_wall: bool):
    """Seamless world-space wall UV matching cream_wall.png wainscot & corner AO."""
    mesh = obj.data
    uv_layer = ensure_uv(mesh)
    mw = obj.matrix_world
    for poly in mesh.polygons:
        for loop_idx in poly.loop_indices:
            wco = mw @ mesh.vertices[mesh.loops[loop_idx].vertex_index].co
            xg = wco.x
            yg = wco.z
            zg = -wco.y
            if is_back_wall:
                u = (xg + 2.20) / 4.40
            else:
                u = (zg + 1.90) / 3.80
            v = max(0.0, min(1.0, yg / 2.65))
            uv_layer.data[loop_idx].uv = (max(0.0, min(1.0, u)), v)


def uv_project_top_bounds(obj: bpy.types.Object, x0: float, x1: float, z0: float, z1: float, flip_v: bool = False):
    """Map world glTF [x0,x1] x [z0,z1] onto [0,1] x [0,1] UVs."""
    mesh = obj.data
    uv_layer = ensure_uv(mesh)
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
):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = hex_rgba(hex_color)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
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

    if tint_mult != (1.0, 1.0, 1.0):
        mix_node = nodes.new("ShaderNodeMix")
        mix_node.data_type = 'RGBA'
        mix_node.blend_type = 'MULTIPLY'
        mix_node.inputs["Factor"].default_value = 1.0
        mix_node.inputs[7].default_value = (tint_mult[0], tint_mult[1], tint_mult[2], 1.0)
        links.new(tex_node.outputs["Color"], mix_node.inputs[6])
        links.new(mix_node.outputs[2], bsdf.inputs["Base Color"])
    else:
        links.new(tex_node.outputs["Color"], bsdf.inputs["Base Color"])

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
        "wood_seam": make_color_mat("Mat_Wood_Seam", "#7A5236", roughness=0.88),
        "wood_light": make_tex_mat("Mat_Wood_LightBirch", "wood_furniture.png", roughness=0.80, tint_mult=(1.05, 1.02, 0.96)),
        "notebook": make_tex_mat("Mat_Notebook_Spread", "notebook_spread.png", roughness=0.88),

        "diorama_base": make_color_mat("Mat_Diorama_Cocoa", "#4A3327", roughness=0.88),
        "wall_cut": make_color_mat("Mat_Wall_Cutaway", "#E8D7C1", roughness=0.88),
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
        "cocoa_drink": make_color_mat("Mat_HotCocoa", "#6E4733", roughness=0.65),
        "plant_green": make_color_mat("Mat_Vine_Green", "#78AE72", roughness=0.82),
        "plant_soil": make_color_mat("Mat_Soil", "#5C4030", roughness=0.94),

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
# Geometry Primitive Builders (BMesh + Smooth Bevel)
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
) -> bpy.types.Object:
    """Create a vertical (along glTF Y) cylinder/cone at glTF (gx, y0..y1, gz)."""
    if r_top is None:
        r_top = r_bottom
    bm = bmesh.new()
    depth = abs(y1 - y0)
    bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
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


def join_objects_into(target_name: str, objs: list[bpy.types.Object], parent=None, pivot_gltf=None, rot_y_gltf: float = 0.0) -> bpy.types.Object:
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

    if pivot_gltf is not None:
        # Bake current world vertices, move object transform to (pivot_gltf, rot_y_gltf), transform vertices into local space
        mw = joined.matrix_world.copy()
        world_coords = [mw @ v.co for v in joined.data.vertices]

        joined.parent = None
        joined.location = g2b(*pivot_gltf)
        joined.rotation_euler = Euler((0.0, 0.0, rot_y_gltf), 'XYZ')
        joined.scale = (1.0, 1.0, 1.0)
        bpy.context.view_layer.update()

        mwi = joined.matrix_world.inverted()
        for v, wco in zip(joined.data.vertices, world_coords):
            v.co = mwi @ wco
        joined.data.update()

    if parent is not None:
        mat_w = joined.matrix_world.copy()
        joined.parent = parent
        joined.matrix_world = mat_w

    shade_smooth_clean(joined)
    return joined


# ---------------------------------------------------------------------------
# 1. Cutaway Floor Plinth & L-Walls & Picture Window
# ---------------------------------------------------------------------------

def build_room_shell_and_window(mats: dict):
    shell_grp = make_empty("Room_Shell_Group")
    win_grp = make_empty("Window_Group")

    # --- Cutaway Floor Plinth: strictly 4.4m x 3.8m, Y in [-0.14, 0.000] ---
    # Top oak slab (Y in [-0.028, 0.000], flat crisp top edge so transition to Floor_Apron is seamless)
    # + dark cocoa diorama plinth base (Y in [-0.140, -0.028])
    oak_slab = create_beveled_box(
        "Floor_Oak_Part",
        -2.20, 2.20,
        -0.028, 0.000,
        -1.90, 1.90,
        bevel_width=0.0,
        bevel_segments=1,
        mat=mats["oak_floor"],
    )
    enforce_exact_gltf_y_bounds(oak_slab, y_min=-0.028, y_max=0.000)
    uv_project_floor(oak_slab)

    cocoa_base = create_beveled_box(
        "Floor_Cocoa_Part",
        -2.20, 2.20,
        -0.140, -0.028,
        -1.90, 1.90,
        bevel_width=0.006,
        bevel_segments=2,
        mat=mats["diorama_base"],
    )
    enforce_exact_gltf_y_bounds(cocoa_base, y_min=-0.140, y_max=-0.028)

    floor_plinth = join_objects_into("Floor_Plinth", [oak_slab, cocoa_base], parent=shell_grp)
    enforce_exact_gltf_y_bounds(floor_plinth, y_min=-0.140, y_max=0.000)

    # --- Seamless Extended Oak Subfloor Apron (`Floor_Apron`) for 9:19.5 Tall Mobile Portrait Screens ---
    # Strictly outside `Floor_Plinth` hierarchy so `Floor_Plinth` bounds stay 4.40m x 3.80m.
    # Bounds: X in [-6.0, +6.0], Y in [-0.028, -0.002] (2mm below Y=0.000), Z in [-1.90, +6.2] (strictly Z >= -1.90!).
    apron_parts = [
        create_beveled_box("Apron_Left", -6.00, -2.18, -0.028, -0.002, -1.90, 6.20, bevel_width=0.0, mat=mats["oak_floor_apron"]),
        create_beveled_box("Apron_Right", 2.18, 6.00, -0.028, -0.002, -1.90, 6.20, bevel_width=0.0, mat=mats["oak_floor_apron"]),
        create_beveled_box("Apron_Front", -2.18, 2.18, -0.028, -0.002, 1.88, 6.20, bevel_width=0.0, mat=mats["oak_floor_apron"]),
    ]
    floor_apron = join_objects_into("Floor_Apron", apron_parts, parent=shell_grp)
    enforce_exact_gltf_y_bounds(floor_apron, y_min=-0.028, y_max=-0.002)
    uv_project_floor(floor_apron)

    # --- Back Wall (glTF Z in [-2.04, -1.90], X in [-2.20, +2.20], Y in [0.00, 2.65]) ---
    # Window cutout strictly at X in [-0.30, +1.40], Y in [0.58, 2.22]
    bw_parts = [
        create_beveled_box("BW_Left", -2.20, -0.30, 0.00, 2.65, -2.04, -1.90, bevel_width=0.004, bevel_segments=2, mat=mats["cream_wall"]),
        create_beveled_box("BW_Right", 1.40, 2.20, 0.00, 2.65, -2.04, -1.90, bevel_width=0.004, bevel_segments=2, mat=mats["cream_wall"]),
        create_beveled_box("BW_Below", -0.30, 1.40, 0.00, 0.58, -2.04, -1.90, bevel_width=0.004, bevel_segments=2, mat=mats["cream_wall"]),
        create_beveled_box("BW_Above", -0.30, 1.40, 2.22, 2.65, -2.04, -1.90, bevel_width=0.004, bevel_segments=2, mat=mats["cream_wall"]),
    ]
    for p in bw_parts:
        uv_project_wall(p, is_back_wall=True)
    wall_back = join_objects_into("Wall_Back", bw_parts, parent=shell_grp)

    # --- Left Wall (glTF X in [-2.34, -2.20], Z in [-2.04, +1.90], Y in [0.00, 2.65]) ---
    wall_left = create_beveled_box(
        "Wall_Left",
        -2.34, -2.20,
        0.00, 2.65,
        -2.04, 1.90,
        bevel_width=0.005,
        bevel_segments=2,
        mat=mats["cream_wall"],
        parent=shell_grp,
    )
    uv_project_wall(wall_left, is_back_wall=False)

    # --- Warm Oak Baseboards & Diorama Under-Wall Skirt & Cutaway Wall Top Caps ---
    trim_parts = [
        # Under-wall dark cocoa plinth skirt so outer wall shell [-2.34..-2.20] & [-2.04..-1.90] sits flush to Y=-0.14
        create_beveled_box("Skirt_Back", -2.34, 2.20, -0.14, 0.00, -2.04, -1.90, bevel_width=0.005, mat=mats["diorama_base"]),
        create_beveled_box("Skirt_Left", -2.34, -2.20, -0.14, 0.00, -1.90, 1.90, bevel_width=0.005, mat=mats["diorama_base"]),
        # Warm oak interior baseboards
        create_beveled_box("Baseboard_Back", -2.20, 2.20, 0.00, 0.095, -1.90, -1.878, bevel_width=0.006, mat=mats["wood_rich"]),
        create_beveled_box("Baseboard_Left", -2.20, -2.178, 0.00, 0.095, -1.88, 1.90, bevel_width=0.006, mat=mats["wood_rich"]),
        # Subtle warm oak cutaway wall-cap molding at top (Y = 2.63..2.66) & exposed cutaway ends
        create_beveled_box("Cap_Top_Back", -2.345, 2.205, 2.625, 2.655, -2.045, -1.895, bevel_width=0.006, mat=mats["wood_rich"]),
        create_beveled_box("Cap_Top_Left", -2.345, -2.195, 2.625, 2.655, -2.045, 1.905, bevel_width=0.006, mat=mats["wood_rich"]),
    ]
    join_objects_into("Wall_Trim", trim_parts, parent=shell_grp)

    # --- Large Picture Window Details (X in [-0.30, +1.40], Y in [0.58, 2.22]) ---
    # Deep rounded wooden window sill at glTF Y = 0.58 extending inward to glTF Z = -1.72
    sill_main = create_beveled_box(
        "Window_Sill_Slab",
        -0.37, 1.47,
        0.534, 0.580,
        -2.05, -1.720,
        bevel_width=0.014,
        bevel_segments=4,
        mat=mats["wood_rich"],
    )
    enforce_exact_gltf_y_bounds(sill_main, y_min=0.534, y_max=0.580)
    sill_corbel_l = create_beveled_box("Sill_Corbel_L", -0.24, -0.17, 0.455, 0.536, -1.90, -1.77, bevel_width=0.010, mat=mats["wood_rich"])
    sill_corbel_r = create_beveled_box("Sill_Corbel_R", 1.27, 1.34, 0.455, 0.536, -1.90, -1.77, bevel_width=0.010, mat=mats["wood_rich"])
    win_sill = join_objects_into("Window_Sill", [sill_main, sill_corbel_l, sill_corbel_r], parent=win_grp)
    enforce_exact_gltf_y_bounds(win_sill, y_max=0.580)

    # Warm wooden window frame & 3x2 thin mullions (panes left open for crystal-clear sky & sunlight!)
    # Opening is X in [-0.30, +1.40], Y in [0.58, 2.22]. Outer trim wraps wall edge, mullions sit inside opening.
    frame_parts = [
        # Outer interior decorative trim casing on wall face
        create_beveled_box("WF_Trim_L", -0.36, -0.28, 0.58, 2.28, -2.045, -1.882, bevel_width=0.007, mat=mats["wood"]),
        create_beveled_box("WF_Trim_R", 1.38, 1.46, 0.58, 2.28, -2.045, -1.882, bevel_width=0.007, mat=mats["wood"]),
        create_beveled_box("WF_Trim_Top", -0.38, 1.48, 2.20, 2.29, -2.045, -1.878, bevel_width=0.008, mat=mats["wood"]),
        create_beveled_box("WF_Inner_Bot", -0.29, 1.39, 0.580, 0.608, -2.01, -1.91, bevel_width=0.005, mat=mats["wood"]),
        # 3x2 thin mullions inside [-0.28..1.38] x [0.60..2.20]: 2 vertical + 1 horizontal
        create_beveled_box("WF_Mullion_V1", 0.262, 0.288, 0.60, 2.21, -1.985, -1.935, bevel_width=0.004, mat=mats["wood_light"]),
        create_beveled_box("WF_Mullion_V2", 0.812, 0.838, 0.60, 2.21, -1.985, -1.935, bevel_width=0.004, mat=mats["wood_light"]),
        create_beveled_box("WF_Mullion_H1", -0.29, 1.39, 1.392, 1.418, -1.985, -1.935, bevel_width=0.004, mat=mats["wood_light"]),
    ]
    join_objects_into("Window_Frame", frame_parts, parent=win_grp)

    # --- Wooden Curtain Rod + Soft Pleated Cream-Sheer Curtains (Left X=-0.38, Right X=+1.44) ---
    curtain_parts = []

    # Horizontal wooden rod along X at Y=2.35, Z=-1.81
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

    # Spherical finials & brackets
    for fx in (-0.50, 1.60):
        bm_f = bmesh.new()
        bmesh.ops.create_uvsphere(bm_f, u_segments=18, v_segments=12, radius=0.032)
        bx, by, bz = g2b(fx, 2.35, -1.81)
        for v in bm_f.verts:
            v.co += Vector((bx, by, bz))
        mf = bpy.data.meshes.new(f"Finial_{fx}_Mesh")
        bm_f.to_mesh(mf)
        bm_f.free()
        curtain_parts.append(link_obj(f"Finial_{fx}", mf, mat=mats["wood_rich"]))

    for br_x in (-0.38, 1.44):
        curtain_parts.append(
            create_beveled_box(f"RodBracket_{br_x}", br_x - 0.016, br_x + 0.016, 2.33, 2.37, -1.90, -1.80, bevel_width=0.004, mat=mats["wood_rich"])
        )

    # Sculpted pleated draped curtain panels (kept clear of Wardrobe at X >= 1.54!)
    def build_pleated_curtain(cname: str, cx_center: float, width: float, pull_dir: float):
        nx, ny = 28, 34
        bm_c = bmesh.new()
        grid_verts = []
        for iy in range(ny):
            ty = iy / (ny - 1)  # 0 at top (Y=2.34), 1 at bottom hem (Y=0.45)
            yg = 2.34 - ty * (2.34 - 0.45)
            # Gentle tie-back waist cinch around Y = 1.08 (ty ~ 0.66)
            cinch = math.exp(-(((ty - 0.66) / 0.18) ** 2))
            cur_w = width * (1.0 - 0.34 * cinch)
            shift_x = pull_dir * 0.045 * cinch
            row = []
            for ix in range(nx):
                tx = ix / (nx - 1)  # 0..1 across curtain width
                xg = cx_center + shift_x + (tx - 0.5) * cur_w
                pleat_amp = 0.016 + 0.018 * math.sin(ty * math.pi * 0.85) * (1.0 - 0.45 * cinch)
                zg = -1.80 + math.sin(tx * 4.5 * math.pi) * pleat_amp
                row.append(bm_c.verts.new(g2b(xg, yg, zg)))
            grid_verts.append(row)

        for iy in range(ny - 1):
            for ix in range(nx - 1):
                bm_c.faces.new((grid_verts[iy][ix], grid_verts[iy][ix + 1], grid_verts[iy + 1][ix + 1], grid_verts[iy + 1][ix]))

        # Solidify slightly for 2-sided plush curtain thickness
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

    # Cute tie-back bands around waist Y = 1.09
    curtain_parts.append(create_beveled_box("Curtain_Tie_L", -0.51, -0.34, 1.07, 1.11, -1.84, -1.76, bevel_width=0.012, mat=mats["curtain_tie"]))
    curtain_parts.append(create_beveled_box("Curtain_Tie_R", 1.38, 1.52, 1.07, 1.11, -1.84, -1.76, bevel_width=0.012, mat=mats["curtain_tie"]))

    join_objects_into("Window_Curtains", curtain_parts, parent=win_grp)

    # --- 12 Warm Emissive Fairy String Light Bulbs in Gentle Catenary Curve Above Window ---
    fairy_parts = []
    curve_pts_gltf = []
    n_wire = 40
    for i in range(n_wire):
        t = i / (n_wire - 1)
        xg = -0.38 + t * (1.44 - (-0.38))
        # Gentle double-pinned catenary sag from Y=2.32 down to Y=2.13
        sag = 4.0 * t * (1.0 - t)
        yg = 2.32 - 0.19 * sag
        zg = -1.78 + 0.015 * sag
        curve_pts_gltf.append((xg, yg, zg))

    # Build thin wire tube along catenary points
    bm_w = bmesh.new()
    ring_sides = 8
    wire_r = 0.004
    rings = []
    for xg, yg, zg in curve_pts_gltf:
        bx, by, bz = g2b(xg, yg, zg)
        ring = []
        for s in range(ring_sides):
            ang = (s / ring_sides) * 2.0 * math.pi
            ring.append(bm_w.verts.new((bx, by + math.cos(ang) * wire_r, bz + math.sin(ang) * wire_r)))
        rings.append(ring)
    for i in range(len(rings) - 1):
        for s in range(ring_sides):
            sn = (s + 1) % ring_sides
            bm_w.faces.new((rings[i][s], rings[i][sn], rings[i + 1][sn], rings[i + 1][s]))
    mw_mesh = bpy.data.meshes.new("FairyWire_Mesh")
    bm_w.to_mesh(mw_mesh)
    bm_w.free()
    fairy_parts.append(link_obj("Fairy_Wire", mw_mesh, mat=mats["fairy_wire"]))

    # 12 warm glowing teardrop bulbs hanging along catenary
    for b_idx in range(12):
        t = (b_idx + 0.5) / 12.0
        xg = -0.38 + t * (1.44 - (-0.38))
        sag = 4.0 * t * (1.0 - t)
        yg = 2.32 - 0.19 * sag
        zg = -1.78 + 0.015 * sag

        # Tiny brass socket cap
        fairy_parts.append(
            create_cylinder_gltf(f"FairyCap_{b_idx}", xg, zg, yg - 0.018, yg, r_bottom=0.009, r_top=0.007, segments=12, bevel_width=0.002, mat=mats["brass"])
        )
        # Warm glowing bulb sphere/teardrop
        bm_b = bmesh.new()
        bmesh.ops.create_uvsphere(bm_b, u_segments=16, v_segments=12, radius=0.022)
        bx, by, bz = g2b(xg, yg - 0.036, zg)
        for v in bm_b.verts:
            v.co.z *= 1.18  # teardrop elongation
            v.co += Vector((bx, by, bz))
        mb = bpy.data.meshes.new(f"FairyBulb_{b_idx}_Mesh")
        bm_b.to_mesh(mb)
        bm_b.free()
        fairy_parts.append(link_obj(f"FairyBulb_{b_idx}", mb, mat=mats["fairy_bulb"]))

    join_objects_into("Window_FairyLights", fairy_parts, parent=win_grp)


# ---------------------------------------------------------------------------
# 2. Cozy Single Bed (`Bed_Group`, glTF X in [-2.06, -0.90], Z in [-1.82, +0.02])
# ---------------------------------------------------------------------------

def build_bed(mats: dict):
    bed_grp = make_empty("Bed_Group")

    # --- Rounded Oak Bed Frame & Curved Headboard ---
    frame_parts = [
        # 4 chubby rounded corner legs
        create_cylinder_gltf("Bed_Leg_BL", -2.01, -1.77, 0.00, 0.78, r_bottom=0.036, r_top=0.044, mat=mats["wood_rich"]),
        create_cylinder_gltf("Bed_Leg_BR", -0.95, -1.77, 0.00, 0.78, r_bottom=0.036, r_top=0.044, mat=mats["wood_rich"]),
        create_cylinder_gltf("Bed_Leg_FL", -2.01, -0.03, 0.00, 0.30, r_bottom=0.034, r_top=0.042, mat=mats["wood_rich"]),
        create_cylinder_gltf("Bed_Leg_FR", -0.95, -0.03, 0.00, 0.30, r_bottom=0.034, r_top=0.042, mat=mats["wood_rich"]),
        # Side & end bed rails (outer X strictly [-2.06, -0.90], Z strictly [-1.82, +0.02], non-overlapping corners)
        create_beveled_box("Bed_Rail_L", -2.06, -1.98, 0.13, 0.27, -1.735, -0.062, bevel_width=0.014, mat=mats["wood"]),
        create_beveled_box("Bed_Rail_R", -0.98, -0.90, 0.13, 0.27, -1.735, -0.062, bevel_width=0.014, mat=mats["wood"]),
        create_beveled_box("Bed_Rail_Foot", -2.06, -0.90, 0.13, 0.31, -0.06, 0.02, bevel_width=0.016, mat=mats["wood"]),
        create_beveled_box("Bed_Platform", -2.00, -0.96, 0.15, 0.22, -1.735, -0.062, bevel_width=0.008, mat=mats["wood"]),
        # Cozy inset cream-birch panel accent on headboard front
        create_beveled_box("Bed_HB_Inset", -1.92, -1.04, 0.36, 0.72, -1.742, -1.728, bevel_width=0.008, mat=mats["wood_light"]),
    ]

    # Rounded finials atop headboard posts
    for px in (-2.01, -0.95):
        bm_fin = bmesh.new()
        bmesh.ops.create_uvsphere(bm_fin, u_segments=20, v_segments=14, radius=0.048)
        bx, by, bz = g2b(px, 0.81, -1.77)
        for v in bm_fin.verts:
            v.co += Vector((bx, by, bz))
        mf = bpy.data.meshes.new(f"BedFinial_{px}_Mesh")
        bm_fin.to_mesh(mf)
        bm_fin.free()
        frame_parts.append(link_obj(f"BedFinial_{px}", mf, mat=mats["wood_rich"]))

    # Curved arched oak headboard panel against back wall (Z in [-1.82, -1.74], X in [-2.04, -0.92])
    bm_hb = bmesh.new()
    nx_hb = 25
    front_bot, front_top, back_bot, back_top = [], [], [], []
    for i in range(nx_hb):
        t = i / (nx_hb - 1)
        xg = -2.03 + t * (-0.93 - (-2.03))
        arch_y = 0.74 + 0.17 * math.sin(t * math.pi)  # smooth arch peaking at Y=0.91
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

    # --- Soft Cream Mattress: top surface STRICTLY at glTF Y = 0.390m ---
    mattress = create_beveled_box(
        "Bed_Mattress",
        -2.01, -0.95,
        0.220, 0.390,
        -1.73, -0.04,
        bevel_width=0.042,
        bevel_segments=5,
        mat=mats["fabric_cream"],
        parent=bed_grp,
    )
    enforce_exact_gltf_y_bounds(mattress, y_min=0.220, y_max=0.390)

    # --- Plump Rounded Pillow centered at glTF (X = -1.48, Y = 0.44, Z = -1.52) ---
    # Sized X in [-1.70, -1.26] (width 0.44m) so teddy_bear (-1.82) & lop_bunny (-1.12) sit neatly beside it!
    bm_p = bmesh.new()
    bmesh.ops.create_cube(bm_p, size=1.0)
    bmesh.ops.subdivide_edges(bm_p, edges=bm_p.edges[:], cuts=3, use_grid_fill=True)
    bx_p, by_p, bz_p = g2b(-1.48, 0.44, -1.52)
    for v in bm_p.verts:
        # Pinch pillow corners slightly & puff center like a real plush pillow
        nx_l, ny_l, nz_l = v.co.x * 2.0, v.co.y * 2.0, v.co.z * 2.0
        r2 = min(1.0, 0.5 * (nx_l * nx_l + ny_l * ny_l))
        puff = 1.0 - 0.35 * r2
        px = nx_l * 0.22
        py = ny_l * 0.145
        pz = nz_l * 0.052 * puff
        v.co = Vector((bx_p + px, by_p + py, bz_p + pz))
    mp = bpy.data.meshes.new("Bed_Pillow_Mesh")
    bm_p.to_mesh(mp)
    bm_p.free()
    pillow = link_obj("Bed_Pillow", mp, parent=bed_grp, mat=mats["fabric_pillow"])
    sub_p = pillow.modifiers.new("Subsurf", 'SUBSURF')
    sub_p.levels = 2
    apply_all_modifiers(pillow)
    shade_smooth_clean(pillow)
    uv_box_project(pillow, scale=2.0)

    # --- Folded Soft Quilted Blanket across lower foot end (glTF Z in [-0.55, 0.00]) ---
    # Leaves torso area around Z = -0.82 completely open on the Y=0.390 mattress!
    bm_q = bmesh.new()
    nx_q, nz_q = 34, 18
    q_grid = []
    for iz in range(nz_q):
        tz = iz / (nz_q - 1)
        zg = -0.55 + tz * (0.00 - (-0.55))
        # Subtle turned-back cuff ridge near Z = -0.50
        cuff_bump = 0.010 * math.exp(-(((tz - 0.12) / 0.10) ** 2))
        # Soft taper at front/back hem
        end_taper = math.sin(min(1.0, tz * 6.0) * 0.5 * math.pi) * math.sin(min(1.0, (1.0 - tz) * 6.0) * 0.5 * math.pi)
        row = []
        for ix in range(nx_q):
            tx = ix / (nx_q - 1)  # 0..1 across drape profile (left side hang -> top -> right side hang)
            # Parameterize s in [-1, 1]
            s = (tx - 0.5) * 2.0
            abs_s = abs(s)
            if abs_s <= 0.74:
                # Top plateau across mattress [-2.01..-0.95]
                u_top = s / 0.74
                xg = -1.48 + u_top * 0.54
                yg = 0.418 + (0.010 * (1.0 - u_top * u_top) + cuff_bump) * end_taper
            else:
                # Smoothly drape down left & right sides of mattress from Y=0.41 down to Y=0.25
                u_side = (abs_s - 0.74) / 0.26  # 0..1
                sign = 1.0 if s >= 0 else -1.0
                xg = -1.48 + sign * (0.54 + 0.024 * math.sin(u_side * 0.5 * math.pi))
                yg = 0.418 - 0.165 * (u_side ** 1.25)
            row.append(bm_q.verts.new(g2b(xg, yg, zg)))
        q_grid.append(row)

    for iz in range(nz_q - 1):
        for ix in range(nx_q - 1):
            bm_q.faces.new((q_grid[iz][ix], q_grid[iz + 1][ix], q_grid[iz + 1][ix + 1], q_grid[iz][ix + 1]))

    bmesh.ops.recalc_face_normals(bm_q, faces=bm_q.faces[:])
    geom_q = bm_q.faces[:] + bm_q.edges[:] + bm_q.verts[:]
    bmesh.ops.solidify(bm_q, geom=geom_q, thickness=0.024)

    mq = bpy.data.meshes.new("Bed_Quilt_Mesh")
    bm_q.to_mesh(mq)
    bm_q.free()
    quilt = link_obj("Bed_Quilt", mq, parent=bed_grp, mat=mats["bed_quilt"])
    sub_q = quilt.modifiers.new("Subsurf", 'SUBSURF')
    sub_q.levels = 1
    apply_all_modifiers(quilt)
    shade_smooth_clean(quilt)
    uv_box_project(quilt, scale=0.95)


# ---------------------------------------------------------------------------
# 3. Warm Writing Desk + Cushioned Study Stool + Table Lamp (`Desk_Group`)
# ---------------------------------------------------------------------------

def build_desk_area(mats: dict):
    desk_grp = make_empty("Desk_Group")

    # --- Writing Desk: glTF X in [-2.12, -1.44], Z in [+0.45, +1.55], tabletop strictly Y = 0.620m ---
    top_slab = create_beveled_box(
        "Desk_Top_Part",
        -2.12, -1.44,
        0.576, 0.620,
        0.45, 1.55,
        bevel_width=0.015,
        bevel_segments=4,
        mat=mats["wood"],
    )
    enforce_exact_gltf_y_bounds(top_slab, y_min=0.576, y_max=0.620)

    desk_parts = [
        top_slab,
        # 4 rounded tapered oak legs
        create_cylinder_gltf("Desk_Leg_BL", -2.06, 0.51, 0.00, 0.58, r_bottom=0.022, r_top=0.032, mat=mats["wood_rich"]),
        create_cylinder_gltf("Desk_Leg_BR", -2.06, 1.49, 0.00, 0.58, r_bottom=0.022, r_top=0.032, mat=mats["wood_rich"]),
        create_cylinder_gltf("Desk_Leg_FL", -1.50, 0.51, 0.00, 0.58, r_bottom=0.022, r_top=0.032, mat=mats["wood_rich"]),
        create_cylinder_gltf("Desk_Leg_FR", -1.50, 1.49, 0.00, 0.58, r_bottom=0.022, r_top=0.032, mat=mats["wood_rich"]),
        # Side drawer housing on Z in [0.49, 0.80] (leaves full knee clearance at Z = 1.00!)
        create_beveled_box("Desk_Drawer_Box", -2.05, -1.48, 0.455, 0.576, 0.49, 0.80, bevel_width=0.008, mat=mats["wood_light"]),
        create_beveled_box("Desk_Drawer_Face", -1.485, -1.462, 0.465, 0.566, 0.505, 0.785, bevel_width=0.007, mat=mats["wood"]),
        # Slim apron rail over kneehole Z in [0.80, 1.50] (Y >= 0.535 -> plenty of clearance above Y=0.34 seat!)
        create_beveled_box("Desk_Apron_Front", -1.51, -1.48, 0.535, 0.576, 0.80, 1.49, bevel_width=0.006, mat=mats["wood"]),
        create_beveled_box("Desk_Apron_Back", -2.08, -2.04, 0.510, 0.576, 0.51, 1.49, bevel_width=0.006, mat=mats["wood"]),
    ]

    # Cute warm brass drawer pull knob on front (+X) of drawer face
    bm_kn = bmesh.new()
    bmesh.ops.create_uvsphere(bm_kn, u_segments=16, v_segments=12, radius=0.016)
    bx_k, by_k, bz_k = g2b(-1.452, 0.515, 0.645)
    for v in bm_kn.verts:
        v.co += Vector((bx_k, by_k, bz_k))
    mk = bpy.data.meshes.new("DeskKnob_Mesh")
    bm_kn.to_mesh(mk)
    bm_kn.free()
    desk_parts.append(link_obj("Desk_BrassPull", mk, mat=mats["brass"]))

    desk_table = join_objects_into("Desk_Table", desk_parts, parent=desk_grp)
    enforce_exact_gltf_y_bounds(desk_table, y_min=0.000, y_max=0.620)

    # --- Desk Lamp at glTF [-1.88, 0.62..0.96, +0.62] with warm glowing pleated shade (#FFD59A) ---
    lamp_parts = [
        create_cylinder_gltf("Lamp_WoodFoot", -1.88, 0.62, 0.620, 0.640, r_bottom=0.068, r_top=0.062, mat=mats["wood_rich"]),
        create_cylinder_gltf("Lamp_CeramicBody", -1.88, 0.62, 0.638, 0.755, r_bottom=0.058, r_top=0.032, mat=mats["lamp_base"]),
        create_cylinder_gltf("Lamp_BrassStem", -1.88, 0.62, 0.750, 0.855, r_bottom=0.011, r_top=0.011, mat=mats["brass"]),
    ]

    # Fluted pleated glowing cream lampshade (Y in [0.825, 0.960], centered right around deskLampLightPos Y=0.92)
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
    geom_sh = bm_sh.faces[:] + bm_sh.edges[:] + bm_sh.verts[:]
    bmesh.ops.solidify(bm_sh, geom=geom_sh, thickness=0.008)
    m_sh = bpy.data.meshes.new("LampShade_Mesh")
    bm_sh.to_mesh(m_sh)
    bm_sh.free()
    shade_obj = link_obj("Lamp_PleatedShade", m_sh, mat=mats["lamp_shade"])
    lamp_parts.append(shade_obj)

    desk_lamp = join_objects_into("Desk_Lamp", lamp_parts, parent=desk_grp)
    enforce_exact_gltf_y_bounds(desk_lamp, y_min=0.620, y_max=0.960)

    # --- Open Journal Notebook on Desk (centered at X = -1.65, Z = +1.00, Y = 0.620..0.635) ---
    # Oriented so Mochi sitting at (-1.18, 0.34, +1.00) facing -X reads the open 2-page spread right-side up!
    nb_cover = create_beveled_box("Notebook_Cover", -1.78, -1.52, 0.620, 0.627, 0.83, 1.17, bevel_width=0.003, mat=mats["terracotta"])
    nb_pages = create_beveled_box("Notebook_Pages", -1.77, -1.53, 0.626, 0.635, 0.84, 1.16, bevel_width=0.003, mat=mats["notebook"])
    # Map notebook_spread.png so Left/Right pages span Z in [0.84..1.16] (u) and top-to-bottom spans X in [-1.77..-1.53] (v)
    mesh_nb = nb_pages.data
    uv_nb = ensure_uv(mesh_nb)
    mw_nb = nb_pages.matrix_world
    for poly in mesh_nb.polygons:
        for loop_idx in poly.loop_indices:
            wco = mw_nb @ mesh_nb.vertices[mesh_nb.loops[loop_idx].vertex_index].co
            xg, zg = wco.x, -wco.y
            # For viewer / Mochi facing -X: left hand is +Z (1.16 -> u=0), right hand is -Z (0.84 -> u=1)
            # Top of page is -X (-1.77 -> v=1), bottom of page is +X (-1.53 -> v=0)
            u = (1.16 - zg) / (1.16 - 0.84)
            v = (-1.53 - xg) / (-1.53 - (-1.77))
            uv_nb.data[loop_idx].uv = (max(0.0, min(1.0, u)), max(0.0, min(1.0, v)))
    join_objects_into("Desk_Notebook", [nb_pages, nb_cover], parent=desk_grp)

    # --- Wooden Pen Cup with Colored Pencils + Small Ceramic Mug ---
    # Placed at (-1.96, 0.62, 0.84) and (-1.95, 0.62, 1.14) — completely clear of Gift_retro_console at (-1.72, 0.63, 1.32)!
    prop_parts = [
        create_cylinder_gltf("PenCup_Body", -1.96, 0.84, 0.620, 0.705, r_bottom=0.032, r_top=0.035, mat=mats["wood_rich"]),
        create_cylinder_gltf("Pencil_1", -1.97, 0.83, 0.64, 0.755, r_bottom=0.0045, r_top=0.0045, segments=10, bevel_width=0.001, mat=mats["book_rose"]),
        create_cylinder_gltf("Pencil_2", -1.95, 0.85, 0.64, 0.765, r_bottom=0.0045, r_top=0.0045, segments=10, bevel_width=0.001, mat=mats["book_sage"]),
        create_cylinder_gltf("Pencil_3", -1.96, 0.835, 0.64, 0.748, r_bottom=0.0045, r_top=0.0045, segments=10, bevel_width=0.001, mat=mats["book_butter"]),
        # Cute small ceramic mug with warm hot cocoa inside
        create_cylinder_gltf("Mug_Body", -1.94, 1.12, 0.620, 0.692, r_bottom=0.032, r_top=0.036, mat=mats["lamp_base"]),
        create_cylinder_gltf("Mug_Cocoa", -1.94, 1.12, 0.675, 0.686, r_bottom=0.030, r_top=0.030, bevel_width=0.001, mat=mats["cocoa_drink"]),
        create_beveled_box("Mug_Handle", -1.95, -1.93, 0.638, 0.678, 1.152, 1.174, bevel_width=0.006, mat=mats["lamp_base"]),
    ]
    join_objects_into("Desk_Props", prop_parts, parent=desk_grp)

    # --- Rounded Cushioned Study Stool centered strictly at glTF (X = -1.18, Z = +1.00) ---
    # Seat pad top surface STRICTLY at glTF Y = 0.340m, no backrest!
    stool_seat = create_cylinder_gltf(
        "Stool_SeatPad",
        -1.18, 1.00,
        0.272, 0.340,
        r_bottom=0.188,
        r_top=0.184,
        segments=32,
        bevel_width=0.026,
        mat=mats["fabric_cream"],
    )
    enforce_exact_gltf_y_bounds(stool_seat, y_min=0.272, y_max=0.340)

    stool_base_plate = create_cylinder_gltf(
        "Stool_WoodPlate",
        -1.18, 1.00,
        0.246, 0.274,
        r_bottom=0.172,
        r_top=0.180,
        segments=32,
        bevel_width=0.008,
        mat=mats["wood"],
    )

    stool_parts = [stool_seat, stool_base_plate]

    # 4 cute slightly splayed rounded oak stool legs + footrest ring
    for leg_i in range(4):
        ang = math.radians(45.0 + leg_i * 90.0)
        x_top = -1.18 + math.cos(ang) * 0.125
        z_top = 1.00 + math.sin(ang) * 0.125
        x_bot = -1.18 + math.cos(ang) * 0.165
        z_bot = 1.00 + math.sin(ang) * 0.165

        p_top = Vector(g2b(x_top, 0.255, z_top))
        p_bot = Vector(g2b(x_bot, 0.000, z_bot))
        mid = 0.5 * (p_top + p_bot)
        vec = p_top - p_bot
        length = vec.length

        bm_leg = bmesh.new()
        bmesh.ops.create_cone(bm_leg, cap_ends=True, cap_tris=False, segments=16, radius1=0.017, radius2=0.024, depth=length)
        rot_q = Vector((0.0, 0.0, 1.0)).rotation_difference(vec.normalized())
        for v in bm_leg.verts:
            v.co = (rot_q @ v.co) + mid
        ml = bpy.data.meshes.new(f"StoolLeg_{leg_i}_Mesh")
        bm_leg.to_mesh(ml)
        bm_leg.free()
        leg_obj = link_obj(f"StoolLeg_{leg_i}", ml, mat=mats["wood_rich"])
        uv_box_project(leg_obj)
        stool_parts.append(leg_obj)

    # Circular wooden stretcher ring at Y = 0.10
    stool_parts.append(
        create_cylinder_gltf("Stool_CrossA", -1.18, 1.00, 0.095, 0.115, r_bottom=0.145, r_top=0.145, segments=24, bevel_width=0.005, mat=mats["wood"])
    )

    desk_stool = join_objects_into("Desk_Stool", stool_parts, parent=desk_grp)
    enforce_exact_gltf_y_bounds(desk_stool, y_min=0.000, y_max=0.340)


# ---------------------------------------------------------------------------
# 4. Double-Door Wooden Wardrobe (`Wardrobe_Group`, X in [1.54, 2.14], Z in [-1.84, -1.06], Y in [0..1.88])
# ---------------------------------------------------------------------------

def build_wardrobe(mats: dict):
    ward_grp = make_empty("Wardrobe_Group")

    # Faces -X into room (X = 1.54) where Mochi stands at interactPos [1.28, 0.0, -1.28],
    # plus framed decorative panels on +Z (Z = -1.06) for 3/4 cutaway camera richness!
    w_parts = [
        # 4 chubby rounded bun feet (Y = 0.00..0.08)
        create_cylinder_gltf("Ward_Foot_1", 1.61, -1.77, 0.00, 0.08, r_bottom=0.028, r_top=0.038, mat=mats["wood_rich"]),
        create_cylinder_gltf("Ward_Foot_2", 2.07, -1.77, 0.00, 0.08, r_bottom=0.028, r_top=0.038, mat=mats["wood_rich"]),
        create_cylinder_gltf("Ward_Foot_3", 1.61, -1.13, 0.00, 0.08, r_bottom=0.028, r_top=0.038, mat=mats["wood_rich"]),
        create_cylinder_gltf("Ward_Foot_4", 2.07, -1.13, 0.00, 0.08, r_bottom=0.028, r_top=0.038, mat=mats["wood_rich"]),
        # Base plinth molding & main carcass (strictly within X in [1.54, 2.14], Z in [-1.84, -1.06])
        create_beveled_box("Ward_Plinth", 1.558, 2.136, 0.07, 0.12, -1.835, -1.065, bevel_width=0.010, mat=mats["wood_rich"]),
        create_beveled_box("Ward_Carcass", 1.575, 2.132, 0.12, 1.77, -1.83, -1.07, bevel_width=0.014, mat=mats["wood"]),
        # Dark-oak recessed shadow backing behind doors/drawer on -X front so seams read crisply
        create_beveled_box("Ward_SeamBack", 1.570, 1.578, 0.135, 1.735, -1.805, -1.095, bevel_width=0.003, mat=mats["wood_seam"]),
        # Bottom drawer face on -X front (Y in [0.14, 0.365], Z in [-1.80, -1.10])
        create_beveled_box("Ward_BotDrawer", 1.558, 1.576, 0.14, 0.365, -1.80, -1.10, bevel_width=0.008, mat=mats["wood_light"]),
        # Double doors on -X front (Y in [0.385, 1.73]): Left door Z in [-1.80, -1.456], Right door Z in [-1.444, -1.10]
        create_beveled_box("Ward_Door_L", 1.558, 1.576, 0.385, 1.73, -1.80, -1.456, bevel_width=0.008, mat=mats["wood_light"]),
        create_beveled_box("Ward_Door_R", 1.558, 1.576, 0.385, 1.73, -1.444, -1.10, bevel_width=0.008, mat=mats["wood_light"]),
        # Raised molding frames on the double doors
        create_beveled_box("Ward_DoorPanel_L", 1.552, 1.562, 0.455, 1.66, -1.75, -1.505, bevel_width=0.005, mat=mats["wood_rich"]),
        create_beveled_box("Ward_DoorPanel_R", 1.552, 1.562, 0.455, 1.66, -1.395, -1.15, bevel_width=0.005, mat=mats["wood_rich"]),
        # Decorative framed side panel on visible +Z cutaway face (Z = -1.06) & +X face (X = 2.14)
        create_beveled_box("Ward_SideTrim_Z_Top", 1.62, 2.08, 0.42, 1.69, -1.076, -1.060, bevel_width=0.007, mat=mats["wood_light"]),
        create_beveled_box("Ward_SideTrim_Z_Bot", 1.62, 2.08, 0.16, 0.36, -1.076, -1.060, bevel_width=0.007, mat=mats["wood_light"]),
        create_beveled_box("Ward_SideTrim_X", 2.125, 2.140, 0.20, 1.69, -1.78, -1.12, bevel_width=0.007, mat=mats["wood_light"]),
    ]

    # Arched / rounded top crown molding strictly within X in [1.54, 2.14], Z in [-1.84, -1.06], peaking at Y = 1.880
    bm_cr = bmesh.new()
    nz_cr = 21
    f_bot, f_top, b_bot, b_top = [], [], [], []
    for i in range(nz_cr):
        t = i / (nz_cr - 1)
        zg = -1.84 + t * (-1.06 - (-1.84))
        arch_y = 1.81 + 0.070 * math.sin(t * math.pi)  # peaks at exact Y = 1.880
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

    # Cute round warm brass knobs on double doors & bottom drawer (minX = 1.558 - 0.018 = 1.540 exact!)
    knob_coords = [
        (1.558, 1.02, -1.500),
        (1.558, 1.02, -1.400),
        (1.558, 0.252, -1.62),
        (1.558, 0.252, -1.28),
    ]
    for idx, (kx, ky, kz) in enumerate(knob_coords):
        bm_wk = bmesh.new()
        bmesh.ops.create_uvsphere(bm_wk, u_segments=16, v_segments=12, radius=0.018)
        bx_w, by_w, bz_w = g2b(kx, ky, kz)
        for v in bm_wk.verts:
            v.co += Vector((bx_w, by_w, bz_w))
        mwk = bpy.data.meshes.new(f"WardKnob_{idx}_Mesh")
        bm_wk.to_mesh(mwk)
        bm_wk.free()
        w_parts.append(link_obj(f"WardKnob_{idx}", mwk, mat=mats["brass"]))

    ward_body = join_objects_into("Wardrobe_Body", w_parts, parent=ward_grp)
    enforce_exact_gltf_y_bounds(ward_body, y_min=0.000, y_max=1.880)


# ---------------------------------------------------------------------------
# 5. Floating Wall Bookshelf (`Shelf_Group`, X in [-2.18, -1.90], Y = 1.48, Z in [0.75, 1.55])
# ---------------------------------------------------------------------------

def build_shelf(mats: dict):
    shelf_grp = make_empty("Shelf_Group")

    # Shelf plank centered at Y = 1.48 (Y in [1.460, 1.500]), top surface strictly Y = 1.500
    # so Gift_star_lamp at (-2.02, 1.50, 1.36) rests flush on top!
    plank = create_beveled_box(
        "Shelf_Plank_Part",
        -2.20, -1.90,
        1.460, 1.500,
        0.75, 1.55,
        bevel_width=0.010,
        bevel_segments=3,
        mat=mats["wood"],
    )
    enforce_exact_gltf_y_bounds(plank, y_min=1.460, y_max=1.500)
    br_1 = create_beveled_box("Shelf_Bracket_1", -2.20, -1.96, 1.38, 1.462, 0.82, 0.855, bevel_width=0.007, mat=mats["wood_rich"])
    br_2 = create_beveled_box("Shelf_Bracket_2", -2.20, -1.96, 1.38, 1.462, 1.445, 1.48, bevel_width=0.007, mat=mats["wood_rich"])
    shelf_board = join_objects_into("Shelf_Board", [plank, br_1, br_2], parent=shelf_grp)
    enforce_exact_gltf_y_bounds(shelf_board, y_max=1.500)

    # --- Pastel Hardcover Books (Z in [0.95, 1.13]) ---
    book_specs = [
        (-2.16, -1.98, 1.500, 1.675, 0.955, 0.985, "book_sage"),
        (-2.16, -1.99, 1.500, 1.655, 0.987, 1.015, "book_rose"),
        (-2.16, -1.97, 1.500, 1.685, 1.017, 1.049, "book_butter"),
        (-2.16, -2.00, 1.500, 1.645, 1.051, 1.078, "book_lavender"),
    ]
    book_objs = []
    for idx, (x0, x1, y0, y1, z0, z1, mkey) in enumerate(book_specs):
        book_objs.append(create_beveled_box(f"Book_{idx}", x0, x1, y0, y1, z0, z1, bevel_width=0.004, mat=mats[mkey]))

    # One cute slightly leaning apricot book at Z ~ 1.11
    lean_b = create_beveled_box("Book_Lean", -2.16, -1.99, 1.502, 1.655, 1.095, 1.123, bevel_width=0.004, mat=mats["book_apricot"])
    lean_b.rotation_mode = 'XYZ'
    # Tilt slightly in Blender Y-Z plane
    mw_lb = lean_b.matrix_world.copy()
    piv = Vector(g2b(-2.08, 1.502, 1.095))
    rot_m = Euler((math.radians(12.0), 0.0, 0.0), 'XYZ').to_matrix()
    for v in lean_b.data.vertices:
        v.co = piv + rot_m @ (v.co - piv)
    lean_b.data.update()
    book_objs.append(lean_b)
    join_objects_into("Shelf_Books", book_objs, parent=shelf_grp)

    # --- Small Wood Picture Frame (Z in [1.15, 1.25], leaving Z in [1.26, 1.52] free for Gift_star_lamp!) ---
    fr_back = create_beveled_box("Frame_Outer", -2.12, -2.085, 1.500, 1.635, 1.155, 1.245, bevel_width=0.005, mat=mats["wood_rich"])
    fr_art = create_beveled_box("Frame_Canvas", -2.088, -2.078, 1.516, 1.619, 1.169, 1.231, bevel_width=0.002, mat=mats["frame_art"])
    join_objects_into("Shelf_Frame", [fr_back, fr_art], parent=shelf_grp)

    # --- Cute Potted Trailing Green Vine Plant at Z = 0.84 ---
    plant_parts = [
        create_cylinder_gltf("Vine_Pot", -2.04, 0.84, 1.500, 1.605, r_bottom=0.045, r_top=0.058, mat=mats["terracotta"]),
        create_cylinder_gltf("Vine_Rim", -2.04, 0.84, 1.588, 1.612, r_bottom=0.061, r_top=0.061, mat=mats["terracotta"]),
        create_cylinder_gltf("Vine_Soil", -2.04, 0.84, 1.595, 1.606, r_bottom=0.052, r_top=0.052, bevel_width=0.002, mat=mats["plant_soil"]),
    ]

    # Rounded crown foliage & 2 cute cascading vine leaf strands hanging over shelf edge (-1.90)
    leaf_positions = [
        # Top pot rosette
        (-2.04, 1.635, 0.84, 0.042),
        (-2.00, 1.625, 0.81, 0.036),
        (-2.07, 1.628, 0.87, 0.038),
        (-2.01, 1.622, 0.87, 0.034),
        (-2.07, 1.620, 0.81, 0.035),
        # Trailing strand 1 cascading over front-left corner
        (-1.95, 1.605, 0.81, 0.028),
        (-1.90, 1.565, 0.79, 0.027),
        (-1.885, 1.510, 0.78, 0.026),
        (-1.885, 1.450, 0.775, 0.024),
        (-1.890, 1.390, 0.775, 0.022),
        (-1.895, 1.335, 0.78, 0.019),
        # Trailing strand 2
        (-1.94, 1.595, 0.865, 0.026),
        (-1.895, 1.545, 0.86, 0.025),
        (-1.885, 1.485, 0.855, 0.023),
        (-1.890, 1.425, 0.85, 0.020),
    ]
    for idx, (lx, ly, lz, lr) in enumerate(leaf_positions):
        bm_lf = bmesh.new()
        bmesh.ops.create_uvsphere(bm_lf, u_segments=14, v_segments=10, radius=lr)
        bx_f, by_f, bz_f = g2b(lx, ly, lz)
        for v in bm_lf.verts:
            v.co.z *= 0.68  # cute plump heart-leaf puff
            v.co += Vector((bx_f, by_f, bz_f))
        mlf = bpy.data.meshes.new(f"VineLeaf_{idx}_Mesh")
        bm_lf.to_mesh(mlf)
        bm_lf.free()
        plant_parts.append(link_obj(f"VineLeaf_{idx}", mlf, mat=mats["plant_green"]))

    join_objects_into("Shelf_Plant", plant_parts, parent=shelf_grp)


# ---------------------------------------------------------------------------
# 6. Fluffy Oval Rug + Plump Floor Cushion (`Cushion_Group`)
# ---------------------------------------------------------------------------

def build_rug_and_cushion(mats: dict):
    cush_grp = make_empty("Cushion_Group")

    # --- Fluffy Oval Rug centered at glTF (X = +0.20, Y = 0.005, Z = +0.32), 2.2m x 1.65m, 0.008m profile ---
    bm_rug = bmesh.new()
    bmesh.ops.create_cone(
        bm_rug,
        cap_ends=True,
        cap_tris=False,
        segments=64,
        radius1=1.0,
        radius2=0.985,
        depth=0.008,
    )
    bx_r, by_r, bz_r = g2b(0.20, 0.005, 0.32)
    for v in bm_rug.verts:
        v.co.x = v.co.x * 1.10 + bx_r    # half-width 1.10 -> 2.20m
        v.co.y = v.co.y * 0.825 + by_r   # half-depth 0.825 -> 1.65m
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

    # --- Plump Tufted Peach-Cream Floor Cushion centered STRICTLY at glTF (X = +0.74, Z = +0.52) ---
    # Compressed sitting top surface STRICTLY at glTF Y = 0.120m!
    bm_c = bmesh.new()
    bmesh.ops.create_uvsphere(bm_c, u_segments=48, v_segments=24, radius=1.0)
    bx_c, by_c, _ = g2b(0.74, 0.0, 0.52)
    for v in bm_c.verts:
        nx, ny, nz = v.co.x, v.co.y, v.co.z
        r_xy = math.hypot(nx, ny)
        ang = math.atan2(ny, nx)
        # 8 soft tufted radial pumpkin/zabuton lobes around perimeter
        lobe = 1.0 + 0.032 * math.cos(8.0 * ang) * (r_xy ** 1.5)
        rad = 0.315 * lobe
        # Flattened plump pouf profile with central tufted button dimple going slightly downward
        dimple = 0.018 * math.exp(-((r_xy / 0.22) ** 2)) if nz > 0 else 0.0
        # Map nz in [-1, 1] to flat-topped pouf in [0.008, 0.120]
        zn = math.copysign(abs(nz) ** 0.62, nz)
        yg = 0.064 + zn * 0.056 - dimple
        v.co = Vector((bx_c + nx * rad, by_c + ny * rad, yg))

    mc = bpy.data.meshes.new("Floor_Cushion_Mesh")
    bm_c.to_mesh(mc)
    bm_c.free()
    cushion = link_obj("Floor_Cushion", mc, parent=cush_grp, mat=mats["bed_quilt"])

    # Cute center fabric button inside the top tuft dimple (below Y=0.120 so top plateau stays strictly 0.120m!)
    btn = create_cylinder_gltf("Cushion_Button", 0.74, 0.52, 0.098, 0.112, r_bottom=0.024, r_top=0.022, segments=20, bevel_width=0.004, mat=mats["curtain_tie"])
    floor_cushion = join_objects_into("Floor_Cushion", [cushion, btn], parent=cush_grp)
    enforce_exact_gltf_y_bounds(floor_cushion, y_min=0.008, y_max=0.120)
    uv_box_project(floor_cushion, scale=1.5)


# ---------------------------------------------------------------------------
# 7. Four Named 3D Gift Props (`Gift_teddy_bear`, `Gift_lop_bunny`, `Gift_retro_console`, `Gift_star_lamp`)
# ---------------------------------------------------------------------------

def make_ellipsoid_part(name: str, local_gltf_pos, radii_gltf, mat, u_seg=22, v_seg=16) -> bpy.types.Object:
    """Create a smooth rounded ellipsoid in local glTF space (around origin) prior to world placement."""
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=u_seg, v_segments=v_seg, radius=1.0)
    bx, by, bz = g2b(*local_gltf_pos)
    rx, ry, rz = radii_gltf
    for v in bm.verts:
        v.co = Vector((bx + v.co.x * rx, by - v.co.y * rz, bz + v.co.z * ry))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    m = bpy.data.meshes.new(name + "_Mesh")
    bm.to_mesh(m)
    bm.free()
    obj = link_obj(name, m, mat=mat)
    shade_smooth_clean(obj)
    uv_box_project(obj, scale=3.0)
    return obj


def place_and_finalize_gift(gift_name: str, local_parts: list[bpy.types.Object], pos_gltf, rot_y: float, parent) -> bpy.types.Object:
    """Join local-origin gift parts, then place node origin & rotation at exact giftAnchors spec."""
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

    # 1) Gift_teddy_bear: pos [-1.82, 0.42, -1.55], rotY 0.55
    # Mattress is Y=0.39 -> local Y = -0.03 rests flush on mattress! Faces local +Z.
    tb_parts = [
        # Chubby seated torso & cream belly
        make_ellipsoid_part("TB_Torso", (0.0, 0.045, 0.0), (0.075, 0.080, 0.068), mats["teddy_fur"]),
        make_ellipsoid_part("TB_Belly", (0.0, 0.042, 0.030), (0.048, 0.055, 0.045), mats["teddy_cream"]),
        # Big cute round head & snout
        make_ellipsoid_part("TB_Head", (0.0, 0.165, 0.008), (0.078, 0.072, 0.072), mats["teddy_fur"]),
        make_ellipsoid_part("TB_Snout", (0.0, 0.150, 0.064), (0.034, 0.026, 0.024), mats["teddy_cream"]),
        make_ellipsoid_part("TB_Nose", (0.0, 0.158, 0.086), (0.011, 0.008, 0.008), mats["plush_eye"]),
        # Shiny button eyes
        make_ellipsoid_part("TB_EyeL", (-0.028, 0.176, 0.070), (0.008, 0.009, 0.006), mats["plush_eye"]),
        make_ellipsoid_part("TB_EyeR", (0.028, 0.176, 0.070), (0.008, 0.009, 0.006), mats["plush_eye"]),
        # Round ears + inner ear cups
        make_ellipsoid_part("TB_EarL", (-0.062, 0.228, 0.002), (0.028, 0.028, 0.018), mats["teddy_fur"]),
        make_ellipsoid_part("TB_EarR", (0.062, 0.228, 0.002), (0.028, 0.028, 0.018), mats["teddy_fur"]),
        make_ellipsoid_part("TB_EarInL", (-0.062, 0.226, 0.010), (0.017, 0.017, 0.012), mats["teddy_cream"]),
        make_ellipsoid_part("TB_EarInR", (0.062, 0.226, 0.010), (0.017, 0.017, 0.012), mats["teddy_cream"]),
        # Chubby seated legs & paw pads (bottom at local Y = -0.03 -> world Y = 0.39)
        make_ellipsoid_part("TB_LegL", (-0.048, -0.002, 0.055), (0.030, 0.028, 0.048), mats["teddy_fur"]),
        make_ellipsoid_part("TB_LegR", (0.048, -0.002, 0.055), (0.030, 0.028, 0.048), mats["teddy_fur"]),
        make_ellipsoid_part("TB_PadL", (-0.048, -0.001, 0.098), (0.020, 0.020, 0.010), mats["teddy_cream"]),
        make_ellipsoid_part("TB_PadR", (0.048, -0.001, 0.098), (0.020, 0.020, 0.010), mats["teddy_cream"]),
        # Cute stubby arms
        make_ellipsoid_part("TB_ArmL", (-0.078, 0.068, 0.025), (0.024, 0.042, 0.026), mats["teddy_fur"]),
        make_ellipsoid_part("TB_ArmR", (0.078, 0.068, 0.025), (0.024, 0.042, 0.026), mats["teddy_fur"]),
        # Cute berry-rose bow tie under chin
        make_ellipsoid_part("TB_BowKnot", (0.0, 0.104, 0.058), (0.012, 0.011, 0.011), mats["ribbon_rose"]),
        make_ellipsoid_part("TB_BowL", (-0.024, 0.104, 0.056), (0.022, 0.015, 0.010), mats["ribbon_rose"]),
        make_ellipsoid_part("TB_BowR", (0.024, 0.104, 0.056), (0.022, 0.015, 0.010), mats["ribbon_rose"]),
    ]
    place_and_finalize_gift("Gift_teddy_bear", tb_parts, [-1.82, 0.42, -1.55], 0.55, gifts_grp)

    # 2) Gift_lop_bunny: pos [-1.12, 0.41, -1.58], rotY -0.35
    # Mattress is Y=0.39 -> local Y = -0.02 rests flush on mattress!
    lb_parts = [
        make_ellipsoid_part("LB_Torso", (0.0, 0.048, 0.0), (0.072, 0.074, 0.068), mats["bunny_pink"]),
        make_ellipsoid_part("LB_Belly", (0.0, 0.044, 0.028), (0.046, 0.052, 0.044), mats["bunny_inner"]),
        make_ellipsoid_part("LB_Tail", (0.0, 0.020, -0.068), (0.026, 0.026, 0.026), mats["bunny_inner"]),
        make_ellipsoid_part("LB_Head", (0.0, 0.158, 0.010), (0.076, 0.068, 0.070), mats["bunny_pink"]),
        make_ellipsoid_part("LB_Muzzle", (0.0, 0.144, 0.066), (0.028, 0.021, 0.018), mats["bunny_inner"]),
        make_ellipsoid_part("LB_Nose", (0.0, 0.150, 0.082), (0.008, 0.006, 0.006), mats["ribbon_rose"]),
        make_ellipsoid_part("LB_EyeL", (-0.030, 0.166, 0.068), (0.008, 0.009, 0.006), mats["plush_eye"]),
        make_ellipsoid_part("LB_EyeR", (0.030, 0.166, 0.068), (0.008, 0.009, 0.006), mats["plush_eye"]),
        # Long floppy drooping lop ears hanging beside cheeks down to shoulders!
        make_ellipsoid_part("LB_LopEarL", (-0.080, 0.125, 0.012), (0.021, 0.072, 0.032), mats["bunny_pink"]),
        make_ellipsoid_part("LB_LopEarR", (0.080, 0.125, 0.012), (0.021, 0.072, 0.032), mats["bunny_pink"]),
        make_ellipsoid_part("LB_FootL", (-0.044, 0.005, 0.052), (0.026, 0.025, 0.045), mats["bunny_pink"]),
        make_ellipsoid_part("LB_FootR", (0.044, 0.005, 0.052), (0.026, 0.025, 0.045), mats["bunny_pink"]),
        make_ellipsoid_part("LB_ArmL", (-0.068, 0.068, 0.026), (0.021, 0.036, 0.024), mats["bunny_pink"]),
        make_ellipsoid_part("LB_ArmR", (0.068, 0.068, 0.026), (0.021, 0.036, 0.024), mats["bunny_pink"]),
    ]
    place_and_finalize_gift("Gift_lop_bunny", lb_parts, [-1.12, 0.41, -1.58], -0.35, gifts_grp)

    # 3) Gift_retro_console: pos [-1.72, 0.63, +1.32], rotY 0.42
    # Desk top is Y=0.62 -> local Y = -0.01 rests flush on desk!
    rc_parts = [
        create_beveled_box("RC_Shell", -0.088, 0.088, -0.010, 0.018, -0.048, 0.048, bevel_width=0.010, bevel_segments=4, mat=mats["console_mint"]),
        create_beveled_box("RC_ScreenBezel", -0.046, 0.046, 0.015, 0.021, -0.036, 0.036, bevel_width=0.004, mat=mats["console_dpad"]),
        create_beveled_box("RC_ScreenGlow", -0.040, 0.040, 0.018, 0.023, -0.030, 0.030, bevel_width=0.003, mat=mats["console_screen"]),
        # Glowing heart icon sculpted on screen
        make_ellipsoid_part("RC_HeartL", (-0.008, 0.023, -0.005), (0.011, 0.003, 0.011), mats["console_heart"]),
        make_ellipsoid_part("RC_HeartR", (0.008, 0.023, -0.005), (0.011, 0.003, 0.011), mats["console_heart"]),
        make_ellipsoid_part("RC_HeartTip", (0.0, 0.023, 0.006), (0.011, 0.003, 0.012), mats["console_heart"]),
        # Cross D-pad on left
        create_beveled_box("RC_DPad_H", -0.076, -0.054, 0.016, 0.024, -0.005, 0.005, bevel_width=0.002, mat=mats["console_dpad"]),
        create_beveled_box("RC_DPad_V", -0.070, -0.060, 0.016, 0.024, -0.011, 0.011, bevel_width=0.002, mat=mats["console_dpad"]),
        # Candy-coral A/B buttons on right
        create_cylinder_gltf("RC_BtnA", 0.068, -0.006, 0.016, 0.025, r_bottom=0.007, r_top=0.007, segments=16, bevel_width=0.002, mat=mats["console_btn"]),
        create_cylinder_gltf("RC_BtnB", 0.056, 0.008, 0.016, 0.025, r_bottom=0.007, r_top=0.007, segments=16, bevel_width=0.002, mat=mats["console_btn"]),
    ]
    place_and_finalize_gift("Gift_retro_console", rc_parts, [-1.72, 0.63, 1.32], 0.42, gifts_grp)

    # 4) Gift_star_lamp: pos [-2.02, 1.50, +1.36], rotY 1.57
    # Shelf top is Y=1.50 -> local Y = 0.00 rests flush on shelf!
    # Star center at local Y = 0.125 -> world Y = 1.625 (right at starLampLightPos [-2.02, 1.62, 1.36]!)
    sl_base = create_cylinder_gltf("SL_Base", 0.0, 0.0, 0.000, 0.028, r_bottom=0.058, r_top=0.050, segments=28, bevel_width=0.006, mat=mats["wood_rich"])

    # Sculpt plump rounded 3D 5-pointed star body in local space centered at local (0, 0.126, 0)
    bm_st = bmesh.new()
    bmesh.ops.create_uvsphere(bm_st, u_segments=60, v_segments=28, radius=1.0)
    bx_s, by_s, bz_s = g2b(0.0, 0.126, 0.0)
    for v in bm_st.verts:
        # In Blender local space before rotY: X_bl = local_X, Z_bl = local_Y (vertical), -Y_bl = local_Z (front normal)
        lx = v.co.x
        ly = v.co.z
        lz = -v.co.y
        r_plane = math.hypot(lx, ly)
        # Rotate star by -pi/2 so top point points straight UP (+Y)!
        theta = math.atan2(ly, lx) - 0.5 * math.pi
        star_mod = 0.74 + 0.28 * math.cos(5.0 * theta)
        R_star = 0.108 * star_mod
        px = lx * R_star
        py = ly * R_star
        pz = lz * 0.044 * (0.65 + 0.35 * star_mod)
        v.co = Vector((bx_s + px, by_s - pz, bz_s + py))
    bmesh.ops.recalc_face_normals(bm_st, faces=bm_st.faces[:])
    m_st = bpy.data.meshes.new("SL_Star_Mesh")
    bm_st.to_mesh(m_st)
    bm_st.free()
    star_body = link_obj("SL_StarBody", m_st, mat=mats["star_glow"])
    shade_smooth_clean(star_body)

    # Cute tiny sleeping/smiling eyes on front (+Z local) of star nightlight
    sl_eye_l = make_ellipsoid_part("SL_EyeL", (-0.022, 0.128, 0.041), (0.007, 0.004, 0.004), mats["plush_eye"])
    sl_eye_r = make_ellipsoid_part("SL_EyeR", (0.022, 0.128, 0.041), (0.007, 0.004, 0.004), mats["plush_eye"])
    sl_blush_l = make_ellipsoid_part("SL_BlushL", (-0.036, 0.118, 0.039), (0.009, 0.006, 0.004), mats["ribbon_rose"])
    sl_blush_r = make_ellipsoid_part("SL_BlushR", (0.036, 0.118, 0.039), (0.009, 0.006, 0.004), mats["ribbon_rose"])

    place_and_finalize_gift("Gift_star_lamp", [sl_base, star_body, sl_eye_l, sl_eye_r, sl_blush_l, sl_blush_r], [-2.02, 1.50, 1.36], 1.57, gifts_grp)


# ---------------------------------------------------------------------------
# Export Clean glTF (.glb) & Render Lit 3/4 Cutaway Verification Preview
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


def render_verification_preview():
    """Add rich warm golden-hour + indoor lamp lighting & 3/4 cutaway camera, then render Cycles preview."""
    RENDER_OUT.parent.mkdir(parents=True, exist_ok=True)
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = 48
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.use_denoising = False  # check denoiser availability safely below
    try:
        scene.cycles.use_denoising = True
    except Exception:
        scene.cycles.use_denoising = False

    scene.render.resolution_x = 1440
    scene.render.resolution_y = 1080
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = 'PNG'
    scene.render.filepath = str(RENDER_OUT)

    # Color management: warm AgX / Filmic look
    try:
        scene.view_settings.view_transform = 'AgX'
    except Exception:
        scene.view_settings.view_transform = 'Filmic'
    scene.view_settings.exposure = 0.25

    # Warm pastel golden-hour studio backdrop & sky glow shining through the picture window!
    world = bpy.data.worlds.new("PreviewWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = hex_rgba("#F7E6D4")
    bg.inputs["Strength"].default_value = 0.78

    # Soft glowing pastel twilight/sunset sky backdrop card outside window (preview only, after GLB export!)
    sky_mat = make_color_mat("Preview_SkyGlow", "#DCE8FA", roughness=1.0, emissive_hex="#FFE8D2", emissive_strength=1.15)
    create_beveled_box("Preview_SkyCard", -0.90, 2.00, 0.30, 2.55, -2.95, -2.90, bevel_width=0.0, mat=sky_mat)

    # 1) Warm afternoon Sun shining diagonally through the picture window into the room
    sun_data = bpy.data.lights.new("Sun_Window", type='SUN')
    sun_data.energy = 3.6
    sun_data.color = hex_rgba("#FFDCA8")[:3]
    sun_data.angle = math.radians(4.5)
    sun_obj = bpy.data.objects.new("Sun_Window", sun_data)
    bpy.context.collection.objects.link(sun_obj)
    # Aim from back-right exterior (+X, +Y, -Z) through the 3x2 window onto bed & oak floor
    sun_dir = (Vector(g2b(-0.9, 0.15, 0.45)) - Vector(g2b(1.15, 2.35, -3.2))).normalized()
    sun_obj.rotation_euler = sun_dir.to_track_quat('-Z', 'Y').to_euler()

    # 2) Soft warm cutaway studio key/fill area light from front-right (+X, +Y, +Z)
    fill_data = bpy.data.lights.new("Area_KeyFill", type='AREA')
    fill_data.energy = 195.0
    fill_data.size = 4.5
    fill_data.color = hex_rgba("#FFF4E6")[:3]
    fill_obj = bpy.data.objects.new("Area_KeyFill", fill_data)
    bpy.context.collection.objects.link(fill_obj)
    fill_pos = Vector(g2b(2.6, 3.5, 4.2))
    fill_target = Vector(g2b(-0.2, 0.75, -0.2))
    fill_obj.location = fill_pos
    fill_obj.rotation_euler = (fill_target - fill_pos).normalized().to_track_quat('-Z', 'Y').to_euler()

    # 3) Warm practical point lights at exact deskLampLightPos & starLampLightPos!
    for lname, lpos, lenergy, lcol in [
        ("Pt_DeskLamp", (-1.88, 0.90, 0.62), 28.0, "#FFC97C"),
        ("Pt_StarLamp", (-2.02, 1.62, 1.36), 18.0, "#FFDA8E"),
        ("Pt_WindowBounce", (0.55, 1.35, -1.55), 24.0, "#FFEBD2"),
    ]:
        pdata = bpy.data.lights.new(lname, type='POINT')
        pdata.energy = lenergy
        pdata.shadow_soft_size = 0.18
        pdata.color = hex_rgba(lcol)[:3]
        pobj = bpy.data.objects.new(lname, pdata)
        pobj.location = g2b(*lpos)
        bpy.context.collection.objects.link(pobj)

    # 4) 3/4 Cutaway Diorama Camera framing the entire bedroom (positioned at X=+1.32 so BOTH the Left Wall/Desk/Bed
    #    AND the Wardrobe's -X paneled double doors & brass knobs are clearly visible!)
    cam_data = bpy.data.cameras.new("VerifyCam")
    cam_data.lens = 31.0
    cam_obj = bpy.data.objects.new("VerifyCam", cam_data)
    bpy.context.collection.objects.link(cam_obj)
    cam_pos = Vector(g2b(1.32, 2.95, 4.65))
    cam_target = Vector(g2b(-0.12, 0.85, -0.18))
    cam_obj.location = cam_pos
    cam_obj.rotation_euler = (cam_target - cam_pos).normalized().to_track_quat('-Z', 'Y').to_euler()
    scene.camera = cam_obj

    bpy.ops.render.render(write_still=True)
    print(f"Rendered 3/4 cutaway preview -> {RENDER_OUT}")

    # 5) Also render a 9:19.5 (390x844 aspect) mobile portrait camera framing the Writing Desk & front floor edge
    scene.render.resolution_x = 585
    scene.render.resolution_y = 1266
    scene.render.filepath = str(PORTRAIT_RENDER_OUT)
    cam_data.lens = 28.0
    p_cam_pos = Vector(g2b(0.85, 2.15, 3.35))
    p_cam_target = Vector(g2b(-1.15, 0.62, 0.85))
    cam_obj.location = p_cam_pos
    cam_obj.rotation_euler = (p_cam_target - p_cam_pos).normalized().to_track_quat('-Z', 'Y').to_euler()
    bpy.ops.render.render(write_still=True)
    print(f"Rendered 9:19.5 mobile portrait preview -> {PORTRAIT_RENDER_OUT}")


def main():
    clear_scene()
    mats = build_materials()
    build_room_shell_and_window(mats)
    build_bed(mats)
    build_desk_area(mats)
    build_wardrobe(mats)
    build_shelf(mats)
    build_rug_and_cushion(mats)
    build_gifts(mats)

    # Export clean GLB BEFORE adding preview camera/lights
    export_clean_glb()

    # Render Cycles verification preview
    render_verification_preview()


if __name__ == "__main__":
    main()
