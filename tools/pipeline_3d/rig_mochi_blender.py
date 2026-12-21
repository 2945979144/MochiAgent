"""Headless Blender 4.2 LTS Chibi Skeletal Rigging, 100% Smooth Skinning, 8 Life Animations,
GLB Export, and 4-Pose Contact Sheet Verification Renderer for MochiAgent.

Run via:
  D:\\Tools\\blender-4.2.8-windows-x64\\blender.exe --background --python d:\\MochiAgent\\tools\\pipeline_3d\\rig_mochi_blender.py
"""
import heapq
import json
import math
import struct
import subprocess
import sys
from collections import defaultdict
from pathlib import Path

import bpy
from mathutils import Euler, Matrix, Quaternion, Vector

BASE_DIR = Path(r"d:\MochiAgent\tools\pipeline_3d")
if str(BASE_DIR) not in sys.path:
    sys.path.insert(0, str(BASE_DIR))

from build_v3_authentic_mochi import (
    add_v3_morph_targets_and_soft_normals,
    build_v3_sleek_headset_prop,
    prepare_and_bake_v3_authentic_mochi,
)
RAW_DIR = BASE_DIR / "raw"
MODELS_OUT_DIR = Path(r"d:\MochiAgent\web\public\models")
RENDERS_DIR = BASE_DIR / "renders"

MODELS_OUT_DIR.mkdir(parents=True, exist_ok=True)
RENDERS_DIR.mkdir(parents=True, exist_ok=True)

VARIANTS = [
    ("classic", MODELS_OUT_DIR / "mochi_classic.glb"),
    ("berry", MODELS_OUT_DIR / "mochi_berry.glb"),
    ("lavender", MODELS_OUT_DIR / "mochi_lavender.glb"),
]

TARGET_HEIGHT = 0.96
FPS = 24

BONE_NAMES = [
    "Root",
    "Hips",
    "Spine",
    "Chest",
    "Head",
    "Ear_L",
    "Ear_R",
    "UpperArm_L",
    "ForeArm_L",
    "Hand_L",
    "UpperArm_R",
    "ForeArm_R",
    "Hand_R",
    "Thigh_L",
    "Shin_L",
    "Foot_L",
    "Thigh_R",
    "Shin_R",
    "Foot_R",
]

DEFORM_BONES = [b for b in BONE_NAMES if b != "Root"]


def clear_scene():
    if bpy.context.active_object and bpy.context.active_object.mode != "OBJECT":
        bpy.ops.object.mode_set(mode="OBJECT")
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    for block_col in (
        bpy.data.meshes,
        bpy.data.armatures,
        bpy.data.actions,
        bpy.data.materials,
        bpy.data.lights,
        bpy.data.cameras,
        bpy.data.images,
    ):
        for item in list(block_col):
            block_col.remove(item)


def import_and_normalize_mesh(raw_glb: Path, variant: str):
    """Import raw GLB, join split meshes, verify -Y front orientation, scale to 0.96m, ground Z=0."""
    bpy.ops.import_scene.gltf(filepath=str(raw_glb))
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    if not meshes:
        raise RuntimeError(f"No mesh objects imported from {raw_glb}")

    bpy.ops.object.select_all(action="DESELECT")
    for m in meshes:
        m.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1:
        bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    obj.name = f"Mochi_{variant}"

    # Remove any imported armature/parenting if present
    obj.parent = None
    for mod in list(obj.modifiers):
        if mod.type == "ARMATURE":
            obj.modifiers.remove(mod)
    obj.vertex_groups.clear()

    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    # Check front orientation: boot toes must protrude toward -Y in Blender (exports to +Z in glTF)
    verts = [v.co.copy() for v in obj.data.vertices]
    zs = [v.z for v in verts]
    ys = [v.y for v in verts]
    zmin, zmax = min(zs), max(zs)
    h_raw = max(zmax - zmin, 1e-5)
    y_mid_all = 0.5 * (min(ys) + max(ys))
    foot_ys = [v.y for v in verts if v.z < zmin + 0.08 * h_raw]
    if foot_ys and (sum(foot_ys) / len(foot_ys)) > y_mid_all:
        print(f"[{variant}] Rotating mesh 180 deg around Z so front faces -Y", flush=True)
        obj.rotation_euler[2] = math.pi
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=False)

    # Uniform scale to standingHeight = 0.96m
    verts = [v.co.copy() for v in obj.data.vertices]
    xs = [v.x for v in verts]
    ys = [v.y for v in verts]
    zs = [v.z for v in verts]
    zmin, zmax = min(zs), max(zs)
    scale_factor = TARGET_HEIGHT / max(zmax - zmin, 1e-6)
    obj.scale = (scale_factor, scale_factor, scale_factor)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)

    # Center X and ankle/torso Y at 0.0, lowest boot sole vertex at Z = 0.000
    verts = [v.co.copy() for v in obj.data.vertices]
    xs = [v.x for v in verts]
    ys = [v.y for v in verts]
    zs = [v.z for v in verts]
    zmin = min(zs)
    x_center = 0.5 * (min(xs) + max(xs))
    # Use upper ankle / shin center for Y centering so standing posture balances cleanly over (0, 0)
    shin_ys = [v.y for v in verts if (zmin + 0.08) <= v.z <= (zmin + 0.24)]
    y_center = (sum(shin_ys) / len(shin_ys)) if shin_ys else (0.5 * (min(ys) + max(ys)))

    obj.location = (-x_center, -y_center, -zmin)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    # Enforce soft warm matte material (Roughness=0.88, Metallic=0.0, Specular IOR Level=0.15)
    for mat in obj.data.materials:
        if not mat or not mat.use_nodes:
            continue
        for node in mat.node_tree.nodes:
            if node.type == "BSDF_PRINCIPLED":
                node.inputs["Roughness"].default_value = 0.88
                node.inputs["Metallic"].default_value = 0.0
                if "Specular IOR Level" in node.inputs:
                    node.inputs["Specular IOR Level"].default_value = 0.15
                elif "Specular" in node.inputs:
                    node.inputs["Specular"].default_value = 0.15

    # Weld UV-seam split vertices (preserving 100% of per-loop UV coordinates!) and clear locked
    # split-normals so vertex normals are 100% continuous & velvety-smooth across all UV seams!
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.remove_doubles(threshold=1e-4)
    bpy.ops.object.mode_set(mode="OBJECT")

    if obj.data.has_custom_normals:
        bpy.ops.mesh.customdata_custom_splitnormals_clear()
    if "sharp_edge" in obj.data.attributes:
        obj.data.attributes.remove(obj.data.attributes["sharp_edge"])
    for poly in obj.data.polygons:
        poly.use_smooth = True
    bpy.ops.object.shade_smooth()

    verts = [v.co for v in obj.data.vertices]
    print(
        f"[{variant}] Normalized mesh: verts={len(verts)}, faces={len(obj.data.polygons)}, "
        f"Z=[{min(v.z for v in verts):.4f}, {max(v.z for v in verts):.4f}], "
        f"X=[{min(v.x for v in verts):.4f}, {max(v.x for v in verts):.4f}], "
        f"Y=[{min(v.y for v in verts):.4f}, {max(v.y for v in verts):.4f}]",
        flush=True,
    )
    return obj


def detect_chibi_landmarks(mesh_obj) -> dict:
    """Dynamically measure neck, shoulders, ~40 deg A-pose arm centers, hips, legs, and ears."""
    verts = [v.co.copy() for v in mesh_obj.data.vertices]

    # 1. Neck Z: narrowest X-span slice in Z in [0.46, 0.60]
    best_span = 999.0
    neck_z = 0.535
    for i in range(28):
        z0 = 0.46 + i * 0.005
        slice_x = [v.x for v in verts if z0 <= v.z < z0 + 0.012]
        if len(slice_x) >= 12:
            span = max(slice_x) - min(slice_x)
            if span < best_span:
                best_span = span
                neck_z = z0 + 0.006

    # Torso centerline Y
    torso_vs = [v for v in verts if 0.30 <= v.z <= neck_z and abs(v.x) <= 0.08]
    y_torso = (sum(v.y for v in torso_vs) / len(torso_vs)) if torso_vs else 0.0

    # 2. Crotch / Hips Z: highest Z below 0.36 where center band |X| < 0.014 has no vertices
    crotch_z = 0.275
    for i in range(36):
        z0 = 0.12 + i * 0.006
        center_vs = [v for v in verts if z0 <= v.z < z0 + 0.008 and abs(v.x) < 0.014]
        if len(center_vs) > 3:
            crotch_z = z0
            break
    hips_z = min(max(crotch_z + 0.025, 0.275), 0.335)

    # 3. Leg columns (+X = Left, -X = Right)
    def fit_leg(sign: float):
        shin_vs = [v for v in verts if 0.07 <= v.z <= 0.22 and (v.x * sign) > 0.012]
        lx = (sum(v.x for v in shin_vs) / len(shin_vs)) if shin_vs else (sign * 0.052)
        ly = (sum(v.y for v in shin_vs) / len(shin_vs)) if shin_vs else 0.0
        foot_vs = [v for v in verts if v.z <= 0.055 and (v.x * sign) > 0.010]
        if foot_vs:
            toe_y = min(v.y for v in foot_vs) + 0.012  # forward is -Y
            ankle_y = sum(v.y for v in foot_vs) / len(foot_vs) + 0.012
        else:
            toe_y = ly - 0.045
            ankle_y = ly
        return {
            "hip": Vector((lx * 0.92, ly, hips_z)),
            "knee": Vector((lx, ly - 0.004, 0.54 * hips_z)),
            "ankle": Vector((lx, ankle_y, 0.052)),
            "toe": Vector((lx, min(toe_y, ankle_y - 0.038), 0.018)),
        }

    leg_L = fit_leg(+1.0)
    leg_R = fit_leg(-1.0)

    # 4. A-pose Arms (+X = Left, -X = Right) — place shoulder pivot cleanly at sleeve-to-torso seam (~0.105m)
    shoulder_z = neck_z - 0.042
    shoulder_x = max(min(best_span * 0.48, 0.112), 0.095)

    def fit_arm(sign: float):
        # Candidate arm vertices below neck_z + 0.01 and above 0.24, outside torso core
        arm_vs = [
            v for v in verts
            if 0.24 <= v.z <= (neck_z + 0.01) and (v.x * sign) > (shoulder_x + 0.015)
        ]
        sh = Vector((sign * shoulder_x, y_torso, shoulder_z))
        if not arm_vs:
            tip = Vector((sign * 0.28, y_torso - 0.01, 0.33))
            elb = sh.lerp(tip, 0.44)
            wri = sh.lerp(tip, 0.78)
            return {"shoulder": sh, "elbow": elb, "wrist": wri, "tip": tip}

        max_ax = max(v.x * sign for v in arm_vs)
        span_ax = max(max_ax - shoulder_x, 0.08)

        def band_centroid(t0: float, t1: float, fallback_t: float):
            x0 = shoulder_x + t0 * span_ax
            x1 = shoulder_x + t1 * span_ax
            bvs = [v for v in arm_vs if x0 <= (v.x * sign) <= x1]
            if len(bvs) >= 4:
                return Vector((
                    sum(v.x for v in bvs) / len(bvs),
                    sum(v.y for v in bvs) / len(bvs),
                    sum(v.z for v in bvs) / len(bvs),
                ))
            return Vector((sign * (shoulder_x + fallback_t * span_ax), y_torso, shoulder_z - fallback_t * 0.17))

        tip = band_centroid(0.90, 1.01, 0.96)
        wri = band_centroid(0.68, 0.80, 0.74)
        elb = band_centroid(0.36, 0.50, 0.43)
        return {"shoulder": sh, "elbow": elb, "wrist": wri, "tip": tip}

    arm_L = fit_arm(+1.0)
    arm_R = fit_arm(-1.0)

    # 5. Bear / Bunny Ears (+X = Ear_L, -X = Ear_R)
    def fit_ear(sign: float):
        ear_vs = [v for v in verts if v.z >= 0.86 and (v.x * sign) >= 0.07]
        base = Vector((sign * 0.115, y_torso, 0.845))
        if ear_vs:
            top_v = max(ear_vs, key=lambda p: p.z + 0.25 * (p.x * sign))
            tip = Vector((top_v.x, top_v.y, max(top_v.z - 0.008, 0.92)))
        else:
            tip = Vector((sign * 0.155, y_torso, 0.945))
        return {"base": base, "tip": tip}

    ear_L = fit_ear(+1.0)
    ear_R = fit_ear(-1.0)

    spine_mid_z = hips_z + 0.46 * (neck_z - hips_z)
    return {
        "hips_z": hips_z,
        "spine_mid_z": spine_mid_z,
        "neck_z": neck_z,
        "y_torso": y_torso,
        "shoulder_x": shoulder_x,
        "leg_L": leg_L,
        "leg_R": leg_R,
        "arm_L": arm_L,
        "arm_R": arm_R,
        "ear_L": ear_L,
        "ear_R": ear_R,
    }


def build_chibi_armature(variant: str, lm: dict):
    arm_data = bpy.data.armatures.new(f"MochiRigData_{variant}")
    arm_obj = bpy.data.objects.new(f"MochiArmature_{variant}", arm_data)
    bpy.context.collection.objects.link(arm_obj)
    bpy.context.view_layer.objects.active = arm_obj
    arm_obj.select_set(True)

    bpy.ops.object.mode_set(mode="EDIT")
    eb = arm_data.edit_bones

    yt = lm["y_torso"]

    def make_bone(name: str, head: Vector, tail: Vector, parent_name: str = None, connect: bool = False, deform: bool = True):
        b = eb.new(name)
        b.head = head
        b.tail = tail if (tail - head).length > 1e-4 else (head + Vector((0, 0, 0.04)))
        b.use_deform = deform
        if parent_name:
            b.parent = eb[parent_name]
            b.use_connect = connect
        b.align_roll(Vector((0.0, 1.0, 0.0)))
        return b

    make_bone("Root", Vector((0.0, 0.0, 0.0)), Vector((0.0, 0.0, 0.10)), None, False, deform=False)
    make_bone("Hips", Vector((0.0, yt, lm["hips_z"])), Vector((0.0, yt, lm["spine_mid_z"])), "Root", False)
    make_bone("Spine", Vector((0.0, yt, lm["spine_mid_z"])), Vector((0.0, yt, lm["spine_mid_z"] + 0.5 * (lm["neck_z"] - lm["spine_mid_z"]))), "Hips", True)
    # Wait: Spine -> Chest -> Head clean 2-segment spine:
    eb["Hips"].tail = Vector((0.0, yt, lm["hips_z"] + 0.055))
    eb["Spine"].use_connect = False
    eb["Spine"].head = eb["Hips"].tail.copy()
    eb["Spine"].tail = Vector((0.0, yt, lm["spine_mid_z"] + 0.03))
    eb["Spine"].use_connect = True

    make_bone("Chest", eb["Spine"].tail.copy(), Vector((0.0, yt, lm["neck_z"])), "Spine", True)
    make_bone("Head", Vector((0.0, yt, lm["neck_z"])), Vector((0.0, yt, 0.82)), "Chest", True)

    make_bone("Ear_L", lm["ear_L"]["base"], lm["ear_L"]["tip"], "Head", False)
    make_bone("Ear_R", lm["ear_R"]["base"], lm["ear_R"]["tip"], "Head", False)

    make_bone("UpperArm_L", lm["arm_L"]["shoulder"], lm["arm_L"]["elbow"], "Chest", False)
    make_bone("ForeArm_L", lm["arm_L"]["elbow"], lm["arm_L"]["wrist"], "UpperArm_L", True)
    make_bone("Hand_L", lm["arm_L"]["wrist"], lm["arm_L"]["tip"], "ForeArm_L", True)

    make_bone("UpperArm_R", lm["arm_R"]["shoulder"], lm["arm_R"]["elbow"], "Chest", False)
    make_bone("ForeArm_R", lm["arm_R"]["elbow"], lm["arm_R"]["wrist"], "UpperArm_R", True)
    make_bone("Hand_R", lm["arm_R"]["wrist"], lm["arm_R"]["tip"], "ForeArm_R", True)

    make_bone("Thigh_L", lm["leg_L"]["hip"], lm["leg_L"]["knee"], "Hips", False)
    make_bone("Shin_L", lm["leg_L"]["knee"], lm["leg_L"]["ankle"], "Thigh_L", True)
    make_bone("Foot_L", lm["leg_L"]["ankle"], lm["leg_L"]["toe"], "Shin_L", True)

    make_bone("Thigh_R", lm["leg_R"]["hip"], lm["leg_R"]["knee"], "Hips", False)
    make_bone("Shin_R", lm["leg_R"]["knee"], lm["leg_R"]["ankle"], "Thigh_R", True)
    make_bone("Foot_R", lm["leg_R"]["ankle"], lm["leg_R"]["toe"], "Shin_R", True)

    bpy.ops.object.mode_set(mode="OBJECT")
    return arm_obj


def point_to_segment_dist(p: Vector, a: Vector, b: Vector) -> tuple[float, float]:
    ab = b - a
    len_sq = ab.length_squared
    if len_sq < 1e-10:
        return (p - a).length, 0.0
    t = max(0.0, min(1.0, (p - a).dot(ab) / len_sq))
    proj = a + t * ab
    return (p - proj).length, t


def skin_mesh_100_percent(mesh_obj, arm_obj, lm: dict):
    """Skin 100.0% of vertices using Multi-Source Geodesic Mesh-Graph Distance + 10-pass Laplacian
    smoothing so weights NEVER jump across armpit, leg, or hood air-gaps (zero torso tearing or spikes!).
    """
    bpy.ops.object.select_all(action="DESELECT")
    mesh_obj.select_set(True)
    arm_obj.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.parent_set(type="ARMATURE_NAME")

    mesh = mesh_obj.data
    n_verts = len(mesh.vertices)

    for bname in DEFORM_BONES:
        if bname not in mesh_obj.vertex_groups:
            mesh_obj.vertex_groups.new(name=bname)

    bone_segs = {}
    for bname in DEFORM_BONES:
        b = arm_obj.data.bones[bname]
        bone_segs[bname] = (b.head_local.copy(), b.tail_local.copy())

    neck_z = lm["neck_z"]
    hips_z = lm["hips_z"]
    sh_x = lm["shoulder_x"]

    # Build weighted mesh edge graph (+ bridge disconnected UV/material seam duplicates at < 0.5mm!)
    coords = [v.co.copy() for v in mesh.vertices]
    adj_w: list[list[tuple[int, float]]] = [[] for _ in range(n_verts)]
    for e in mesh.edges:
        u, w = e.vertices[0], e.vertices[1]
        elen = (coords[u] - coords[w]).length
        adj_w[u].append((w, elen))
        adj_w[w].append((u, elen))

    # Connect coincident UV-split seam vertices (0-cost edge) so geodesic heat flows seamlessly across UV seams!
    spatial_buckets: dict[tuple[int, int, int], list[int]] = defaultdict(list)
    for idx, co in enumerate(coords):
        key = (round(co.x * 2000.0), round(co.y * 2000.0), round(co.z * 2000.0))
        spatial_buckets[key].append(idx)
    for bucket in spatial_buckets.values():
        if len(bucket) > 1:
            base_v = bucket[0]
            for other_v in bucket[1:]:
                adj_w[base_v].append((other_v, 1e-5))
                adj_w[other_v].append((base_v, 1e-5))

    # Identify clean interior surface seed vertices for each bone
    def find_bone_seeds(bname: str) -> list[tuple[float, int]]:
        a, b = bone_segs[bname]
        candidates = []
        for idx, co in enumerate(coords):
            if bname.endswith("_L") and co.x < 0.005:
                continue
            if bname.endswith("_R") and co.x > -0.005:
                continue
            if bname == "Head":
                if co.z > neck_z + 0.045 and not (co.z > 0.86 and abs(co.x) > 0.085):
                    candidates.append((0.0, idx))
                continue
            if bname in ("Ear_L", "Ear_R"):
                if co.z > 0.875 and abs(co.x) > 0.085:
                    d, _ = point_to_segment_dist(co, a, b)
                    if d < 0.055:
                        candidates.append((d * 0.25, idx))
                continue
            if bname in ("Hips", "Spine", "Chest"):
                # Core torso ring (front, back, and inner waist strictly inside |x| <= sh_x + 0.045m!)
                # Wait: below shoulder height (z < neck_z - 0.075), puffy hoodie waist extends to |x| ~ 0.165m
                # while sleeves sit outside the armpit gap (|x| > 0.175m)! Keep torso seeds inside |x| <= 0.135m
                # so geodesic distance flows out to the puffy hoodie pocket naturally!
                z_lo, z_hi = min(a.z, b.z) - 0.015, max(a.z, b.z) + 0.015
                if z_lo <= co.z <= z_hi and abs(co.x) <= 0.125:
                    # Distance in Z to segment slice
                    d_axis = 0.0 if min(a.z, b.z) <= co.z <= max(a.z, b.z) else min(abs(co.z - a.z), abs(co.z - b.z))
                    candidates.append((d_axis * 0.5, idx))
                continue
            if bname in ("UpperArm_L", "ForeArm_L", "Hand_L", "UpperArm_R", "ForeArm_R", "Hand_R"):
                # Strictly on the arm sleeve/hand (never on puffy hoodie hip!)
                min_arm_x = (sh_x + 0.028) if "UpperArm" in bname else (sh_x + 0.078)
                if abs(co.x) < min_arm_x or co.z > neck_z + 0.01:
                    continue
                d, t = point_to_segment_dist(co, a, b)
                if d < 0.052 and (0.05 <= t <= 0.95 or "Hand" in bname):
                    candidates.append((d * 0.3, idx))
                continue
            if bname in ("Thigh_L", "Shin_L", "Foot_L", "Thigh_R", "Shin_R", "Foot_R"):
                if co.z > hips_z + 0.015 or abs(co.x) > 0.125:
                    continue
                d, t = point_to_segment_dist(co, a, b)
                if d < 0.052:
                    candidates.append((d * 0.3, idx))
                continue

        if not candidates:
            # Fallback: 24 closest vertices to bone segment
            scored = []
            for idx, co in enumerate(coords):
                if bname.endswith("_L") and co.x < 0.0:
                    continue
                if bname.endswith("_R") and co.x > 0.0:
                    continue
                d, _ = point_to_segment_dist(co, a, b)
                scored.append((d, idx))
            scored.sort(key=lambda t: t[0])
            candidates = [(d * 0.3, idx) for d, idx in scored[:24]]
        return candidates

    # Run Dijkstra geodesic surface distance per deform bone
    sigmas = {
        "Head": 0.065,
        "Ear_L": 0.038,
        "Ear_R": 0.038,
        "Chest": 0.065,
        "Spine": 0.065,
        "Hips": 0.065,
        "UpperArm_L": 0.055,
        "ForeArm_L": 0.050,
        "Hand_L": 0.045,
        "UpperArm_R": 0.055,
        "ForeArm_R": 0.050,
        "Hand_R": 0.045,
        "Thigh_L": 0.055,
        "Shin_L": 0.048,
        "Foot_L": 0.045,
        "Thigh_R": 0.055,
        "Shin_R": 0.048,
        "Foot_R": 0.045,
    }

    vert_weights: list[dict[str, float]] = [defaultdict(float) for _ in range(n_verts)]
    INF = 1e9
    for bname in DEFORM_BONES:
        seeds = find_bone_seeds(bname)
        dist = [INF] * n_verts
        hq = []
        for d0, s_idx in seeds:
            if d0 < dist[s_idx]:
                dist[s_idx] = d0
                heapq.heappush(hq, (d0, s_idx))
        cutoff = sigmas[bname] * 3.6
        while hq:
            d_u, u = heapq.heappop(hq)
            if d_u > dist[u] or d_u > cutoff:
                continue
            for nb, elen in adj_w[u]:
                nd = d_u + elen
                if nd < dist[nb] and nd <= cutoff:
                    dist[nb] = nd
                    heapq.heappush(hq, (nd, nb))

        sig = sigmas[bname]
        for idx, d_val in enumerate(dist):
            if d_val <= cutoff:
                co = coords[idx]
                if bname.endswith("_L") and co.x < -0.005:
                    continue
                if bname.endswith("_R") and co.x > 0.005:
                    continue
                if bname in ("Ear_L", "Ear_R") and co.z < 0.85:
                    continue
                w = math.exp(-((d_val / sig) ** 2))
                if w > 1e-4:
                    vert_weights[idx][bname] = w

    # Fallback for any isolated floating micro-island vertex not reached within cutoff
    fallback_filled = 0
    for idx, wdict in enumerate(vert_weights):
        if sum(wdict.values()) <= 1e-6:
            fallback_filled += 1
            co = coords[idx]
            best_b = "Head" if co.z > neck_z else ("Chest" if co.z > 0.39 else "Hips")
            wdict[best_b] = 1.0
        tot = sum(wdict.values())
        vert_weights[idx] = {k: val / tot for k, val in wdict.items()}

    # 8-pass Laplacian smoothing along connected + UV-bridged edges for silky joint bends
    for _ in range(8):
        next_weights = []
        for i in range(n_verts):
            nbrs = adj_w[i]
            if not nbrs:
                next_weights.append(vert_weights[i])
                continue
            co = coords[i]
            acc = defaultdict(float)
            for k, val in vert_weights[i].items():
                acc[k] += 0.55 * val
            inv_n = 0.45 / len(nbrs)
            for nb, _ in nbrs:
                for k, val in vert_weights[nb].items():
                    if (k.endswith("_L") and co.x < -0.005) or (k.endswith("_R") and co.x > 0.005):
                        continue
                    if k in ("Ear_L", "Ear_R") and co.z < 0.845:
                        continue
                    acc[k] += inv_n * val
            tot = sum(acc.values())
            if tot > 1e-6:
                next_weights.append({k: val / tot for k, val in acc.items() if val / tot > 1e-3})
            else:
                next_weights.append(vert_weights[i])
        vert_weights = next_weights

    # Write top-4 normalized weights per vertex back into Blender vertex groups
    for vg in mesh_obj.vertex_groups:
        vg.remove(list(range(n_verts)))

    unweighted = 0
    for i, wdict in enumerate(vert_weights):
        top4 = sorted(wdict.items(), key=lambda kv: kv[1], reverse=True)[:4]
        s = sum(val for _, val in top4)
        if s <= 1e-6:
            unweighted += 1
            mesh_obj.vertex_groups["Hips"].add([i], 1.0, "REPLACE")
            continue
        for bname, val in top4:
            mesh_obj.vertex_groups[bname].add([i], val / s, "REPLACE")

    if unweighted != 0:
        raise RuntimeError(f"Found {unweighted} unweighted vertices!")
    print(
        f"  Verified 100.0% geodesic skinning on {n_verts} vertices (isolated fallbacks={fallback_filled})!",
        flush=True,
    )


class CharRigAnimator:
    """Character-space bone rotation & translation helper (immune to local bone roll variations!)."""

    def __init__(self, arm_obj, mesh_obj):
        self.arm = arm_obj
        self.mesh = mesh_obj
        self.rest_rot = {
            b.name: b.matrix_local.to_3x3() for b in arm_obj.data.bones
        }
        self.rest_rot_inv = {
            k: m.inverted() for k, m in self.rest_rot.items()
        }
        self.rest_dir = {
            b.name: (b.tail_local - b.head_local).normalized() for b in arm_obj.data.bones
        }
        self.parent_map = {
            b.name: (b.parent.name if b.parent else None) for b in arm_obj.data.bones
        }
        self.posed_char_rot = {
            b.name: Matrix.Identity(3) for b in arm_obj.data.bones
        }
        for pb in arm_obj.pose.bones:
            pb.rotation_mode = "QUATERNION"

    def reset_pose(self):
        for pb in self.arm.pose.bones:
            pb.location = (0.0, 0.0, 0.0)
            pb.rotation_quaternion = (1.0, 0.0, 0.0, 0.0)
            pb.scale = (1.0, 1.0, 1.0)
            self.posed_char_rot[pb.name] = Matrix.Identity(3)

    def set_rot(self, bone_name: str, rx_deg: float = 0.0, ry_deg: float = 0.0, rz_deg: float = 0.0):
        """Apply Euler XYZ rotation in parent-carried Character axes (+X Left, +Y Back/-Y Front, +Z Up)."""
        r_char = Euler(
            (math.radians(rx_deg), math.radians(ry_deg), math.radians(rz_deg)),
            "XYZ",
        ).to_matrix()
        pname = self.parent_map[bone_name]
        p_rot = self.posed_char_rot[pname] if pname else Matrix.Identity(3)
        self.posed_char_rot[bone_name] = p_rot @ r_char
        r_local = self.rest_rot_inv[bone_name] @ r_char @ self.rest_rot[bone_name]
        self.arm.pose.bones[bone_name].rotation_quaternion = r_local.to_quaternion()

    def aim_dir(self, bone_name: str, target_world_dir: Vector, twist_deg: float = 0.0):
        """Twist-free shortest-arc swing from bone's rest direction to target_world_dir (ZERO candy-wrapper sleeve twist!)."""
        v0 = self.rest_dir[bone_name]
        vt = target_world_dir.normalized()
        q_world = v0.rotation_difference(vt)
        if abs(twist_deg) > 1e-4:
            q_world = Quaternion(vt, math.radians(twist_deg)) @ q_world
        r_world = q_world.to_matrix()
        pname = self.parent_map[bone_name]
        p_rot = self.posed_char_rot[pname] if pname else Matrix.Identity(3)
        r_char_rel = p_rot.inverted() @ r_world
        self.posed_char_rot[bone_name] = r_world
        r_local = self.rest_rot_inv[bone_name] @ r_char_rel @ self.rest_rot[bone_name]
        self.arm.pose.bones[bone_name].rotation_quaternion = r_local.to_quaternion()

    def set_loc(self, bone_name: str, dx: float = 0.0, dy: float = 0.0, dz: float = 0.0):
        """Apply translation in Character meters (+X Left, -Y Front, +Z Up)."""
        v_char = Vector((dx, dy, dz))
        self.arm.pose.bones[bone_name].location = self.rest_rot_inv[bone_name] @ v_char

    def keyframe_all(self, frame: int, bones: list[str] = None):
        targets = bones if bones is not None else BONE_NAMES
        for bname in targets:
            pb = self.arm.pose.bones[bname]
            pb.keyframe_insert(data_path="rotation_quaternion", frame=frame)
            if bname in ("Hips", "Root", "Chest"):
                pb.keyframe_insert(data_path="location", frame=frame)
                pb.keyframe_insert(data_path="scale", frame=frame)

    def min_deformed_z(self) -> float:
        bpy.context.view_layer.update()
        deps = bpy.context.evaluated_depsgraph_get()
        eval_obj = self.mesh.evaluated_get(deps)
        eval_mesh = eval_obj.to_mesh()
        try:
            min_z = min((self.mesh.matrix_world @ v.co).z for v in eval_mesh.vertices)
        finally:
            eval_obj.to_mesh_clear()
        return float(min_z)

    def get_deformed_world_verts(self) -> list[Vector]:
        bpy.context.view_layer.update()
        deps = bpy.context.evaluated_depsgraph_get()
        eval_obj = self.mesh.evaluated_get(deps)
        eval_mesh = eval_obj.to_mesh()
        try:
            mw = self.mesh.matrix_world
            pts = [mw @ v.co for v in eval_mesh.vertices]
        finally:
            eval_obj.to_mesh_clear()
        return pts

    def bone_tail_world(self, bone_name: str) -> Vector:
        bpy.context.view_layer.update()
        return self.arm.matrix_world @ self.arm.pose.bones[bone_name].tail


def smooth_action_fcurves(action):
    for fc in action.fcurves:
        for kp in fc.keyframe_points:
            kp.interpolation = "BEZIER"
            kp.handle_left_type = "AUTO_CLAMPED"
            kp.handle_right_type = "AUTO_CLAMPED"


def author_all_8_animations(arm_obj, mesh_obj, lm: dict) -> list[str]:
    bpy.context.scene.render.fps = FPS
    if not arm_obj.animation_data:
        arm_obj.animation_data_create()

    anim = CharRigAnimator(arm_obj, mesh_obj)
    created_actions = []

    def begin_action(name: str):
        for tr in arm_obj.animation_data.nla_tracks:
            tr.mute = True
        act = bpy.data.actions.new(name=name)
        act.use_fake_user = True
        arm_obj.animation_data.action = act
        bpy.context.scene.frame_set(0)
        anim.reset_pose()
        return act

    def finish_action_to_nla(act, end_frame: int):
        smooth_action_fcurves(act)
        track = arm_obj.animation_data.nla_tracks.new()
        track.name = act.name
        strip = track.strips.new(act.name, 0, act)
        strip.name = act.name
        strip.action_frame_start = 0
        strip.action_frame_end = end_frame
        track.mute = True
        arm_obj.animation_data.action = None
        created_actions.append(act.name)

    # Calibrate standinghips base & seated offsets dynamically
    hips_z = lm["hips_z"]

    # -------------------------------------------------------------------------
    # 1. Idle (48 frames = 2.0s loop): relaxed arms from ~42 deg A-pose, breathing, cute sway & ear bounce
    # -------------------------------------------------------------------------
    act = begin_action("Idle")
    for f in (0, 12, 24, 36, 48):
        ph = (f / 48.0) * 2.0 * math.pi
        s1 = math.sin(ph)
        c1 = math.cos(ph)
        s2 = math.sin(2.0 * ph)

        anim.reset_pose()
        anim.set_loc("Hips", dx=0.005 * s1, dy=0.0, dz=0.0015 * (1.0 - c1))
        anim.set_rot("Hips", rx_deg=0.0, ry_deg=1.4 * s1, rz_deg=1.0 * s1)
        anim.set_rot("Spine", rx_deg=1.0 * s2, ry_deg=-0.8 * s1, rz_deg=0.0)
        anim.set_rot("Chest", rx_deg=1.6 * c1, ry_deg=-1.0 * s1, rz_deg=0.0)
        chest_pb = arm_obj.pose.bones["Chest"]
        b_scale = 1.0 + 0.012 * (0.5 - 0.5 * c1)
        chest_pb.scale = (b_scale, 1.0, b_scale)

        anim.set_rot("Head", rx_deg=1.8 * c1, ry_deg=3.2 * s1, rz_deg=2.2 * s1)
        anim.set_rot("Ear_L", rx_deg=2.5 * s2, ry_deg=3.5 * s1, rz_deg=0.0)
        anim.set_rot("Ear_R", rx_deg=-2.5 * s2, ry_deg=3.5 * s1, rz_deg=0.0)

        # Relax arms gently down ~22 deg from ~42 deg A-pose
        anim.set_rot("UpperArm_L", rx_deg=-4.0 + 2.0 * c1, ry_deg=22.0 + 1.5 * c1, rz_deg=-4.0)
        anim.set_rot("ForeArm_L", rx_deg=-8.0, ry_deg=4.0, rz_deg=-4.0)
        anim.set_rot("UpperArm_R", rx_deg=-4.0 + 2.0 * c1, ry_deg=-22.0 - 1.5 * c1, rz_deg=4.0)
        anim.set_rot("ForeArm_R", rx_deg=-8.0, ry_deg=-4.0, rz_deg=4.0)
        anim.keyframe_all(f)
    finish_action_to_nla(act, 48)

    # -------------------------------------------------------------------------
    # 2. Walk (20 frames = 0.833s chibi walk cycle): alternating legs, opposite arms, bounce >= 0.0
    # -------------------------------------------------------------------------
    act = begin_action("Walk")
    for f in (0, 5, 10, 15, 20):
        ph = (f / 20.0) * 2.0 * math.pi
        c1 = math.cos(ph)       # +1 at L-forward (f=0,20), -1 at R-forward (f=10)
        s1 = math.sin(ph)       # +1 at L-plant/R-swing pass (f=5), -1 at R-plant/L-swing pass (f=15)
        bounce = 0.004 + 0.019 * (s1 * s1)  # 0.004 .. +0.023m, never < 0.0

        anim.reset_pose()
        anim.set_loc("Hips", dx=0.008 * c1, dy=0.0, dz=bounce)
        anim.set_rot("Hips", rx_deg=2.0, ry_deg=3.0 * c1, rz_deg=-4.5 * c1)
        anim.set_rot("Spine", rx_deg=2.5, ry_deg=-2.0 * c1, rz_deg=3.0 * c1)
        anim.set_rot("Chest", rx_deg=2.0, ry_deg=-2.0 * c1, rz_deg=4.5 * c1)
        anim.set_rot("Head", rx_deg=-1.5 + 2.5 * (s1 * s1), ry_deg=3.8 * c1, rz_deg=-2.0 * c1)
        anim.set_rot("Ear_L", rx_deg=5.5 * abs(s1) - 2.0, ry_deg=3.0 * c1, rz_deg=0.0)
        anim.set_rot("Ear_R", rx_deg=5.5 * abs(s1) - 2.0, ry_deg=3.0 * c1, rz_deg=0.0)

        # Left leg (+X): forward when c1 > 0, lifting high when s1 < 0 (f=15)
        l_knee = 12.0 + (22.0 * max(0.0, -s1)) + (8.0 * max(0.0, -c1))
        r_knee = 12.0 + (22.0 * max(0.0, s1)) + (8.0 * max(0.0, c1))
        anim.set_rot("Thigh_L", rx_deg=-26.0 * c1 - 8.0 * max(0.0, -s1), ry_deg=0.0, rz_deg=0.0)
        anim.set_rot("Shin_L", rx_deg=l_knee, ry_deg=0.0, rz_deg=0.0)
        anim.set_rot("Foot_L", rx_deg=-8.0 * c1 - 6.0 * max(0.0, -s1), ry_deg=0.0, rz_deg=0.0)

        anim.set_rot("Thigh_R", rx_deg=26.0 * c1 - 8.0 * max(0.0, s1), ry_deg=0.0, rz_deg=0.0)
        anim.set_rot("Shin_R", rx_deg=r_knee, ry_deg=0.0, rz_deg=0.0)
        anim.set_rot("Foot_R", rx_deg=8.0 * c1 - 6.0 * max(0.0, s1), ry_deg=0.0, rz_deg=0.0)

        # Opposite arm swing (when Left leg forward c1=+1 -> Right arm forward, Left arm back)
        anim.set_rot("UpperArm_L", rx_deg=20.0 * c1, ry_deg=20.0, rz_deg=-10.0 * max(0.0, -c1))
        anim.set_rot("ForeArm_L", rx_deg=-12.0 - 10.0 * max(0.0, -c1), ry_deg=0.0, rz_deg=0.0)

        anim.set_rot("UpperArm_R", rx_deg=-20.0 * c1, ry_deg=-20.0, rz_deg=-10.0 * max(0.0, c1))
        anim.set_rot("ForeArm_R", rx_deg=-12.0 - 10.0 * max(0.0, c1), ry_deg=0.0, rz_deg=0.0)
        anim.keyframe_all(f)
    finish_action_to_nla(act, 20)

    # Pre-index rest-pose X and Z per vertex for 100% unambiguous anatomical part queries (pelvis/skirt vs boots vs arms vs head)
    orig_vert_x = [float(v.co.x) for v in mesh_obj.data.vertices]
    orig_vert_z = [float(v.co.z) for v in mesh_obj.data.vertices]
    neck_z = lm["neck_z"]
    is_rest_butt_region = [
        ((hips_z - 0.025) <= orig_vert_z[idx] <= (hips_z + 0.090)) and (abs(orig_vert_x[idx]) <= 0.145)
        for idx in range(len(orig_vert_z))
    ]

    # -------------------------------------------------------------------------
    # 3. Sit_Write (48 frames = 2.0s): desk seatHeight=0.34, deskHeight=0.62 (local +0.28m)
    #    Buttocks/skirt strictly flush at local glTF Y = 0.000m; boots dangle ~ -0.17m;
    #    torso leaned forward ~14 deg; right hand at local Y=+0.28m, Z=+0.26m doing writing strokes!
    # -------------------------------------------------------------------------
    act = begin_action("Sit_Write")

    def pose_sit_write(sit_dz: float, arm_lift_z: float, s1: float = 0.0, s2: float = 0.0, c2: float = 1.0):
        anim.reset_pose()
        # dy = -0.022 places pelvis near front half of stool so knees clear stool rim and boots dangle ~ -0.17m!
        anim.set_loc("Hips", dx=0.0, dy=-0.022, dz=sit_dz)
        anim.set_rot("Hips", rx_deg=2.0, ry_deg=0.0, rz_deg=0.0)
        anim.set_rot("Spine", rx_deg=6.0, ry_deg=1.0 * s1, rz_deg=0.0)
        anim.set_rot("Chest", rx_deg=6.5, ry_deg=1.2 * s1, rz_deg=-1.5 * s1)  # ~14.5 deg total forward lean
        anim.set_rot("Head", rx_deg=13.0 + 1.8 * c2, ry_deg=-2.0 + 2.5 * s1, rz_deg=-3.5 * s2)
        anim.set_rot("Ear_L", rx_deg=2.0 * c2, ry_deg=2.0 * s1, rz_deg=0.0)
        anim.set_rot("Ear_R", rx_deg=2.0 * c2, ry_deg=2.0 * s1, rz_deg=0.0)

        # Thighs angled forward ~74 deg off front of stool, knees bent down so boots dangle at local Y ~ -0.16..-0.18m
        anim.set_rot("Thigh_L", rx_deg=-74.0, ry_deg=-3.0, rz_deg=-4.0)
        anim.set_rot("Shin_L", rx_deg=72.0 + 4.5 * s1, ry_deg=0.0, rz_deg=0.0)
        anim.set_rot("Foot_L", rx_deg=8.0 + 3.0 * s1, ry_deg=0.0, rz_deg=0.0)

        anim.set_rot("Thigh_R", rx_deg=-74.0, ry_deg=3.0, rz_deg=4.0)
        anim.set_rot("Shin_R", rx_deg=72.0 - 4.5 * s1, ry_deg=0.0, rz_deg=0.0)
        anim.set_rot("Foot_R", rx_deg=8.0 - 3.0 * s1, ry_deg=0.0, rz_deg=0.0)

        # Twist-free arms lifted forward onto local Y=+0.28m, Z=+0.26m desk doing gentle left-right writing strokes!
        anim.aim_dir("UpperArm_R", Vector((0.02 + 0.08 * s2, -0.94, arm_lift_z + 0.02 * c2)))
        anim.aim_dir("ForeArm_R", Vector((0.36 + 0.16 * s2, -0.90, arm_lift_z * 0.45 + 0.03 * c2)))
        anim.set_rot("Hand_R", rx_deg=5.0 * c2, ry_deg=0.0, rz_deg=10.0 * s2)

        anim.aim_dir("UpperArm_L", Vector((-0.04, -0.94, arm_lift_z - 0.02)))
        anim.aim_dir("ForeArm_L", Vector((-0.34, -0.92, arm_lift_z * 0.40)))
        anim.set_rot("Hand_L", rx_deg=4.0, ry_deg=0.0, rz_deg=0.0)

    # Auto-calibrate sit_drop using strictly pelvis/skirt/buttocks vertices!
    sit_drop = -(hips_z - 0.045)
    arm_lift_sw = 0.14
    pose_sit_write(sit_drop, arm_lift_sw)
    pts_sw = anim.get_deformed_world_verts()
    butt_pts = [
        p.z for idx, p in enumerate(pts_sw)
        if is_rest_butt_region[idx] and p.y >= -0.055
    ]
    if butt_pts:
        sit_drop -= min(butt_pts)
    # Fine-tune arm_lift_sw so Hand_R tail is right at Z = +0.285m (local glTF Y = +0.285m on 0.62m desk!)
    for _ in range(8):
        pose_sit_write(sit_drop, arm_lift_sw)
        hr = anim.bone_tail_world("Hand_R")
        err_z = 0.285 - hr.z
        arm_lift_sw = max(-0.35, min(0.75, arm_lift_sw + err_z * 2.4))
    pts_sw = anim.get_deformed_world_verts()
    butt_z_final = min(
        p.z for idx, p in enumerate(pts_sw)
        if is_rest_butt_region[idx] and p.y >= -0.055
    )
    boot_dangle_z = min(p.z for idx, p in enumerate(pts_sw) if orig_vert_z[idx] <= 0.08)
    hr_final = anim.bone_tail_world("Hand_R")
    print(
        f"  Calibrated Sit_Write: butt_z={butt_z_final:.4f}m, boot_dangle_z={boot_dangle_z:.3f}m, "
        f"Hand_R=(x={hr_final.x:.3f}, gltfZ={-hr_final.y:.3f}, gltfY={hr_final.z:.3f})",
        flush=True,
    )

    for f in (0, 12, 24, 36, 48):
        ph = (f / 48.0) * 2.0 * math.pi
        s1 = math.sin(ph)
        s2 = math.sin(2.0 * ph)
        c2 = math.cos(2.0 * ph)
        pose_sit_write(sit_drop, arm_lift_sw, s1, s2, c2)
        anim.keyframe_all(f)
    finish_action_to_nla(act, 48)

    # -------------------------------------------------------------------------
    # 4. Sit_Cushion (48 frames = 2.0s): cushion seatHeight=0.12m, seated bottom flush at local Y = 0.000m
    # -------------------------------------------------------------------------
    act = begin_action("Sit_Cushion")

    def pose_sit_cushion(cush_dz: float, s1: float = 0.0, c1: float = 1.0):
        anim.reset_pose()
        anim.set_loc("Hips", dx=0.004 * s1, dy=0.025, dz=cush_dz)
        anim.set_rot("Hips", rx_deg=-4.0, ry_deg=2.2 * s1, rz_deg=0.0)
        anim.set_rot("Spine", rx_deg=-1.0, ry_deg=2.5 * s1, rz_deg=1.5 * s1)
        anim.set_rot("Chest", rx_deg=3.5 + 1.5 * c1, ry_deg=2.5 * s1, rz_deg=0.0)
        anim.set_rot("Head", rx_deg=2.0 + 2.5 * c1, ry_deg=5.0 * s1, rz_deg=3.0 * s1)
        anim.set_rot("Ear_L", rx_deg=3.0 * c1, ry_deg=4.5 * s1, rz_deg=0.0)
        anim.set_rot("Ear_R", rx_deg=-3.0 * c1, ry_deg=4.5 * s1, rz_deg=0.0)

        # Legs angled forward/outward on floor cushion so heels stay well above floor (-0.12m)
        anim.set_rot("Thigh_L", rx_deg=-88.0, ry_deg=-10.0, rz_deg=-13.0)
        anim.set_rot("Shin_L", rx_deg=14.0 + 5.0 * s1, ry_deg=0.0, rz_deg=0.0)
        anim.set_rot("Foot_L", rx_deg=-10.0 + 7.0 * s1, ry_deg=0.0, rz_deg=0.0)

        anim.set_rot("Thigh_R", rx_deg=-88.0, ry_deg=10.0, rz_deg=13.0)
        anim.set_rot("Shin_R", rx_deg=14.0 - 5.0 * s1, ry_deg=0.0, rz_deg=0.0)
        anim.set_rot("Foot_R", rx_deg=-10.0 - 7.0 * s1, ry_deg=0.0, rz_deg=0.0)

        anim.set_rot("UpperArm_L", rx_deg=-12.0, ry_deg=20.0, rz_deg=-22.0)
        anim.set_rot("ForeArm_L", rx_deg=-10.0, ry_deg=8.0, rz_deg=-16.0)
        anim.set_rot("UpperArm_R", rx_deg=-12.0, ry_deg=-20.0, rz_deg=22.0)
        anim.set_rot("ForeArm_R", rx_deg=-10.0, ry_deg=-8.0, rz_deg=16.0)

    cush_drop = -(hips_z - 0.045)
    pose_sit_cushion(cush_drop)
    pts_sc = anim.get_deformed_world_verts()
    cush_butt = [
        p.z for idx, p in enumerate(pts_sc)
        if is_rest_butt_region[idx] and p.y >= -0.02
    ]
    if cush_butt:
        cush_drop -= min(cush_butt)
    pose_sit_cushion(cush_drop)
    pts_sc = anim.get_deformed_world_verts()
    cush_butt_f = min(
        p.z for idx, p in enumerate(pts_sc)
        if is_rest_butt_region[idx] and p.y >= -0.02
    )
    print(
        f"  Calibrated Sit_Cushion: butt_z={cush_butt_f:.4f}m, "
        f"foot_min_z={min(p.z for p in pts_sc):.4f}m (floor is -0.12m)",
        flush=True,
    )

    for f in (0, 12, 24, 36, 48):
        ph = (f / 48.0) * 2.0 * math.pi
        pose_sit_cushion(cush_drop, math.sin(ph), math.cos(ph))
        anim.keyframe_all(f)
    finish_action_to_nla(act, 48)

    # -------------------------------------------------------------------------
    # 5. Lean_Window (60 frames = 2.5s): planted boot at Y=0.000m, ~21 deg forward torso lean,
    #    both arms raised ~72 deg forward onto 0.58m sill (local Y~0.56m, Z~+0.22m),
    #    head tilted up +14 deg with dreamy stargazing pan + cute alternating knee bend / heel lift!
    # -------------------------------------------------------------------------
    act = begin_action("Lean_Window")

    def pose_lean_window(s1: float, c1: float, lift_l: float, lift_r: float, arm_lift_lw: float, base_dz: float = 0.0):
        anim.reset_pose()
        anim.set_loc("Hips", dx=0.016 * s1, dy=0.032, dz=base_dz)
        anim.set_rot("Hips", rx_deg=4.5, ry_deg=2.5 * s1, rz_deg=2.5 * s1)
        anim.set_rot("Spine", rx_deg=8.0, ry_deg=2.0 * s1, rz_deg=0.0)
        anim.set_rot("Chest", rx_deg=9.0, ry_deg=2.0 * s1, rz_deg=2.0 * s1)  # ~21.5 deg forward torso lean!

        # Planted leg straight on floor while alternating leg does a cute playful knee bend / heel kick!
        anim.set_rot("Thigh_L", rx_deg=-4.5 - 5.0 * lift_l, ry_deg=0.0, rz_deg=0.0)
        anim.set_rot("Shin_L", rx_deg=34.0 * lift_l, ry_deg=0.0, rz_deg=0.0)
        anim.set_rot("Foot_L", rx_deg=18.0 * lift_l, ry_deg=0.0, rz_deg=0.0)

        anim.set_rot("Thigh_R", rx_deg=-4.5 - 5.0 * lift_r, ry_deg=0.0, rz_deg=0.0)
        anim.set_rot("Shin_R", rx_deg=34.0 * lift_r, ry_deg=0.0, rz_deg=0.0)
        anim.set_rot("Foot_R", rx_deg=18.0 * lift_r, ry_deg=0.0, rz_deg=0.0)

        # Head tilted noticeably upward (~+14 deg net world upward gaze) + dreamy left-right stargazing pan
        anim.set_rot("Head", rx_deg=-35.5 + 2.5 * c1, ry_deg=5.5 * c1, rz_deg=13.0 * s1)
        anim.set_rot("Ear_L", rx_deg=-4.0 + 3.5 * c1, ry_deg=4.0 * s1, rz_deg=0.0)
        anim.set_rot("Ear_R", rx_deg=-4.0 - 3.5 * c1, ry_deg=4.0 * s1, rz_deg=0.0)

        # Twist-free arms raised forward (~72 deg) with forearms folded inward resting on 0.58m sill!
        anim.aim_dir("UpperArm_L", Vector((-0.08, -0.90, arm_lift_lw)))
        anim.aim_dir("ForeArm_L", Vector((-0.48, -0.86, arm_lift_lw * 0.45)))
        anim.set_rot("Hand_L", rx_deg=4.0, ry_deg=0.0, rz_deg=0.0)

        anim.aim_dir("UpperArm_R", Vector((0.08, -0.90, arm_lift_lw)))
        anim.aim_dir("ForeArm_R", Vector((0.48, -0.86, arm_lift_lw * 0.45)))
        anim.set_rot("Hand_R", rx_deg=4.0, ry_deg=0.0, rz_deg=0.0)

    # Calibrate arm_lift_lw so forearms/hands sit right at Z = +0.560m (local glTF Y = 0.560m on 0.58m sill)
    arm_lift_lw = 0.34
    for _ in range(8):
        pose_lean_window(0.0, 1.0, 0.0, 0.0, arm_lift_lw, 0.0)
        gz = anim.min_deformed_z()
        pose_lean_window(0.0, 1.0, 0.0, 0.0, arm_lift_lw, -gz)
        hl_lw = anim.bone_tail_world("Hand_L")
        arm_lift_lw = max(-0.20, min(0.85, arm_lift_lw + (0.560 - hl_lw.z) * 2.4))
    hl_lw = anim.bone_tail_world("Hand_L")
    print(
        f"  Calibrated Lean_Window: Hand_L=(x={hl_lw.x:.3f}, gltfZ={-hl_lw.y:.3f}, gltfY={hl_lw.z:.3f}), "
        f"min_z={anim.min_deformed_z():.4f}m",
        flush=True,
    )

    for f in (0, 15, 30, 45, 60):
        ph = (f / 60.0) * 2.0 * math.pi
        s1 = math.sin(ph)
        c1 = math.cos(ph)
        # Alternating cute heel kick: Right knee bends at f=15 (s1=+1), Left knee bends at f=45 (s1=-1)
        lift_r = max(0.0, s1)
        lift_l = max(0.0, -s1)
        pose_lean_window(s1, c1, lift_l, lift_r, arm_lift_lw, 0.0)
        gz = anim.min_deformed_z()
        pose_lean_window(s1, c1, lift_l, lift_r, arm_lift_lw, -gz)
        anim.keyframe_all(f)
    finish_action_to_nla(act, 60)

    # -------------------------------------------------------------------------
    # 6. Sleep_Bed (72 frames = 3.0s): Hips horizontal (-88 deg) with pelvis FLUSH on mattress
    #    (pelvis_min_Y ~ 0.006m), boot heels/calves FLUSH on mattress (heel_min_Y ~ 0.008m),
    #    upper spine & neck curved onto raised Bed_Pillow (head_min_Y ~ 0.026m), AND
    #    arms/hands relaxed DOWN beside hips resting directly on mattress (Hand Y in [0.010, 0.045]m, |X|<=0.24m)!
    # -------------------------------------------------------------------------
    act = begin_action("Sleep_Bed")

    def pose_sleep_bed(
        hips_pitch: float,
        hips_dz: float,
        head_tuck: float,
        thigh_down: float,
        arm_drop_z: float,
        breath: float = 0.0,
        s1: float = 0.0,
    ):
        anim.reset_pose()
        anim.set_loc("Hips", dx=0.0, dy=0.055, dz=hips_dz)
        anim.set_rot("Hips", rx_deg=hips_pitch, ry_deg=0.0, rz_deg=0.0)
        anim.set_rot("Spine", rx_deg=7.0 + 1.0 * breath, ry_deg=0.0, rz_deg=0.0)
        anim.set_rot("Chest", rx_deg=11.0 - 1.2 * breath, ry_deg=0.0, rz_deg=0.0)
        b_sc = 1.0 + 0.020 * breath
        arm_obj.pose.bones["Chest"].scale = (b_sc, b_sc, 1.0)

        # Curve neck/head gently onto raised Bed_Pillow (+0.05..0.10m above mattress)
        anim.set_rot("Head", rx_deg=head_tuck - 1.2 * breath, ry_deg=3.0 + 1.2 * s1, rz_deg=2.0 * s1)
        anim.set_rot("Ear_L", rx_deg=1.5 * breath, ry_deg=1.5 * s1, rz_deg=0.0)
        anim.set_rot("Ear_R", rx_deg=1.5 * breath, ry_deg=-1.5 * s1, rz_deg=0.0)

        # Zero-hover grounded arms: relax both upper arms & forearms DOWN beside her torso/hips onto mattress
        # Compact |X| <= 0.22m so arms tuck cleanly underneath Bed_Quilt_Covered!
        anim.aim_dir("UpperArm_L", Vector((0.22, -0.84, arm_drop_z)))
        anim.aim_dir("ForeArm_L", Vector((-0.06, -0.92, arm_drop_z * 0.85)))
        anim.set_rot("Hand_L", rx_deg=4.0, ry_deg=0.0, rz_deg=0.0)

        anim.aim_dir("UpperArm_R", Vector((-0.22, -0.84, arm_drop_z)))
        anim.aim_dir("ForeArm_R", Vector((0.06, -0.92, arm_drop_z * 0.85)))
        anim.set_rot("Hand_R", rx_deg=4.0, ry_deg=0.0, rz_deg=0.0)

        # Thighs & shins angled downward onto mattress so boot heels/calves sit FLUSH at ~0.008m!
        anim.set_rot("Thigh_L", rx_deg=thigh_down, ry_deg=0.0, rz_deg=-3.0)
        anim.set_rot("Shin_L", rx_deg=8.0, ry_deg=0.0, rz_deg=0.0)
        anim.set_rot("Foot_L", rx_deg=12.0, ry_deg=0.0, rz_deg=0.0)

        anim.set_rot("Thigh_R", rx_deg=thigh_down, ry_deg=0.0, rz_deg=3.0)
        anim.set_rot("Shin_R", rx_deg=8.0, ry_deg=0.0, rz_deg=0.0)
        anim.set_rot("Foot_R", rx_deg=12.0, ry_deg=0.0, rz_deg=0.0)

    sleep_hips_pitch = -88.0
    sleep_dz = -(hips_z - 0.088)
    sleep_head_tuck = 26.0
    sleep_thigh_down = 18.0
    sleep_arm_drop = -0.36

    # Identify rest-pose torso-only vs arm-only vertices so pelvis_z ignores hands!
    is_torso_pelvis = [
        ((hips_z - 0.020) <= orig_vert_z[idx] <= (neck_z - 0.050)) and (abs(orig_vert_x[idx]) <= 0.145)
        for idx in range(len(orig_vert_z))
    ]
    is_arm_hand = [
        (0.24 <= orig_vert_z[idx] <= (neck_z + 0.02)) and (abs(orig_vert_x[idx]) > 0.155)
        for idx in range(len(orig_vert_z))
    ]

    for _ in range(14):
        pose_sleep_bed(sleep_hips_pitch, sleep_dz, sleep_head_tuck, sleep_thigh_down, sleep_arm_drop)
        pts_sb = anim.get_deformed_world_verts()
        pelvis_z = min(p.z for idx, p in enumerate(pts_sb) if is_torso_pelvis[idx])
        sleep_dz += (0.006 - pelvis_z)

        pose_sleep_bed(sleep_hips_pitch, sleep_dz, sleep_head_tuck, sleep_thigh_down, sleep_arm_drop)
        pts_sb = anim.get_deformed_world_verts()
        head_min_z = min(p.z for idx, p in enumerate(pts_sb) if orig_vert_z[idx] >= neck_z + 0.02)
        sleep_head_tuck = max(12.0, min(46.0, sleep_head_tuck + (0.026 - head_min_z) * 145.0))

        pose_sleep_bed(sleep_hips_pitch, sleep_dz, sleep_head_tuck, sleep_thigh_down, sleep_arm_drop)
        pts_sb = anim.get_deformed_world_verts()
        heel_min_z = min(p.z for idx, p in enumerate(pts_sb) if orig_vert_z[idx] <= 0.12)
        sleep_thigh_down = max(0.0, min(48.0, sleep_thigh_down + (heel_min_z - 0.008) * 175.0))

        # Calibrate arm_drop_z so Hand_L & Hand_R bone tails sit right at Z = +0.024m ([0.010, 0.045]m)
        pose_sleep_bed(sleep_hips_pitch, sleep_dz, sleep_head_tuck, sleep_thigh_down, sleep_arm_drop)
        hl_probe = anim.bone_tail_world("Hand_L")
        hr_probe = anim.bone_tail_world("Hand_R")
        hand_avg_z = 0.5 * (hl_probe.z + hr_probe.z)
        sleep_arm_drop = max(-1.50, min(0.05, sleep_arm_drop + (0.022 - hand_avg_z) * 2.6))

    # Ensure deformed fingertips don't clip below mattress (min arm vertex >= 0.003m while keeping Hand tail <= 0.042m)
    pose_sleep_bed(sleep_hips_pitch, sleep_dz, sleep_head_tuck, sleep_thigh_down, sleep_arm_drop)
    pts_sb = anim.get_deformed_world_verts()
    arm_min_z = min((p.z for idx, p in enumerate(pts_sb) if is_arm_hand[idx]), default=0.01)
    if arm_min_z < 0.003:
        for _ in range(6):
            sleep_arm_drop += (0.004 - arm_min_z) * 2.2
            pose_sleep_bed(sleep_hips_pitch, sleep_dz, sleep_head_tuck, sleep_thigh_down, sleep_arm_drop)
            pts_sb = anim.get_deformed_world_verts()
            arm_min_z = min((p.z for idx, p in enumerate(pts_sb) if is_arm_hand[idx]), default=0.01)
            if arm_min_z >= 0.003:
                break

    pelvis_z_f = min(p.z for idx, p in enumerate(pts_sb) if is_torso_pelvis[idx])
    heel_z_f = min(p.z for idx, p in enumerate(pts_sb) if orig_vert_z[idx] <= 0.12)
    head_z_min = min(p.z for idx, p in enumerate(pts_sb) if orig_vert_z[idx] >= neck_z + 0.02)
    head_z_max = max(p.z for idx, p in enumerate(pts_sb) if orig_vert_z[idx] >= neck_z + 0.02)
    hl_sb = anim.bone_tail_world("Hand_L")
    hr_sb = anim.bone_tail_world("Hand_R")
    max_arm_x = max((abs(p.x) for idx, p in enumerate(pts_sb) if is_arm_hand[idx]), default=abs(hl_sb.x))
    print(
        f"  Calibrated Sleep_Bed [{mesh_obj.name}]: pitch={sleep_hips_pitch:.1f}deg, head_tuck={sleep_head_tuck:.1f}deg, "
        f"thigh_down={sleep_thigh_down:.1f}deg | pelvis_min_Y={pelvis_z_f:.4f}m, heel_min_Y={heel_z_f:.4f}m, "
        f"head_Y=[{head_z_min:.4f}, {head_z_max:.4f}]m, Hand_L_Y={hl_sb.z:.4f}m, Hand_R_Y={hr_sb.z:.4f}m, "
        f"arm_min_Y={arm_min_z:.4f}m, max_arm_|X|={max_arm_x:.3f}m",
        flush=True,
    )
    if not (
        pelvis_z_f <= 0.014
        and heel_z_f <= 0.014
        and head_z_min >= 0.005
        and 0.010 <= hl_sb.z <= 0.045
        and 0.010 <= hr_sb.z <= 0.045
        and max_arm_x <= 0.240
    ):
        raise RuntimeError(
            f"Sleep_Bed v2 assertion failed on {mesh_obj.name}: "
            f"pelvis={pelvis_z_f:.4f}, heel={heel_z_f:.4f}, head_min={head_z_min:.4f}, "
            f"Hand_L_Y={hl_sb.z:.4f}, Hand_R_Y={hr_sb.z:.4f}, max_arm_|X|={max_arm_x:.3f}"
        )

    for f in (0, 18, 36, 54, 72):
        ph = (f / 72.0) * 2.0 * math.pi
        c1 = math.cos(ph)
        s1 = math.sin(ph)
        breath = 0.5 - 0.5 * c1
        pose_sleep_bed(sleep_hips_pitch, sleep_dz, sleep_head_tuck, sleep_thigh_down, sleep_arm_drop, breath, s1)
        anim.keyframe_all(f)
    finish_action_to_nla(act, 72)

    # -------------------------------------------------------------------------
    # 7. Wave_Happy (36 frames = 1.5s): cheerful right-arm wave + happy bounce & head tilt
    # -------------------------------------------------------------------------
    act = begin_action("Wave_Happy")
    for f in (0, 6, 12, 18, 24, 30, 36):
        ph = (f / 36.0) * 2.0 * math.pi
        s1 = math.sin(ph)
        s2 = math.sin(2.0 * ph)
        c2 = math.cos(2.0 * ph)
        bounce = 0.002 + 0.018 * (0.5 - 0.5 * c2)

        anim.reset_pose()
        anim.set_loc("Hips", dx=0.008 * s1, dy=0.0, dz=bounce)
        anim.set_rot("Hips", rx_deg=0.0, ry_deg=2.5 * s1, rz_deg=0.0)
        anim.set_rot("Spine", rx_deg=-2.0, ry_deg=3.0 * s1, rz_deg=0.0)
        anim.set_rot("Chest", rx_deg=-2.5, ry_deg=3.5 * s1, rz_deg=2.0 * s1)
        anim.set_rot("Head", rx_deg=-3.0 + 2.5 * c2, ry_deg=7.5 + 3.5 * s1, rz_deg=3.0 * s1)
        anim.set_rot("Ear_L", rx_deg=5.0 * c2, ry_deg=4.0 * s1, rz_deg=0.0)
        anim.set_rot("Ear_R", rx_deg=-5.0 * c2, ry_deg=4.0 * s1, rz_deg=0.0)

        # Right arm (-X) raised high waving side to side cheerfully!
        anim.set_rot("UpperArm_R", rx_deg=-12.0, ry_deg=66.0 + 6.0 * s2, rz_deg=18.0)
        anim.set_rot("ForeArm_R", rx_deg=-10.0, ry_deg=18.0 + 20.0 * s2, rz_deg=10.0)
        anim.set_rot("Hand_R", rx_deg=0.0, ry_deg=12.0 * c2, rz_deg=0.0)

        # Left arm relaxed with happy bounce
        anim.set_rot("UpperArm_L", rx_deg=-6.0, ry_deg=20.0 - 4.0 * (0.5 - 0.5 * c2), rz_deg=-6.0)
        anim.set_rot("ForeArm_L", rx_deg=-12.0, ry_deg=0.0, rz_deg=-6.0)
        anim.keyframe_all(f)
    finish_action_to_nla(act, 36)

    # -------------------------------------------------------------------------
    # 8. Eat_Snack (48 frames = 2.0s): both hands raised near mouth + happy chewing nods
    # -------------------------------------------------------------------------
    act = begin_action("Eat_Snack")
    for f in (0, 8, 16, 24, 32, 40, 48):
        ph = (f / 48.0) * 2.0 * math.pi
        s1 = math.sin(ph)
        s3 = math.sin(3.0 * ph)
        c3 = math.cos(3.0 * ph)

        anim.reset_pose()
        anim.set_loc("Hips", dx=0.006 * s1, dy=0.0, dz=0.003 * (0.5 - 0.5 * c3))
        anim.set_rot("Hips", rx_deg=0.0, ry_deg=2.0 * s1, rz_deg=0.0)
        anim.set_rot("Spine", rx_deg=2.0, ry_deg=2.0 * s1, rz_deg=0.0)
        anim.set_rot("Chest", rx_deg=3.0, ry_deg=2.5 * s1, rz_deg=0.0)
        anim.set_rot("Head", rx_deg=4.0 + 4.5 * s3, ry_deg=3.5 * s1, rz_deg=2.0 * s1)
        anim.set_rot("Ear_L", rx_deg=4.5 * c3, ry_deg=3.0 * s1, rz_deg=0.0)
        anim.set_rot("Ear_R", rx_deg=4.5 * c3, ry_deg=3.0 * s1, rz_deg=0.0)

        # Twist-free hands raised up & cupped together in front of mouth holding snack!
        anim.aim_dir("UpperArm_L", Vector((-0.06, -0.90, 0.28 + 0.04 * s3)))
        anim.aim_dir("ForeArm_L", Vector((-0.52, -0.74, 0.42 + 0.06 * s3)))
        anim.set_rot("Hand_L", rx_deg=6.0, ry_deg=0.0, rz_deg=0.0)

        anim.aim_dir("UpperArm_R", Vector((0.06, -0.90, 0.28 + 0.04 * s3)))
        anim.aim_dir("ForeArm_R", Vector((0.52, -0.74, 0.42 + 0.06 * s3)))
        anim.set_rot("Hand_R", rx_deg=6.0, ry_deg=0.0, rz_deg=0.0)
        anim.keyframe_all(f)
    finish_action_to_nla(act, 48)

    # -------------------------------------------------------------------------
    # 9. Sit_PC_Game (48 frames = 2.0s): pc_desk seatHeight=0.36, deskHeight=0.64 (local +0.280m)
    #    Buttocks flush at local glTF Y = 0.000m, boots dangling ~ -0.17m, torso leaned ~11 deg forward,
    #    Hand_L (+X) at Y=+0.288m, Z=+0.24m, X=+0.085m doing 3x WASD taps,
    #    Hand_R (-X) at Y=+0.288m, Z=+0.23m, X=-0.095m gliding ±0.025m on gaming mouse,
    #    excited Head & Ear bobbing/tilting!
    # -------------------------------------------------------------------------
    act = begin_action("Sit_PC_Game")

    def pose_sit_pc_game(
        pc_dz: float,
        lift_l: float,
        lift_r: float,
        in_l: float,
        in_r: float,
        s1: float = 0.0,
        c1: float = 1.0,
        s2: float = 0.0,
        c2: float = 1.0,
        s3: float = 0.0,
    ):
        anim.reset_pose()
        anim.set_loc("Hips", dx=0.004 * s1, dy=-0.020, dz=pc_dz)
        anim.set_rot("Hips", rx_deg=2.0, ry_deg=1.5 * s1, rz_deg=0.0)
        anim.set_rot("Spine", rx_deg=4.5, ry_deg=1.8 * s1, rz_deg=1.2 * s2)
        anim.set_rot("Chest", rx_deg=4.8, ry_deg=2.0 * s1, rz_deg=-1.5 * s2)  # ~11.3 deg eager forward lean

        # Excited Head & Ear bobbing/tilting watching monitor action!
        anim.set_rot("Head", rx_deg=3.5 + 2.5 * c2, ry_deg=5.0 * s1, rz_deg=5.2 * s2)
        anim.set_rot("Ear_L", rx_deg=3.5 * c2, ry_deg=4.5 * s1, rz_deg=0.0)
        anim.set_rot("Ear_R", rx_deg=-3.5 * c2, ry_deg=4.5 * s1, rz_deg=0.0)

        # Knees bent forward with excited subtle alternating boot-dangle bounce (~ -0.16..-0.17m)
        anim.set_rot("Thigh_L", rx_deg=-75.0, ry_deg=-3.0, rz_deg=-4.0)
        anim.set_rot("Shin_L", rx_deg=74.0 + 4.5 * s2, ry_deg=0.0, rz_deg=0.0)
        anim.set_rot("Foot_L", rx_deg=8.0 + 3.5 * s2, ry_deg=0.0, rz_deg=0.0)

        anim.set_rot("Thigh_R", rx_deg=-75.0, ry_deg=3.0, rz_deg=4.0)
        anim.set_rot("Shin_R", rx_deg=74.0 - 4.5 * s2, ry_deg=0.0, rz_deg=0.0)
        anim.set_rot("Foot_R", rx_deg=8.0 - 3.5 * s2, ry_deg=0.0, rz_deg=0.0)

        # Left hand (+X): WASD keyboard micro-taps (3x frequency!) at local Y=+0.288m, glTF Z=+0.24m, X=+0.085m
        anim.aim_dir("UpperArm_L", Vector((-0.02, -0.94, lift_l + 0.015 * s3)))
        anim.aim_dir("ForeArm_L", Vector((in_l, -0.94, lift_l * 0.45 - 0.025 * abs(s3))))
        anim.set_rot("Hand_L", rx_deg=4.0 + 8.5 * s3, ry_deg=0.0, rz_deg=0.0)

        # Right hand (-X): Gaming mouse left-right glide (±0.025m!) at local Y=+0.288m, glTF Z=+0.23m, X=-0.095m
        mouse_glide = 0.24 * s2
        anim.aim_dir("UpperArm_R", Vector((0.02 + mouse_glide * 0.35, -0.94, lift_r)))
        anim.aim_dir("ForeArm_R", Vector((in_r + mouse_glide, -0.94, lift_r * 0.45)))
        anim.set_rot("Hand_R", rx_deg=3.0 + 4.0 * c3_approx(s3), ry_deg=0.0, rz_deg=9.0 * s2)

    def c3_approx(val_s3: float) -> float:
        return val_s3

    pc_drop = -(hips_z - 0.045)
    pc_lift_l, pc_lift_r = 0.16, 0.16
    pc_in_l, pc_in_r = -0.22, 0.16
    pose_sit_pc_game(pc_drop, pc_lift_l, pc_lift_r, pc_in_l, pc_in_r)
    pts_pc = anim.get_deformed_world_verts()
    pc_butt = [
        p.z for idx, p in enumerate(pts_pc)
        if is_rest_butt_region[idx] and p.y >= -0.055
    ]
    if pc_butt:
        pc_drop -= min(pc_butt)

    # Calibrate Hand_L -> (X=+0.085m, Z=+0.288m) and Hand_R -> (X=-0.095m, Z=+0.288m)
    for _ in range(10):
        pose_sit_pc_game(pc_drop, pc_lift_l, pc_lift_r, pc_in_l, pc_in_r)
        hl_pc = anim.bone_tail_world("Hand_L")
        hr_pc = anim.bone_tail_world("Hand_R")
        pc_lift_l = max(-0.35, min(0.80, pc_lift_l + (0.288 - hl_pc.z) * 2.4))
        pc_lift_r = max(-0.35, min(0.80, pc_lift_r + (0.288 - hr_pc.z) * 2.4))
        pc_in_l = max(-0.75, min(0.45, pc_in_l + (0.085 - hl_pc.x) * 2.6))
        pc_in_r = max(-0.45, min(0.75, pc_in_r + (-0.095 - hr_pc.x) * 2.6))

    pose_sit_pc_game(pc_drop, pc_lift_l, pc_lift_r, pc_in_l, pc_in_r)
    pts_pc = anim.get_deformed_world_verts()
    pc_butt_f = min(
        p.z for idx, p in enumerate(pts_pc)
        if is_rest_butt_region[idx] and p.y >= -0.055
    )
    pc_dangle_f = min(p.z for idx, p in enumerate(pts_pc) if orig_vert_z[idx] <= 0.08)
    hl_pc = anim.bone_tail_world("Hand_L")
    hr_pc = anim.bone_tail_world("Hand_R")
    print(
        f"  Calibrated Sit_PC_Game: butt_z={pc_butt_f:.4f}m, boot_dangle_z={pc_dangle_f:.3f}m | "
        f"Hand_L=(x={hl_pc.x:.3f}, gltfZ={-hl_pc.y:.3f}, gltfY={hl_pc.z:.3f}), "
        f"Hand_R=(x={hr_pc.x:.3f}, gltfZ={-hr_pc.y:.3f}, gltfY={hr_pc.z:.3f})",
        flush=True,
    )

    for f in range(0, 49, 4):  # Every 4 frames (13 keys) so 3x WASD taps & 2x mouse glides are super crisp!
        ph = (f / 48.0) * 2.0 * math.pi
        pose_sit_pc_game(
            pc_drop,
            pc_lift_l,
            pc_lift_r,
            pc_in_l,
            pc_in_r,
            s1=math.sin(ph),
            c1=math.cos(ph),
            s2=math.sin(2.0 * ph),
            c2=math.cos(2.0 * ph),
            s3=math.sin(3.0 * ph),
        )
        anim.keyframe_all(f)
    finish_action_to_nla(act, 48)

    anim.reset_pose()
    for tr in arm_obj.animation_data.nla_tracks:
        tr.mute = False
    return created_actions


def verify_exported_glb_animations(glb_path: Path) -> list[str]:
    raw = glb_path.read_bytes()
    magic, version, length = struct.unpack_from("<4sII", raw, 0)
    if magic != b"glTF":
        raise RuntimeError(f"Invalid GLB header in {glb_path}")
    chunk_len, chunk_type = struct.unpack_from("<II", raw, 12)
    gltf_json = json.loads(raw[20 : 20 + chunk_len].decode("utf-8"))
    anims = [a.get("name", "") for a in gltf_json.get("animations", [])]
    skins = len(gltf_json.get("skins", []))
    node_names = [n.get("name", "") for n in gltf_json.get("nodes", [])]
    mat_map = {m.get("name", ""): m for m in gltf_json.get("materials", [])}
    morph_meshes = {
        m.get("name", ""): m.get("extras", {}).get("targetNames", [])
        for m in gltf_json.get("meshes", [])
        if m.get("extras", {}).get("targetNames")
    }
    size_mb = len(raw) / (1024 * 1024)

    expected = [
        "Idle",
        "Walk",
        "Sit_Write",
        "Sit_Cushion",
        "Lean_Window",
        "Sleep_Bed",
        "Wave_Happy",
        "Eat_Snack",
        "Sit_PC_Game",
    ]
    missing = [e for e in expected if e not in anims]
    if missing or skins < 1:
        raise RuntimeError(f"GLB {glb_path} missing animations {missing} or skin ({skins})! Got: {anims}")

    has_mochi_mesh = any(n.startswith("Mochi_") and "Armature" not in n and "FaceOverlay" not in n for n in node_names)
    has_headset = any(n == "Headset_Prop" or n.startswith("Headset_Prop") for n in node_names)
    if not has_mochi_mesh or not has_headset:
        raise RuntimeError(f"GLB {glb_path} missing Mochi_<variant> or Headset_Prop node! Nodes: {node_names}")

    if any("FaceOverlay" in n for n in node_names):
        raise RuntimeError(f"GLB {glb_path} still contains deprecated Mochi_FaceOverlay! Nodes: {node_names}")

    for req_mat in ("Mat_MochiBody", "Mat_MochiFacePlate"):
        if req_mat not in mat_map:
            raise RuntimeError(f"GLB {glb_path} missing material '{req_mat}'! Materials: {list(mat_map.keys())}")
        if mat_map[req_mat].get("alphaMode") not in (None, "OPAQUE"):
            raise RuntimeError(f"GLB {glb_path} {req_mat} must be OPAQUE, got: {mat_map[req_mat]}")

    expected_morphs = ["cheek_puff", "mouth_open", "ear_droop"]
    if len(morph_meshes) < 1 or any(v != expected_morphs for v in morph_meshes.values()):
        raise RuntimeError(f"GLB {glb_path} morph targets mismatch! Got: {morph_meshes}")

    print(
        f"  Verified v3 Authentic GLB {glb_path.name}: {size_mb:.2f} MB | skins={skins} | "
        f"mats={list(mat_map.keys())} | anims({len(anims)})={anims} | morphs={morph_meshes}",
        flush=True,
    )
    return anims


def make_solid_mat(name: str, rgba: tuple[float, float, float, float], emit: bool = False):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    if emit:
        nt.nodes.clear()
        em = nt.nodes.new("ShaderNodeEmission")
        em.inputs["Color"].default_value = rgba
        em.inputs["Strength"].default_value = 1.6
        out = nt.nodes.new("ShaderNodeOutputMaterial")
        nt.links.new(em.outputs["Emission"], out.inputs["Surface"])
    else:
        bsdf = nt.nodes.get("Principled BSDF")
        if bsdf:
            bsdf.inputs["Base Color"].default_value = rgba
            bsdf.inputs["Roughness"].default_value = 0.92
    return m


def add_ref_box(name: str, loc: tuple[float, float, float], scale: tuple[float, float, float], mat, rot_z_deg: float = 0.0):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc)
    b = bpy.context.active_object
    b.name = name
    b.scale = scale
    b.rotation_euler[2] = math.radians(rot_z_deg)
    b.data.materials.append(mat)
    return b


def render_verification_contact_sheet():
    """Render high-res 1920x1080 QA contact sheet featuring:
      - LARGE Foreground Macro Portrait Close-Ups of Classic & Berry (proving Paimon/Nendoroid porcelain smoothness,
        spherized normals, jewel eyes, 3D floating bangs, 3D collar charms, and `cheek_puff=1.0`!)
      - Multi-pose & multi-angle grounding verification (`Sit_PC_Game` wearing `Headset_Prop`, `Sit_Write` side view
        with red y=0 seat line, `Sleep_Bed` side view with red y=0 mattress line & grounded hands, `Lean_Window`
        back-3/4 hood smoothness, `Walk`, and `Wave_Happy` with `ear_droop=1.0` & `mouth_open=1.0`)!
    """
    print("\n=== Rendering High-Res Paimon/Nendoroid QA Verification Contact Sheet ===", flush=True)
    clear_scene()
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 40
    scene.render.resolution_x = 1920
    scene.render.resolution_y = 1080
    scene.render.film_transparent = False

    world = bpy.data.worlds.new("VerifyWorld")
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.94, 0.91, 0.88, 1.0)
        bg.inputs[1].default_value = 1.10
    scene.world = world

    mat_floor = make_solid_mat("FloorMat", (0.86, 0.81, 0.76, 1.0))
    mat_furn = make_solid_mat("FurnMat", (0.76, 0.70, 0.64, 1.0))
    mat_ref_y0 = make_solid_mat("RefLineY0", (0.95, 0.22, 0.20, 1.0), emit=True)
    mat_ref_desk = make_solid_mat("RefLineDesk", (0.15, 0.68, 0.45, 1.0), emit=True)

    bpy.ops.mesh.primitive_plane_add(size=12.0, location=(0.0, 0.0, 0.0))
    bpy.context.active_object.data.materials.append(mat_floor)

    def add_sun(name: str, rot_deg: tuple[float, float, float], energy: float, color=(1.0, 0.97, 0.93)):
        ldata = bpy.data.lights.new(name=name, type="SUN")
        ldata.energy = energy
        ldata.color = color
        ldata.angle = math.radians(22.0)
        lobj = bpy.data.objects.new(name, ldata)
        scene.collection.objects.link(lobj)
        lobj.rotation_euler = tuple(math.radians(a) for a in rot_deg)

    add_sun("KeyLight", (58.0, 0.0, 18.0), 2.25, (1.0, 0.98, 0.94))
    add_sun("FillLight", (72.0, 0.0, -34.0), 1.30, (0.94, 0.96, 1.0))

    # Camera at (-0.05, -4.85, 1.18) looking toward (-0.05, 0.40, 0.72):
    #   - Left Foreground Macro Pedestal (Y = -2.55, X = -0.92 & -0.44): HUGE close-up of Classic & Berry faces/charms!
    #   - Mid Row (Y = 0.05, X = +0.22 & +1.34): Sit_Write Side View (Classic) & Sleep_Bed Side View (Berry)!
    #   - Upper Back Riser (Y = +1.30, Z = +0.76): Lavender Sit_PC_Game + Headset, Berry Sit_PC_Game + Headset,
    #     Classic Lean_Window Back-3/4, Lavender Wave_Happy (ear_droop + mouth_open)!
    placements = [
        # 1) HERO MACRO CLOSE-UPS right in front of camera (Y = -2.55):
        #    - Classic in default (0,0) neutral (proving 100% invisible FacePlate seam & porcelain-smooth 3D face!)
        #    - Berry in (3,0) angry_puff + cheek_puff=1.0 (proving live 4x2 atlas shift + 3D morph target!)
        ("macro_classic", MODELS_OUT_DIR / "mochi_classic.glb", "Idle", 12, Vector((-0.94, -2.55, 0.16)), math.radians(10.0), False, {}, (0, 0)),
        ("macro_berry_puff", MODELS_OUT_DIR / "mochi_berry.glb", "Idle", 24, Vector((-0.44, -2.55, 0.16)), math.radians(-14.0), False, {"cheek_puff": 1.0}, (3, 0)),

        # 2) Mid-right Grounded Side-Profile Verification (Y = 0.05)
        ("classic_sit_side", MODELS_OUT_DIR / "mochi_classic.glb", "Sit_Write", 18, Vector((0.24, 0.05, 0.34)), math.radians(90.0), False, {}, (0, 0)),
        ("berry_sleep_side", MODELS_OUT_DIR / "mochi_berry.glb", "Sleep_Bed", 18, Vector((1.34, 0.05, 0.39)), math.radians(90.0), False, {}, (1, 0)),

        # 3) Upper Back Studio Riser (Y = +1.28, Z = +0.76)
        ("lav_pc_hs", MODELS_OUT_DIR / "mochi_lavender.glb", "Sit_PC_Game", 8, Vector((-1.42, 1.28, 0.76 + 0.36)), math.radians(16.0), True, {}, (2, 0)),
        ("lav_walk", MODELS_OUT_DIR / "mochi_lavender.glb", "Walk", 0, Vector((-0.52, 1.28, 0.76)), math.radians(20.0), False, {}, (0, 0)),
        ("classic_win_b34", MODELS_OUT_DIR / "mochi_classic.glb", "Lean_Window", 15, Vector((0.42, 1.28, 0.76)), math.radians(155.0), False, {}, (0, 0)),
        ("berry_pc_droop", MODELS_OUT_DIR / "mochi_berry.glb", "Wave_Happy", 9, Vector((1.36, 1.28, 0.76)), math.radians(-12.0), True, {"ear_droop": 1.0, "mouth_open": 1.0}, (3, 1)),
    ]

    # Foreground macro close-up pedestal
    add_ref_box("MacroPedestal", (-0.69, -2.55, 0.08), (1.02, 0.44, 0.16), mat_floor)

    # Back studio riser
    add_ref_box("Riser", (0.0, 1.34, 0.38), (3.85, 0.82, 0.76), mat_floor)

    # Upper-left PC Gaming Chair + Desk on riser for Lavender Sit_PC_Game
    bpy.ops.mesh.primitive_cylinder_add(radius=0.13, depth=0.36, location=(-1.42, 1.30, 0.76 + 0.18))
    bpy.context.active_object.data.materials.append(mat_furn)
    add_ref_box("PCSeatLineY0", (-1.42, 1.13, 0.76 + 0.360), (0.36, 0.015, 0.008), mat_ref_y0, 16.0)
    add_ref_box("PCDeskTop", (-1.42 - 0.24 * math.sin(math.radians(16.0)), 1.28 - 0.24 * math.cos(math.radians(16.0)), 0.76 + 0.632), (0.42, 0.20, 0.016), mat_furn, 16.0)
    add_ref_box("PCDeskLine", (-1.42 - 0.24 * math.sin(math.radians(16.0)), 1.28 - 0.24 * math.cos(math.radians(16.0)) - 0.10, 0.76 + 0.640), (0.42, 0.015, 0.008), mat_ref_desk, 16.0)

    # Sit_Write Side-View Stool (Z = 0.340m) + Desk (Z = 0.620m)
    bpy.ops.mesh.primitive_cylinder_add(radius=0.11, depth=0.34, location=(0.21, 0.05, 0.17))
    bpy.context.active_object.data.materials.append(mat_furn)
    add_ref_box("SeatLineY0", (0.26, -0.10, 0.340), (0.44, 0.015, 0.008), mat_ref_y0)
    add_ref_box("DeskTop", (0.24 + 0.29, 0.05, 0.612), (0.22, 0.34, 0.016), mat_furn)
    add_ref_box("DeskLine28", (0.24 + 0.29, -0.13, 0.620), (0.28, 0.015, 0.008), mat_ref_desk)

    # Sleep_Bed Side-View Mattress (Z = 0.390m) + RED y=0.000m line + Pillow
    add_ref_box("Mattress", (1.32, 0.05, 0.195), (1.08, 0.56, 0.39), mat_furn)
    add_ref_box("MattressLineY0", (1.32, -0.24, 0.390), (1.10, 0.015, 0.008), mat_ref_y0)
    add_ref_box("Pillow", (1.34 - 0.52, 0.05, 0.39 + 0.028), (0.28, 0.42, 0.056), mat_floor)

    for tag, glb_path, anim_name, sample_frame, pos, yaw, wear_headset, morph_vals, atlas_cell in placements:
        before_objs = set(scene.objects)
        bpy.ops.import_scene.gltf(filepath=str(glb_path))
        new_objs = [o for o in scene.objects if o not in before_objs]

        for o in new_objs:
            if o.type == "MESH" and o.name.startswith("Headset_Prop"):
                o.hide_render = not wear_headset
                o.hide_viewport = not wear_headset
            if o.type == "MESH" and o.data.shape_keys and morph_vals:
                for sk_name, sk_val in morph_vals.items():
                    if sk_name in o.data.shape_keys.key_blocks:
                        o.data.shape_keys.key_blocks[sk_name].value = sk_val
            if o.type == "MESH" and atlas_cell != (0, 0):
                col_c, row_c = atlas_cell
                fp_slots = {
                    si for si, ms in enumerate(o.material_slots)
                    if ms.material and ms.material.name.startswith("Mat_MochiFacePlate")
                }
                if fp_slots and o.data.uv_layers.active:
                    uv_d = o.data.uv_layers.active.data
                    for poly in o.data.polygons:
                        if poly.material_index in fp_slots:
                            for li in poly.loop_indices:
                                u0, v0 = uv_d[li].uv
                                uv_d[li].uv = (u0 + col_c * 0.25, v0 - row_c * 0.50)

        roots = [o for o in new_objs if o.parent is None]
        arms = [o for o in new_objs if o.type == "ARMATURE"]
        for r in roots:
            r.location = pos
            r.rotation_mode = "XYZ"
            r.rotation_euler = (0.0, 0.0, yaw)

        if arms:
            arm = arms[0]
            if not arm.animation_data:
                arm.animation_data_create()
            matched_act = None
            for strip_track in arm.animation_data.nla_tracks:
                for st in strip_track.strips:
                    if st.action and (
                        strip_track.name.startswith(anim_name)
                        or st.name.startswith(anim_name)
                        or st.action.name.startswith(anim_name)
                    ):
                        matched_act = st.action
            if matched_act is None:
                for act in bpy.data.actions:
                    if act.name == anim_name or act.name.startswith(anim_name):
                        matched_act = act
            for tr in arm.animation_data.nla_tracks:
                tr.mute = True
            if matched_act:
                arm.animation_data.action = matched_act
                scene.frame_set(sample_frame)
                bpy.context.view_layer.update()
                snap = {}
                for pb in arm.pose.bones:
                    snap[pb.name] = (pb.location.copy(), pb.rotation_quaternion.copy(), pb.scale.copy())
                arm.animation_data.action = None
                for bname, (loc, rot, sc) in snap.items():
                    pb = arm.pose.bones[bname]
                    pb.rotation_mode = "QUATERNION"
                    pb.location = loc
                    pb.rotation_quaternion = rot
                    pb.scale = sc

    scene.frame_set(1)
    bpy.context.view_layer.update()

    cam_data = bpy.data.cameras.new("VerifyCam")
    cam_data.lens = 36.0
    cam_obj = bpy.data.objects.new("VerifyCam", cam_data)
    scene.collection.objects.link(cam_obj)
    cam_obj.location = (-0.08, -4.68, 1.16)
    direction = Vector((-0.02, 0.10, 0.72)) - cam_obj.location
    cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam_obj

    out_png = RENDERS_DIR / "mochi_rig_verify.png"
    scene.render.filepath = str(out_png)
    bpy.ops.render.render(write_still=True)
    print(f"Saved Paimon/Nendoroid verification render: {out_png}", flush=True)


def rig_and_export_variant(variant: str, out_glb: Path) -> dict:
    print(f"\n=== Building, Baking & Rigging v3 Authentic Cloud-3D Mochi Variant: {variant} ===", flush=True)
    clear_scene()
    mesh_obj, face_meta, dom_smooth = prepare_and_bake_v3_authentic_mochi(variant, RAW_DIR)
    lm = detect_chibi_landmarks(mesh_obj)

    print(
        f"  Landmarks [{variant}]: hips_z={lm['hips_z']:.3f}, neck_z={lm['neck_z']:.3f}, "
        f"shoulder_x={lm['shoulder_x']:.3f}",
        flush=True,
    )

    arm_obj = build_chibi_armature(variant, lm)
    skin_mesh_100_percent(mesh_obj, arm_obj, lm)
    add_v3_morph_targets_and_soft_normals(mesh_obj, face_meta, lm, dom_smooth)
    build_v3_sleek_headset_prop(mesh_obj, arm_obj, variant, face_meta, lm)

    actions = author_all_8_animations(arm_obj, mesh_obj, lm)
    print(f"  Authored {len(actions)} NLA animations: {actions}", flush=True)

    bpy.ops.export_scene.gltf(
        filepath=str(out_glb),
        export_format="GLB",
        export_yup=True,
        export_animations=True,
        export_animation_mode="NLA_TRACKS",
        export_nla_strips=True,
        export_skins=True,
        export_morph=True,
        export_morph_normal=True,
        export_optimize_animation_size=False,
        export_materials="EXPORT",
    )
    verify_exported_glb_animations(out_glb)
    return face_meta


def _save_variant_calibration(variant: str, fm: dict):
    face_report_path = BASE_DIR / "face_overlay_calibration.json"
    existing = {}
    if face_report_path.exists():
        try:
            existing = json.loads(face_report_path.read_text(encoding="utf-8"))
        except Exception:
            existing = {}
    existing[variant] = {
        k: ([round(float(c), 4) for c in v] if isinstance(v, Vector) else v)
        for k, v in fm.items()
    }
    face_report_path.write_text(json.dumps(existing, indent=2), encoding="utf-8")


def main():
    argv = sys.argv
    step_arg = None
    if "--" in argv:
        extra = argv[argv.index("--") + 1 :]
        if "--step" in extra:
            idx = extra.index("--step")
            if idx + 1 < len(extra):
                step_arg = extra[idx + 1]

    if step_arg is None:
        # Orchestrate each Cycles bake & verification render in its own fresh Blender process
        # to eliminate Blender 4.2 OpenImageIO multithreaded texture-cache teardown races!
        blender_bin = bpy.app.binary_path
        script_path = str(Path(__file__).resolve())
        for step_name in ("classic", "berry", "lavender", "render"):
            cmd = [
                blender_bin,
                "--background",
                "--python-exit-code",
                "1",
                "--python",
                script_path,
                "--",
                "--step",
                step_name,
            ]
            res = subprocess.run(cmd)
            if res.returncode != 0:
                raise RuntimeError(f"Subprocess step '{step_name}' failed with code {res.returncode}")
        print(f"\nSaved v3 Seamless FacePlate 4x2 Atlas calibration report: {BASE_DIR / 'face_overlay_calibration.json'}", flush=True)
        print("\n=== ALL 3 v3 AUTHENTIC CLOUD-3D MOCHI GLBS + VERIFICATION RENDER COMPLETE ===", flush=True)
        return

    if step_arg == "render":
        render_verification_contact_sheet()
        return

    var_map = dict(VARIANTS)
    if step_arg not in var_map:
        raise RuntimeError(f"Unknown --step '{step_arg}'")
    fm = rig_and_export_variant(step_arg, var_map[step_arg])
    _save_variant_calibration(step_arg, fm)


if __name__ == "__main__":
    main()
