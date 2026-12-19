"""Synthesize clean border-dilated front & back 1024x1024 projection textures from Mochi A-pose RGBA sheets."""
from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter


def box_blur_float(arr: np.ndarray, radius: int) -> np.ndarray:
    """Fast box blur on HxW or HxWxC float32 array via PIL BoxBlur."""
    if arr.ndim == 2:
        im = Image.fromarray(np.clip(arr * 255.0, 0, 255).astype(np.uint8), mode="L")
        return np.asarray(im.filter(ImageFilter.BoxBlur(radius)), dtype=np.float32) / 255.0
    chans = []
    for c in range(arr.shape[2]):
        im = Image.fromarray(np.clip(arr[:, :, c], 0, 255).astype(np.uint8), mode="L")
        chans.append(np.asarray(im.filter(ImageFilter.BoxBlur(radius)), dtype=np.float32))
    return np.stack(chans, axis=2)


def erode_mask(mask: np.ndarray, steps: int) -> np.ndarray:
    cur = mask.copy()
    for _ in range(steps):
        p = np.pad(cur, 1, mode="constant", constant_values=False)
        cur = (
            p[1:-1, 1:-1]
            & p[:-2, 1:-1]
            & p[2:, 1:-1]
            & p[1:-1, :-2]
            & p[1:-1, 2:]
            & p[:-2, :-2]
            & p[:-2, 2:]
            & p[2:, :-2]
            & p[2:, 2:]
        )
    return cur


def dilate_rgb_from_valid(rgb: np.ndarray, valid_mask: np.ndarray, iterations: int = 56) -> np.ndarray:
    """Iterative 8-connected pull-push average dilation of valid RGB pixels into invalid regions."""
    out = rgb.astype(np.float32).copy()
    known = valid_mask.copy()
    for _ in range(iterations):
        if known.all():
            break
        p_rgb = np.pad(out, ((1, 1), (1, 1), (0, 0)), mode="edge")
        p_k = np.pad(known.astype(np.float32), 1, mode="constant", constant_values=0.0)

        acc_rgb = np.zeros_like(out)
        acc_w = np.zeros(known.shape, dtype=np.float32)
        offsets = [
            (-1, 0, 1.0), (1, 0, 1.0), (0, -1, 1.0), (0, 1, 1.0),
            (-1, -1, 0.7), (-1, 1, 0.7), (1, -1, 0.7), (1, 1, 0.7),
        ]
        for dy, dx, w in offsets:
            sl_y = slice(1 + dy, p_rgb.shape[0] - 1 + dy)
            sl_x = slice(1 + dx, p_rgb.shape[1] - 1 + dx)
            kw = p_k[sl_y, sl_x] * w
            acc_rgb += p_rgb[sl_y, sl_x] * kw[:, :, None]
            acc_w += kw

        fill = (~known) & (acc_w > 0.0)
        if not fill.any():
            break
        out[fill] = acc_rgb[fill] / acc_w[fill, None]
        known[fill] = True
    return np.clip(out, 0, 255).astype(np.uint8)


def weighted_neighborhood_rgb(rgb: np.ndarray, valid: np.ndarray, radius: int = 14) -> np.ndarray:
    w = valid.astype(np.float32)
    premult = rgb.astype(np.float32) * w[:, :, None]
    num = box_blur_float(premult, radius)
    den = box_blur_float(w, radius)
    return num / np.maximum(den[:, :, None], 1e-4)


def synthesize_front_back_textures(variant: str, ref_png_path: Path, out_dir: Path) -> dict:
    out_dir.mkdir(parents=True, exist_ok=True)
    im = Image.open(ref_png_path).convert("RGBA")
    rgba = np.asarray(im)
    rgb = rgba[:, :, :3].astype(np.float32)
    alpha = rgba[:, :, 3]
    h, w = alpha.shape

    fg = alpha > 160
    ys, xs = np.where(fg)
    y_min, y_max = int(ys.min()), int(ys.max())
    x_min, x_max = int(xs.min()), int(xs.max())

    # 1. Build clean FRONT projection map:
    # Keep all crisp interior details (eyes, blush, mouth, bow, strawberry, stars, pockets)
    # Strip ONLY the outermost silhouette dark brown outline (within 6px of transparent background)
    inner_2 = erode_mask(fg, 2)
    inner_6 = erode_mask(fg, 6)
    lum = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]

    # Estimate local clean interior color from inner_6 (plus bright skin pixels on thin fingers)
    bright_skin = inner_2 & (lum > 190.0)
    local_inner_rgb = weighted_neighborhood_rgb(rgb, inner_6 | bright_skin, radius=12)
    local_inner_lum = (
        0.299 * local_inner_rgb[:, :, 0]
        + 0.587 * local_inner_rgb[:, :, 1]
        + 0.114 * local_inner_rgb[:, :, 2]
    )

    border_zone = fg & (~inner_6)
    is_border_outline = (~inner_2) | (border_zone & (lum < 0.82 * local_inner_lum))
    valid_front = fg & (~is_border_outline)

    # Also sanitize overly dark swirl outlines on the outer twin hair buns in tex_front
    # so grazing 3/4 views of the buns stay warm honey-brown (#9E6B4B) with zero dark blotches
    yy_f, xx_f = np.mgrid[0:h, 0:w]
    cx_f = 0.5 * (x_min + x_max)
    cw_f = float(x_max - x_min)
    ch_f = float(y_max - y_min)
    outer_bun_zone = (
        fg
        & (yy_f > y_min + int(0.04 * ch_f))
        & (yy_f < y_min + int(0.38 * ch_f))
        & (np.abs(xx_f - cx_f) > 0.34 * cw_f)
    )
    rgb_clean_buns = rgb.copy()
    dark_bun_lines = outer_bun_zone & (lum < 112.0)
    rgb_clean_buns[dark_bun_lines] = np.array([158.0, 107.0, 75.0], dtype=np.float32)

    front_dilated = dilate_rgb_from_valid(rgb_clean_buns, valid_front, iterations=60)

    # 2. Build clean SIDE/BACK projection map:
    # First remove all dark line-art outlines across the whole body
    inner_3 = inner_2
    inner_9 = inner_6
    # Compute smooth local bright base color using inner_3 pixels that aren't dark line-art
    coarse_non_dark = inner_3 & (lum > 95.0)
    local_base_rgb = weighted_neighborhood_rgb(rgb, coarse_non_dark, radius=18)
    local_base_lum = (
        0.299 * local_base_rgb[:, :, 0]
        + 0.587 * local_base_rgb[:, :, 1]
        + 0.114 * local_base_rgb[:, :, 2]
    )
    valid_no_lines = inner_3 & (lum >= 0.84 * local_base_lum)
    clean_base = dilate_rgb_from_valid(rgb, valid_no_lines, iterations=64).astype(np.float32)
    # Gently smooth clean_base inside fg so minor line remnants disappear
    clean_smooth = box_blur_float(clean_base, radius=4)

    # Detect neck row: minimum horizontal span of fg between 36% and 54% of character height
    r_search0 = y_min + int(0.36 * (y_max - y_min))
    r_search1 = y_min + int(0.52 * (y_max - y_min))
    widths = []
    for r in range(r_search0, r_search1):
        cols = np.where(fg[r])[0]
        span = int(cols.max() - cols.min()) if len(cols) > 10 else 9999
        widths.append((span, r))
    _, neck_row = min(widths, key=lambda t: t[0])

    # Sample exact hoodie fabric color from mid-upper sleeves (left & right symmetric clean cloth!)
    sleeve_y0 = neck_row + int(0.08 * (y_max - y_min))
    sleeve_y1 = neck_row + int(0.20 * (y_max - y_min))
    yy, xx = np.mgrid[0:h, 0:w]
    cx = 0.5 * (x_min + x_max)
    sleeve_mask = (
        inner_9
        & (yy >= sleeve_y0)
        & (yy <= sleeve_y1)
        & (np.abs(xx - cx) >= 0.24 * (x_max - x_min))
        & (np.abs(xx - cx) <= 0.38 * (x_max - x_min))
        & valid_no_lines
    )
    if sleeve_mask.sum() > 50:
        hoodie_rgb = np.percentile(rgb[sleeve_mask], 72, axis=0).astype(np.float32)
    else:
        hoodie_rgb = np.array([248.0, 238.0, 220.0], dtype=np.float32)

    # Soft cozy 3D cloth shading field for back of hood & hoodie torso
    nx_approx = (xx - cx) / max(0.5 * (x_max - x_min), 1.0)
    ny_approx = (neck_row - yy) / max(0.5 * (y_max - y_min), 1.0)
    cloth_shade = np.clip(1.01 - 0.07 * (nx_approx ** 2) + 0.025 * ny_approx, 0.90, 1.03)
    hoodie_field = np.clip(hoodie_rgb[None, None, :] * cloth_shade[:, :, None], 0, 255)

    back_map = clean_smooth.copy()

    # Head region (yy < neck_row):
    # Distinguish outer twin chestnut hair buns from hood/face/ears!
    # Twin hair buns sit at |x - cx| > 0.31 * char_width in upper head and have warm brown hair color
    char_w = float(x_max - x_min)
    char_h = float(y_max - y_min)
    cb_r, cb_g, cb_b = clean_smooth[:, :, 0], clean_smooth[:, :, 1], clean_smooth[:, :, 2]
    is_hair_hue = ((cb_r - cb_b) > 34.0) & (cb_r > cb_g) & (cb_r < 218.0) & (cb_b < 155.0)
    is_outer_bun_pos = (
        (yy < neck_row - int(0.06 * char_h))
        & (yy > y_min + int(0.04 * char_h))
        & (np.abs(xx - cx) > 0.315 * char_w)
    )
    is_twin_bun = is_outer_bun_pos & is_hair_hue

    head_hood_zone = (yy < neck_row) & (~is_twin_bun)
    back_map[head_hood_zone] = hoodie_field[head_hood_zone]

    # Torso & sleeve region (neck_row <= yy <= hem_limit):
    # Replace front chest decals (bow, strawberry, moon/stars, buttons, pocket) with clean hoodie_field,
    # while preserving hands (skin at far left/right) and lower cream skirt/shorts (on berry/lavender)!
    torso_limit_y = y_min + int(0.76 * char_h)
    is_hand_zone = (np.abs(xx - cx) > 0.34 * char_w) & (yy > neck_row + int(0.18 * char_h))

    # On berry & lavender, detect lower cream skirt/shorts below waist (yy > y_min + 0.65 * char_h)
    is_lower_skirt_or_shorts = np.zeros((h, w), dtype=bool)
    if variant in ("berry", "lavender"):
        waist_y = y_min + int(0.66 * char_h)
        cream_ref = np.array([243.0, 228.0, 206.0], dtype=np.float32)
        d_cream = np.linalg.norm(clean_smooth - cream_ref[None, None, :], axis=2)
        d_hoodie = np.linalg.norm(clean_smooth - hoodie_rgb[None, None, :], axis=2)
        is_lower_skirt_or_shorts = (yy >= waist_y) & (yy <= torso_limit_y) & (d_cream + 6.0 < d_hoodie)

    torso_hoodie_zone = (
        (yy >= neck_row)
        & (yy <= torso_limit_y)
        & (~is_hand_zone)
        & (~is_lower_skirt_or_shorts)
        # Do not overwrite bare legs if classic hoodie hem ends slightly above torso_limit_y
        & (~((yy >= y_min + int(0.70 * char_h)) & ((cb_r - cb_b) > 22.0) & (cb_g < 228.0) & (variant == "classic")))
    )
    # Better yet for classic hem: detect actual legs start by checking the gap between legs!
    leg_gap_rows = []
    for r in range(y_min + int(0.62 * char_h), y_min + int(0.82 * char_h)):
        # Center column transparent = gap between legs has begun!
        if not fg[r, int(cx)]:
            leg_gap_rows.append(r)
            break
    if leg_gap_rows:
        hem_y = leg_gap_rows[0] - 4
        if variant == "classic":
            torso_hoodie_zone = torso_hoodie_zone & (yy <= hem_y)
        else:
            # On berry/lavender, hoodie ends above skirt/shorts which end at hem_y
            torso_hoodie_zone = torso_hoodie_zone & (yy <= hem_y - int(0.035 * char_h))

    back_map[torso_hoodie_zone] = hoodie_field[torso_hoodie_zone]

    # Dilate back_map cleanly from inner_3 outward into background so silhouette rim has zero artifacts
    back_dilated = dilate_rgb_from_valid(back_map, inner_3, iterations=60)

    front_out = out_dir / f"tex_front_{variant}.png"
    back_out = out_dir / f"tex_back_{variant}.png"
    Image.fromarray(front_dilated, mode="RGB").save(front_out)
    Image.fromarray(back_dilated, mode="RGB").save(back_out)

    return {
        "variant": variant,
        "front_path": str(front_out),
        "back_path": str(back_out),
        "bbox_2d": [x_min, y_min, x_max, y_max],
        "neck_row": int(neck_row),
        "hoodie_rgb": [round(float(c), 1) for c in hoodie_rgb],
    }


if __name__ == "__main__":
    refs_dir = Path(r"d:\MochiAgent\tools\pipeline_3d\refs")
    tex_dir = Path(r"d:\MochiAgent\tools\pipeline_3d\raw\textures")
    strips = []
    for var in ("classic", "berry", "lavender"):
        info = synthesize_front_back_textures(var, refs_dir / f"mochi_apose_{var}.png", tex_dir)
        print(info)
        f_im = Image.open(info["front_path"]).resize((384, 384))
        b_im = Image.open(info["back_path"]).resize((384, 384))
        pair = np.concatenate([np.asarray(f_im), np.asarray(b_im)], axis=1)
        strips.append(pair)
    grid = np.concatenate(strips, axis=0)
    preview_path = tex_dir / "preview_front_back_all.png"
    Image.fromarray(grid).save(preview_path)
    print("Saved preview:", preview_path)
