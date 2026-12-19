"""Cloud Image-to-3D generation for Mochi variants via HuggingFace Spaces (ZERO local GPU usage).

Connects to `tencent/Hunyuan3D-2.1` (with fallback to `tencent/Hunyuan3D-2`), tries `/generation_all`
and falls back cleanly to `/shape_generation` + crisp normal-aware front/back UV texture baking in
headless Blender 4.2 LTS when `/generation_all` exceeds non-PRO ZeroGPU single-task duration limits.
Verifies every `raw_<variant>.glb` with `trimesh`.
"""
import json
import shutil
import subprocess
import sys
import time
from pathlib import Path
import trimesh
from gradio_client import Client, handle_file

from texture_synth import synthesize_front_back_textures

BASE_DIR = Path(r"d:\MochiAgent\tools\pipeline_3d")
REFS_DIR = BASE_DIR / "refs"
RAW_DIR = BASE_DIR / "raw"
TEX_DIR = RAW_DIR / "textures"
BLENDER_EXE = Path(r"D:\Tools\blender-4.2.8-windows-x64\blender.exe")
BAKE_SCRIPT = BASE_DIR / "bake_raw_texture_blender.py"

RAW_DIR.mkdir(parents=True, exist_ok=True)
TEX_DIR.mkdir(parents=True, exist_ok=True)

VARIANTS = [
    ("classic", REFS_DIR / "mochi_apose_classic.png", RAW_DIR / "raw_classic.glb"),
    ("berry", REFS_DIR / "mochi_apose_berry.png", RAW_DIR / "raw_berry.glb"),
    ("lavender", REFS_DIR / "mochi_apose_lavender.png", RAW_DIR / "raw_lavender.glb"),
]

SPACES = [
    "tencent/Hunyuan3D-2.1",
    "tencent/Hunyuan3D-2",
]


def extract_filepath(val) -> str:
    if isinstance(val, dict):
        return val.get("path") or val.get("value") or ""
    return str(val) if val else ""


def inspect_glb(glb_path: Path, require_texture: bool = True) -> dict:
    scene_or_mesh = trimesh.load(str(glb_path), force="scene")
    total_verts = 0
    total_faces = 0
    has_texture = False
    has_vertex_color = False
    tex_sizes = []

    geoms = (
        list(scene_or_mesh.geometry.values())
        if isinstance(scene_or_mesh, trimesh.Scene)
        else [scene_or_mesh]
    )
    for g in geoms:
        if not hasattr(g, "vertices") or not hasattr(g, "faces"):
            continue
        total_verts += len(g.vertices)
        total_faces += len(g.faces)
        vis = getattr(g, "visual", None)
        if vis is not None:
            kind = getattr(vis, "kind", None)
            if kind == "texture":
                mat = getattr(vis, "material", None)
                img = getattr(mat, "baseColorTexture", None) or getattr(mat, "image", None)
                if img is not None:
                    has_texture = True
                    tex_sizes.append(getattr(img, "size", None))
            elif kind in ("vertex", "face"):
                has_vertex_color = True

    size_mb = glb_path.stat().st_size / (1024 * 1024)
    color_ok = (has_texture or has_vertex_color) if require_texture else True
    return {
        "path": str(glb_path),
        "size_mb": round(size_mb, 3),
        "geometries": len(geoms),
        "vertices": total_verts,
        "faces": total_faces,
        "has_texture": has_texture,
        "has_vertex_color": has_vertex_color,
        "tex_sizes": tex_sizes,
        "valid": total_verts > 500 and total_faces > 1000 and color_ok,
    }


def fetch_cloud_mesh(name: str, png_path: Path, shape_cache_path: Path) -> tuple[Path, bool]:
    """Returns (glb_path, already_textured)."""
    if shape_cache_path.exists():
        info = inspect_glb(shape_cache_path, require_texture=False)
        if info["valid"]:
            print(f"  Using cached cloud shape mesh: {shape_cache_path} ({info['faces']} faces)", flush=True)
            return shape_cache_path, info["has_texture"]

    last_err = None
    for space_id in SPACES:
        try:
            print(f"  Connecting to HuggingFace Space: {space_id} ...", flush=True)
            client = Client(space_id)

            # 1) Try /generation_all first (succeeds when account has >=270s ZeroGPU quota)
            try:
                print(f"  Trying /generation_all on {space_id} ...", flush=True)
                gen_res = client.predict(
                    image=handle_file(str(png_path)),
                    steps=30,
                    guidance_scale=5.0,
                    seed=1234,
                    octree_resolution=256,
                    check_box_rembg=False,
                    num_chunks=8000,
                    randomize_seed=False,
                    api_name="/generation_all",
                )
                f_white = extract_filepath(gen_res[0])
                f_tex = extract_filepath(gen_res[1])
                if f_tex and Path(f_tex).exists():
                    try:
                        exp_res = client.predict(
                            file_out=handle_file(f_white),
                            file_out2=handle_file(f_tex),
                            file_type="glb",
                            reduce_face=True,
                            export_texture=True,
                            target_face_num=18000,
                            api_name="/on_export_click",
                        )
                        dl = extract_filepath(exp_res[1])
                        if dl and Path(dl).exists():
                            shutil.copy2(dl, shape_cache_path)
                            return shape_cache_path, True
                    except Exception as e_exp:
                        print(f"    /on_export_click note: {e_exp}", flush=True)
                    shutil.copy2(f_tex, shape_cache_path)
                    return shape_cache_path, True
            except Exception as e_all:
                print(f"    /generation_all unavailable ({e_all}); falling back to /shape_generation ...", flush=True)

            # 2) Call /shape_generation (60s ZeroGPU decorator — works without HF PRO!)
            t0 = time.time()
            shape_res = client.predict(
                image=handle_file(str(png_path)),
                steps=30,
                guidance_scale=5.0,
                seed=1234,
                octree_resolution=256,
                check_box_rembg=False,
                num_chunks=8000,
                randomize_seed=False,
                api_name="/shape_generation",
            )
            f_shape = extract_filepath(shape_res[0])
            if not f_shape or not Path(f_shape).exists():
                raise RuntimeError(f"Empty /shape_generation output: {shape_res}")
            shutil.copy2(f_shape, shape_cache_path)
            info = inspect_glb(shape_cache_path, require_texture=False)
            print(f"  /shape_generation succeeded in {time.time() - t0:.1f}s ({info['faces']} faces)", flush=True)
            return shape_cache_path, False
        except Exception as err:
            last_err = err
            print(f"  WARN [{name}] failed on {space_id}: {err}", flush=True)
            time.sleep(3)

    raise RuntimeError(f"All cloud spaces failed for {name}: {last_err}")


def bake_textured_raw_glb(name: str, png_path: Path, shape_glb: Path, out_glb: Path):
    print(f"  Synthesizing crisp front/back projection maps for {name} ...", flush=True)
    synth_info = synthesize_front_back_textures(name, png_path, TEX_DIR)

    cfg = {
        "variant": name,
        "shape_glb": str(shape_glb),
        "front_png": synth_info["front_path"],
        "back_png": synth_info["back_path"],
        "bbox_2d": synth_info["bbox_2d"],
        "out_glb": str(out_glb),
        "baked_png": str(TEX_DIR / f"baked_albedo_{name}.png"),
        "target_faces": 18500,
    }
    cfg_path = TEX_DIR / f"bake_cfg_{name}.json"
    cfg_path.write_text(json.dumps(cfg, indent=2), encoding="utf-8")

    cmd = [
        str(BLENDER_EXE),
        "--background",
        "--python-exit-code",
        "1",
        "--python",
        str(BAKE_SCRIPT),
        "--",
        str(cfg_path),
    ]
    print(f"  Running headless Blender UV + 1024x1024 albedo bake for {name} ...", flush=True)
    for attempt in range(3):
        proc = subprocess.run(cmd, capture_output=True, text=True)
        if proc.returncode == 0:
            return
        print(f"    Blender bake retry {attempt + 1}/3 for {name} (code {proc.returncode}) ...", flush=True)
        time.sleep(1)
    print(proc.stdout)
    print(proc.stderr)
    raise RuntimeError(f"Blender texture bake failed for {name} (code {proc.returncode})")


def main():
    force = "--force" in sys.argv
    summary = {}

    for idx, (name, png_path, out_path) in enumerate(VARIANTS):
        print(f"\n=== [{idx + 1}/{len(VARIANTS)}] Variant: {name} ===", flush=True)
        if out_path.exists() and not force:
            try:
                existing = inspect_glb(out_path, require_texture=True)
                if existing["valid"]:
                    print(f"  Already exists and valid: {existing}", flush=True)
                    summary[name] = existing
                    continue
            except Exception as e:
                print(f"  Regenerating {name} ({e})...", flush=True)

        shape_cache = RAW_DIR / f"shape_{name}.glb"
        mesh_path, already_textured = fetch_cloud_mesh(name, png_path, shape_cache)

        if already_textured:
            shutil.copy2(mesh_path, out_path)
        else:
            bake_textured_raw_glb(name, png_path, mesh_path, out_path)

        info = inspect_glb(out_path, require_texture=True)
        if not info["valid"]:
            raise RuntimeError(f"Validation failed for {out_path}: {info}")
        print(f"  VERIFIED [{name}]: {info}", flush=True)
        summary[name] = info

    print("\n=== ALL 3 TEXTURED CLOUD 3D RAW GLBS VERIFIED ===", flush=True)
    for k, v in summary.items():
        print(f"  {k}: {v}", flush=True)


if __name__ == "__main__":
    main()
