import io
import json
import os
import struct
from PIL import Image, ImageDraw

RAW_ROOT = r"d:\MochiAgent\tools\pipeline_3d\raw\vrm_sources"
VRM_DIR = os.path.join(RAW_ROOT, "vrm_candidates")
OUT_DIR = os.path.join(RAW_ROOT, "candidate_renders")

CANDIDATES = [
    "Elmer.vrm",
    "AvatarSample_B.vrm",
    "AvatarSample_C.vrm",
    "Vivi.vrm",
    "Vita.vrm",
    "Sendagaya_Shino.vrm",
    "Seed-san.vrm",
]


def print_meta_details():
    for fname in CANDIDATES:
        p = os.path.join(VRM_DIR, fname)
        with open(p, "rb") as f:
            data = f.read()
        clen, _ = struct.unpack_from("<II", data, 12)
        doc = json.loads(data[20 : 20 + clen].decode("utf-8"))
        exts = doc.get("extensions", {})
        if "VRMC_vrm" in exts:
            print(fname, "VRM 1.0 META:", json.dumps(exts["VRMC_vrm"].get("meta", {}), ensure_ascii=False))
        elif "VRM" in exts:
            print(fname, "VRM 0.x META:", json.dumps(exts["VRM"].get("meta", {}), ensure_ascii=False))


def main():
    print_meta_details()
    col_w = 420
    row_h = 420 + 680 + 44
    sheet = Image.new("RGB", (col_w * len(CANDIDATES), row_h), (242, 238, 244))
    draw = ImageDraw.Draw(sheet)

    for idx, fname in enumerate(CANDIDATES):
        base = os.path.splitext(fname)[0]
        x = idx * col_w
        draw.rectangle([x, 0, x + col_w - 2, 42], fill=(54, 42, 62))
        draw.text((x + 14, 14), f"[{idx+1}] {fname}", fill=(255, 242, 224))

        face_p = os.path.join(OUT_DIR, f"{base}_face.png")
        full_p = os.path.join(OUT_DIR, f"{base}_full.png")
        if os.path.exists(face_p):
            sheet.paste(Image.open(face_p).convert("RGB"), (x, 44))
        if os.path.exists(full_p):
            sheet.paste(Image.open(full_p).convert("RGB"), (x, 44 + 420))

    out_sheet = os.path.join(RAW_ROOT, "candidates_contact_sheet.png")
    sheet.save(out_sheet)
    print("Saved contact sheet:", out_sheet)


if __name__ == "__main__":
    main()
