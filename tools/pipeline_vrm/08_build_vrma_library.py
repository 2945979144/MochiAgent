import json
import math
import os
import struct
import sys
import numpy as np

sys.path.insert(0, r"d:\MochiAgent\tools\pipeline_vrm")
aud = __import__("02_audition_vrm_candidates")
builder = __import__("07_build_mochi_vrm_variants")

VRMA_RAW_DIR = r"d:\MochiAgent\tools\pipeline_3d\raw\vrm_sources\vrma_raw"
VRMA_OUT_DIR = r"d:\MochiAgent\web\public\models\vrma"
os.makedirs(VRMA_OUT_DIR, exist_ok=True)

# Mochi's exact VRM 1.0 rest hips height (from 04b_measure_scaled_head.py: hips Y = 0.6236m)
MOCHI_REST_HIPS_Y = 0.6236

# Canonical VRM 1.0 54-bone humanoid hierarchy (parent -> children) with normalized identity rotations!
VRM_HUMANOID_PARENTS = {
    "hips": None,
    "spine": "hips",
    "chest": "spine",
    "upperChest": "chest",
    "neck": "upperChest",
    "head": "neck",
    "leftEye": "head",
    "rightEye": "head",
    "leftShoulder": "upperChest",
    "leftUpperArm": "leftShoulder",
    "leftLowerArm": "leftUpperArm",
    "leftHand": "leftLowerArm",
    "leftThumbMetacarpal": "leftHand",
    "leftThumbProximal": "leftThumbMetacarpal",
    "leftThumbDistal": "leftThumbProximal",
    "leftIndexProximal": "leftHand",
    "leftIndexIntermediate": "leftIndexProximal",
    "leftIndexDistal": "leftIndexIntermediate",
    "leftMiddleProximal": "leftHand",
    "leftMiddleIntermediate": "leftMiddleProximal",
    "leftMiddleDistal": "leftMiddleIntermediate",
    "leftRingProximal": "leftHand",
    "leftRingIntermediate": "leftRingProximal",
    "leftRingDistal": "leftRingIntermediate",
    "leftLittleProximal": "leftHand",
    "leftLittleIntermediate": "leftLittleProximal",
    "leftLittleDistal": "leftLittleIntermediate",
    "rightShoulder": "upperChest",
    "rightUpperArm": "rightShoulder",
    "rightLowerArm": "rightUpperArm",
    "rightHand": "rightLowerArm",
    "rightThumbMetacarpal": "rightHand",
    "rightThumbProximal": "rightThumbMetacarpal",
    "rightThumbDistal": "rightThumbProximal",
    "rightIndexProximal": "rightHand",
    "rightIndexIntermediate": "rightIndexProximal",
    "rightIndexDistal": "rightIndexIntermediate",
    "rightMiddleProximal": "rightHand",
    "rightMiddleIntermediate": "rightMiddleProximal",
    "rightMiddleDistal": "rightMiddleIntermediate",
    "rightRingProximal": "rightHand",
    "rightRingIntermediate": "rightRingProximal",
    "rightRingDistal": "rightRingIntermediate",
    "rightLittleProximal": "rightHand",
    "rightLittleIntermediate": "rightLittleProximal",
    "rightLittleDistal": "rightLittleIntermediate",
    "leftUpperLeg": "hips",
    "leftLowerLeg": "leftUpperLeg",
    "leftFoot": "leftLowerLeg",
    "leftToes": "leftFoot",
    "rightUpperLeg": "hips",
    "rightLowerLeg": "rightUpperLeg",
    "rightFoot": "rightLowerLeg",
    "rightToes": "rightFoot",
}

BONE_ORDER = list(VRM_HUMANOID_PARENTS.keys())


def mat3_to_quat(m: np.ndarray) -> np.ndarray:
    tr = m[0, 0] + m[1, 1] + m[2, 2]
    if tr > 0:
        s = math.sqrt(tr + 1.0) * 2.0
        q = np.array([(m[2, 1] - m[1, 2]) / s, (m[0, 2] - m[2, 0]) / s, (m[1, 0] - m[0, 1]) / s, 0.25 * s])
    elif (m[0, 0] > m[1, 1]) and (m[0, 0] > m[2, 2]):
        s = math.sqrt(1.0 + m[0, 0] - m[1, 1] - m[2, 2]) * 2.0
        q = np.array([0.25 * s, (m[0, 1] + m[1, 0]) / s, (m[0, 2] + m[2, 0]) / s, (m[2, 1] - m[1, 2]) / s])
    elif m[1, 1] > m[2, 2]:
        s = math.sqrt(1.0 + m[1, 1] - m[0, 0] - m[2, 2]) * 2.0
        q = np.array([(m[0, 1] + m[1, 0]) / s, 0.25 * s, (m[1, 2] + m[2, 1]) / s, (m[0, 2] - m[2, 0]) / s])
    else:
        s = math.sqrt(1.0 + m[2, 2] - m[0, 0] - m[1, 1]) * 2.0
        q = np.array([(m[0, 2] + m[2, 0]) / s, (m[1, 2] + m[2, 1]) / s, 0.25 * s, (m[1, 0] - m[0, 1]) / s])
    return q / np.linalg.norm(q)


def q_mul(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    """Broadcastable quaternion product (..., 4) [x, y, z, w]."""
    ax, ay, az, aw = a[..., 0], a[..., 1], a[..., 2], a[..., 3]
    bx, by, bz, bw = b[..., 0], b[..., 1], b[..., 2], b[..., 3]
    out = np.stack(
        [
            aw * bx + ax * bw + ay * bz - az * by,
            aw * by - ax * bz + ay * bw + az * bx,
            aw * bz + ax * by - ay * bx + az * bw,
            aw * bw - ax * bx - ay * by - az * bz,
        ],
        axis=-1,
    )
    nrm = np.linalg.norm(out, axis=-1, keepdims=True)
    return out / np.maximum(nrm, 1e-8)


def q_inv(q: np.ndarray) -> np.ndarray:
    out = q.copy()
    out[..., :3] *= -1.0
    return out


def q_euler_xyz(rx_deg: float, ry_deg: float, rz_deg: float) -> np.ndarray:
    hx, hy, hz = math.radians(rx_deg) * 0.5, math.radians(ry_deg) * 0.5, math.radians(rz_deg) * 0.5
    qx = np.array([math.sin(hx), 0.0, 0.0, math.cos(hx)], dtype=np.float64)
    qy = np.array([0.0, math.sin(hy), 0.0, math.cos(hy)], dtype=np.float64)
    qz = np.array([0.0, 0.0, math.sin(hz), math.cos(hz)], dtype=np.float64)
    return q_mul(qz, q_mul(qy, qx))


def ensure_hemisphere_continuity(quats: np.ndarray) -> np.ndarray:
    """Ensure consecutive quaternion keyframes stay in the same double-cover hemisphere so linear/slerp never flips 360 deg!"""
    out = quats.copy()
    for i in range(1, len(out)):
        if float(np.dot(out[i - 1], out[i])) < 0.0:
            out[i] = -out[i]
    return out


def smooth_loop_closure_quats(quats: np.ndarray, blend_frames: int = 4) -> np.ndarray:
    """Gently close the final few frames toward frame 0 for seamless looping clips."""
    out = ensure_hemisphere_continuity(quats)
    if len(out) <= blend_frames * 2:
        return out
    q0 = out[0].copy()
    if float(np.dot(out[-1], q0)) < 0.0:
        q0 = -q0
    for k in range(blend_frames):
        idx = len(out) - blend_frames + k
        alpha = (k + 1) / float(blend_frames)
        blended = (1.0 - alpha) * out[idx] + alpha * q0
        out[idx] = blended / max(np.linalg.norm(blended), 1e-8)
    return ensure_hemisphere_continuity(out)


def load_normalized_mocap(raw_fname: str):
    """Parse a raw .vrma clip and convert ALL bone tracks into normalized VRM 1.0 T-pose space + Mochi hip scale!"""
    path = os.path.join(VRMA_RAW_DIR, raw_fname)
    doc, blob = aud.load_glb(path)
    wm = aud.compute_world_matrices(doc)
    ext = doc["extensions"]["VRMC_vrm_animation"]
    hb = ext["humanoid"]["humanBones"]

    node_to_bone = {info["node"]: bname for bname, info in hb.items() if info and "node" in info}
    bone_world_mat = {bname: wm[info["node"]] for bname, info in hb.items() if info and "node" in info}

    parents_in_doc = {}
    for i, nd in enumerate(doc["nodes"]):
        for c in nd.get("children", []):
            parents_in_doc[c] = i

    hips_ni = hb["hips"]["node"]
    hips_parent_ni = parents_in_doc.get(hips_ni)
    hips_parent_wm = wm[hips_parent_ni] if hips_parent_ni is not None else np.eye(4, dtype=np.float64)
    rest_hips_y = float(wm[hips_ni][1, 3])
    hip_scale = MOCHI_REST_HIPS_Y / max(rest_hips_y, 1e-4)

    anim = doc["animations"][0]
    samplers = anim["samplers"]

    rot_tracks = {}  # boneName -> (times, quats_Nx4)
    hips_trans = None  # (times, pos_Nx3 in Mochi scale!)

    for ch in anim["channels"]:
        ni = ch["target"].get("node")
        t_path = ch["target"].get("path")
        if ni not in node_to_bone:
            continue
        bname = node_to_bone[ni]
        samp = samplers[ch["sampler"]]
        times = aud.read_accessor(doc, blob, samp["input"]).astype(np.float64)
        vals = aud.read_accessor(doc, blob, samp["output"]).astype(np.float64)

        if t_path == "translation" and bname == "hips":
            ones = np.ones((len(vals), 1), dtype=np.float64)
            w_vals = (hips_parent_wm @ np.hstack([vals, ones]).T).T[:, :3]
            hips_trans = (times, w_vals * hip_scale)
        elif t_path == "rotation":
            # Replicate VRMAnimationLoaderPlugin._parseAnimation exact normalization formula:
            # q_norm = q_parent_rest_world * q_raw * q_bone_rest_world^{-1}
            p_bname = VRM_HUMANOID_PARENTS.get(bname)
            while p_bname is not None and p_bname not in bone_world_mat:
                p_bname = VRM_HUMANOID_PARENTS.get(p_bname)
            p_wm = bone_world_mat[p_bname] if p_bname is not None else hips_parent_wm

            q_bone_inv = q_inv(mat3_to_quat(bone_world_mat[bname][:3, :3]))
            q_parent = mat3_to_quat(p_wm[:3, :3])
            q_norm = q_mul(q_parent[None, :], q_mul(vals, q_bone_inv[None, :]))
            rot_tracks[bname] = (times, ensure_hemisphere_continuity(q_norm))

    # Determine unified duration & reference time grid
    ref_times = None
    for t, _ in rot_tracks.values():
        if ref_times is None or len(t) > len(ref_times):
            ref_times = t.copy()

    return {
        "ref_times": ref_times,
        "rot_tracks": rot_tracks,
        "hips_trans": hips_trans,
    }


def export_clean_vrma(
    out_fname: str,
    rot_tracks: dict,
    hips_trans: tuple,
    preset_expr_tracks: dict = None,
):
    """Write a canonical VRM 1.0 VRMC_vrm_animation (.vrma) GLB file with specVersion='1.0'."""
    # Canonical skeleton nodes in BONE_ORDER with Mochi's rest hips height
    bone_to_idx = {b: i for i, b in enumerate(BONE_ORDER)}
    children_map = {i: [] for i in range(len(BONE_ORDER))}
    for b, p in VRM_HUMANOID_PARENTS.items():
        if p is not None:
            children_map[bone_to_idx[p]].append(bone_to_idx[b])

    # Reasonable normalized rest bone offsets (only restHipsPosition.y is used by VRMAnimationLoaderPlugin!)
    default_rel_t = {
        "hips": [0.0, MOCHI_REST_HIPS_Y, 0.0],
        "spine": [0.0, 0.06, 0.0],
        "chest": [0.0, 0.09, 0.0],
        "upperChest": [0.0, 0.08, 0.0],
        "neck": [0.0, 0.08, 0.0],
        "head": [0.0, 0.05, 0.0],
        "leftEye": [0.02, 0.05, 0.04],
        "rightEye": [-0.02, 0.05, 0.04],
        "leftShoulder": [0.02, 0.06, 0.0],
        "leftUpperArm": [0.06, 0.0, 0.0],
        "leftLowerArm": [0.15, 0.0, 0.0],
        "leftHand": [0.14, 0.0, 0.0],
        "rightShoulder": [-0.02, 0.06, 0.0],
        "rightUpperArm": [-0.06, 0.0, 0.0],
        "rightLowerArm": [-0.15, 0.0, 0.0],
        "rightHand": [-0.14, 0.0, 0.0],
        "leftUpperLeg": [0.055, -0.03, 0.0],
        "leftLowerLeg": [0.0, -0.24, 0.0],
        "leftFoot": [0.0, -0.26, 0.0],
        "leftToes": [0.0, -0.04, 0.06],
        "rightUpperLeg": [-0.055, -0.03, 0.0],
        "rightLowerLeg": [0.0, -0.24, 0.0],
        "rightFoot": [0.0, -0.26, 0.0],
        "rightToes": [0.0, -0.04, 0.06],
    }

    nodes = []
    for i, b in enumerate(BONE_ORDER):
        nd = {
            "name": b,
            "translation": default_rel_t.get(b, [0.015 if "left" in b else -0.015, 0.0, 0.0]),
            "rotation": [0.0, 0.0, 0.0, 1.0],
            "scale": [1.0, 1.0, 1.0],
        }
        if children_map[i]:
            nd["children"] = children_map[i]
        nodes.append(nd)

    scene_roots = [0]
    expr_ext = {}
    if preset_expr_tracks:
        preset_map = {}
        for ename in preset_expr_tracks:
            ei = len(nodes)
            nodes.append({"name": f"Expr_{ename}", "translation": [0.0, 0.0, 0.0]})
            scene_roots.append(ei)
            preset_map[ename] = {"node": ei}
        expr_ext["preset"] = preset_map

    packer = builder.BinaryPacker()
    samplers = []
    channels = []

    time_acc_cache = {}

    def get_time_acc(t_arr: np.ndarray) -> int:
        key = (len(t_arr), round(float(t_arr[0]), 6), round(float(t_arr[-1]), 6))
        if key not in time_acc_cache:
            time_acc_cache[key] = packer.add_accessor(
                t_arr.astype(np.float32), 5126, "SCALAR", with_minmax=True
            )
        return time_acc_cache[key]

    # 1) Hips translation channel
    if hips_trans is not None:
        ht_times, ht_vals = hips_trans
        in_acc = get_time_acc(ht_times)
        out_acc = packer.add_accessor(ht_vals.astype(np.float32), 5126, "VEC3", with_minmax=True)
        s_idx = len(samplers)
        samplers.append({"input": in_acc, "interpolation": "LINEAR", "output": out_acc})
        channels.append({"sampler": s_idx, "target": {"node": bone_to_idx["hips"], "path": "translation"}})

    # 2) Humanoid rotation channels
    used_human_bones = {"hips": {"node": bone_to_idx["hips"]}}
    for b in BONE_ORDER:
        if b not in rot_tracks:
            continue
        r_times, r_quats = rot_tracks[b]
        r_quats = ensure_hemisphere_continuity(r_quats)
        in_acc = get_time_acc(r_times)
        out_acc = packer.add_accessor(r_quats.astype(np.float32), 5126, "VEC4")
        s_idx = len(samplers)
        samplers.append({"input": in_acc, "interpolation": "LINEAR", "output": out_acc})
        channels.append({"sampler": s_idx, "target": {"node": bone_to_idx[b], "path": "rotation"}})
        used_human_bones[b] = {"node": bone_to_idx[b]}

    # 3) Optional expression weight channels (VRMA encodes expression weight in node translation.x!)
    if preset_expr_tracks:
        for ename, (e_times, e_weights) in preset_expr_tracks.items():
            e_ni = expr_ext["preset"][ename]["node"]
            vec3_vals = np.zeros((len(e_weights), 3), dtype=np.float32)
            vec3_vals[:, 0] = np.clip(e_weights, 0.0, 1.0)
            in_acc = get_time_acc(e_times)
            out_acc = packer.add_accessor(vec3_vals, 5126, "VEC3", with_minmax=True)
            s_idx = len(samplers)
            samplers.append({"input": in_acc, "interpolation": "LINEAR", "output": out_acc})
            channels.append({"sampler": s_idx, "target": {"node": e_ni, "path": "translation"}})

    bin_bytes = packer.finalize()
    vrma_ext_obj = {
        "specVersion": "1.0",
        "humanoid": {"humanBones": used_human_bones},
    }
    if expr_ext:
        vrma_ext_obj["expressions"] = expr_ext

    doc = {
        "asset": {"generator": "MochiAgent v4+ VRMA Mocap Calibration Pipeline", "version": "2.0"},
        "scene": 0,
        "scenes": [{"nodes": scene_roots}],
        "nodes": nodes,
        "animations": [{"name": os.path.splitext(out_fname)[0], "samplers": samplers, "channels": channels}],
        "accessors": packer.accessors,
        "bufferViews": packer.buffer_views,
        "buffers": [{"byteLength": len(bin_bytes)}],
        "extensionsUsed": ["VRMC_vrm_animation"],
        "extensions": {"VRMC_vrm_animation": vrma_ext_obj},
    }

    out_path = os.path.join(VRMA_OUT_DIR, out_fname)
    builder.save_glb(doc, bin_bytes, out_path)
    dur = float(hips_trans[0][-1]) if hips_trans else 0.0
    print(f"Exported {out_fname:22s} | dur={dur:5.2f}s | tracks={len(channels):2d} | size={os.path.getsize(out_path)/1024:6.1f} KB")


def layer_const_offset(rot_tracks: dict, ref_times: np.ndarray, bone: str, rx=0.0, ry=0.0, rz=0.0, pre: bool = True):
    """Layer a constant Euler rotation offset onto an existing mocap rotation track (preserving 100% of mocap micro-motion!)."""
    q_off = q_euler_xyz(rx, ry, rz)
    if bone in rot_tracks:
        t, q_base = rot_tracks[bone]
        q_new = q_mul(q_off[None, :], q_base) if pre else q_mul(q_base, q_off[None, :])
        rot_tracks[bone] = (t, ensure_hemisphere_continuity(q_new))
    else:
        q_arr = np.tile(q_off[None, :], (len(ref_times), 1))
        rot_tracks[bone] = (ref_times.copy(), q_arr)


def set_dynamic_pose_layered_on_delta(
    rot_tracks: dict,
    bone: str,
    q_target_series: np.ndarray,
    mocap_influence: float = 0.35,
):
    """Extract pure organic micro-motion delta from mocap track (q_delta = q_mocap * q_mocap_mean^{-1}) and layer onto target pose series!"""
    t, q_orig = rot_tracks[bone]
    q0_inv = q_inv(q_orig[0])
    q_delta = q_mul(q_orig, q0_inv[None, :])
    # Scale delta angle by mocap_influence via slerp-like lerp toward identity
    id_q = np.array([0.0, 0.0, 0.0, 1.0], dtype=np.float64)
    q_scaled_delta = (1.0 - mocap_influence) * id_q[None, :] + mocap_influence * q_delta
    q_scaled_delta /= np.maximum(np.linalg.norm(q_scaled_delta, axis=-1, keepdims=True), 1e-8)
    q_final = q_mul(q_target_series, q_scaled_delta)
    rot_tracks[bone] = (t, ensure_hemisphere_continuity(q_final))


def center_standing_hips(hips_trans: tuple, seamless_loop: bool = False):
    t, pos = hips_trans
    p = pos.copy()
    # Center mean X and Z around 0 so standing clips don't offset from anchor, keep natural mocap sway!
    p[:, 0] -= float(np.mean(p[:, 0]))
    p[:, 2] -= float(np.mean(p[:, 2]))
    if seamless_loop and len(p) > 8:
        for k in range(4):
            idx = len(p) - 4 + k
            a = (k + 1) / 4.0
            p[idx] = (1.0 - a) * p[idx] + a * p[0]
    return (t, p)


def apply_graceful_finger_curl(rot_tracks: dict, ref_times: np.ndarray, strength: float = 1.0):
    """Add a soft, natural feminine finger curl cascade so fingers never look stiffly splayed straight out."""
    # Left hand curls inward via negative Z rotation Rz(-theta); Right hand curls inward via positive Z rotation Rz(+theta).
    finger_cascade = [
        ("Index", 12.0, 11.0, 8.0, -3.0),
        ("Middle", 16.0, 14.0, 10.0, 0.0),
        ("Ring", 19.0, 17.0, 12.0, +2.5),
        ("Little", 22.0, 19.0, 13.0, +5.0),
    ]
    for side, z_sign, y_sign in [("left", -1.0, -1.0), ("right", +1.0, +1.0)]:
        for fname, c_prox, c_inter, c_dist, splay_y in finger_cascade:
            layer_const_offset(
                rot_tracks, ref_times, f"{side}{fname}Proximal",
                rx=0.0, ry=y_sign * splay_y * strength, rz=z_sign * c_prox * strength, pre=False
            )
            layer_const_offset(
                rot_tracks, ref_times, f"{side}{fname}Intermediate",
                rx=0.0, ry=0.0, rz=z_sign * c_inter * strength, pre=False
            )
            layer_const_offset(
                rot_tracks, ref_times, f"{side}{fname}Distal",
                rx=0.0, ry=0.0, rz=z_sign * c_dist * strength, pre=False
            )
        # Soft relaxed thumb posture
        layer_const_offset(rot_tracks, ref_times, f"{side}ThumbProximal", rx=0.0, ry=y_sign * 10.0 * strength, rz=z_sign * 8.0 * strength, pre=False)
        layer_const_offset(rot_tracks, ref_times, f"{side}ThumbDistal", rx=0.0, ry=y_sign * 8.0 * strength, rz=z_sign * 10.0 * strength, pre=False)


def main():
    # =========================================================================
    # 1. idle_relax.vrma (from tk_Relax.vrma + graceful relaxed feminine fingers!)
    # =========================================================================
    mc = load_normalized_mocap("tk_Relax.vrma")
    rots = {b: (t.copy(), q.copy()) for b, (t, q) in mc["rot_tracks"].items()}
    apply_graceful_finger_curl(rots, mc["ref_times"], strength=0.95)
    rots = {b: (t, smooth_loop_closure_quats(q, 4)) for b, (t, q) in rots.items()}
    export_clean_vrma("idle_relax.vrma", rots, center_standing_hips(mc["hips_trans"], seamless_loop=True))

    # =========================================================================
    # 2. idle_look_around.vrma (from tk_LookAround.vrma + graceful relaxed feminine fingers!)
    # =========================================================================
    mc = load_normalized_mocap("tk_LookAround.vrma")
    rots = {b: (t.copy(), q.copy()) for b, (t, q) in mc["rot_tracks"].items()}
    apply_graceful_finger_curl(rots, mc["ref_times"], strength=0.95)
    rots = {b: (t, smooth_loop_closure_quats(q, 4)) for b, (t, q) in rots.items()}
    export_clean_vrma("idle_look_around.vrma", rots, center_standing_hips(mc["hips_trans"], seamless_loop=True))

    # =========================================================================
    # 3. idle_maid.vrma (from elm_idle-maid.vrma)
    # =========================================================================
    mc = load_normalized_mocap("elm_idle-maid.vrma")
    rots = {b: (t, smooth_loop_closure_quats(q, 3)) for b, (t, q) in mc["rot_tracks"].items()}
    export_clean_vrma("idle_maid.vrma", rots, center_standing_hips(mc["hips_trans"], seamless_loop=True))

    # =========================================================================
    # 4. walk.vrma (from ekza_walk.vrma — CRITICAL: strip X/Z forward drift, keep Y bounce & hip sway!)
    # =========================================================================
    mc = load_normalized_mocap("ekza_walk.vrma")
    wt, wp = mc["hips_trans"]
    wp_clean = wp.copy()
    # Remove any linear start->end drift in X and Z, then center mean X=0, Z=0!
    tau = (wt - wt[0]) / max(float(wt[-1] - wt[0]), 1e-5)
    for axis in (0, 2):
        drift = (wp_clean[-1, axis] - wp_clean[0, axis]) * tau
        wp_clean[:, axis] -= drift
        wp_clean[:, axis] -= float(np.mean(wp_clean[:, axis]))
    # Ensure exact Y loop continuity & gently damp hip swing/bounce (0.68x) so skirt sways smoothly without flaring up!
    wp_clean[:, 1] -= (wp_clean[-1, 1] - wp_clean[0, 1]) * tau
    y_mean = float(np.mean(wp_clean[:, 1]))
    wp_clean[:, 0] *= 0.65
    wp_clean[:, 1] = y_mean + (wp_clean[:, 1] - y_mean) * 0.68
    rots_walk = {b: (t.copy(), q.copy()) for b, (t, q) in mc["rot_tracks"].items()}
    apply_graceful_finger_curl(rots_walk, mc["ref_times"], strength=0.85)
    rots_walk = {b: (t, smooth_loop_closure_quats(q, 3)) for b, (t, q) in rots_walk.items()}
    export_clean_vrma("walk.vrma", rots_walk, (wt, wp_clean))

    # =========================================================================
    # 5. sit_idle.vrma (from elm_idle-sitting.vrma — calibrated for 0.36m chair seat at local Y ~ 0.0!)
    # =========================================================================
    # In elm_idle-sitting.vrma, thighs were only lifted -39 deg (barstool perch) and hips Y was standing height.
    # For Mochi seated on a 0.34m-0.36m chair (avatar origin at seat top Y=0.36m):
    #   - Buttocks bottom rests at local Y = 0.00m -> hips bone center at local Y = +0.082m!
    #   - Deepening thigh lift by -40 deg (to ~-79 deg horizontal thigh!) and knee bend by +16 deg (to ~+84 deg vertical shin!)
    #     keeps feet at local Y ~ -0.33m (world Y ~ +0.03m right above floor!) while preserving 100% of real mocap breathing & leg sway!
    mc_sit = load_normalized_mocap("elm_idle-sitting.vrma")
    st, sp = mc_sit["hips_trans"]
    sp_chair = np.zeros_like(sp)
    sp_chair[:, 0] = sp[:, 0] - float(np.mean(sp[:, 0]))
    sp_chair[:, 1] = 0.082 + (sp[:, 1] - float(np.mean(sp[:, 1])))
    sp_chair[:, 2] = -0.020 + (sp[:, 2] - float(np.mean(sp[:, 2])))

    rots_sit_idle = {b: (t.copy(), q.copy()) for b, (t, q) in mc_sit["rot_tracks"].items()}
    layer_const_offset(rots_sit_idle, st, "leftUpperLeg", rx=-40.0, ry=0.0, rz=0.0, pre=True)
    layer_const_offset(rots_sit_idle, st, "rightUpperLeg", rx=-40.0, ry=0.0, rz=0.0, pre=True)
    layer_const_offset(rots_sit_idle, st, "leftLowerLeg", rx=+16.0, ry=0.0, rz=0.0, pre=True)
    layer_const_offset(rots_sit_idle, st, "rightLowerLeg", rx=+16.0, ry=0.0, rz=0.0, pre=True)
    rots_sit_idle = {b: (t, smooth_loop_closure_quats(q, 3)) for b, (t, q) in rots_sit_idle.items()}
    export_clean_vrma("sit_idle.vrma", rots_sit_idle, (st, sp_chair))

    # =========================================================================
    # 6. sit_write.vrma (desk interactPos=[-1.25, 0.34, 1.0], yaw=-pi/2 -> Hands world Y in [0.655, 0.670], X <= -1.50 ON TOP of notebook!)
    # =========================================================================
    sp_desk = sp_chair.copy()
    sp_desk[:, 2] = +0.025 + (sp[:, 2] - float(np.mean(sp[:, 2])))
    rots_write = {b: (t.copy(), q.copy()) for b, (t, q) in rots_sit_idle.items()}
    # Natural seated forward study lean looking at notebook
    layer_const_offset(rots_write, st, "spine", rx=+9.0, ry=0.0, rz=0.0)
    layer_const_offset(rots_write, st, "chest", rx=+6.0, ry=0.0, rz=0.0)
    layer_const_offset(rots_write, st, "upperChest", rx=+5.0, ry=0.0, rz=0.0)
    layer_const_offset(rots_write, st, "neck", rx=+9.0, ry=0.0, rz=0.0)
    layer_const_offset(rots_write, st, "head", rx=+11.0, ry=-4.0, rz=0.0)

    # Left arm & forearm lifted above 0.63m desktop (world Hand Y in 0.655..0.670m, X <= -1.50m) steadying open notebook
    ph = 2.0 * np.pi * (st / float(st[-1]))
    q_sh_neutral = np.array([q_euler_xyz(0.0, 0.0, 0.0) for _ in ph])
    set_dynamic_pose_layered_on_delta(rots_write, "leftShoulder", q_sh_neutral, 0.15)
    set_dynamic_pose_layered_on_delta(rots_write, "rightShoulder", q_sh_neutral, 0.15)

    # Note: apply Rz(+up_deg) FIRST, then Ry(-fwd_deg) so the arm lifts in world Y compensating for the +20deg forward torso lean!
    q_lu_w = np.array([q_mul(q_euler_xyz(0.0, -52.0, 0.0), q_euler_xyz(4.0, 0.0, +15.0)) for _ in ph])
    q_ll_w = np.array([q_mul(q_euler_xyz(0.0, -34.0, 0.0), q_euler_xyz(0.0, 0.0, +12.0)) for _ in ph])
    q_lh_w = np.array([q_euler_xyz(4.0, -6.0, -8.0) for _ in ph])
    set_dynamic_pose_layered_on_delta(rots_write, "leftUpperArm", q_lu_w, 0.08)
    set_dynamic_pose_layered_on_delta(rots_write, "leftLowerArm", q_ll_w, 0.08)
    set_dynamic_pose_layered_on_delta(rots_write, "leftHand", q_lh_w, 0.08)

    # Right arm & hand lifted above 0.63m desktop (world Hand Y in 0.655..0.670m, X <= -1.50m) performing handwriting strokes!
    q_ru_w = np.array([
        q_mul(q_euler_xyz(0.0, +54.0 + 2.5 * math.sin(p), 0.0), q_euler_xyz(4.0, 0.0, -15.5 + 0.5 * math.cos(2 * p)))
        for p in ph
    ])
    q_rl_w = np.array([
        q_mul(q_euler_xyz(0.0, +38.0 + 4.0 * math.cos(p), 0.0), q_euler_xyz(0.0, 0.0, -12.5 + 0.6 * math.sin(3 * p)))
        for p in ph
    ])
    q_rh_w = np.array([
        q_euler_xyz(4.0 + 2.5 * math.sin(3 * p), +8.0 + 4.0 * math.cos(2 * p), +8.0 + 1.5 * math.sin(4 * p))
        for p in ph
    ])
    set_dynamic_pose_layered_on_delta(rots_write, "rightUpperArm", q_ru_w, 0.08)
    set_dynamic_pose_layered_on_delta(rots_write, "rightLowerArm", q_rl_w, 0.08)
    set_dynamic_pose_layered_on_delta(rots_write, "rightHand", q_rh_w, 0.08)
    apply_graceful_finger_curl(rots_write, st, strength=0.82)
    rots_write = {b: (t, smooth_loop_closure_quats(q, 3)) for b, (t, q) in rots_write.items()}
    export_clean_vrma("sit_write.vrma", rots_write, (st, sp_desk))

    # =========================================================================
    # 7. sit_pc_game.vrma (pc_desk interactPos=[1.31, 0.36, 0.55], yaw=+pi/2 -> Hands world Y in [0.680, 0.700], X >= 1.56 ON TOP of WASD & mouse!)
    # =========================================================================
    rots_pc = {b: (t.copy(), q.copy()) for b, (t, q) in rots_sit_idle.items()}
    # Focused gamer forward posture
    layer_const_offset(rots_pc, st, "spine", rx=+6.0, ry=0.0, rz=0.0)
    layer_const_offset(rots_pc, st, "chest", rx=+5.0, ry=0.0, rz=0.0)
    layer_const_offset(rots_pc, st, "upperChest", rx=+4.0, ry=0.0, rz=0.0)
    set_dynamic_pose_layered_on_delta(rots_pc, "leftShoulder", q_sh_neutral, 0.15)
    set_dynamic_pose_layered_on_delta(rots_pc, "rightShoulder", q_sh_neutral, 0.15)
    q_head_pc = np.array([
        q_euler_xyz(-5.0 + 2.2 * math.sin(2 * p), 3.8 * math.sin(p + 0.4), 2.0 * math.cos(p))
        for p in ph
    ])
    set_dynamic_pose_layered_on_delta(rots_pc, "head", q_head_pc, 0.45)

    # Both arms & forearms elevated cleanly above 0.65m PC desktop (LHand Y in 0.685..0.700m, RHand Y in 0.680..0.695m, X >= 1.56m)!
    q_lu_pc = np.array([q_mul(q_euler_xyz(0.0, -52.0, 0.0), q_euler_xyz(2.0, 0.0, +11.5)) for _ in ph])
    q_ll_pc = np.array([q_mul(q_euler_xyz(0.0, -34.0, 0.0), q_euler_xyz(0.0, 0.0, +12.5 + 0.6 * math.sin(3 * p))) for p in ph])
    q_lh_pc = np.array([q_euler_xyz(3.0 + 1.8 * math.sin(4 * p), -4.0, -8.0) for p in ph])
    set_dynamic_pose_layered_on_delta(rots_pc, "leftUpperArm", q_lu_pc, 0.08)
    set_dynamic_pose_layered_on_delta(rots_pc, "leftLowerArm", q_ll_pc, 0.08)
    set_dynamic_pose_layered_on_delta(rots_pc, "leftHand", q_lh_pc, 0.08)

    q_ru_pc = np.array([q_mul(q_euler_xyz(0.0, +50.0 + 2.0 * math.sin(2 * p), 0.0), q_euler_xyz(2.0, 0.0, -11.5)) for p in ph])
    q_rl_pc = np.array([q_mul(q_euler_xyz(0.0, +30.0 + 3.2 * math.cos(2 * p + 0.6), 0.0), q_euler_xyz(0.0, 0.0, -12.0)) for p in ph])
    q_rh_pc = np.array([q_euler_xyz(3.0, +4.0 + 2.5 * math.sin(3 * p), +8.0) for p in ph])
    set_dynamic_pose_layered_on_delta(rots_pc, "rightUpperArm", q_ru_pc, 0.08)
    set_dynamic_pose_layered_on_delta(rots_pc, "rightLowerArm", q_rl_pc, 0.08)
    set_dynamic_pose_layered_on_delta(rots_pc, "rightHand", q_rh_pc, 0.08)
    apply_graceful_finger_curl(rots_pc, st, strength=0.85)
    rots_pc = {b: (t, smooth_loop_closure_quats(q, 3)) for b, (t, q) in rots_pc.items()}
    export_clean_vrma("sit_pc_game.vrma", rots_pc, (st, sp_desk))

    # =========================================================================
    # 8. sit_cushion.vrma (low floor cushion interactPos Y=0.12m -> legs extended cozily forward on rug, zero floor sink!)
    # =========================================================================
    rots_cush = {b: (t.copy(), q.copy()) for b, (t, q) in mc_sit["rot_tracks"].items()}
    sp_cush = sp_chair.copy()
    sp_cush[:, 1] = 0.082 + (sp[:, 1] - float(np.mean(sp[:, 1])))
    # Recline slightly cozy-relaxed (-4 deg spine) with thighs lifted (-98 deg) & soft knee bend (+12 deg) so heels rest right on rug at world Y ~ +0.01m!
    layer_const_offset(rots_cush, st, "spine", rx=-4.0, ry=0.0, rz=0.0)
    q_lul_c = np.array([q_euler_xyz(-98.0 + 1.5 * math.sin(p), +9.0, -4.0) for p in ph])
    q_rul_c = np.array([q_euler_xyz(-98.0 - 1.5 * math.sin(p), -9.0, +4.0) for p in ph])
    q_lll_c = np.array([q_euler_xyz(+11.0 + 2.0 * math.sin(p), 0.0, 0.0) for p in ph])
    q_rll_c = np.array([q_euler_xyz(+11.0 - 2.0 * math.sin(p), 0.0, 0.0) for p in ph])
    q_lf_c = np.array([q_euler_xyz(+6.0 + 5.0 * math.sin(p), 0.0, 0.0) for p in ph])
    q_rf_c = np.array([q_euler_xyz(+6.0 - 5.0 * math.sin(p), 0.0, 0.0) for p in ph])
    set_dynamic_pose_layered_on_delta(rots_cush, "leftUpperLeg", q_lul_c, 0.15)
    set_dynamic_pose_layered_on_delta(rots_cush, "rightUpperLeg", q_rul_c, 0.15)
    set_dynamic_pose_layered_on_delta(rots_cush, "leftLowerLeg", q_lll_c, 0.15)
    set_dynamic_pose_layered_on_delta(rots_cush, "rightLowerLeg", q_rll_c, 0.15)
    set_dynamic_pose_layered_on_delta(rots_cush, "leftFoot", q_lf_c, 0.15)
    set_dynamic_pose_layered_on_delta(rots_cush, "rightFoot", q_rf_c, 0.15)
    rots_cush = {b: (t, smooth_loop_closure_quats(q, 3)) for b, (t, q) in rots_cush.items()}
    export_clean_vrma("sit_cushion.vrma", rots_cush, (st, sp_cush))

    # =========================================================================
    # 9. lean_window.vrma (layered on tk_Relax.vrma + gentle forward window-sill lean & skyward moon gaze!)
    # =========================================================================
    mc_rel = load_normalized_mocap("tk_Relax.vrma")
    rt, rp = center_standing_hips(mc_rel["hips_trans"], seamless_loop=True)
    ph_r = 2.0 * np.pi * (rt / float(rt[-1]))
    rots_win = {b: (t.copy(), q.copy()) for b, (t, q) in mc_rel["rot_tracks"].items()}
    layer_const_offset(rots_win, rt, "spine", rx=+9.0, ry=0.0, rz=0.0)
    layer_const_offset(rots_win, rt, "chest", rx=+7.0, ry=0.0, rz=0.0)
    layer_const_offset(rots_win, rt, "neck", rx=-8.0, ry=0.0, rz=0.0)
    layer_const_offset(rots_win, rt, "head", rx=-11.0, ry=3.0, rz=2.0)

    # Forearms resting peacefully on window sill in front of her chest (~Y=0.72m)
    q_lu_win = np.array([q_euler_xyz(8.0, -34.0, -56.0) for _ in ph_r])
    q_ll_win = np.array([q_euler_xyz(14.0, -68.0, 14.0) for _ in ph_r])
    q_ru_win = np.array([q_euler_xyz(8.0, +34.0, +56.0) for _ in ph_r])
    q_rl_win = np.array([q_euler_xyz(14.0, +68.0, -14.0) for _ in ph_r])
    set_dynamic_pose_layered_on_delta(rots_win, "leftUpperArm", q_lu_win, 0.25)
    set_dynamic_pose_layered_on_delta(rots_win, "leftLowerArm", q_ll_win, 0.25)
    set_dynamic_pose_layered_on_delta(rots_win, "rightUpperArm", q_ru_win, 0.25)
    set_dynamic_pose_layered_on_delta(rots_win, "rightLowerArm", q_rl_win, 0.25)
    apply_graceful_finger_curl(rots_win, rt, strength=0.85)
    rots_win = {b: (t, smooth_loop_closure_quats(q, 4)) for b, (t, q) in rots_win.items()}
    export_clean_vrma("lean_window.vrma", rots_win, (rt, rp))

    # =========================================================================
    # 10. sleep_bed.vrma (CRITICAL: horizontal supine on 0.39m mattress, head toward -Z at interactYaw=0, arms resting softly on tummy/mattress, eyes closed!)
    # =========================================================================
    mc_slp = load_normalized_mocap("tk_Relax.vrma")
    bt = mc_slp["ref_times"]
    ph_b = 2.0 * np.pi * (bt / float(bt[-1]))
    rots_bed = {b: (t.copy(), q.copy()) for b, (t, q) in mc_slp["rot_tracks"].items()}

    # Supine hips orientation: Rx(-89 deg) lays spine/head along -Z (toward pillow at Z ~ -1.55!), face along +Y (up), feet along +Z!
    q_hips_bed = np.array([
        q_euler_xyz(-89.0 + 0.4 * math.sin(p), 0.5 * math.sin(p), 1.5)
        for p in ph_b
    ])
    set_dynamic_pose_layered_on_delta(rots_bed, "hips", q_hips_bed, 0.12)

    # Back resting right on mattress (local Y ~ 0.00m -> hips center at local Y = +0.082m, subtle breathing lift +-2mm!)
    bp = np.zeros((len(bt), 3), dtype=np.float64)
    bp[:, 0] = 0.0
    bp[:, 1] = 0.082 + 0.0025 * np.sin(ph_b)
    bp[:, 2] = -0.055  # positions head crown right on pillow at Z ~ -1.55 and feet well inside bed!

    # Organic peaceful chest/spine breathing + elevated pillow prop (+5 deg upperChest, +16 deg neck, +17 deg head chin-toward-chest!)
    q_sp_bed = np.array([q_euler_xyz(3.0 + 1.2 * math.sin(p), 0.0, 0.0) for p in ph_b])
    q_ch_bed = np.array([q_euler_xyz(4.0 + 1.6 * math.sin(p - 0.3), 0.0, 0.0) for p in ph_b])
    q_uch_bed = np.array([q_euler_xyz(5.0, 0.0, 0.0) for _ in ph_b])
    q_nk_bed = np.array([q_euler_xyz(16.0, 2.0, -3.0) for _ in ph_b])
    q_hd_bed = np.array([q_euler_xyz(17.0 + 0.8 * math.sin(p), 5.0, -4.0) for p in ph_b])
    set_dynamic_pose_layered_on_delta(rots_bed, "spine", q_sp_bed, 0.15)
    set_dynamic_pose_layered_on_delta(rots_bed, "chest", q_ch_bed, 0.15)
    layer_const_offset(rots_bed, bt, "upperChest", rx=+5.0, ry=0.0, rz=0.0)
    set_dynamic_pose_layered_on_delta(rots_bed, "neck", q_nk_bed, 0.10)
    set_dynamic_pose_layered_on_delta(rots_bed, "head", q_hd_bed, 0.10)

    # Arms & hands resting softly on her tummy / mattress — ZERO floating hands!
    # In local body frame (where +Z_body = world +Y up, +X_body = world +X left, -Y_body = world +Z toward tummy/hips):
    #   Lowering leftUpperArm down along torso (Rz = -68 deg) + slight forward lift over ribs (Ry = -14 deg),
    #   then bending leftLowerArm inward across tummy (Ry = -32 deg, Rz = -38 deg) places both hands gently on her tummy!
    q_lu_bed = np.array([q_euler_xyz(4.0, -8.0 - 0.8 * math.sin(p), -72.0) for p in ph_b])
    q_ll_bed = np.array([q_euler_xyz(12.0, -18.0 - 1.0 * math.sin(p), -54.0) for p in ph_b])
    q_lh_bed = np.array([q_euler_xyz(6.0, -6.0, -8.0) for _ in ph_b])

    q_ru_bed = np.array([q_euler_xyz(4.0, +8.0 + 0.8 * math.sin(p), +72.0) for p in ph_b])
    q_rl_bed = np.array([q_euler_xyz(12.0, +18.0 + 1.0 * math.sin(p), +54.0) for p in ph_b])
    q_rh_bed = np.array([q_euler_xyz(6.0, +6.0, +8.0) for _ in ph_b])

    set_dynamic_pose_layered_on_delta(rots_bed, "leftUpperArm", q_lu_bed, 0.10)
    set_dynamic_pose_layered_on_delta(rots_bed, "leftLowerArm", q_ll_bed, 0.10)
    set_dynamic_pose_layered_on_delta(rots_bed, "leftHand", q_lh_bed, 0.10)
    set_dynamic_pose_layered_on_delta(rots_bed, "rightUpperArm", q_ru_bed, 0.10)
    set_dynamic_pose_layered_on_delta(rots_bed, "rightLowerArm", q_rl_bed, 0.10)
    set_dynamic_pose_layered_on_delta(rots_bed, "rightHand", q_rh_bed, 0.10)

    # Relaxed legs on mattress (slight -5 deg hip flexion + +9 deg soft knee bend so heels rest naturally on mattress!)
    q_lul_b = np.array([q_euler_xyz(-5.0, +4.0, -2.5) for _ in ph_b])
    q_rul_b = np.array([q_euler_xyz(-5.0, -4.0, +2.5) for _ in ph_b])
    q_lll_b = np.array([q_euler_xyz(+9.0, 0.0, 0.0) for _ in ph_b])
    q_rll_b = np.array([q_euler_xyz(+9.0, 0.0, 0.0) for _ in ph_b])
    q_lf_b = np.array([q_euler_xyz(+18.0, 0.0, 0.0) for _ in ph_b])
    q_rf_b = np.array([q_euler_xyz(+18.0, 0.0, 0.0) for _ in ph_b])
    set_dynamic_pose_layered_on_delta(rots_bed, "leftUpperLeg", q_lul_b, 0.08)
    set_dynamic_pose_layered_on_delta(rots_bed, "rightUpperLeg", q_rul_b, 0.08)
    set_dynamic_pose_layered_on_delta(rots_bed, "leftLowerLeg", q_lll_b, 0.08)
    set_dynamic_pose_layered_on_delta(rots_bed, "rightLowerLeg", q_rll_b, 0.08)
    set_dynamic_pose_layered_on_delta(rots_bed, "leftFoot", q_lf_b, 0.08)
    set_dynamic_pose_layered_on_delta(rots_bed, "rightFoot", q_rf_b, 0.08)
    apply_graceful_finger_curl(rots_bed, bt, strength=0.90)

    rots_bed = {b: (t, smooth_loop_closure_quats(q, 4)) for b, (t, q) in rots_bed.items()}
    blink_track = {"blink": (bt, np.ones(len(bt), dtype=np.float32))}
    export_clean_vrma("sleep_bed.vrma", rots_bed, (bt, bp), preset_expr_tracks=blink_track)

    # =========================================================================
    # 11..16. Expressive Mocap Clips (wave_happy, eat_snack, react_shy, react_angry, react_sad, thinking)
    # =========================================================================
    direct_mappings = [
        ("wave_happy.vrma", "tk_Goodbye.vrma", {"happy": 0.90}),
        ("eat_snack.vrma", "tk_Clapping.vrma", {"happy": 0.85}),
        ("react_shy.vrma", "tk_Blush.vrma", {"relaxed": 0.55}),
        ("react_angry.vrma", "tk_Angry.vrma", {"angry": 0.90}),
        ("react_sad.vrma", "tk_Sad.vrma", {"sad": 0.90}),
        ("thinking.vrma", "tk_Thinking.vrma", None),
    ]
    for out_name, src_name, expr_spec in direct_mappings:
        mc_d = load_normalized_mocap(src_name)
        dt = mc_d["ref_times"]
        expr_tr = None
        if expr_spec:
            # Smooth fade-in and fade-out envelope on expression track
            env = np.ones(len(dt), dtype=np.float32)
            n_fade = min(8, len(dt) // 4)
            if n_fade > 1:
                env[:n_fade] = np.linspace(0.0, 1.0, n_fade)
                env[-n_fade:] = np.linspace(1.0, 0.0, n_fade)
            expr_tr = {k: (dt, env * float(w)) for k, w in expr_spec.items()}
        export_clean_vrma(out_name, mc_d["rot_tracks"], center_standing_hips(mc_d["hips_trans"], seamless_loop=False), preset_expr_tracks=expr_tr)


if __name__ == "__main__":
    main()
