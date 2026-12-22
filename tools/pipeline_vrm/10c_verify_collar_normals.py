import sys
import numpy as np

sys.path.insert(0, r"d:\MochiAgent\tools\pipeline_vrm")
aud = __import__("02_audition_vrm_candidates")

for fn in ["mochi_classic.vrm", "mochi_berry.vrm", "mochi_lavender.vrm"]:
    doc, blob = aud.load_glb(rf"d:\MochiAgent\web\public\models\{fn}")
    for m in doc["meshes"]:
        if "Collar" in m["name"] or "PlushEars" in m["name"] or "Headset" in m["name"]:
            inv_cnt = 0
            tot_cnt = 0
            for p in m["primitives"]:
                pos = aud.read_accessor(doc, blob, p["attributes"]["POSITION"])
                nrm = aud.read_accessor(doc, blob, p["attributes"]["NORMAL"])
                idx = aud.read_accessor(doc, blob, p["indices"]).reshape((-1, 3))
                v0, v1, v2 = pos[idx[:, 0]], pos[idx[:, 1]], pos[idx[:, 2]]
                face_n = np.cross(v1 - v0, v2 - v0)
                avg_vn = nrm[idx].mean(axis=1)
                dots = np.einsum("ij,ij->i", face_n, avg_vn)
                inv_cnt += int((dots < 0).sum())
                tot_cnt += len(idx)
            # Also check symmetry of front-facing (+Z) triangles on left (-X) vs right (+X) for Collar
            print(f"{fn:20s} | {m['name']:22s} | tris={tot_cnt:5d} | inverted_winding={inv_cnt}")
