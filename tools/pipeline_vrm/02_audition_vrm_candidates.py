import io
import json
import math
import os
import struct
from PIL import Image
import numpy as np

RAW_ROOT = r"d:\MochiAgent\tools\pipeline_3d\raw\vrm_sources"
VRM_DIR = os.path.join(RAW_ROOT, "vrm_candidates")
VRMA_DIR = os.path.join(RAW_ROOT, "vrma_raw")

COMPONENT_DTYPE = {
    5120: np.int8,
    5121: np.uint8,
    5122: np.int16,
    5123: np.uint16,
    5125: np.uint32,
    5126: np.float32,
}
TYPE_COMPONENTS = {
    "SCALAR": 1,
    "VEC2": 2,
    "VEC3": 3,
    "VEC4": 4,
    "MAT4": 16,
}


def load_glb(path: str):
    with open(path, "rb") as f:
        data = f.read()
    magic, version, total_len = struct.unpack_from("<4sII", data, 0)
    assert magic == b"glTF", f"Not GLB: {path}"
    offset = 12
    json_doc = None
    bin_blob = b""
    while offset < len(data):
        chunk_len, chunk_type = struct.unpack_from("<II", data, offset)
        offset += 8
        chunk_data = data[offset : offset + chunk_len]
        offset += chunk_len
        if chunk_type == 0x4E4F534A:
            json_doc = json.loads(chunk_data.decode("utf-8"))
        elif chunk_type == 0x004E4942:
            bin_blob = chunk_data
    return json_doc, bin_blob


def read_accessor(doc, blob, acc_idx: int) -> np.ndarray:
    acc = doc["accessors"][acc_idx]
    bv = doc["bufferViews"][acc["bufferView"]]
    dtype = COMPONENT_DTYPE[acc["componentType"]]
    ncomp = TYPE_COMPONENTS[acc["type"]]
    count = acc["count"]
    byte_offset = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
    stride = bv.get("byteStride", 0)
    item_bytes = np.dtype(dtype).itemsize * ncomp
    if stride and stride != item_bytes:
        arr = np.empty((count, ncomp), dtype=dtype)
        for i in range(count):
            start = byte_offset + i * stride
            arr[i] = np.frombuffer(blob, dtype=dtype, count=ncomp, offset=start)
        return arr if ncomp > 1 else arr[:, 0]
    arr = np.frombuffer(blob, dtype=dtype, count=count * ncomp, offset=byte_offset)
    return arr.reshape((count, ncomp)) if ncomp > 1 else arr


def quat_to_mat4(q):
    x, y, z, w = q
    xx, yy, zz = x * x, y * y, z * z
    xy, xz, yz = x * y, x * z, y * z
    wx, wy, wz = w * x, w * y, w * z
    m = np.eye(4, dtype=np.float64)
    m[0, 0] = 1 - 2 * (yy + zz)
    m[0, 1] = 2 * (xy - wz)
    m[0, 2] = 2 * (xz + wy)
    m[1, 0] = 2 * (xy + wz)
    m[1, 1] = 1 - 2 * (xx + zz)
    m[1, 2] = 2 * (yz - wx)
    m[2, 0] = 2 * (xz - wy)
    m[2, 1] = 2 * (yz + wx)
    m[2, 2] = 1 - 2 * (xx + yy)
    return m


def compute_world_matrices(doc):
    nodes = doc.get("nodes", [])
    parents = {}
    for idx, n in enumerate(nodes):
        for c in n.get("children", []):
            parents[c] = idx

    local_mats = []
    for n in nodes:
        if "matrix" in n:
            m = np.array(n["matrix"], dtype=np.float64).reshape((4, 4)).T
        else:
            t = n.get("translation", [0.0, 0.0, 0.0])
            r = n.get("rotation", [0.0, 0.0, 0.0, 1.0])
            s = n.get("scale", [1.0, 1.0, 1.0])
            mt = np.eye(4, dtype=np.float64)
            mt[:3, 3] = t
            mr = quat_to_mat4(r)
            ms = np.diag([s[0], s[1], s[2], 1.0])
            m = mt @ mr @ ms
        local_mats.append(m)

    world_mats = [None] * len(nodes)

    def get_world(i):
        if world_mats[i] is not None:
            return world_mats[i]
        if i in parents:
            world_mats[i] = get_world(parents[i]) @ local_mats[i]
        else:
            world_mats[i] = local_mats[i]
        return world_mats[i]

    for i in range(len(nodes)):
        get_world(i)
    return world_mats


def inspect_vrm(path: str):
    doc, blob = load_glb(path)
    world_mats = compute_world_matrices(doc)
    exts = doc.get("extensions", {})
    is_v1 = "VRMC_vrm" in exts
    is_v0 = "VRM" in exts

    print("=" * 88)
    print(f"VRM CANDIDATE: {os.path.basename(path)} ({os.path.getsize(path)/1024/1024:.2f} MB)")
    print(f"  Format: {'VRM 1.0 (VRMC_vrm)' if is_v1 else ('VRM 0.x (VRM)' if is_v0 else 'PLAIN GLB')}")

    if is_v0:
        vrm = exts["VRM"]
        meta = vrm.get("meta", {})
        print(f"  Meta: title={meta.get('title')!r}, author={meta.get('author')!r}, license={meta.get('licenseName')!r}, otherLicense={meta.get('otherLicenseUrl')!r}")
        hbones = vrm.get("humanoid", {}).get("humanBones", [])
        bone_map = {b["bone"]: b["node"] for b in hbones}
        bs_groups = vrm.get("blendShapeMaster", {}).get("blendShapeGroups", [])
        bs_names = [f"{g.get('presetName')}:{g.get('name')}" for g in bs_groups]
        sec = vrm.get("secondaryAnimation", {})
        sb_groups = sec.get("boneGroups", [])
        sb_joints = sum(len(g.get("bones", [])) for g in sb_groups)
        colliders = sum(len(c.get("colliders", [])) for c in sec.get("colliderGroups", []))
        mtoon_mats = [m.get("name") for m in vrm.get("materialProperties", []) if m.get("shader") == "VRM/MToon"]
    elif is_v1:
        vrm = exts["VRMC_vrm"]
        meta = vrm.get("meta", {})
        print(f"  Meta: name={meta.get('name')!r}, authors={meta.get('authors')!r}, licenseUrl={meta.get('licenseUrl')!r}")
        hbones = vrm.get("humanoid", {}).get("humanBones", {})
        bone_map = {k: v["node"] for k, v in hbones.items()}
        exprs = vrm.get("expressions", {})
        preset = list((exprs.get("preset") or {}).keys())
        custom = list((exprs.get("custom") or {}).keys())
        bs_names = preset + [f"custom:{c}" for c in custom]
        sb = exts.get("VRMC_springBone", {})
        sb_groups = sb.get("springs", [])
        sb_joints = sum(len(s.get("joints", [])) for s in sb_groups)
        colliders = len(sb.get("colliders", []))
        mtoon_mats = [m.get("name") for m in doc.get("materials", []) if "VRMC_materials_mtoon" in (m.get("extensions") or {})]
    else:
        bone_map, bs_names, sb_groups, sb_joints, colliders, mtoon_mats = {}, [], [], 0, 0, []

    print(f"  Humanoid bones: {len(bone_map)} (head={bone_map.get('head')}, hips={bone_map.get('hips')})")
    print(f"  Expressions/BlendShapes ({len(bs_names)}): {bs_names}")
    print(f"  SpringBone chains: {len(sb_groups)} chains, {sb_joints} total joints, {colliders} colliders")
    print(f"  MToon materials ({len(mtoon_mats)}): {mtoon_mats}")

    # Compute world bounding box and head ratio
    all_min = np.array([1e9, 1e9, 1e9], dtype=np.float64)
    all_max = np.array([-1e9, -1e9, -1e9], dtype=np.float64)
    total_verts = 0
    total_tris = 0

    meshes = doc.get("meshes", [])
    for n_idx, node in enumerate(doc.get("nodes", [])):
        if "mesh" not in node:
            continue
        m_idx = node["mesh"]
        mesh = meshes[m_idx]
        wm = world_mats[n_idx]
        # Note: for skinned meshes in glTF, vertices are already in bind space relative to skin skeleton/mesh node
        for prim in mesh.get("primitives", []):
            pos_acc = prim["attributes"]["POSITION"]
            pos = read_accessor(doc, blob, pos_acc).astype(np.float64)
            ones = np.ones((len(pos), 1), dtype=np.float64)
            wpos = (wm @ np.hstack([pos, ones]).T).T[:, :3]
            all_min = np.minimum(all_min, wpos.min(axis=0))
            all_max = np.maximum(all_max, wpos.max(axis=0))
            total_verts += len(pos)
            if "indices" in prim:
                idx_arr = read_accessor(doc, blob, prim["indices"])
                total_tris += len(idx_arr) // 3
            else:
                total_tris += len(pos) // 3

    height = all_max[1] - all_min[1]
    head_y = world_mats[bone_map["head"]][1, 3] if "head" in bone_map else 0.0
    neck_y = world_mats[bone_map["neck"]][1, 3] if "neck" in bone_map else head_y
    head_height = all_max[1] - head_y
    head_ratio = height / head_height if head_height > 0.01 else 0.0
    print(f"  Geometry: {len(meshes)} meshes, {total_verts:,} verts, {total_tris:,} tris")
    print(f"  Bounds Y: [{all_min[1]:.4f}, {all_max[1]:.4f}] -> Standing Height = {height:.4f}m (head bone Y={head_y:.4f}m, ~{head_ratio:.2f} heads tall)")

    for m_idx, mesh in enumerate(meshes):
        p_mats = []
        for prim in mesh.get("primitives", []):
            mat_i = prim.get("material")
            mat_name = doc["materials"][mat_i].get("name") if mat_i is not None else "None"
            n_v = doc["accessors"][prim["attributes"]["POSITION"]]["count"]
            n_t = len(prim.get("targets", []))
            p_mats.append(f"{mat_name}({n_v}v,{n_t}morphs)")
        print(f"    Mesh[{m_idx}] {mesh.get('name')!r}: {', '.join(p_mats)}")

    print("  Textures / Images:")
    for img_idx, img in enumerate(doc.get("images", [])):
        bv_idx = img.get("bufferView")
        if bv_idx is not None:
            bv = doc["bufferViews"][bv_idx]
            raw = blob[bv.get("byteOffset", 0) : bv.get("byteOffset", 0) + bv["byteLength"]]
            try:
                pil_img = Image.open(io.BytesIO(raw))
                res = f"{pil_img.width}x{pil_img.height} {pil_img.mode}"
            except Exception:
                res = "unknown"
        else:
            res = img.get("uri", "external")
        print(f"    Image[{img_idx:2d}] {img.get('name', ''):32s} -> {res}")


def inspect_vrma(path: str):
    doc, blob = load_glb(path)
    ext = (doc.get("extensions") or {}).get("VRMC_vrm_animation", {})
    hbones = (ext.get("humanoid") or {}).get("humanBones", {})
    exprs = ext.get("expressions", {})
    anims = doc.get("animations", [])
    if not anims:
        print(f"[VRMA] {os.path.basename(path):24s} -> NO ANIMATIONS!")
        return
    anim = anims[0]
    samplers = anim.get("samplers", [])
    channels = anim.get("channels", [])
    max_t = 0.0
    for s in samplers:
        t_arr = read_accessor(doc, blob, s["input"])
        if len(t_arr):
            max_t = max(max_t, float(t_arr.max()))

    hips_node = (hbones.get("hips") or {}).get("node")
    hips_trans_info = "no hips T"
    for ch in channels:
        tgt = ch.get("target", {})
        if tgt.get("node") == hips_node and tgt.get("path") == "translation":
            vals = read_accessor(doc, blob, samplers[ch["sampler"]]["output"])
            vmin = vals.min(axis=0)
            vmax = vals.max(axis=0)
            hips_trans_info = f"hipsT X[{vmin[0]:+.3f},{vmax[0]:+.3f}] Y[{vmin[1]:+.3f},{vmax[1]:+.3f}] Z[{vmin[2]:+.3f},{vmax[2]:+.3f}]"

    print(
        f"[VRMA] {os.path.basename(path):24s} | dur={max_t:5.2f}s | bones={len(hbones):2d} | ch={len(channels):2d} | expr={list((exprs.get('preset') or {}).keys())} | {hips_trans_info}"
    )


def main():
    for fname in sorted(os.listdir(VRM_DIR)):
        if fname.lower().endswith(".vrm"):
            inspect_vrm(os.path.join(VRM_DIR, fname))

    print("\n" + "=" * 88)
    print("VRMA MOTION-CAPTURE CLIPS INSPECTION")
    print("=" * 88)
    for fname in sorted(os.listdir(VRMA_DIR)):
        if fname.lower().endswith(".vrma"):
            inspect_vrma(os.path.join(VRMA_DIR, fname))


if __name__ == "__main__":
    main()
