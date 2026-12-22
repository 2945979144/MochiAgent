import copy
import io
import json
import math
import os
import struct
import sys
import numpy as np
from PIL import Image

sys.path.insert(0, r"d:\MochiAgent\tools\pipeline_vrm")
aud = __import__("02_audition_vrm_candidates")

VIVI_PATH = r"d:\MochiAgent\tools\pipeline_3d\raw\vrm_sources\vrm_candidates\Vivi.vrm"
ACC_GLB_PATH = r"d:\MochiAgent\tools\pipeline_3d\raw\vrm_sources\accessories_3d.glb"
TEX_DIR = r"d:\MochiAgent\tools\pipeline_3d\raw\vrm_sources\mochi_textures"
OUT_MODELS_DIR = r"d:\MochiAgent\web\public\models"

S_HEAD_BOOST = 1.360
TARGET_BODY_HAIR_H = 1.1980  # Plus plush ears peaking at exact 1.2200m!


def srgb_chan_to_linear(c: float) -> float:
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_to_linear_rgb(h: str):
    h = h.lstrip("#")
    r, g, b = int(h[0:2], 16) / 255.0, int(h[2:4], 16) / 255.0, int(h[4:6], 16) / 255.0
    return [round(srgb_chan_to_linear(r), 6), round(srgb_chan_to_linear(g), 6), round(srgb_chan_to_linear(b), 6)]


def get_descendants(nodes, root_idx: int):
    out = set()
    stack = [root_idx]
    while stack:
        curr = stack.pop()
        out.add(curr)
        for c in nodes[curr].get("children", []):
            stack.append(c)
    return out


class BinaryPacker:
    """Clean 4-byte-aligned GLB binary buffer builder."""

    def __init__(self):
        self.chunks = []
        self.byte_len = 0
        self.buffer_views = []
        self.accessors = []

    def _pad4(self):
        rem = self.byte_len % 4
        if rem:
            pad = 4 - rem
            self.chunks.append(b"\x00" * pad)
            self.byte_len += pad

    def add_bytes(self, raw: bytes, target: int = None) -> int:
        self._pad4()
        offset = self.byte_len
        self.chunks.append(raw)
        self.byte_len += len(raw)
        bv = {"buffer": 0, "byteOffset": offset, "byteLength": len(raw)}
        if target is not None:
            bv["target"] = target
        bv_idx = len(self.buffer_views)
        self.buffer_views.append(bv)
        return bv_idx

    def add_accessor(
        self,
        arr: np.ndarray,
        comp_type: int,
        acc_type: str,
        target: int = None,
        normalized: bool = False,
        with_minmax: bool = False,
    ) -> int:
        arr = np.ascontiguousarray(arr)
        bv_idx = self.add_bytes(arr.tobytes(), target=target)
        acc = {
            "bufferView": bv_idx,
            "byteOffset": 0,
            "componentType": comp_type,
            "count": int(arr.shape[0]),
            "type": acc_type,
        }
        if normalized:
            acc["normalized"] = True
        if with_minmax and len(arr) > 0:
            if arr.ndim == 1:
                acc["min"] = [float(arr.min())]
                acc["max"] = [float(arr.max())]
            else:
                flat = arr.reshape((arr.shape[0], -1))
                acc["min"] = [float(x) for x in flat.min(axis=0)]
                acc["max"] = [float(x) for x in flat.max(axis=0)]
        acc_idx = len(self.accessors)
        self.accessors.append(acc)
        return acc_idx

    def finalize(self) -> bytes:
        self._pad4()
        return b"".join(self.chunks)


def save_glb(doc: dict, bin_bytes: bytes, out_path: str):
    json_str = json.dumps(doc, ensure_ascii=False, separators=(",", ":"))
    json_bytes = json_str.encode("utf-8")
    j_pad = (4 - (len(json_bytes) % 4)) % 4
    if j_pad:
        json_bytes += b" " * j_pad
    b_pad = (4 - (len(bin_bytes) % 4)) % 4
    if b_pad:
        bin_bytes += b"\x00" * b_pad

    total_len = 12 + 8 + len(json_bytes) + 8 + len(bin_bytes)
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, "wb") as f:
        f.write(struct.pack("<4sII", b"glTF", 2, total_len))
        f.write(struct.pack("<II", len(json_bytes), 0x4E4F534A))
        f.write(json_bytes)
        f.write(struct.pack("<II", len(bin_bytes), 0x004E4942))
        f.write(bin_bytes)


def make_mtoon_material(
    name: str,
    base_tex_idx: int = None,
    base_factor=None,
    shade_hex: str = "#F2B8A8",
    shade_tex_idx: int = None,
    normal_tex_idx: int = None,
    matcap_tex_idx: int = None,
    matcap_hex: str = None,
    emissive_tex_idx: int = None,
    emissive_hex: str = None,
    outline_mode: str = "worldCoordinates",
    outline_width: float = 0.0010,
    outline_tex_idx: int = None,
    outline_hex: str = "#5A352E",
    rim_hex: str = "#221614",
    alpha_mode: str = "OPAQUE",
    alpha_cutoff: float = 0.5,
    double_sided: bool = False,
    render_queue_offset: int = 0,
    transparent_zwrite: bool = False,
    shading_shift: float = -0.06,
    shading_toony: float = 0.92,
    gi_equalization: float = 0.90,
):
    if base_factor is None:
        base_factor = [1.0, 1.0, 1.0, 1.0]
    pbr = {
        "baseColorFactor": base_factor,
        "metallicFactor": 0.0,
        "roughnessFactor": 0.9,
    }
    if base_tex_idx is not None:
        pbr["baseColorTexture"] = {"index": base_tex_idx, "texCoord": 0}

    mat = {
        "name": name,
        "pbrMetallicRoughness": pbr,
        "alphaMode": alpha_mode,
        "doubleSided": double_sided,
    }
    if alpha_mode == "MASK":
        mat["alphaCutoff"] = alpha_cutoff
    if normal_tex_idx is not None:
        mat["normalTexture"] = {"index": normal_tex_idx, "texCoord": 0, "scale": 1.0}
    if emissive_tex_idx is not None:
        mat["emissiveTexture"] = {"index": emissive_tex_idx, "texCoord": 0}
    if emissive_hex is not None:
        mat["emissiveFactor"] = hex_to_linear_rgb(emissive_hex)
    else:
        mat["emissiveFactor"] = [0.0, 0.0, 0.0]

    mtoon = {
        "specVersion": "1.0",
        "transparentWithZWrite": transparent_zwrite,
        "renderQueueOffsetNumber": render_queue_offset,
        "shadeColorFactor": hex_to_linear_rgb(shade_hex),
        "shadingShiftFactor": shading_shift,
        "shadingToonyFactor": shading_toony,
        "giEqualizationFactor": gi_equalization,
        "parametricRimColorFactor": hex_to_linear_rgb(rim_hex),
        "rimLightingMixFactor": 0.85,
        "parametricRimFresnelPowerFactor": 3.8,
        "parametricRimLiftFactor": 0.08,
        "outlineWidthMode": outline_mode,
        "outlineWidthFactor": outline_width if outline_mode != "none" else 0.0,
        "outlineColorFactor": hex_to_linear_rgb(outline_hex),
        "outlineLightingMixFactor": 0.15,
        "uvAnimationScrollXSpeedFactor": 0.0,
        "uvAnimationScrollYSpeedFactor": 0.0,
        "uvAnimationRotationSpeedFactor": 0.0,
    }
    if shade_tex_idx is not None:
        mtoon["shadeMultiplyTexture"] = {"index": shade_tex_idx, "texCoord": 0}
    elif base_tex_idx is not None:
        mtoon["shadeMultiplyTexture"] = {"index": base_tex_idx, "texCoord": 0}

    if matcap_tex_idx is not None:
        mtoon["matcapTexture"] = {"index": matcap_tex_idx, "texCoord": 0}
        mtoon["matcapFactor"] = hex_to_linear_rgb(matcap_hex) if matcap_hex else [0.35, 0.30, 0.25]
    else:
        mtoon["matcapFactor"] = [0.0, 0.0, 0.0]

    if outline_tex_idx is not None and outline_mode != "none":
        mtoon["outlineWidthMultiplyTexture"] = {"index": outline_tex_idx, "texCoord": 0}

    mat["extensions"] = {
        "KHR_materials_unlit": {},
        "VRMC_materials_mtoon": mtoon,
    }
    return mat


def extract_accessory_meshes():
    """Load sculpted 3D accessories from accessories_3d.glb."""
    acc_doc, acc_blob = aud.load_glb(ACC_GLB_PATH)
    acc_wm = aud.compute_world_matrices(acc_doc)
    by_name = {}
    for n_i, node in enumerate(acc_doc["nodes"]):
        if "mesh" not in node:
            continue
        m = acc_doc["meshes"][node["mesh"]]
        wm = acc_wm[n_i]
        prims = []
        for p in m["primitives"]:
            pos = aud.read_accessor(acc_doc, acc_blob, p["attributes"]["POSITION"]).astype(np.float64)
            nrm = aud.read_accessor(acc_doc, acc_blob, p["attributes"]["NORMAL"]).astype(np.float64)
            uv = aud.read_accessor(acc_doc, acc_blob, p["attributes"]["TEXCOORD_0"]).astype(np.float32)
            idx = aud.read_accessor(acc_doc, acc_blob, p["indices"]).astype(np.uint32)
            mat_name = acc_doc["materials"][p["material"]]["name"]

            # Apply node world matrix in accessories_3d.glb
            ones = np.ones((len(pos), 1), dtype=np.float64)
            pos_w = (wm @ np.hstack([pos, ones]).T).T[:, :3]
            lin = wm[:3, :3]
            nrm_w = (lin @ nrm.T).T
            nrm_len = np.linalg.norm(nrm_w, axis=1, keepdims=True)
            nrm_w = nrm_w / np.maximum(nrm_len, 1e-8)

            prims.append({
                "pos": pos_w.astype(np.float32),
                "nrm": nrm_w.astype(np.float32),
                "uv": uv,
                "idx": idx,
                "mat_name": mat_name,
            })
        by_name[node["name"]] = prims
    return by_name


def png_file_bytes(path: str) -> bytes:
    with open(path, "rb") as f:
        return f.read()


def build_one_variant(variant: str, acc_library: dict):
    print(f"\n--- Building Mochi VRM 1.0 Variant: mochi_{variant}.vrm ---")
    orig_doc, orig_blob = aud.load_glb(VIVI_PATH)
    orig_wm = aud.compute_world_matrices(orig_doc)
    orig_vrm = orig_doc["extensions"]["VRM"]
    orig_nodes = orig_doc["nodes"]

    head_idx = 20  # J_Bip_C_Head
    uch_idx = 14   # J_Bip_C_UpperChest
    root_idx = 2   # Root
    head_tree = get_descendants(orig_nodes, head_idx)
    head_origin = orig_wm[head_idx][:3, 3].copy()
    ry180 = np.diag([-1.0, 1.0, -1.0])

    def deform_bone_unshifted(ni, s_body):
        p = orig_wm[ni][:3, 3].copy()
        if ni in head_tree and ni != head_idx:
            p = head_origin + S_HEAD_BOOST * (p - head_origin)
        return s_body * (ry180 @ p)

    skin0 = orig_doc["skins"][0]
    orig_ibms = aud.read_accessor(orig_doc, orig_blob, skin0["inverseBindMatrices"]).reshape((-1, 4, 4))

    def build_lbs_jmats(s_body):
        jmats = np.zeros((len(skin0["joints"]), 4, 4), dtype=np.float64)
        for j_i, ni in enumerate(skin0["joints"]):
            s_j = s_body * (S_HEAD_BOOST if ni in head_tree else 1.0)
            m_def = np.eye(4, dtype=np.float64)
            m_def[:3, :3] = s_j * (ry180 @ orig_wm[ni][:3, :3])
            m_def[:3, 3] = deform_bone_unshifted(ni, s_body)
            jmats[j_i] = m_def @ orig_ibms[j_i].T
        return jmats

    def lbs_deform_positions(pos_arr, j0_arr, w0_arr, jmats):
        wsum = w0_arr.sum(axis=1, keepdims=True)
        wn = np.divide(w0_arr, np.maximum(wsum, 1e-8))
        vh = np.hstack([pos_arr, np.ones((len(pos_arr), 1), dtype=np.float64)])
        out = np.zeros((len(pos_arr), 3), dtype=np.float64)
        for k in range(4):
            mk = jmats[j0_arr[:, k]]
            out += wn[:, k : k + 1] * np.einsum("nij,nj->ni", mk, vh)[:, :3]
        return out

    def lbs_deform_normals(nrm_arr, j0_arr, w0_arr, jmats):
        wsum = w0_arr.sum(axis=1, keepdims=True)
        wn = np.divide(w0_arr, np.maximum(wsum, 1e-8))
        out = np.zeros((len(nrm_arr), 3), dtype=np.float64)
        for k in range(4):
            mk = jmats[j0_arr[:, k], :3, :3]
            out += wn[:, k : k + 1] * np.einsum("nij,nj->ni", mk, nrm_arr)
        nlen = np.linalg.norm(out, axis=1, keepdims=True)
        return np.divide(out, np.maximum(nlen, 1e-8))

    # Measure s_body=1.0 height first to determine exact s_body
    jm1 = build_lbs_jmats(1.0)
    tmp_y_min, tmp_y_max = 1e9, -1e9
    for mesh in orig_doc["meshes"]:
        for prim in mesh["primitives"]:
            p = aud.read_accessor(orig_doc, orig_blob, prim["attributes"]["POSITION"]).astype(np.float64)
            j0 = aud.read_accessor(orig_doc, orig_blob, prim["attributes"]["JOINTS_0"]).astype(np.int64)
            w0 = aud.read_accessor(orig_doc, orig_blob, prim["attributes"]["WEIGHTS_0"]).astype(np.float64)
            dp = lbs_deform_positions(p, j0, w0, jm1)
            tmp_y_min = min(tmp_y_min, float(dp[:, 1].min()))
            tmp_y_max = max(tmp_y_max, float(dp[:, 1].max()))

    s_body = TARGET_BODY_HAIR_H / (tmp_y_max - tmp_y_min)
    s_head_total = s_body * S_HEAD_BOOST
    jm_final = build_lbs_jmats(s_body)
    y_shift = -tmp_y_min * s_body

    # 1) Build new clean node list (preserve indices 0..len(orig_nodes)-1)
    new_nodes = []
    parent_of = {}
    for idx, n in enumerate(orig_nodes):
        for c in n.get("children", []):
            parent_of[c] = idx

    new_world_pos = {}
    for idx in range(len(orig_nodes)):
        if idx in (0, 1, 2, 155) or "mesh" in orig_nodes[idx]:
            new_world_pos[idx] = np.array([0.0, 0.0, 0.0], dtype=np.float64)
        else:
            p = deform_bone_unshifted(idx, s_body)
            p[1] += y_shift
            new_world_pos[idx] = p

    for idx, n in enumerate(orig_nodes):
        nd = {"name": n.get("name", f"Node_{idx}")}
        if "children" in n and n["children"]:
            nd["children"] = list(n["children"])
        if "mesh" in n:
            nd["mesh"] = n["mesh"]
        if "skin" in n:
            nd["skin"] = 0  # Unify onto clean master skin 0!

        if idx in parent_of:
            p_idx = parent_of[idx]
            rel_t = new_world_pos[idx] - new_world_pos[p_idx]
        else:
            rel_t = new_world_pos[idx]

        nd["translation"] = [round(float(x), 7) for x in rel_t]
        nd["rotation"] = [0.0, 0.0, 0.0, 1.0]
        nd["scale"] = [1.0, 1.0, 1.0]
        new_nodes.append(nd)

    head_world = new_world_pos[head_idx].copy()
    uch_world = new_world_pos[uch_idx].copy()

    # Keep only active root nodes in scene (Face=0, Body=1, Root=2, Hair001=155; drop empty unused VRoid helper roots 154,156 if non-mesh)
    # Wait: let's check if 154 or 156 parents 155!
    scene_roots = list(orig_doc["scenes"][0]["nodes"])

    def append_child_node(parent_i: int, name: str, rel_pos, mesh_i=None, skin_i=None) -> int:
        ni = len(new_nodes)
        nd = {
            "name": name,
            "translation": [round(float(x), 7) for x in rel_pos],
            "rotation": [0.0, 0.0, 0.0, 1.0],
            "scale": [1.0, 1.0, 1.0],
        }
        if mesh_i is not None:
            nd["mesh"] = mesh_i
        if skin_i is not None:
            nd["skin"] = skin_i
        new_nodes.append(nd)
        if parent_i is not None:
            new_nodes[parent_i].setdefault("children", []).append(ni)
            new_world_pos[ni] = new_world_pos[parent_i] + np.array(rel_pos, dtype=np.float64)
        else:
            scene_roots.append(ni)
            new_world_pos[ni] = np.array(rel_pos, dtype=np.float64)
        return ni

    # Master skin joints list (start with original 152 joints)
    master_joints = list(skin0["joints"])
    head_joint_slot = master_joints.index(head_idx)
    uch_joint_slot = master_joints.index(uch_idx)

    # Add real articulated SpringBone ear joints under J_Bip_C_Head!
    ear_spring_chains = []
    ear_joint_slots = {}
    if variant == "berry":
        # 3-joint floppy lop-bunny ear chain per side!
        for side, tag in [(-1.0, "L"), (+1.0, "R")]:
            p1 = np.array([side * 0.072, 0.205, 0.012])
            p2 = np.array([side * 0.148, 0.218, 0.021])
            p3 = np.array([side * 0.186, 0.088, 0.031])
            p4 = np.array([side * 0.184, 0.048, 0.034])  # tail tip
            n1 = append_child_node(head_idx, f"J_Sec_{tag}_BunnyEar1", p1)
            n2 = append_child_node(n1, f"J_Sec_{tag}_BunnyEar2", p2 - p1)
            n3 = append_child_node(n2, f"J_Sec_{tag}_BunnyEar3", p3 - p2)
            n4 = append_child_node(n3, f"J_Sec_{tag}_BunnyEar_end", p4 - p3)
            s1 = len(master_joints); master_joints.append(n1)
            s2 = len(master_joints); master_joints.append(n2)
            s3 = len(master_joints); master_joints.append(n3)
            ear_joint_slots[tag] = (s1, s2, s3)
            ear_spring_chains.append({
                "name": f"LopBunnyEar_{tag}",
                "nodes": [n1, n2, n3, n4],
                "stiffness": 0.42,
                "gravityPower": 0.08,
                "dragForce": 0.34,
                "hitRadius": 0.022,
            })
    else:
        # 2-joint plush bear ear bounce chain per side!
        for side, tag in [(-1.0, "L"), (+1.0, "R")]:
            p1 = np.array([side * 0.078, 0.198, 0.010])
            p2 = np.array([side * 0.098, 0.246, 0.010])
            p3 = np.array([side * 0.108, 0.272, 0.010])
            n1 = append_child_node(head_idx, f"J_Sec_{tag}_BearEar1", p1)
            n2 = append_child_node(n1, f"J_Sec_{tag}_BearEar2", p2 - p1)
            n3 = append_child_node(n2, f"J_Sec_{tag}_BearEar_end", p3 - p2)
            s1 = len(master_joints); master_joints.append(n1)
            s2 = len(master_joints); master_joints.append(n2)
            ear_joint_slots[tag] = (s1, s2)
            ear_spring_chains.append({
                "name": f"PlushBearEar_{tag}",
                "nodes": [n1, n2, n3],
                "stiffness": 0.88,
                "gravityPower": 0.02,
                "dragForce": 0.45,
                "hitRadius": 0.020,
            })

    # 2) Pack textures / images into BinaryPacker
    packer = BinaryPacker()
    new_images = []
    new_samplers = [{"magFilter": 9729, "minFilter": 9987, "wrapS": 10497, "wrapT": 10497}]
    new_textures = []

    # Map original 28 Vivi images, replacing Iris(9), Face(11), Body(15), Onepiece(17), Shoes(18), and Hair(19,22,25,26) with our 2K high-art textures!
    repainted_map = {
        9: os.path.join(TEX_DIR, "iris_amber_honey.png"),
        11: os.path.join(TEX_DIR, "face_porcelain_peach.png"),
        15: os.path.join(TEX_DIR, f"body_{variant}.png"),
        17: os.path.join(TEX_DIR, f"outfit_{variant}.png"),
        18: os.path.join(TEX_DIR, f"shoes_{variant}.png"),
        19: os.path.join(TEX_DIR, "warm_19_F00_000_HairBack_00.png"),
        22: os.path.join(TEX_DIR, "warm_22_F00_000_Hair_00_01.png"),
        25: os.path.join(TEX_DIR, "warm_25_F00_000_Hair_00_02.png"),
        26: os.path.join(TEX_DIR, "warm_26_F00_000_Hair_00_03.png"),
    }

    for img_i, orig_img in enumerate(orig_doc["images"]):
        if img_i in repainted_map:
            raw_png = png_file_bytes(repainted_map[img_i])
            mime = "image/png"
        else:
            bv = orig_doc["bufferViews"][orig_img["bufferView"]]
            raw_png = orig_blob[bv.get("byteOffset", 0) : bv.get("byteOffset", 0) + bv["byteLength"]]
            mime = orig_img.get("mimeType", "image/png")
        bv_idx = packer.add_bytes(raw_png)
        new_images.append({
            "name": orig_img.get("name", f"Image_{img_i}"),
            "bufferView": bv_idx,
            "mimeType": mime,
        })
        new_textures.append({"sampler": 0, "source": img_i})

    # 3) Build 16 base VRM 1.0 MToon materials matching Vivi's material slots 0..15 + accessory MToon materials!
    outfit_shade_hex = {
        "classic": "#E5C9AC",
        "berry": "#EAA9BC",
        "lavender": "#BEA9EA",
    }[variant]
    outfit_outline_hex = {
        "classic": "#5E3E32",
        "berry": "#6B3A48",
        "lavender": "#54417A",
    }[variant]

    # Map original Vivi material index -> exact VRM 1.0 MToon material
    # Recall Vivi's 16 materials from 04_inspect_vivi_deep.py:
    # 0: FaceMouth (tex 0), 1: EyeWhite (tex 4), 2: FaceEyeline (tex 5), 3: FaceEyelash (tex 7),
    # 4: FaceBrow (tex 8), 5: EyeIris (tex 9), 6: EyeHighlight (tex 10), 7: Face_SKIN (tex 11, nml 12, out 13),
    # 8: EyeExtra (tex 14), 9: Body_SKIN (tex 15, nml 16), 10: Tops_CLOTH (tex 17), 11: Shoes_CLOTH (tex 18),
    # 12: HairBack (tex 19, nml 20, matcap 21), 13: Hair_01 (tex 22, nml 23, matcap 21),
    # 14: Hair_02 (tex 25, nml 23, matcap 21), 15: Hair_03 (tex 26, nml 23, matcap 21)
    hair_base_factor = hex_to_linear_rgb("#9E6B4B") + [1.0]
    brow_base_factor = hex_to_linear_rgb("#7D523C") + [1.0]
    lash_base_factor = hex_to_linear_rgb("#4A251D") + [1.0]

    new_materials = [
        # 0: FaceMouth
        make_mtoon_material("Mochi_FaceMouth", base_tex_idx=0, shade_hex="#EFA8B0", outline_mode="none"),
        # 1: EyeWhite
        make_mtoon_material("Mochi_EyeWhite", base_tex_idx=4, shade_hex="#EFE6EA", outline_mode="none", gi_equalization=0.95),
        # 2: FaceEyeline
        make_mtoon_material("Mochi_FaceEyeline", base_tex_idx=5, base_factor=lash_base_factor, shade_hex="#3E1E18", outline_mode="none", alpha_mode="BLEND", render_queue_offset=1),
        # 3: FaceEyelash
        make_mtoon_material("Mochi_FaceEyelash", base_tex_idx=7, base_factor=lash_base_factor, shade_hex="#3E1E18", outline_mode="none", alpha_mode="BLEND", render_queue_offset=3),
        # 4: FaceBrow
        make_mtoon_material("Mochi_FaceBrow", base_tex_idx=8, base_factor=brow_base_factor, shade_hex="#633E2C", outline_mode="none", alpha_mode="BLEND", render_queue_offset=2),
        # 5: EyeIris
        make_mtoon_material("Mochi_EyeIris", base_tex_idx=9, shade_hex="#F5DFC8", outline_mode="none", alpha_mode="MASK", alpha_cutoff=0.5, gi_equalization=0.96),
        # 6: EyeHighlight
        make_mtoon_material("Mochi_EyeHighlight", base_tex_idx=10, shade_hex="#FFFFFF", emissive_hex="#26221E", outline_mode="none", alpha_mode="MASK", alpha_cutoff=0.22, render_queue_offset=2),
        # 7: Face_SKIN
        make_mtoon_material("Mochi_FaceSkin", base_tex_idx=11, normal_tex_idx=12, shade_hex="#F2B8A8", outline_mode="worldCoordinates", outline_width=0.00085, outline_tex_idx=13, outline_hex="#5A332D", shading_shift=-0.10),
        # 8: EyeExtra
        make_mtoon_material("Mochi_EyeExtra", base_tex_idx=14, shade_hex="#FFFFFF", outline_mode="none", alpha_mode="BLEND", render_queue_offset=2),
        # 9: Body_SKIN
        make_mtoon_material("Mochi_BodySkin", base_tex_idx=15, normal_tex_idx=16, shade_hex="#F2B8A8", outline_mode="worldCoordinates", outline_width=0.00095, outline_hex="#5A332D", alpha_mode="MASK", alpha_cutoff=0.5, shading_shift=-0.08),
        # 10: Tops_CLOTH (Onepiece)
        make_mtoon_material("Mochi_OutfitCloth", base_tex_idx=17, shade_hex=outfit_shade_hex, outline_mode="worldCoordinates", outline_width=0.00115, outline_hex=outfit_outline_hex, alpha_mode="MASK", alpha_cutoff=0.5, double_sided=True),
        # 11: Shoes_CLOTH
        make_mtoon_material("Mochi_ShoesCloth", base_tex_idx=18, shade_hex=outfit_shade_hex, outline_mode="worldCoordinates", outline_width=0.00105, outline_hex=outfit_outline_hex, alpha_mode="MASK", alpha_cutoff=0.5),
        # 12: HairBack
        make_mtoon_material("Mochi_HairBack", base_tex_idx=19, normal_tex_idx=20, matcap_tex_idx=21, matcap_hex="#524028", base_factor=hair_base_factor, shade_hex="#724832", outline_mode="worldCoordinates", outline_width=0.00105, outline_hex="#472B1E", alpha_mode="MASK", alpha_cutoff=0.35, double_sided=True),
        # 13: Hair_01
        make_mtoon_material("Mochi_Hair01", base_tex_idx=22, normal_tex_idx=23, matcap_tex_idx=21, matcap_hex="#524028", base_factor=hair_base_factor, shade_hex="#724832", outline_mode="worldCoordinates", outline_width=0.00105, outline_hex="#472B1E", alpha_mode="MASK", alpha_cutoff=0.5, double_sided=True),
        # 14: Hair_02
        make_mtoon_material("Mochi_Hair02", base_tex_idx=25, normal_tex_idx=23, matcap_tex_idx=21, matcap_hex="#524028", base_factor=hair_base_factor, shade_hex="#724832", outline_mode="worldCoordinates", outline_width=0.00105, outline_hex="#472B1E", alpha_mode="MASK", alpha_cutoff=0.5, double_sided=True),
        # 15: Hair_03
        make_mtoon_material("Mochi_Hair03", base_tex_idx=26, normal_tex_idx=23, matcap_tex_idx=21, matcap_hex="#524028", base_factor=hair_base_factor, shade_hex="#724832", outline_mode="worldCoordinates", outline_width=0.00105, outline_hex="#472B1E", alpha_mode="MASK", alpha_cutoff=0.5, double_sided=True),
    ]

    acc_mat_specs = {
        "Mochi_Plush_Cream": ("#FBF2E3", "#E2C8AE", None, "#5E3E32"),
        "Mochi_EarInner_Peach": ("#F5B7A5", "#DF9182", None, "#6B3C36"),
        "Mochi_Bow_Caramel": ("#E8A85F", "#C8823B", None, "#8C5830"),
        "Mochi_Plush_BerryPink": ("#F9C2CF", "#DF93A8", None, "#6B3A48"),
        "Mochi_EarInner_Rose": ("#FCE0E6", "#E8B0BE", None, "#754250"),
        "Mochi_Charm_Strawberry": ("#E03A4E", "#AC1F34", None, "#7D1E2E"),
        "Mochi_Charm_Leaf": ("#6BBF59", "#4A943B", None, "#366B2B"),
        "Mochi_Plush_Lavender": ("#D8CBF5", "#B09EE0", None, "#54417A"),
        "Mochi_Charm_GoldStar": ("#FFE082", "#D9AC45", "#382A08", "#6E5018"),
        "Mochi_Headset_Pearl": ("#FCF8FA", "#DFD2DC", None, "#5C4B5A"),
        "Mochi_Headset_PastelPink": ("#F9BED2", "#DC90AC", None, "#693E50"),
        "Mochi_Headset_Cushion": ("#F3E1E9", "#D4BAC7", None, "#5E4854"),
        "Mochi_Headset_NeonPink": ("#FFA8D2", "#F078B4", "#FF6EB4", "#7A2E56"),
    }
    acc_mat_index = {}

    def get_acc_mat_idx(mname: str) -> int:
        if mname in acc_mat_index:
            return acc_mat_index[mname]
        lit_h, shd_h, emi_h, out_h = acc_mat_specs.get(mname, ("#FAF0E4", "#DECAB5", None, "#5E3E32"))
        idx = len(new_materials)
        is_collar_mat = mname in ("Mochi_Bow_Caramel", "Mochi_Charm_Strawberry", "Mochi_Charm_Leaf")
        new_materials.append(
            make_mtoon_material(
                mname,
                base_factor=hex_to_linear_rgb(lit_h) + [1.0],
                shade_hex=shd_h,
                emissive_hex=emi_h,
                outline_mode="none" if emi_h == "#FF6EB4" else "worldCoordinates",
                outline_width=0.00045 if is_collar_mat else 0.0009,
                outline_hex=out_h,
            )
        )
        acc_mat_index[mname] = idx
        return idx

    # 4) Pack deformed base meshes (Face=0, Body=1, Hair001=2) preserving shared vertex buffers & morph targets!
    new_meshes = []
    morph_rot_scale = s_head_total * ry180  # (3, 3)

    for m_i, orig_mesh in enumerate(orig_doc["meshes"]):
        # Pre-identify Body cloth vs inner forearm skin vertex sets so we can eliminate forearm-cuff clipping!
        cloth_vert_mask = None
        skin0_vert_mask = None
        if m_i == 1:
            n_body_v = orig_doc["accessors"][orig_mesh["primitives"][0]["attributes"]["POSITION"]]["count"]
            cloth_vert_mask = np.zeros(n_body_v, dtype=bool)
            skin0_vert_mask = np.zeros(n_body_v, dtype=bool)
            for p_scan in orig_mesh["primitives"]:
                p_idx = aud.read_accessor(orig_doc, orig_blob, p_scan["indices"]).astype(np.int64)
                if p_scan["material"] == 10:  # Tops_CLOTH (OutfitCloth)
                    cloth_vert_mask[p_idx] = True
                elif p_scan["material"] == 9 and len(p_idx) > 3000:  # Main BodySkin torso+arms primitive
                    skin0_vert_mask[p_idx] = True

        # Note: in VRoid VRMs, multiple primitives of the same mesh often share the SAME POSITION/NORMAL/TEXCOORD_0/JOINTS_0/WEIGHTS_0 accessors!
        # Caching transformed vertex accessors by original accessor tuple keeps file size compact (~12 MB instead of 60 MB)!
        shared_vert_cache = {}
        shared_morph_cache = {}
        new_prims = []

        for prim in orig_mesh["primitives"]:
            attrs = prim["attributes"]
            vkey = (
                attrs["POSITION"],
                attrs["NORMAL"],
                attrs["TEXCOORD_0"],
                attrs["JOINTS_0"],
                attrs["WEIGHTS_0"],
            )
            if vkey not in shared_vert_cache:
                pos = aud.read_accessor(orig_doc, orig_blob, attrs["POSITION"]).astype(np.float64)
                nrm = aud.read_accessor(orig_doc, orig_blob, attrs["NORMAL"]).astype(np.float64)
                uv = aud.read_accessor(orig_doc, orig_blob, attrs["TEXCOORD_0"]).astype(np.float32)
                j0 = aud.read_accessor(orig_doc, orig_blob, attrs["JOINTS_0"]).astype(np.uint16).copy()
                w0 = aud.read_accessor(orig_doc, orig_blob, attrs["WEIGHTS_0"]).astype(np.float32).copy()

                d_pos = lbs_deform_positions(pos, j0.astype(np.int64), w0.astype(np.float64), jm_final)
                d_pos[:, 1] += y_shift
                d_nrm = lbs_deform_normals(nrm, j0.astype(np.int64), w0.astype(np.float64), jm_final)

                if m_i == 1 and cloth_vert_mask is not None:
                    # 1) Re-bind uncollided Sleeve SpringBone joints (73,74,75,76 -> 72 L_LowerArm; 101,102,103,104 -> 100 R_LowerArm)
                    #    so sweater sleeve cuffs track the forearm 1:1 during sharp elbow bends (e.g. react_angry.vrma)!
                    l_slv = np.isin(j0, [73, 74, 75, 76])
                    r_slv = np.isin(j0, [101, 102, 103, 104])
                    j0[l_slv] = 72
                    j0[r_slv] = 100

                    # 2) Inflate sweater sleeve & cuff cloth outward (+5.5mm) and tuck covered inner forearm skin (-3.2mm)!
                    ax = np.abs(d_pos[:, 0])
                    ay = d_pos[:, 1]
                    is_sleeve_cloth = cloth_vert_mask & (ax > 0.185) & (ay > 0.78) & (ay < 0.94)
                    # Smoothly ramp inflation from +2mm at mid-upper-arm to +6mm at forearm cuff
                    cuff_ramp = np.clip((ax - 0.185) / 0.14, 0.35, 1.0)[:, None]
                    d_pos[is_sleeve_cloth] += d_nrm[is_sleeve_cloth] * (0.0060 * cuff_ramp[is_sleeve_cloth])

                    is_covered_forearm = skin0_vert_mask & (~cloth_vert_mask) & (ax > 0.195) & (ax < 0.346) & (ay > 0.81) & (ay < 0.92)
                    d_pos[is_covered_forearm] -= d_nrm[is_covered_forearm] * 0.0032

                wsum = w0.sum(axis=1, keepdims=True)
                w0_norm = np.divide(w0, np.maximum(wsum, 1e-8)).astype(np.float32)

                acc_pos = packer.add_accessor(d_pos.astype(np.float32), 5126, "VEC3", target=34962, with_minmax=True)
                acc_nrm = packer.add_accessor(d_nrm.astype(np.float32), 5126, "VEC3", target=34962)
                acc_uv = packer.add_accessor(uv, 5126, "VEC2", target=34962)
                acc_j0 = packer.add_accessor(j0, 5123, "VEC4", target=34962)
                acc_w0 = packer.add_accessor(w0_norm, 5126, "VEC4", target=34962)
                shared_vert_cache[vkey] = {
                    "POSITION": acc_pos,
                    "NORMAL": acc_nrm,
                    "TEXCOORD_0": acc_uv,
                    "JOINTS_0": acc_j0,
                    "WEIGHTS_0": acc_w0,
                }

            idx_arr = aud.read_accessor(orig_doc, orig_blob, prim["indices"]).astype(np.uint32)
            acc_idx = packer.add_accessor(idx_arr, 5125, "SCALAR", target=34963)

            new_p = {
                "attributes": dict(shared_vert_cache[vkey]),
                "indices": acc_idx,
                "material": prim["material"],
                "mode": prim.get("mode", 4),
            }

            if "targets" in prim and prim["targets"]:
                new_targets = []
                for t in prim["targets"]:
                    tkey = (t.get("POSITION"), t.get("NORMAL"))
                    if tkey not in shared_morph_cache:
                        dp = aud.read_accessor(orig_doc, orig_blob, t["POSITION"]).astype(np.float64)
                        dp_new = (morph_rot_scale @ dp.T).T.astype(np.float32)
                        t_entry = {
                            "POSITION": packer.add_accessor(dp_new, 5126, "VEC3", target=34962, with_minmax=True)
                        }
                        if "NORMAL" in t:
                            dn = aud.read_accessor(orig_doc, orig_blob, t["NORMAL"]).astype(np.float64)
                            dn_new = (ry180 @ dn.T).T.astype(np.float32)
                            t_entry["NORMAL"] = packer.add_accessor(dn_new, 5126, "VEC3", target=34962)
                        shared_morph_cache[tkey] = t_entry
                    new_targets.append(dict(shared_morph_cache[tkey]))
                new_p["targets"] = new_targets

            new_prims.append(new_p)

        mesh_obj = {"name": orig_mesh.get("name", f"Mesh_{m_i}"), "primitives": new_prims}
        target_names = (orig_mesh.get("extras") or {}).get("targetNames") or (orig_mesh["primitives"][0].get("extras") or {}).get("targetNames")
        if target_names:
            mesh_obj["extras"] = {"targetNames": list(target_names)}
        new_meshes.append(mesh_obj)

    # 5) Pack skinned 3D Plush Headwear Ears, Skinned 3D Collar Accents, & Toggleable Rigid 'Headset_Prop' Node!
    ear_acc_name = {
        "classic": "Acc_Ears_Classic",
        "berry": "Acc_Ears_Berry",
        "lavender": "Acc_Ears_Lavender",
    }[variant]

    def build_skinned_ear_mesh(prims_list):
        out_prims = []
        for p in prims_list:
            # p["pos"] is in head-local coordinates -> shift to world bind space (head_world + pos)!
            local_pos = p["pos"].copy()
            if variant == "berry":
                local_pos[:, 1] -= 0.015  # Match exact 1.222m peak height of classic & lavender!
            world_pos = (local_pos.astype(np.float64) + head_world).astype(np.float32)
            N = len(local_pos)
            j0 = np.zeros((N, 4), dtype=np.uint16)
            w0 = np.zeros((N, 4), dtype=np.float32)

            for vi in range(N):
                lx, ly, lz = float(local_pos[vi, 0]), float(local_pos[vi, 1]), float(local_pos[vi, 2])
                tag = "L" if lx < 0 else "R"
                ax = abs(lx)
                if variant == "berry":
                    s1, s2, s3 = ear_joint_slots[tag]
                    # Headband sits near ax < 0.115 & ly < 0.215; floppy lop ear arches out to ax ~ 0.14..0.19 and drops down to ly ~ 0.06!
                    if ax < 0.072 and ly < 0.220:
                        j0[vi] = [head_joint_slot, 0, 0, 0]
                        w0[vi] = [1.0, 0.0, 0.0, 0.0]
                    elif ly >= 0.205 and ax < 0.132:
                        # Upper arch: blend Head -> BunnyEar1
                        t = np.clip((ax - 0.068) / 0.064, 0.0, 1.0)
                        j0[vi] = [head_joint_slot, s1, 0, 0]
                        w0[vi] = [1.0 - t, t, 0.0, 0.0]
                    elif ly >= 0.135:
                        # Mid flop: blend BunnyEar1 -> BunnyEar2
                        t = np.clip((0.225 - ly) / 0.090, 0.0, 1.0)
                        j0[vi] = [s1, s2, 0, 0]
                        w0[vi] = [1.0 - t, t, 0.0, 0.0]
                    else:
                        # Lower floppy tip: blend BunnyEar2 -> BunnyEar3
                        t = np.clip((0.135 - ly) / 0.075, 0.0, 1.0)
                        j0[vi] = [s2, s3, 0, 0]
                        w0[vi] = [1.0 - t, t, 0.0, 0.0]
                else:
                    s1, s2 = ear_joint_slots[tag]
                    # Plush bear ears: headband rigid on Head; outer ear tips (ly > 0.195, ax > 0.055) blend to BearEar1/2!
                    if ly < 0.192 or ax < 0.052:
                        j0[vi] = [head_joint_slot, 0, 0, 0]
                        w0[vi] = [1.0, 0.0, 0.0, 0.0]
                    else:
                        t = np.clip((ly - 0.192) / 0.068, 0.0, 1.0)
                        j0[vi] = [head_joint_slot, s1, s2, 0]
                        w0[vi] = [1.0 - t, t * 0.65, t * 0.35, 0.0]

            out_prims.append({
                "attributes": {
                    "POSITION": packer.add_accessor(world_pos, 5126, "VEC3", target=34962, with_minmax=True),
                    "NORMAL": packer.add_accessor(p["nrm"], 5126, "VEC3", target=34962),
                    "TEXCOORD_0": packer.add_accessor(p["uv"], 5126, "VEC2", target=34962),
                    "JOINTS_0": packer.add_accessor(j0, 5123, "VEC4", target=34962),
                    "WEIGHTS_0": packer.add_accessor(w0, 5126, "VEC4", target=34962),
                },
                "indices": packer.add_accessor(p["idx"], 5125, "SCALAR", target=34963),
                "material": get_acc_mat_idx(p["mat_name"]),
                "mode": 4,
            })
        mesh_i = len(new_meshes)
        new_meshes.append({"name": "Mochi_PlushEars", "primitives": out_prims})
        append_child_node(None, "Mochi_PlushEars", [0.0, 0.0, 0.0], mesh_i=mesh_i, skin_i=0)

    build_skinned_ear_mesh(acc_library[ear_acc_name])

    # Optional 3D Collar Bow / Strawberry Charm (classic & berry) skinned cleanly to upperChest!
    collar_acc_name = {"classic": "Acc_Collar_Classic", "berry": "Acc_Collar_Berry", "lavender": None}[variant]
    if collar_acc_name:
        c_prims = []
        for p in acc_library[collar_acc_name]:
            world_pos = (p["pos"].astype(np.float64) + uch_world).astype(np.float32)
            N = len(world_pos)
            j0 = np.zeros((N, 4), dtype=np.uint16)
            j0[:, 0] = uch_joint_slot
            w0 = np.zeros((N, 4), dtype=np.float32)
            w0[:, 0] = 1.0
            c_prims.append({
                "attributes": {
                    "POSITION": packer.add_accessor(world_pos, 5126, "VEC3", target=34962, with_minmax=True),
                    "NORMAL": packer.add_accessor(p["nrm"], 5126, "VEC3", target=34962),
                    "TEXCOORD_0": packer.add_accessor(p["uv"], 5126, "VEC2", target=34962),
                    "JOINTS_0": packer.add_accessor(j0, 5123, "VEC4", target=34962),
                    "WEIGHTS_0": packer.add_accessor(w0, 5126, "VEC4", target=34962),
                },
                "indices": packer.add_accessor(p["idx"], 5125, "SCALAR", target=34963),
                "material": get_acc_mat_idx(p["mat_name"]),
                "mode": 4,
            })
        cm_i = len(new_meshes)
        new_meshes.append({"name": f"Mochi_Collar_{variant}", "primitives": c_prims})
        append_child_node(None, f"Mochi_Collar_{variant}", [0.0, 0.0, 0.0], mesh_i=cm_i, skin_i=0)

    # Toggleable 'Headset_Prop' node attached directly as rigid child of 'head' bone node (Node 20)!
    hs_prims = []
    for p in acc_library["Headset_Prop"]:
        hs_prims.append({
            "attributes": {
                "POSITION": packer.add_accessor(p["pos"], 5126, "VEC3", target=34962, with_minmax=True),
                "NORMAL": packer.add_accessor(p["nrm"], 5126, "VEC3", target=34962),
                "TEXCOORD_0": packer.add_accessor(p["uv"], 5126, "VEC2", target=34962),
            },
            "indices": packer.add_accessor(p["idx"], 5125, "SCALAR", target=34963),
            "material": get_acc_mat_idx(p["mat_name"]),
            "mode": 4,
        })
    hs_mesh_i = len(new_meshes)
    new_meshes.append({"name": "Headset_Prop_Mesh", "primitives": hs_prims})
    append_child_node(head_idx, "Headset_Prop", [0.0, 0.0, 0.0], mesh_i=hs_mesh_i, skin_i=None)

    # 6) Build exact inverseBindMatrices for master skin 0 (column-major float32)!
    ibm_arr = np.zeros((len(master_joints), 4, 4), dtype=np.float32)
    for j_i, ni in enumerate(master_joints):
        w_mat = np.eye(4, dtype=np.float64)
        w_mat[:3, 3] = new_world_pos[ni]
        inv_w = np.linalg.inv(w_mat)
        ibm_arr[j_i] = inv_w.T.astype(np.float32)  # glTF column-major MAT4!

    ibm_acc = packer.add_accessor(ibm_arr.reshape((len(master_joints), 16)), 5126, "MAT4")
    new_skins = [{"name": "MochiMasterSkin", "skeleton": root_idx, "joints": master_joints, "inverseBindMatrices": ibm_acc}]

    # 7) Build VRMC_vrm 1.0 Humanoid, Expressions, LookAt, FirstPerson, and Meta!
    v0_to_v1_bone_name = {
        "leftThumbProximal": "leftThumbMetacarpal",
        "leftThumbIntermediate": "leftThumbProximal",
        "leftThumbDistal": "leftThumbDistal",
        "rightThumbProximal": "rightThumbMetacarpal",
        "rightThumbIntermediate": "rightThumbProximal",
        "rightThumbDistal": "rightThumbDistal",
    }
    human_bones = {}
    for hb in orig_vrm["humanoid"]["humanBones"]:
        bname = v0_to_v1_bone_name.get(hb["bone"], hb["bone"])
        human_bones[bname] = {"node": hb["node"]}

    # Recall Vivi Face Morph Target indices (node 0 = Face):
    # 0: ALL_Angry, 1: ALL_Fun, 2: ALL_Joy, 3: ALL_Sorrow, 4: ALL_Surprised
    # 5..9: BRW_Angry/Fun/Joy/Sorrow/Surprised
    # 12: EYE_Close, 13: EYE_Close_R, 14: EYE_Close_L, 15: EYE_Joy, 18: EYE_Sorrow, 19: EYE_Surprised, 20: EYE_Extra
    # 25: MTH_Fun, 26: MTH_Joy, 27: MTH_Sorrow, 28: MTH_Surprised
    # 29: MTH_A, 30: MTH_I, 31: MTH_U, 32: MTH_E, 33: MTH_O
    # 34: HA_Fung1 (cute little anime fang!), 40: EyeExtra_On
    preset_expressions = {
        "neutral": {"isBinary": False, "overrideBlink": "none", "overrideLookAt": "none", "overrideMouth": "none", "morphTargetBinds": []},
        "happy": {
            "isBinary": False,
            "overrideBlink": "blend",
            "overrideLookAt": "none",
            "overrideMouth": "none",
            "morphTargetBinds": [{"node": 0, "index": 2, "weight": 1.0}, {"node": 0, "index": 34, "weight": 0.28}],
        },
        "relaxed": {
            "isBinary": False,
            "overrideBlink": "none",
            "overrideLookAt": "none",
            "overrideMouth": "none",
            "morphTargetBinds": [{"node": 0, "index": 1, "weight": 1.0}],
        },
        "angry": {
            "isBinary": False,
            "overrideBlink": "none",
            "overrideLookAt": "none",
            "overrideMouth": "none",
            "morphTargetBinds": [{"node": 0, "index": 0, "weight": 1.0}],
        },
        "sad": {
            "isBinary": False,
            "overrideBlink": "none",
            "overrideLookAt": "none",
            "overrideMouth": "none",
            "morphTargetBinds": [{"node": 0, "index": 3, "weight": 1.0}, {"node": 0, "index": 40, "weight": 0.65}],
        },
        "surprised": {
            "isBinary": False,
            "overrideBlink": "none",
            "overrideLookAt": "none",
            "overrideMouth": "none",
            "morphTargetBinds": [{"node": 0, "index": 4, "weight": 1.0}],
        },
        "blink": {
            "isBinary": False,
            "overrideBlink": "none",
            "overrideLookAt": "none",
            "overrideMouth": "none",
            "morphTargetBinds": [{"node": 0, "index": 12, "weight": 1.0}],
        },
        "blinkLeft": {
            "isBinary": False,
            "overrideBlink": "none",
            "overrideLookAt": "none",
            "overrideMouth": "none",
            "morphTargetBinds": [{"node": 0, "index": 14, "weight": 1.0}],
        },
        "blinkRight": {
            "isBinary": False,
            "overrideBlink": "none",
            "overrideLookAt": "none",
            "overrideMouth": "none",
            "morphTargetBinds": [{"node": 0, "index": 13, "weight": 1.0}],
        },
        "aa": {
            "isBinary": False,
            "overrideBlink": "none",
            "overrideLookAt": "none",
            "overrideMouth": "none",
            "morphTargetBinds": [{"node": 0, "index": 29, "weight": 1.0}],
        },
        "ih": {
            "isBinary": False,
            "overrideBlink": "none",
            "overrideLookAt": "none",
            "overrideMouth": "none",
            "morphTargetBinds": [{"node": 0, "index": 30, "weight": 1.0}],
        },
        "ou": {
            "isBinary": False,
            "overrideBlink": "none",
            "overrideLookAt": "none",
            "overrideMouth": "none",
            "morphTargetBinds": [{"node": 0, "index": 31, "weight": 1.0}],
        },
        "ee": {
            "isBinary": False,
            "overrideBlink": "none",
            "overrideLookAt": "none",
            "overrideMouth": "none",
            "morphTargetBinds": [{"node": 0, "index": 32, "weight": 1.0}],
        },
        "oh": {
            "isBinary": False,
            "overrideBlink": "none",
            "overrideLookAt": "none",
            "overrideMouth": "none",
            "morphTargetBinds": [{"node": 0, "index": 33, "weight": 1.0}],
        },
    }

    custom_expressions = {
        "shy": {
            "isBinary": False,
            "overrideBlink": "none",
            "overrideLookAt": "none",
            "overrideMouth": "none",
            "morphTargetBinds": [{"node": 0, "index": 8, "weight": 0.55}, {"node": 0, "index": 25, "weight": 0.55}],
        },
        "sleepy": {
            "isBinary": False,
            "overrideBlink": "blend",
            "overrideLookAt": "none",
            "overrideMouth": "none",
            "morphTargetBinds": [{"node": 0, "index": 12, "weight": 0.72}, {"node": 0, "index": 33, "weight": 0.25}],
        },
        "thinking": {
            "isBinary": False,
            "overrideBlink": "none",
            "overrideLookAt": "none",
            "overrideMouth": "none",
            "morphTargetBinds": [{"node": 0, "index": 6, "weight": 0.45}, {"node": 0, "index": 31, "weight": 0.35}],
        },
    }

    # 8) Build VRMC_springBone 1.0 Colliders, ColliderGroups, & Full Descendant Hair/Skirt/Sleeve/Ear Springs!
    orig_sec = orig_vrm["secondaryAnimation"]
    v1_colliders = []
    v1_collider_groups = []
    head_cg_idx = None

    for cg_i, cg in enumerate(orig_sec.get("colliderGroups", [])):
        ni = cg["node"]
        sc = s_head_total if ni in head_tree else s_body
        grp_col_indices = []
        for col in cg.get("colliders", []):
            off = col["offset"]
            # Rotate collider offset 180 deg around Y (-x, +y, -z) & scale!
            v1_off = [
                round(float(-off["x"] * sc), 6),
                round(float(off["y"] * sc), 6),
                round(float(-off["z"] * sc), 6),
            ]
            rad_boost = 1.16 if ni in (128, 141) else 1.0  # Boost thigh colliders to prevent skirt upward/inward clip
            rad = round(float(col["radius"] * sc * rad_boost), 6)
            c_idx = len(v1_colliders)
            v1_colliders.append({
                "node": ni,
                "shape": {"sphere": {"offset": v1_off, "radius": rad}},
            })
            grp_col_indices.append(c_idx)
        v1_collider_groups.append({"name": f"ColliderGrp_{cg_i}", "colliders": grp_col_indices})
        if ni == head_idx:
            head_cg_idx = cg_i

    v1_springs = []
    for bg_i, bg in enumerate(orig_sec.get("boneGroups", [])):
        comment = bg.get("comment") or ""
        if comment == "Sleeve":
            # Sleeve cuffs are now bound 1:1 to LowerArm to prevent forearm-cuff lag clipping!
            continue
        stiff = float(bg.get("stiffiness", 0.5))
        grav = float(bg.get("gravityPower", 0.0))
        gdir = bg.get("gravityDir", {"x": 0, "y": -1, "z": 0})
        v1_gdir = [float(-gdir["x"]), float(gdir["y"]), float(-gdir["z"])]
        drag = float(bg.get("dragForce", 0.4))
        hit_r = float(bg.get("hitRadius", 0.02))
        if comment == "Skirt":
            # Grounded downward gravity + silky damping so skirt sways gently during walk without flaring upward!
            stiff = 1.15
            grav = 0.52
            v1_gdir = [0.0, -1.0, 0.0]
            drag = 0.65
            hit_r = 0.032
        cgs = list(bg.get("colliderGroups", []))

        for root_bone in bg.get("bones", []):
            sc = s_head_total if root_bone in head_tree else s_body
            # Walk linear descendant chain
            chain = [root_bone]
            curr = root_bone
            while new_nodes[curr].get("children"):
                curr = new_nodes[curr]["children"][0]
                chain.append(curr)

            # Append 4cm tail node if leaf isn't already an *_end node so the tip bone also swings in VRM 1.0!
            leaf = chain[-1]
            if not new_nodes[leaf]["name"].endswith("_end"):
                if len(chain) >= 2:
                    d_vec = new_world_pos[chain[-1]] - new_world_pos[chain[-2]]
                    d_norm = np.linalg.norm(d_vec)
                    tail_rel = (d_vec / d_norm * (0.045 * sc)) if d_norm > 1e-5 else np.array([0.0, -0.045 * sc, 0.0])
                else:
                    tail_rel = np.array([0.0, -0.045 * sc, 0.0])
                tail_ni = append_child_node(leaf, f"{new_nodes[leaf]['name']}_tail", tail_rel)
                chain.append(tail_ni)

            joints_v1 = []
            for j_ni in chain[:-1]:
                joints_v1.append({
                    "node": j_ni,
                    "hitRadius": round(hit_r * sc, 6),
                    "stiffness": round(stiff, 5),
                    "gravityPower": round(grav, 5),
                    "gravityDir": v1_gdir,
                    "dragForce": round(drag, 5),
                })
            joints_v1.append({"node": chain[-1]})

            sp_entry = {
                "name": bg.get("comment") or new_nodes[root_bone]["name"],
                "joints": joints_v1,
            }
            if cgs:
                sp_entry["colliderGroups"] = cgs
            v1_springs.append(sp_entry)

    # Append our custom 3D Plush Ear SpringBone chains!
    for ec in ear_spring_chains:
        joints_v1 = []
        for j_ni in ec["nodes"][:-1]:
            joints_v1.append({
                "node": j_ni,
                "hitRadius": ec["hitRadius"],
                "stiffness": ec["stiffness"],
                "gravityPower": ec["gravityPower"],
                "gravityDir": [0.0, -1.0, 0.0],
                "dragForce": ec["dragForce"],
            })
        joints_v1.append({"node": ec["nodes"][-1]})
        sp_entry = {"name": ec["name"], "joints": joints_v1}
        if head_cg_idx is not None:
            sp_entry["colliderGroups"] = [head_cg_idx]
        v1_springs.append(sp_entry)

    title_map = {
        "classic": "Mochi (Classic Cream Bear Hoodie)",
        "berry": "Mochi (Strawberry Lop-Bunny Knit)",
        "lavender": "Mochi (Starry Lavender Pajamas)",
    }

    bin_bytes = packer.finalize()

    # Prune unused empty non-mesh scene roots (154, 156 in raw Vivi had no children & no mesh)
    clean_scene_roots = [
        ri for ri in scene_roots if ("mesh" in new_nodes[ri]) or (new_nodes[ri].get("children"))
    ]

    gltf_doc = {
        "asset": {"generator": "MochiAgent v4+ VRM 1.0 Studio Pipeline", "version": "2.0"},
        "scene": 0,
        "scenes": [{"name": "MochiScene", "nodes": clean_scene_roots}],
        "nodes": new_nodes,
        "meshes": new_meshes,
        "skins": new_skins,
        "materials": new_materials,
        "textures": new_textures,
        "images": new_images,
        "samplers": new_samplers,
        "accessors": packer.accessors,
        "bufferViews": packer.buffer_views,
        "buffers": [{"byteLength": len(bin_bytes)}],
        "extensionsUsed": [
            "VRMC_vrm",
            "VRMC_springBone",
            "VRMC_materials_mtoon",
            "KHR_materials_unlit",
        ],
        "extensions": {
            "VRMC_vrm": {
                "specVersion": "1.0",
                "meta": {
                    "name": title_map[variant],
                    "version": "4.0.0",
                    "authors": ["VRoid CC0 Base", "MochiAgent Studio"],
                    "licenseUrl": "https://vrm.dev/licenses/1.0/",
                    "avatarPermission": "everyone",
                    "allowExcessivelyViolentUsage": False,
                    "allowExcessivelySexualUsage": False,
                    "commercialUsage": "corporation",
                    "allowPoliticalOrReligiousUsage": False,
                    "allowAntisocialOrHateUsage": False,
                    "creditNotation": "unnecessary",
                    "allowRedistribution": True,
                    "modification": "allowModificationRedistribution",
                    "thumbnailImage": 27,
                },
                "humanoid": {"humanBones": human_bones},
                "firstPerson": {},
                "lookAt": {
                    "offsetFromHeadBone": [0.0, 0.068, 0.065],
                    "type": "bone",
                    "rangeMapHorizontalInner": {"inputMaxValue": 90.0, "outputScale": 10.0},
                    "rangeMapHorizontalOuter": {"inputMaxValue": 90.0, "outputScale": 12.0},
                    "rangeMapVerticalDown": {"inputMaxValue": 90.0, "outputScale": 10.0},
                    "rangeMapVerticalUp": {"inputMaxValue": 90.0, "outputScale": 10.0},
                },
                "expressions": {
                    "preset": preset_expressions,
                    "custom": custom_expressions,
                },
            },
            "VRMC_springBone": {
                "specVersion": "1.0",
                "colliders": v1_colliders,
                "colliderGroups": v1_collider_groups,
                "springs": v1_springs,
            },
        },
    }

    out_vrm = os.path.join(OUT_MODELS_DIR, f"mochi_{variant}.vrm")
    save_glb(gltf_doc, bin_bytes, out_vrm)
    sz_mb = os.path.getsize(out_vrm) / (1024 * 1024)
    print(f"Saved {out_vrm} ({sz_mb:.2f} MB) | nodes={len(new_nodes)} | springs={len(v1_springs)} | materials={len(new_materials)}")


def main():
    acc_library = extract_accessory_meshes()
    for variant in ("classic", "berry", "lavender"):
        build_one_variant(variant, acc_library)


if __name__ == "__main__":
    main()
