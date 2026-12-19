"""Preprocess the 3 Mochi A-pose reference sheets into clean RGBA PNGs with flood-filled transparent background."""
from collections import deque
from pathlib import Path
import numpy as np
from PIL import Image

SOURCES = {
    "mochi_apose_classic.png": r"C:\Users\Administrator\.gemini\antigravity\brain\af2a8f11-1db3-4684-92b5-7d5d099730e4\mochi_apose_classic_1797703637206.jpg",
    "mochi_apose_berry.png": r"C:\Users\Administrator\.gemini\antigravity\brain\af2a8f11-1db3-4684-92b5-7d5d099730e4\mochi_berry_apose_1797703633462.jpg",
    "mochi_apose_lavender.png": r"C:\Users\Administrator\.gemini\antigravity\brain\af2a8f11-1db3-4684-92b5-7d5d099730e4\mochi_lavender_apose_1797703641927.jpg",
}

OUT_DIR = Path(r"d:\MochiAgent\tools\pipeline_3d\refs")
OUT_DIR.mkdir(parents=True, exist_ok=True)


def flood_fill_white_to_alpha(img: Image.Image) -> Image.Image:
    rgb = np.array(img.convert("RGB"), dtype=np.int16)
    h, w, _ = rgb.shape

    # Background candidate: near-white and low saturation (JPEG compression tolerance)
    min_c = rgb.min(axis=2)
    max_c = rgb.max(axis=2)
    is_bg_candidate = (min_c >= 238) & ((max_c - min_c) <= 18)

    visited = np.zeros((h, w), dtype=bool)
    bg_mask = np.zeros((h, w), dtype=bool)
    q = deque()

    # Seed from all 4 image borders
    for x in range(w):
        for y in (0, h - 1):
            if is_bg_candidate[y, x] and not visited[y, x]:
                visited[y, x] = True
                q.append((y, x))
    for y in range(h):
        for x in (0, w - 1):
            if is_bg_candidate[y, x] and not visited[y, x]:
                visited[y, x] = True
                q.append((y, x))

    while q:
        cy, cx = q.popleft()
        bg_mask[cy, cx] = True
        for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
            if 0 <= ny < h and 0 <= nx < w and not visited[ny, nx] and is_bg_candidate[ny, nx]:
                visited[ny, nx] = True
                q.append((ny, nx))

    alpha = np.where(bg_mask, 0, 255).astype(np.uint8)

    # Soften 1-pixel fringe adjacent to transparent background if very bright (>220)
    # so JPEG anti-aliased white halo around dark outlines doesn't leave white pixels
    padded = np.pad(bg_mask, 1, mode="constant", constant_values=True)
    touches_bg = (
        padded[:-2, 1:-1]
        | padded[2:, 1:-1]
        | padded[1:-1, :-2]
        | padded[1:-1, 2:]
    ) & (~bg_mask)
    bright_fringe = touches_bg & (min_c >= 215) & ((max_c - min_c) <= 25)
    # Ramp alpha smoothly on bright fringe based on darkness
    fringe_alpha = np.clip((245 - min_c) * 8, 0, 255).astype(np.uint8)
    alpha = np.where(bright_fringe, fringe_alpha, alpha)

    rgba = np.dstack([rgb.astype(np.uint8), alpha])

    # Crop to non-zero alpha bounding box and center cleanly on a 1024x1024 RGBA canvas
    ys, xs = np.where(alpha > 8)
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    x0, x1 = int(xs.min()), int(xs.max()) + 1
    cropped = Image.fromarray(rgba[y0:y1, x0:x1], mode="RGBA")

    target_size = 1024
    max_dim = int(target_size * 0.86)
    cw, ch = cropped.size
    scale = min(max_dim / cw, max_dim / ch)
    nw, nh = round(cw * scale), round(ch * scale)
    resized = cropped.resize((nw, nh), Image.Resampling.LANCZOS)

    canvas = Image.new("RGBA", (target_size, target_size), (255, 255, 255, 0))
    ox = (target_size - nw) // 2
    oy = (target_size - nh) // 2
    canvas.paste(resized, (ox, oy), resized)
    return canvas


def main():
    for out_name, src_path in SOURCES.items():
        src = Image.open(src_path)
        out = flood_fill_white_to_alpha(src)
        out_path = OUT_DIR / out_name
        out.save(out_path, format="PNG")
        arr = np.array(out)
        fg_ratio = float((arr[:, :, 3] > 128).mean())
        # Check center gap between legs (around x=512, y near bottom 82% of canvas)
        gap_alpha = int(arr[int(1024 * 0.80), 512, 3])
        print(f"Saved {out_path} ({out.size}, fg={fg_ratio:.3f}, leg_gap_alpha={gap_alpha})")


if __name__ == "__main__":
    main()
