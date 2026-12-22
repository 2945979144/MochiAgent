import sys
import numpy as np

sys.path.insert(0, r"d:\MochiAgent\tools\pipeline_vrm")
aud = __import__("02_audition_vrm_candidates")
diag = __import__("10_diagnose_qa_fixes")

doc, blob = aud.load_glb(r"d:\MochiAgent\web\public\models\mochi_classic.vrm")
for mi, mesh in enumerate(doc["meshes"]):
    print(f"=== Mesh[{mi}] {mesh['name']} ===")
    for pi, prim in enumerate(mesh["primitives"]):
        mat = doc["materials"][prim["material"]]
        pos = aud.read_accessor(doc, blob, prim["attributes"]["POSITION"])
        idx = aud.read_accessor(doc, blob, prim["indices"]).reshape((-1, 3))
        pts = pos[idx].reshape((-1, 3))
        print(
            f"  Prim[{pi:2d}] mat={mat['name']:24s} tris={len(idx):5d} "
            f"X[{pts[:,0].min():+.3f},{pts[:,0].max():+.3f}] Y[{pts[:,1].min():+.3f},{pts[:,1].max():+.3f}] Z[{pts[:,2].min():+.3f},{pts[:,2].max():+.3f}]"
        )
        if mi in (1, 3, 4):
            comps = diag.find_connected_components(idx)
            for ci, ct in enumerate(comps):
                cpts = pos[idx[ct]].reshape((-1, 3))
                if cpts[:, 1].max() > 0.70:
                    print(
                        f"     Comp[{ci:2d}] {len(ct):4d} tris: X[{cpts[:,0].min():+.3f},{cpts[:,0].max():+.3f}] Y[{cpts[:,1].min():+.3f},{cpts[:,1].max():+.3f}] Z[{cpts[:,2].min():+.3f},{cpts[:,2].max():+.3f}]"
                    )
