import io
import json
import os
import sys
import numpy as np
from PIL import Image

sys.path.insert(0, r"d:\MochiAgent\tools\pipeline_vrm")
from importlib import import_module

aud = import_module("02_audition_vrm_candidates")

VIVI_PATH = r"d:\MochiAgent\tools\pipeline_3d\raw\vrm_sources\vrm_candidates\Vivi.vrm"
TEX_OUT = r"d:\MochiAgent\tools\pipeline_3d\raw\vrm_sources\vivi_textures"
os.makedirs(TEX_OUT, exist_ok=True)


def main():
    doc, blob = aud.load_glb(VIVI_PATH)
    wm = aud.compute_world_matrices(doc)

    print("=== SKINS ===")
    for s_i, skin in enumerate(doc.get("skins", [])):
        ibms = aud.read_accessor(doc, blob, skin["inverseBindMatrices"]).reshape((-1, 4, 4))
        max_err = 0.0
        for j_idx, node_i in enumerate(skin["joints"]):
            ibm = ibms[j_idx].T  # column-major -> row-major
            prod = wm[node_i] @ ibm
            err = float(np.max(np.abs(prod - np.eye(4))))
            max_err = max(max_err, err)
        print(f"Skin[{s_i}] name={skin.get('name')!r} skeleton={skin.get('skeleton')} joints={len(skin['joints'])} max|W*IBM-I|={max_err:.8f}")

    print("\n=== MESH NODES & ROOT NODES ===")
    for sc in doc.get("scenes", []):
        print("Scene roots:", sc.get("nodes"))
    for n_i, n in enumerate(doc["nodes"]):
        if "mesh" in n or "skin" in n or n_i < 12:
            print(
                f"Node[{n_i:3d}] {n.get('name',''):32s} mesh={n.get('mesh')} skin={n.get('skin')} T={n.get('translation')} R={n.get('rotation')} S={n.get('scale')} children={len(n.get('children',[]))}"
            )

    vrm = doc["extensions"]["VRM"]
    print("\n=== HUMANOID BONES ===")
    for hb in vrm["humanoid"]["humanBones"]:
        ni = hb["node"]
        nd = doc["nodes"][ni]
        wpos = wm[ni][:3, 3]
        print(f"  {hb['bone']:22s} -> Node[{ni:3d}] {nd.get('name',''):28s} world=({wpos[0]:+.4f}, {wpos[1]:+.4f}, {wpos[2]:+.4f}) R={nd.get('rotation')}")

    print("\n=== BLENDSHAPE GROUPS ===")
    for bg in vrm["blendShapeMaster"]["blendShapeGroups"]:
        print(f"  preset={bg.get('presetName'):12s} name={bg.get('name'):14s} isBinary={bg.get('isBinary')} binds={bg.get('binds')} matVals={bg.get('materialValues')}")

    print("\n=== FACE MORPH TARGET NAMES ===")
    face_mesh = doc["meshes"][0]
    target_names = (face_mesh.get("extras") or {}).get("targetNames")
    if not target_names:
        target_names = (face_mesh["primitives"][0].get("extras") or {}).get("targetNames")
    print("  targetNames:", target_names)

    print("\n=== SPRINGBONE CHAINS ===")
    sec = vrm["secondaryAnimation"]
    for i, bg in enumerate(sec.get("boneGroups", [])):
        bnames = [doc["nodes"][bi].get("name") for bi in bg.get("bones", [])]
        print(
            f"  Chain[{i:2d}] comment={bg.get('comment')!r} stiff={bg.get('stiffiness')} grav={bg.get('gravityPower')} drag={bg.get('dragForce')} hitR={bg.get('hitRadius')} bones={bnames} colliders={bg.get('colliderGroups')}"
        )

    print("\n=== COLLIDER GROUPS ===")
    for i, cg in enumerate(sec.get("colliderGroups", [])):
        ni = cg["node"]
        print(f"  ColliderGroup[{i:2d}] node={ni} ({doc['nodes'][ni].get('name')}) colliders={cg.get('colliders')}")

    print("\n=== MATERIAL PROPERTIES (MTOON) ===")
    for i, mp in enumerate(vrm.get("materialProperties", [])):
        print(
            f"  Mat[{i:2d}] {mp.get('name'):32s} shader={mp.get('shader')} renderQueue={mp.get('renderQueue')} tex={mp.get('textureProperties')} vec={mp.get('vectorProperties')}"
        )

    print("\n=== DUMPING TEXTURES ===")
    for img_idx, img in enumerate(doc.get("images", [])):
        bv = doc["bufferViews"][img["bufferView"]]
        raw = blob[bv.get("byteOffset", 0) : bv.get("byteOffset", 0) + bv["byteLength"]]
        pil_img = Image.open(io.BytesIO(raw))
        safe_name = f"{img_idx:02d}_{img.get('name', 'tex')}.png"
        pil_img.save(os.path.join(TEX_OUT, safe_name))
    print(f"Saved {len(doc.get('images', []))} textures to {TEX_OUT}")


if __name__ == "__main__":
    main()
