import os
import sys
from collections import defaultdict, deque
import numpy as np

sys.path.insert(0, r"d:\MochiAgent\tools\pipeline_vrm")
aud = __import__("02_audition_vrm_candidates")


def find_connected_components(tris: np.ndarray):
    v2t = defaultdict(list)
    for ti, (a, b, c) in enumerate(tris):
        v2t[int(a)].append(ti)
        v2t[int(b)].append(ti)
        v2t[int(c)].append(ti)

    visited = np.zeros(len(tris), dtype=bool)
    comps = []
    for ti in range(len(tris)):
        if visited[ti]:
            continue
        q = deque([ti])
        visited[ti] = True
        comp = []
        while q:
            cur = q.popleft()
            comp.append(cur)
            for v in tris[cur]:
                for nb in v2t[int(v)]:
                    if not visited[nb]:
                        visited[nb] = True
                        q.append(nb)
        comps.append(np.array(comp, dtype=np.int32))
    return comps


def main():
    doc, blob = aud.load_glb(r"d:\MochiAgent\web\public\models\mochi_classic.vrm")
    print("=== 1. SCANNING CHEST/COLLAR GEOMETRY & CONNECTED COMPONENTS ===")
    for mi, mesh in enumerate(doc["meshes"]):
        for pi, prim in enumerate(mesh["primitives"]):
            pos = aud.read_accessor(doc, blob, prim["attributes"]["POSITION"])
            uv = aud.read_accessor(doc, blob, prim["attributes"]["TEXCOORD_0"])
            idx = aud.read_accessor(doc, blob, prim["indices"]).reshape((-1, 3))
            mat_name = doc["materials"][prim["material"]]["name"]
            comps = find_connected_components(idx)
            for ci, comp_tris in enumerate(comps):
                sub_pts = pos[idx[comp_tris]].reshape((-1, 3))
                sub_uvs = uv[idx[comp_tris]].reshape((-1, 2))
                cmin, cmax = sub_pts.min(axis=0), sub_pts.max(axis=0)
                center = sub_pts.mean(axis=0)
                # Check if component overlaps or is near chest/collar (Y in 0.72..0.96, Z > 0.02, |X| < 0.14)
                if (cmax[1] > 0.75 and cmin[1] < 0.94 and cmax[2] > 0.03):
                    print(
                        f"Mesh[{mi}] {mesh['name']:24s} Prim[{pi:2d}] ({mat_name:22s}) Comp[{ci:2d}]: {len(comp_tris):5d} tris | "
                        f"X[{cmin[0]:+.3f},{cmax[0]:+.3f}] Y[{cmin[1]:+.3f},{cmax[1]:+.3f}] Z[{cmin[2]:+.3f},{cmax[2]:+.3f}] | "
                        f"UV_px=({(sub_uvs.min(axis=0)*2048).astype(int).tolist()}..{(sub_uvs.max(axis=0)*2048).astype(int).tolist()})"
                    )

    print("\n=== 2. SCANNING SLEEVE & FOREARM JOINTS ON BODY MESH (Mesh[1]) ===")
    skin = doc["skins"][0]
    joint_names = [doc["nodes"][ni]["name"] for ni in skin["joints"]]
    for j_slot, jname in enumerate(joint_names):
        if "Arm" in jname or "Hand" in jname or "Sleeve" in jname or "Skirt" in jname:
            print(f"  JointSlot[{j_slot:3d}] -> Node[{skin['joints'][j_slot]:3d}] {jname}")

    body_mesh = doc["meshes"][1]
    for pi, prim in enumerate(body_mesh["primitives"]):
        mat_name = doc["materials"][prim["material"]]["name"]
        pos = aud.read_accessor(doc, blob, prim["attributes"]["POSITION"])
        j0 = aud.read_accessor(doc, blob, prim["attributes"]["JOINTS_0"])
        w0 = aud.read_accessor(doc, blob, prim["attributes"]["WEIGHTS_0"])
        idx = aud.read_accessor(doc, blob, prim["indices"])
        used_v = np.unique(idx)
        # Check arm vertices (|X| > 0.16, Y in 0.78..0.95)
        arm_v = used_v[(np.abs(pos[used_v, 0]) > 0.16) & (pos[used_v, 1] > 0.76) & (pos[used_v, 1] < 0.96)]
        if len(arm_v) > 0:
            used_j = np.unique(j0[arm_v][w0[arm_v] > 0.05])
            print(
                f"  Body Prim[{pi}] ({mat_name:20s}): {len(arm_v):4d} arm verts, |X|=[{np.abs(pos[arm_v,0]).min():.3f},{np.abs(pos[arm_v,0]).max():.3f}], "
                f"joints={[joint_names[j] for j in used_j]}"
            )


if __name__ == "__main__":
    main()
