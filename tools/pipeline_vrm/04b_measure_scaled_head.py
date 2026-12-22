import os
import sys
import numpy as np

sys.path.insert(0, r"d:\MochiAgent\tools\pipeline_vrm")
aud = __import__("02_audition_vrm_candidates")

VIVI_PATH = r"d:\MochiAgent\tools\pipeline_3d\raw\vrm_sources\vrm_candidates\Vivi.vrm"


def get_descendants(nodes, root_idx):
    out = set()
    stack = [root_idx]
    while stack:
        curr = stack.pop()
        out.add(curr)
        for c in nodes[curr].get("children", []):
            stack.append(c)
    return out


def measure(s_head_boost=1.30, target_height=1.220):
    doc, blob = aud.load_glb(VIVI_PATH)
    wm = aud.compute_world_matrices(doc)
    nodes = doc["nodes"]
    head_idx = 20  # J_Bip_C_Head
    head_tree = get_descendants(nodes, head_idx)
    head_origin = wm[head_idx][:3, 3].copy()

    # Rotate 180 deg around Y (VRM 0.x -Z -> VRM 1.0 +Z) + head boost around head_origin
    ry180 = np.diag([-1.0, 1.0, -1.0])

    def deform_bone_pos(ni, s_body):
        p = wm[ni][:3, 3].copy()
        if ni in head_tree and ni != head_idx:
            p = head_origin + s_head_boost * (p - head_origin)
        p = s_body * (ry180 @ p)
        return p

    # First compute unscaled-body (s_body=1.0) deformed vertices via LBS to find exact s_body for 1.220m
    skin = doc["skins"][0]
    ibms = aud.read_accessor(doc, blob, skin["inverseBindMatrices"]).reshape((-1, 4, 4))

    def build_joint_mats(s_body):
        jmats = np.zeros((len(skin["joints"]), 4, 4), dtype=np.float64)
        for j_i, ni in enumerate(skin["joints"]):
            s_j = s_body * (s_head_boost if ni in head_tree else 1.0)
            # Deformed world matrix of joint ni: translation = deform_bone_pos(ni, s_body), linear = s_j * Ry180 @ R_orig
            # Since R_orig is identity on Vivi bones (or wm[ni][:3,:3]):
            m_def = np.eye(4, dtype=np.float64)
            m_def[:3, :3] = s_j * (ry180 @ wm[ni][:3, :3])
            m_def[:3, 3] = deform_bone_pos(ni, s_body)
            ibm = ibms[j_i].T
            jmats[j_i] = m_def @ ibm
        return jmats

    def deform_all_meshes(s_body):
        jmats = build_joint_mats(s_body)
        by_mesh = {}
        for m_i, mesh in enumerate(doc["meshes"]):
            pts = []
            for prim in mesh["primitives"]:
                pos = aud.read_accessor(doc, blob, prim["attributes"]["POSITION"]).astype(np.float64)
                j0 = aud.read_accessor(doc, blob, prim["attributes"]["JOINTS_0"]).astype(np.int64)
                w0 = aud.read_accessor(doc, blob, prim["attributes"]["WEIGHTS_0"]).astype(np.float64)
                wsum = w0.sum(axis=1, keepdims=True)
                w0 = np.divide(w0, np.maximum(wsum, 1e-8))
                ones = np.ones((len(pos), 1), dtype=np.float64)
                vh = np.hstack([pos, ones])  # (N, 4)
                # Skinning: sum_k w0[:,k] * (jmats[j0[:,k]] @ vh)
                out = np.zeros((len(pos), 3), dtype=np.float64)
                for k in range(4):
                    mats_k = jmats[j0[:, k]]  # (N, 4, 4)
                    vk = np.einsum("nij,nj->ni", mats_k, vh)[:, :3]
                    out += w0[:, k : k + 1] * vk
                pts.append(out)
            by_mesh[m_i] = np.vstack(pts)
        return by_mesh

    m1 = deform_all_meshes(1.0)
    all1 = np.vstack(list(m1.values()))
    raw_h = all1[:, 1].max() - all1[:, 1].min()
    s_body = target_height / raw_h
    print(f"s_head_boost={s_head_boost:.3f} -> raw_h={raw_h:.4f} -> exact s_body={s_body:.6f}")

    ms = deform_all_meshes(s_body)
    alls = np.vstack(list(ms.values()))
    y_shift = -alls[:, 1].min()
    for k in ms:
        ms[k][:, 1] += y_shift
    alls[:, 1] += y_shift

    head_pos = deform_bone_pos(20, s_body) + np.array([0, y_shift, 0])
    neck_pos = deform_bone_pos(19, s_body) + np.array([0, y_shift, 0])
    uch_pos = deform_bone_pos(14, s_body) + np.array([0, y_shift, 0])
    hips_pos = deform_bone_pos(3, s_body) + np.array([0, y_shift, 0])

    face_pts = ms[0]
    body_pts = ms[1]
    hair_pts = ms[2]

    chin_y = face_pts[:, 1].min()
    crown_y = hair_pts[:, 1].max()
    head_h = crown_y - chin_y
    print(f"Final Bounds Y: [{alls[:,1].min():.5f}, {alls[:,1].max():.5f}] -> Height={alls[:,1].max()-alls[:,1].min():.5f}m")
    print(f"Chin Y={chin_y:.4f}, Crown Y={crown_y:.4f}, Head+Hair H={head_h:.4f}m -> {target_height/head_h:.2f} heads tall!")
    print(f"Bone positions (VRM 1.0 +Z forward):")
    print(f"  hips       = {hips_pos.round(4).tolist()}")
    print(f"  upperChest = {uch_pos.round(4).tolist()}")
    print(f"  neck       = {neck_pos.round(4).tolist()}")
    print(f"  head       = {head_pos.round(4).tolist()}")

    print("\nHair envelope slices (relative to world & relative to head bone):")
    for y_lo, y_hi in [(0.98, 1.04), (1.04, 1.10), (1.10, 1.16), (1.16, 1.22)]:
        mask = (hair_pts[:, 1] >= y_lo) & (hair_pts[:, 1] < y_hi)
        if np.any(mask):
            sub = hair_pts[mask]
            print(
                f"  Y[{y_lo:.2f},{y_hi:.2f}] (relHeadY[{y_lo-head_pos[1]:+.3f},{y_hi-head_pos[1]:+.3f}]): "
                f"max|X|={np.abs(sub[:,0]).max():.4f}, Z=[{sub[:,2].min():+.4f}, {sub[:,2].max():+.4f}]"
            )

    # Collar front surface around Y in [neck_y - 0.08, neck_y - 0.01], |X| < 0.04, Z > 0
    cmask = (body_pts[:, 1] >= neck_pos[1] - 0.09) & (body_pts[:, 1] <= neck_pos[1] - 0.01) & (np.abs(body_pts[:, 0]) < 0.04) & (body_pts[:, 2] > 0)
    if np.any(cmask):
        csub = body_pts[cmask]
        print(f"\nCollar front surface: Y=[{csub[:,1].min():.4f}, {csub[:,1].max():.4f}], max Z={csub[:,2].max():.4f} (rel upperChest={ (csub.mean(axis=0)-uch_pos).round(4).tolist() })")


if __name__ == "__main__":
    measure(1.30, 1.220)
