"""Try high-res crater-free Cloud Shape Generation (octree_resolution=384, steps=50) on tencent/Hunyuan3D-2.1
using `mochi_apose_<variant>_blankface.png`, with automatic zero-block fallback to `raw/shape_<variant>.glb`.
"""
import json
import shutil
import time
from pathlib import Path

import trimesh
from gradio_client import Client, handle_file

BASE_DIR = Path(r"d:\MochiAgent\tools\pipeline_3d")
RAW_DIR = BASE_DIR / "raw"
BLANK_DIR = RAW_DIR / "refs_blank_face"

SPACES = [
    "tencent/Hunyuan3D-2.1",
    "tencent/Hunyuan3D-2",
]


def extract_filepath(val) -> str:
    if isinstance(val, dict):
        return val.get("path") or val.get("value") or ""
    if isinstance(val, (list, tuple)) and len(val) > 0:
        return extract_filepath(val[0])
    return str(val) if val else ""


def count_mesh_faces(glb_path: Path) -> int:
    m = trimesh.load(str(glb_path), force="mesh")
    return int(len(m.faces)) if hasattr(m, "faces") else 0


def try_fetch_v3_shape(variant: str) -> dict:
    blank_png = BLANK_DIR / f"mochi_apose_{variant}_blankface.png"
    v3_glb = RAW_DIR / f"shape_v3_{variant}.glb"
    v1_glb = RAW_DIR / f"shape_{variant}.glb"

    if v3_glb.exists() and v3_glb.stat().st_size > 200_000:
        fc = count_mesh_faces(v3_glb)
        if fc > 10_000:
            print(f"[{variant}] Cached shape_v3_{variant}.glb valid ({fc} faces)", flush=True)
            return {"variant": variant, "shape_glb": str(v3_glb), "source": "cloud_v3_384_cached", "faces": fc}

    for space_id in SPACES:
        try:
            print(f"[{variant}] Connecting to {space_id} for blankface /shape_generation (octree=384, steps=50) ...", flush=True)
            client = Client(space_id)
            t0 = time.time()
            res = client.predict(
                image=handle_file(str(blank_png)),
                steps=50,
                guidance_scale=5.0,
                seed=1234,
                octree_resolution=384,
                check_box_rembg=False,
                num_chunks=8000,
                randomize_seed=False,
                api_name="/shape_generation",
            )
            f_out = extract_filepath(res)
            if f_out and Path(f_out).exists():
                shutil.copy2(f_out, v3_glb)
                fc = count_mesh_faces(v3_glb)
                if fc > 10_000:
                    print(f"[{variant}] Cloud v3 /shape_generation SUCCEEDED in {time.time() - t0:.1f}s ({fc} faces)!", flush=True)
                    return {"variant": variant, "shape_glb": str(v3_glb), "source": f"{space_id}_384", "faces": fc}
        except Exception as err:
            err_str = str(err)
            print(f"[{variant}] {space_id} note: {err_str[:220]}", flush=True)
            # If ZeroGPU quota is exhausted globally for this IP/account, skip second space retry delay if also quota-hit
            if "ZeroGPU" in err_str or "quota" in err_str.lower() or "exceeded" in err_str.lower():
                continue

    if not v1_glb.exists():
        raise FileNotFoundError(f"Fallback shape mesh missing: {v1_glb}")
    fc_v1 = count_mesh_faces(v1_glb)
    print(f"[{variant}] Falling back cleanly to high-res cached {v1_glb.name} ({fc_v1} faces) + Blender 3D Crater Reconstruction!", flush=True)
    return {"variant": variant, "shape_glb": str(v1_glb), "source": "highres_shape_v1_fallback", "faces": fc_v1}


def main():
    manifest = {}
    for var in ("classic", "berry", "lavender"):
        manifest[var] = try_fetch_v3_shape(var)
        # If first variant hit global ZeroGPU quota on both spaces, still record remaining cleanly without wasting 3 mins
        if var == "classic" and manifest[var]["source"] == "highres_shape_v1_fallback":
            pass
    out_json = RAW_DIR / "v3_shape_manifest.json"
    out_json.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(f"\nSaved v3 shape manifest: {out_json}", flush=True)


if __name__ == "__main__":
    main()
