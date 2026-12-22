import json
import os
import struct
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed

RAW_ROOT = r"d:\MochiAgent\tools\pipeline_3d\raw\vrm_sources"
VRM_DIR = os.path.join(RAW_ROOT, "vrm_candidates")
VRMA_DIR = os.path.join(RAW_ROOT, "vrma_raw")

os.makedirs(VRM_DIR, exist_ok=True)
os.makedirs(VRMA_DIR, exist_ok=True)

VRM_CANDIDATES = {
    "AvatarSample_A.vrm": "https://raw.githubusercontent.com/semperai/amica/master/public/vrm/AvatarSample_A.vrm",
    "AvatarSample_B.vrm": "https://raw.githubusercontent.com/semperai/amica/master/public/vrm/AvatarSample_B.vrm",
    "AvatarSample_C.vrm": "https://raw.githubusercontent.com/semperai/amica/master/public/vrm/AvatarSample_C.vrm",
    "Vita.vrm": "https://raw.githubusercontent.com/madjin/vrm-samples/master/vroid/beta/Vita.vrm",
    "Vivi.vrm": "https://raw.githubusercontent.com/madjin/vrm-samples/master/vroid/beta/Vivi.vrm",
    "Sendagaya_Shino.vrm": "https://raw.githubusercontent.com/madjin/vrm-samples/master/vroid/beta/Sendagaya_Shino.vrm",
    "Seed-san.vrm": "https://raw.githubusercontent.com/madjin/vrm-samples/master/Seed-san/vrm/Seed-san.vrm",
    "Elmer.vrm": "https://raw.githubusercontent.com/not-elm/desktop-homunculus/main/engine/assets/vrm/Elmer.vrm",
}

VRMA_SOURCES = {
    # tk256ailab/vrm-viewer
    "tk_Relax.vrma": "https://raw.githubusercontent.com/tk256ailab/vrm-viewer/main/VRMA/Relax.vrma",
    "tk_LookAround.vrma": "https://raw.githubusercontent.com/tk256ailab/vrm-viewer/main/VRMA/LookAround.vrma",
    "tk_Blush.vrma": "https://raw.githubusercontent.com/tk256ailab/vrm-viewer/main/VRMA/Blush.vrma",
    "tk_Angry.vrma": "https://raw.githubusercontent.com/tk256ailab/vrm-viewer/main/VRMA/Angry.vrma",
    "tk_Sad.vrma": "https://raw.githubusercontent.com/tk256ailab/vrm-viewer/main/VRMA/Sad.vrma",
    "tk_Sleepy.vrma": "https://raw.githubusercontent.com/tk256ailab/vrm-viewer/main/VRMA/Sleepy.vrma",
    "tk_Clapping.vrma": "https://raw.githubusercontent.com/tk256ailab/vrm-viewer/main/VRMA/Clapping.vrma",
    "tk_Goodbye.vrma": "https://raw.githubusercontent.com/tk256ailab/vrm-viewer/main/VRMA/Goodbye.vrma",
    "tk_Thinking.vrma": "https://raw.githubusercontent.com/tk256ailab/vrm-viewer/main/VRMA/Thinking.vrma",
    "tk_Surprised.vrma": "https://raw.githubusercontent.com/tk256ailab/vrm-viewer/main/VRMA/Surprised.vrma",
    "tk_Jump.vrma": "https://raw.githubusercontent.com/tk256ailab/vrm-viewer/main/VRMA/Jump.vrma",
    # not-elm/desktop-homunculus
    "elm_idle-maid.vrma": "https://raw.githubusercontent.com/not-elm/desktop-homunculus/main/engine/assets/vrma/idle-maid.vrma",
    "elm_idle-sitting.vrma": "https://raw.githubusercontent.com/not-elm/desktop-homunculus/main/engine/assets/vrma/idle-sitting.vrma",
    # ekza-space/ekza-studio
    "ekza_walk.vrma": "https://raw.githubusercontent.com/ekza-space/ekza-studio/main/apps/web/public/library/animations/walk.vrma",
    "ekza_idle.vrma": "https://raw.githubusercontent.com/ekza-space/ekza-studio/main/apps/web/public/library/animations/idle.vrma",
    # semperai/amica
    "amica_idle_loop.vrma": "https://raw.githubusercontent.com/semperai/amica/master/public/animations/idle_loop.vrma",
    "amica_greeting.vrma": "https://raw.githubusercontent.com/semperai/amica/master/public/animations/greeting.vrma",
    "amica_peaceSign.vrma": "https://raw.githubusercontent.com/semperai/amica/master/public/animations/peaceSign.vrma",
}


def inspect_glb_header(path: str) -> str:
    with open(path, "rb") as f:
        header = f.read(12)
        if len(header) < 12:
            return "INVALID_SHORT"
        magic, version, total_len = struct.unpack("<4sII", header)
        if magic != b"glTF":
            return f"NON_GLB({magic!r})"
        chunk_len, chunk_type = struct.unpack("<II", f.read(8))
        json_bytes = f.read(chunk_len)
        doc = json.loads(json_bytes.decode("utf-8"))
        exts = list((doc.get("extensions") or {}).keys())
        return f"glTF v{version}, {total_len/1024:.1f} KB, exts={exts}"


def fetch_one(name: str, url: str, out_dir: str):
    dest = os.path.join(out_dir, name)
    if os.path.exists(dest) and os.path.getsize(dest) > 1024:
        return name, "CACHED", inspect_glb_header(dest)
    req = urllib.request.Request(url, headers={"User-Agent": "MochiAgent-VRM-Pipeline/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            data = resp.read()
        with open(dest, "wb") as f:
            f.write(data)
        return name, "OK", inspect_glb_header(dest)
    except Exception as exc:
        return name, f"ERR: {exc}", ""


def main():
    tasks = []
    with ThreadPoolExecutor(max_workers=8) as pool:
        for name, url in VRM_CANDIDATES.items():
            tasks.append(("VRM", pool.submit(fetch_one, name, url, VRM_DIR)))
        for name, url in VRMA_SOURCES.items():
            tasks.append(("VRMA", pool.submit(fetch_one, name, url, VRMA_DIR)))

        for kind, fut in tasks:
            name, status, info = fut.result()
            print(f"[{kind}] {name:24s} -> {status:8s} | {info}")


if __name__ == "__main__":
    main()
