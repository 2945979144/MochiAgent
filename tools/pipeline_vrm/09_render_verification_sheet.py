import json
import math
import os
import struct
import sys
import bpy
from mathutils import Euler, Quaternion, Vector

MODELS_DIR = r"d:\MochiAgent\web\public\models"
VRMA_DIR = os.path.join(MODELS_DIR, "vrma")
RENDERS_DIR = r"d:\MochiAgent\tools\pipeline_vrm\renders"
PANEL_DIR = r"d:\MochiAgent\tools\pipeline_3d\raw\vrm_sources\verify_panels"
os.makedirs(RENDERS_DIR, exist_ok=True)
os.makedirs(PANEL_DIR, exist_ok=True)


def load_glb_json_bin(path: str):
    with open(path, "rb") as f:
        data = f.read()
    offset = 12
    jdoc, blob = None, b""
    while offset < len(data):
        clen, ctype = struct.unpack_from("<II", data, offset)
        offset += 8
        chunk = data[offset : offset + clen]
        offset += clen
        if ctype == 0x4E4F534A:
            jdoc = json.loads(chunk.decode("utf-8"))
        elif ctype == 0x004E4942:
            blob = chunk
    return jdoc, blob


def read_f32_acc(doc, blob, acc_idx):
    acc = doc["accessors"][acc_idx]
    bv = doc["bufferViews"][acc["bufferView"]]
    ncomp = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}[acc["type"]]
    count = acc["count"]
    start = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
    import numpy as np

    arr = np.frombuffer(blob, dtype=np.float32, count=count * ncomp, offset=start)
    return arr.reshape((count, ncomp)) if ncomp > 1 else arr


def extract_vrma_pose_at(vrma_name: str, frac: float = 0.35):
    """Read normalized bone rotations & hips translation from our calibrated .vrma at time fraction `frac`."""
    doc, blob = load_glb_json_bin(os.path.join(VRMA_DIR, vrma_name))
    hb = doc["extensions"]["VRMC_vrm_animation"]["humanoid"]["humanBones"]
    idx_to_bone = {v["node"]: k for k, v in hb.items()}
    anim = doc["animations"][0]
    samplers = anim["samplers"]

    rots = {}
    hips_t = None
    for ch in anim["channels"]:
        ni = ch["target"]["node"]
        path = ch["target"]["path"]
        if ni not in idx_to_bone:
            continue
        bname = idx_to_bone[ni]
        vals = read_f32_acc(doc, blob, samplers[ch["sampler"]]["output"])
        fi = min(len(vals) - 1, max(0, int(len(vals) * frac)))
        if path == "rotation":
            rots[bname] = [float(x) for x in vals[fi]]  # [x, y, z, w] in glTF VRM 1.0 space
        elif path == "translation" and bname == "hips":
            hips_t = [float(x) for x in vals[fi]]
    return rots, hips_t


def import_vrm_into_clean_scene(vrm_fname: str, wear_headset: bool = False):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    vrm_path = os.path.join(MODELS_DIR, vrm_fname)
    tmp_glb = os.path.join(PANEL_DIR, f"_tmp_{vrm_fname}.glb")
    with open(vrm_path, "rb") as src, open(tmp_glb, "wb") as dst:
        dst.write(src.read())
    bpy.ops.import_scene.gltf(filepath=tmp_glb)

    vrm_doc, _ = load_glb_json_bin(vrm_path)
    hb = vrm_doc["extensions"]["VRMC_vrm"]["humanoid"]["humanBones"]
    bone_node_names = {bname: vrm_doc["nodes"][info["node"]]["name"] for bname, info in hb.items()}

    # Toggle Headset_Prop & Mochi_PlushEars mutually exclusively (matching MochiAvatar3D.tsx!)
    for obj in bpy.data.objects:
        if obj.name.startswith("Headset_Prop"):
            obj.hide_render = not wear_headset
            obj.hide_viewport = not wear_headset
        if obj.name.startswith("Mochi_PlushEars"):
            obj.hide_render = wear_headset
            obj.hide_viewport = wear_headset

    # Keep exact glTF alpha modes (OPAQUE / MASK / DITHERED) untouched so EEVEE Next never depth-mis-sorts merged Face primitives!
    scene = bpy.context.scene

    arm_obj = None
    for obj in bpy.data.objects:
        if obj.type == "ARMATURE":
            arm_obj = obj
            break
    return arm_obj, bone_node_names, vrm_doc


def apply_vrma_pose_to_blender_armature(arm_obj, bone_node_names: dict, vrma_name: str, frac: float = 0.35):
    """Apply glTF VRM 1.0 normalized bone rotations onto Blender's glTF-imported Armature pose bones!
    Note: Blender's glTF importer creates bones along +Y_bone with custom rest orientations; to apply a glTF-space rotation R_g
    (around the bone's glTF pivot!) cleanly in Blender world space:
      glTF (+X, +Y, +Z) -> Blender (+X, -Z, +Y):  C = [[1, 0, 0], [0, 0, -1], [0, 1, 0]]
      So R_blender_world = C * R_gltf * C^T !
      In Blender PoseBone: pb.matrix = M_parent_posed * M_parent_rest^{-1} * M_bone_rest_trans * R_local_bone
      Even simpler: in parent->child order, a glTF local rotation q_g=[qx, qy, qz, qw] converts to Blender world-axes delta quaternion:
        q_b_axes = Quaternion((qw, qx, -qz, qy))!
      And for a bone whose rest rotation in Blender armature space is Q_rest = pb.bone.matrix_local.to_quaternion():
        pb.rotation_quaternion = Q_rest.inverted() @ q_b_axes @ Q_rest !!
    Let's verify that! In rest pose all VRM 1.0 glTF bones have identity rotation, so their frame in Blender world space is pure identity,
    and pb.bone.matrix_local has rotation Q_rest relative to Blender world. Conjugating q_b_axes by Q_rest.inverted() expresses the exact
    world/parent-aligned rotation in the bone's local Blender axis frame!
    """
    if arm_obj is None:
        return
    rots, hips_t = extract_vrma_pose_at(vrma_name, frac)
    bpy.context.view_layer.objects.active = arm_obj

    for bname, qg in rots.items():
        b_node_name = bone_node_names.get(bname)
        if not b_node_name or b_node_name not in arm_obj.pose.bones:
            continue
        pb = arm_obj.pose.bones[b_node_name]
        pb.rotation_mode = "QUATERNION"
        qx, qy, qz, qw = qg
        q_b_axes = Quaternion((qw, qx, -qz, qy))
        q_rest = pb.bone.matrix_local.to_quaternion()
        pb.rotation_quaternion = q_rest.inverted() @ q_b_axes @ q_rest

    if hips_t is not None:
        hips_bname = bone_node_names.get("hips")
        if hips_bname and hips_bname in arm_obj.pose.bones:
            pb_h = arm_obj.pose.bones[hips_bname]
            # Rest hips glTF pos -> Blender pos (gx, -gz, gy)
            rest_b = pb_h.bone.head_local
            target_b = Vector((hips_t[0], -hips_t[2], hips_t[1]))
            delta_w = target_b - rest_b
            q_rest = pb_h.bone.matrix_local.to_quaternion()
            pb_h.location = q_rest.inverted() @ delta_w

    bpy.context.view_layer.update()


def set_vrm_expression_on_face(vrm_doc: dict, expr_name: str, weight: float = 1.0):
    exprs = vrm_doc["extensions"]["VRMC_vrm"]["expressions"]
    spec = (exprs.get("preset") or {}).get(expr_name) or (exprs.get("custom") or {}).get(expr_name)
    if not spec:
        return
    for obj in bpy.data.objects:
        if obj.type == "MESH" and obj.data.shape_keys and len(obj.data.shape_keys.key_blocks) > 10:
            kb = obj.data.shape_keys.key_blocks
            for b in kb[1:]:
                b.value = 0.0
            for bind in spec.get("morphTargetBinds", []):
                idx = bind["index"] + 1  # key_blocks[0] is Basis!
                if idx < len(kb):
                    kb[idx].value = min(1.0, weight * float(bind.get("weight", 1.0)))


def add_studio_env_and_cam(bg_rgb=(0.955, 0.935, 0.950), cam_loc=(0, -2.2, 0.65), cam_target=(0, 0, 0.62), lens=68, res=(640, 540)):
    scene = bpy.context.scene
    engines = [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items]
    scene.render.engine = "BLENDER_EEVEE_NEXT" if "BLENDER_EEVEE_NEXT" in engines else "CYCLES"
    if scene.render.engine == "CYCLES":
        scene.cycles.device = "CPU"
        scene.cycles.samples = 32

    world = bpy.data.worlds.new("VerifyWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (*bg_rgb, 1.0)
        bg.inputs[1].default_value = 1.0

    # Soft studio floor disc for grounded visual reference
    bpy.ops.mesh.primitive_circle_add(vertices=48, radius=0.55, fill_type="NGON", location=(0, 0, -0.001))
    disc = bpy.context.active_object
    m_disc = bpy.data.materials.new("FloorDisc")
    m_disc.use_nodes = True
    bsdf = m_disc.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (bg_rgb[0] * 0.88, bg_rgb[1] * 0.86, bg_rgb[2] * 0.90, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.95
    disc.data.materials.append(m_disc)

    key = bpy.data.lights.new("KeySun", type="SUN")
    key.energy = 2.0
    key.color = (1.0, 0.97, 0.94)
    kobj = bpy.data.objects.new("KeySun", key)
    scene.collection.objects.link(kobj)
    kobj.location = (1.2, -2.5, 2.4)
    kobj.rotation_euler = (Vector(cam_target) - kobj.location).to_track_quat("-Z", "Y").to_euler()

    cam = bpy.data.cameras.new("VerifyCam")
    cam.lens = lens
    cobj = bpy.data.objects.new("VerifyCam", cam)
    scene.collection.objects.link(cobj)
    scene.camera = cobj
    cobj.location = Vector(cam_loc)
    cobj.rotation_euler = (Vector(cam_target) - cobj.location).to_track_quat("-Z", "Y").to_euler()

    scene.render.resolution_x = res[0]
    scene.render.resolution_y = res[1]
    scene.render.image_settings.file_format = "PNG"
    return scene


def add_simple_prop_box(loc, size, rgb):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc)
    box = bpy.context.active_object
    box.scale = (size[0] * 0.5, size[1] * 0.5, size[2] * 0.5)
    bpy.ops.object.transform_apply(scale=True)
    bmod = box.modifiers.new("Bev", type="BEVEL")
    bmod.width = 0.018
    bmod.segments = 3
    bpy.ops.object.modifier_apply(modifier=bmod.name)
    mat = bpy.data.materials.new("PropMat")
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (*rgb, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.85
    box.data.materials.append(mat)
    return box


def render_all_panels():
    # ROW 1 (4 panels x 480x560):
    #   P1: mochi_classic.vrm (Full-body Idle_Maid + relaxed smile)
    #   P2: mochi_berry.vrm (Full-body Wave_Happy + happy fang smile + bouncy lop-bunny ears!)
    #   P3: mochi_lavender.vrm (Full-body Thinking + relaxed starry pajamas!)
    #   P4: Sit_PC_Game wearing Headset_Prop (mochi_berry.vrm seated at gaming desk with glowing cat-ear headset!)

    # P1: Classic (idle_relax.vrma — showing spotless caramel collar bow & graceful curled fingers!)
    arm, bmap, doc = import_vrm_into_clean_scene("mochi_classic.vrm", wear_headset=False)
    apply_vrma_pose_to_blender_armature(arm, bmap, "idle_relax.vrma", 0.08)
    set_vrm_expression_on_face(doc, "relaxed", 0.75)
    sc = add_studio_env_and_cam(bg_rgb=(0.97, 0.94, 0.90), cam_loc=(0.14, -2.35, 0.66), cam_target=(0, 0, 0.61), lens=66, res=(480, 560))
    sc.render.filepath = os.path.join(PANEL_DIR, "p1_classic.png")
    bpy.ops.render.render(write_still=True)

    # P2: Berry in react_angry.vrma (hands on hips — verifying ZERO forearm-cuff skin poke-through & spotless strawberry bow!)
    arm, bmap, doc = import_vrm_into_clean_scene("mochi_berry.vrm", wear_headset=False)
    apply_vrma_pose_to_blender_armature(arm, bmap, "react_angry.vrma", 0.48)
    set_vrm_expression_on_face(doc, "angry", 1.0)
    sc = add_studio_env_and_cam(bg_rgb=(0.98, 0.92, 0.94), cam_loc=(-0.12, -2.35, 0.66), cam_target=(0, 0, 0.61), lens=66, res=(480, 560))
    sc.render.filepath = os.path.join(PANEL_DIR, "p2_berry.png")
    bpy.ops.render.render(write_still=True)

    # P3: Lavender (idle_look_around.vrma — showing graceful relaxed curled fingers & starry lavender cardigan!)
    arm, bmap, doc = import_vrm_into_clean_scene("mochi_lavender.vrm", wear_headset=False)
    apply_vrma_pose_to_blender_armature(arm, bmap, "idle_look_around.vrma", 0.16)
    set_vrm_expression_on_face(doc, "relaxed", 0.6)
    sc = add_studio_env_and_cam(bg_rgb=(0.93, 0.91, 0.98), cam_loc=(0.16, -2.35, 0.66), cam_target=(0, 0, 0.61), lens=66, res=(480, 560))
    sc.render.filepath = os.path.join(PANEL_DIR, "p3_lavender.png")
    bpy.ops.render.render(write_still=True)

    # P4: Sit_PC_Game on mochi_berry.vrm with Headset_Prop ON + Mochi_PlushEars OFF + extended WASD/mouse reach!
    arm, bmap, doc = import_vrm_into_clean_scene("mochi_berry.vrm", wear_headset=True)
    apply_vrma_pose_to_blender_armature(arm, bmap, "sit_pc_game.vrma", 0.35)
    set_vrm_expression_on_face(doc, "happy", 0.55)
    for obj in bpy.data.objects:
        if obj.parent is None and obj.type in ("ARMATURE", "MESH"):
            obj.location.z += 0.36
    # Simple cozy gaming chair seat (Z=0.36) + exact 0.65m PC_Desk_Table surface & 0.675m WASD keyboard/mouse props!
    add_simple_prop_box((0.0, 0.04, 0.33), (0.42, 0.40, 0.06), (0.94, 0.78, 0.84))
    add_simple_prop_box((0.0, 0.22, 0.62), (0.14, 0.08, 0.54), (0.94, 0.78, 0.84))
    add_simple_prop_box((0.0, -0.36, 0.635), (0.72, 0.36, 0.03), (0.93, 0.88, 0.83))
    add_simple_prop_box((+0.13, -0.34, 0.662), (0.24, 0.11, 0.022), (0.99, 0.84, 0.90))
    add_simple_prop_box((-0.16, -0.34, 0.662), (0.07, 0.10, 0.024), (0.99, 0.84, 0.90))
    sc = add_studio_env_and_cam(bg_rgb=(0.90, 0.91, 0.97), cam_loc=(-1.35, -1.65, 0.94), cam_target=(0.0, -0.14, 0.58), lens=64, res=(480, 560))
    sc.render.filepath = os.path.join(PANEL_DIR, "p4_sit_pc_headset.png")
    bpy.ops.render.render(write_still=True)

    # ROW 2 (4 panels x 480x440):
    #   P5: Macro 3D Eyes / Hair / Neutral+Viseme 'aa' Close-Up (3D concave eyes, amber-honey iris, 3D oral cavity!)
    #   P6: Macro Expression 'happy' + 'Headset_Prop' Close-Up (3D curved smile eyes + cute fang + cat-ear LED headset!)
    #   P7: Macro Expression 'angry' Tsundere Pout on Berry Lop-Bunny Ears!
    #   P8: Sleep_Bed Supine Pose on Lavender Pajamas (head on pillow at -Z, closed blink eyelids, hands resting on tummy!)

    # P5: Macro Collar Bow + 3D Amber Eyes + 'aa' Oral Cavity Close-up (verifying clean Peter-Pan collar & bow!)
    arm, bmap, doc = import_vrm_into_clean_scene("mochi_classic.vrm", wear_headset=False)
    set_vrm_expression_on_face(doc, "aa", 0.75)
    sc = add_studio_env_and_cam(bg_rgb=(0.97, 0.94, 0.91), cam_loc=(0.08, -0.92, 0.99), cam_target=(0.0, 0.0, 0.985), lens=72, res=(480, 440))
    sc.render.filepath = os.path.join(PANEL_DIR, "p5_macro_eyes_aa.png")
    bpy.ops.render.render(write_still=True)

    # P6: Macro Berry Happy + Headset_Prop ON + Mochi_PlushEars OFF (verifying zero bunny-ear clipping & +7mm top clearance!)
    arm, bmap, doc = import_vrm_into_clean_scene("mochi_berry.vrm", wear_headset=True)
    set_vrm_expression_on_face(doc, "happy", 1.0)
    sc = add_studio_env_and_cam(bg_rgb=(0.98, 0.92, 0.95), cam_loc=(-0.16, -0.92, 1.08), cam_target=(0.0, 0.0, 1.065), lens=70, res=(480, 440))
    sc.render.filepath = os.path.join(PANEL_DIR, "p6_macro_happy_headset.png")
    bpy.ops.render.render(write_still=True)

    # P7: Macro Angry Pout + Berry Floppy Lop-Bunny Ears Close-up
    arm, bmap, doc = import_vrm_into_clean_scene("mochi_berry.vrm", wear_headset=False)
    set_vrm_expression_on_face(doc, "angry", 1.0)
    sc = add_studio_env_and_cam(bg_rgb=(0.97, 0.91, 0.93), cam_loc=(0.14, -0.88, 1.09), cam_target=(0.0, 0.0, 1.07), lens=72, res=(480, 440))
    sc.render.filepath = os.path.join(PANEL_DIR, "p7_macro_angry_bunny.png")
    bpy.ops.render.render(write_still=True)

    # P8: Sleep_Bed Supine on 0.39m Mattress + Pillow (glTF -Z = Blender +Y!)
    arm, bmap, doc = import_vrm_into_clean_scene("mochi_lavender.vrm", wear_headset=False)
    apply_vrma_pose_to_blender_armature(arm, bmap, "sleep_bed.vrma", 0.4)
    set_vrm_expression_on_face(doc, "blink", 1.0)
    for obj in bpy.data.objects:
        if obj.parent is None and obj.type in ("ARMATURE", "MESH"):
            obj.location.z += 0.39
    # Prop mattress (top at Z=0.39) + soft cream pillow at glTF -Z (Blender +Y = +0.48)
    add_simple_prop_box((0.0, 0.05, 0.195), (0.86, 1.48, 0.39), (0.94, 0.91, 0.97))
    add_simple_prop_box((0.0, 0.52, 0.42), (0.56, 0.34, 0.08), (0.99, 0.96, 0.91))
    sc = add_studio_env_and_cam(bg_rgb=(0.88, 0.87, 0.95), cam_loc=(1.28, -0.62, 1.18), cam_target=(0.0, 0.10, 0.46), lens=58, res=(480, 440))
    sc.render.filepath = os.path.join(PANEL_DIR, "p8_sleep_bed.png")
    bpy.ops.render.render(write_still=True)
    print("ALL 8 VERIFICATION PANELS RENDERED!")


if __name__ == "__main__":
    render_all_panels()
