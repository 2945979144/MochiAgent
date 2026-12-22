import json
import os
import struct
import sys

# Can run inside Blender Python (bpy)
import bpy
from mathutils import Vector

RAW_ROOT = r"d:\MochiAgent\tools\pipeline_3d\raw\vrm_sources"
VRM_DIR = os.path.join(RAW_ROOT, "vrm_candidates")
OUT_DIR = os.path.join(RAW_ROOT, "candidate_renders")
os.makedirs(OUT_DIR, exist_ok=True)

CANDIDATES = [
    "Elmer.vrm",
    "AvatarSample_B.vrm",
    "AvatarSample_C.vrm",
    "Vivi.vrm",
    "Vita.vrm",
    "Sendagaya_Shino.vrm",
    "Seed-san.vrm",
]


def detect_facing_sign(vrm_path: str) -> float:
    """VRM 0.x faces -Y in Blender after glTF import (glTF -Z), VRM 1.0 faces +Y in Blender?
    Wait: Blender glTF importer maps glTF +Z -> Blender -Y, glTF +Y -> Blender +Z!
    So:
      - VRM 1.0 faces glTF +Z -> faces Blender -Y (front camera at -Y looking +Y)!
      - VRM 0.x faces glTF -Z -> faces Blender +Y (front camera at +Y looking -Y)!
    """
    with open(vrm_path, "rb") as f:
        data = f.read()
    chunk_len, _ = struct.unpack_from("<II", data, 12)
    doc = json.loads(data[20 : 20 + chunk_len].decode("utf-8"))
    exts = doc.get("extensions", {})
    if "VRMC_vrm" in exts:
        return -1.0  # Front is -Y in Blender
    return +1.0  # VRM 0.x front is +Y in Blender


def setup_flat_anime_materials():
    """Ensure baseColor textures render bright, crisp, and unwashed in Blender EEVEE/Workbench."""
    for mat in bpy.data.materials:
        if not mat.use_nodes:
            continue
        nodes = mat.node_tree.nodes
        links = mat.node_tree.links
        tex_node = None
        for n in nodes:
            if n.type == "TEX_IMAGE" and n.image is not None:
                # Prefer base color texture over normal/orm
                if "nml" not in n.image.name.lower() and "normal" not in n.image.name.lower():
                    tex_node = n
                    break
        bsdf = None
        for n in nodes:
            if n.type == "BSDF_PRINCIPLED":
                bsdf = n
                break
        if bsdf:
            bsdf.inputs["Roughness"].default_value = 0.85
            if "Specular IOR Level" in bsdf.inputs:
                bsdf.inputs["Specular IOR Level"].default_value = 0.15


def render_candidate(fname: str):
    vrm_path = os.path.join(VRM_DIR, fname)
    if not os.path.exists(vrm_path):
        return

    bpy.ops.wm.read_factory_settings(use_empty=True)
    # Import VRM via glTF importer (copy/symlink not needed if filepath passed, wait: gltf importer checks extension sometimes, let's check!)
    try:
        bpy.ops.import_scene.gltf(filepath=vrm_path)
    except Exception:
        tmp_glb = os.path.join(OUT_DIR, "_tmp_import.glb")
        with open(vrm_path, "rb") as src, open(tmp_glb, "wb") as dst:
            dst.write(src.read())
        bpy.ops.import_scene.gltf(filepath=tmp_glb)

    setup_flat_anime_materials()

    # Compute world bounding box of all meshes
    min_v = Vector((1e9, 1e9, 1e9))
    max_v = Vector((-1e9, -1e9, -1e9))
    for obj in bpy.data.objects:
        if obj.type == "MESH":
            for corner in obj.bound_box:
                wc = obj.matrix_world @ Vector(corner)
                min_v.x = min(min_v.x, wc.x)
                min_v.y = min(min_v.y, wc.y)
                min_v.z = min(min_v.z, wc.z)
                max_v.x = max(max_v.x, wc.x)
                max_v.y = max(max_v.y, wc.y)
                max_v.z = max(max_v.z, wc.z)

    height = max_v.z - min_v.z
    cx = 0.5 * (min_v.x + max_v.x)
    cy = 0.5 * (min_v.y + max_v.y)
    front_sign = detect_facing_sign(vrm_path)

    # World background & soft anime studio lighting
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE_NEXT" if "BLENDER_EEVEE_NEXT" in [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items] else "CYCLES"
    if scene.render.engine == "CYCLES":
        scene.cycles.device = "CPU"
        scene.cycles.samples = 24
    world = bpy.data.worlds.new("StudioWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.94, 0.91, 0.93, 1.0)
        bg.inputs[1].default_value = 0.95

    # Key light from front
    key_data = bpy.data.lights.new("Key", type="SUN")
    key_data.energy = 2.2
    key_data.color = (1.0, 0.97, 0.94)
    key_obj = bpy.data.objects.new("Key", key_data)
    scene.collection.objects.link(key_obj)
    key_obj.location = (cx + 0.8, cy + front_sign * 2.5, max_v.z + 1.0)
    direction = Vector((cx, cy, min_v.z + height * 0.65)) - key_obj.location
    key_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()

    cam_data = bpy.data.cameras.new("Cam")
    cam_data.lens = 65
    cam_obj = bpy.data.objects.new("Cam", cam_data)
    scene.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    scene.render.image_settings.file_format = "PNG"
    scene.render.film_transparent = False

    base = os.path.splitext(fname)[0]

    # 1) Full-body render
    scene.render.resolution_x = 420
    scene.render.resolution_y = 680
    target_full = Vector((cx, cy, min_v.z + height * 0.51))
    cam_obj.location = Vector((cx, cy + front_sign * (height * 1.95), min_v.z + height * 0.53))
    cam_obj.rotation_euler = (target_full - cam_obj.location).to_track_quat("-Z", "Y").to_euler()
    scene.render.filepath = os.path.join(OUT_DIR, f"{base}_full.png")
    bpy.ops.render.render(write_still=True)

    # 2) Face/upper-body close-up render
    scene.render.resolution_x = 420
    scene.render.resolution_y = 420
    target_face = Vector((cx, cy, max_v.z - height * 0.13))
    cam_obj.location = Vector((cx, cy + front_sign * (height * 0.58), max_v.z - height * 0.12))
    cam_obj.rotation_euler = (target_face - cam_obj.location).to_track_quat("-Z", "Y").to_euler()
    scene.render.filepath = os.path.join(OUT_DIR, f"{base}_face.png")
    bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    for c in CANDIDATES:
        print(f"Rendering candidate {c}...")
        render_candidate(c)
    print("DONE CANDIDATE RENDERS")
