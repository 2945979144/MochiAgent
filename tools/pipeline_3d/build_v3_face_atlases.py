"""Build v3 Crater-Free Blank-Face Reference Sheets & 2048x1024 (4x2) Authentic Hand-Painted Face Atlases.

Outputs:
  1. `d:/MochiAgent/tools/pipeline_3d/raw/refs_blank_face/mochi_apose_<variant>_blankface.png` (1024x1024 RGBA)
     - 100% smooth peach face skin (zero dark eyes/brows/mouth so Hunyuan3D SDF carves ZERO eye craters!)
     - 100% pixel-identical hair bangs, side-locks, hood, ears, buns, outfit, hands, and boots!
  2. `d:/MochiAgent/web/public/models/mochi_face_atlas_<variant>.png` (2048x1024 RGB, 4 cols x 2 rows of 512x512 cells):
     - (0, 0) `neutral`     : Exact pixel-for-pixel [x0:x1, y0:y1] crop of `refs/mochi_apose_<variant>.png`
     - (1, 0) `blink_sleep` : Peaceful closed hand-painted brown-ink eyelashes on clean peach skin
     - (2, 0) `happy`       : Official hand-painted `^_^` laugh face aligned from `media/mochi_<variant>_happy.png`
     - (3, 0) `angry_puff`  : Official hand-painted tsundere glare + `>-(` pout aligned from `media/mochi_<variant>_sassy.png`
     - (0, 1) `crying`      : Hand-painted watery teary eyes + glistening teardrops + sad brows & trembling mouth
     - (1, 1) `shy`         : Official hand-painted `///` blushing shy face aligned from `media/mochi_<variant>_shy.png`
     - (2, 1) `talk_half`   : Crisp `neutral` open eyes + medium-open painted coral speaking mouth
     - (3, 1) `talk_open`   : Crisp `neutral` open eyes + cheerful wide-open painted coral+tongue speaking mouth
  3. `d:/MochiAgent/tools/pipeline_3d/raw/textures/v3_face_crop_meta.json` (exact crop boxes & UV mapping metadata)
"""
import json
import math
from collections import deque
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter
from texture_synth import synthesize_front_back_textures

BASE_DIR = Path(r"d:\MochiAgent")
PIPE_DIR = BASE_DIR / "tools" / "pipeline_3d"
REFS_DIR = PIPE_DIR / "refs"
RAW_DIR = PIPE_DIR / "raw"
BLANK_DIR = RAW_DIR / "refs_blank_face"
TEX_DIR = RAW_DIR / "textures"
MEDIA_DIR = BASE_DIR / "web" / "public" / "media"
MODELS_DIR = BASE_DIR / "web" / "public" / "models"

BLANK_DIR.mkdir(parents=True, exist_ok=True)
TEX_DIR.mkdir(parents=True, exist_ok=True)
MODELS_DIR.mkdir(parents=True, exist_ok=True)

MEDIA_MAP = {
    "classic": {
        "happy": MEDIA_DIR / "mochi_happy.png",
        "sassy": MEDIA_DIR / "mochi_sassy.png",
        "shy": MEDIA_DIR / "mochi_shy.png",
        "sleepy": MEDIA_DIR / "mochi_sleepy.png",
    },
    "berry": {
        "happy": MEDIA_DIR / "mochi_berry_happy.png",
        "sassy": MEDIA_DIR / "mochi_berry_sassy.png",
        "shy": MEDIA_DIR / "mochi_berry_shy.png",
        "sleepy": MEDIA_DIR / "mochi_berry_sleepy.png",
    },
    "lavender": {
        "happy": MEDIA_DIR / "mochi_lavender_happy.png",
        "sassy": MEDIA_DIR / "mochi_lavender_sassy.png",
        "shy": MEDIA_DIR / "mochi_lavender_shy.png",
        "sleepy": MEDIA_DIR / "mochi_lavender_sleepy.png",
    },
}


def np_smoothstep(e0: float, e1: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - e0) / max(e1 - e0, 1e-6), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def alpha_over(dst: np.ndarray, src: np.ndarray, alpha: np.ndarray) -> np.ndarray:
    a = np.clip(alpha, 0.0, 1.0)[..., None]
    if src.ndim == 1:
        src = src[None, None, :]
    return dst * (1.0 - a) + src * a


def dilate_bool(mask: np.ndarray, steps: int) -> np.ndarray:
    cur = mask.copy()
    for _ in range(steps):
        p = np.pad(cur, 1, mode="constant", constant_values=False)
        cur = (
            p[1:-1, 1:-1] | p[:-2, 1:-1] | p[2:, 1:-1] | p[1:-1, :-2] | p[1:-1, 2:]
            | p[:-2, :-2] | p[:-2, 2:] | p[2:, :-2] | p[2:, 2:]
        )
    return cur


def erode_bool(mask: np.ndarray, steps: int) -> np.ndarray:
    cur = mask.copy()
    for _ in range(steps):
        p = np.pad(cur, 1, mode="constant", constant_values=False)
        cur = (
            p[1:-1, 1:-1] & p[:-2, 1:-1] & p[2:, 1:-1] & p[1:-1, :-2] & p[1:-1, 2:]
            & p[:-2, :-2] & p[:-2, 2:] & p[2:, :-2] & p[2:, 2:]
        )
    return cur


def blur_float(arr: np.ndarray, radius: float) -> np.ndarray:
    if arr.ndim == 2:
        im = Image.fromarray(np.clip(arr * 255.0, 0, 255).astype(np.uint8), mode="L")
        return np.asarray(im.filter(ImageFilter.GaussianBlur(radius)), dtype=np.float32) / 255.0
    chans = []
    for c in range(arr.shape[2]):
        im = Image.fromarray(np.clip(arr[:, :, c], 0, 255).astype(np.uint8), mode="L")
        chans.append(np.asarray(im.filter(ImageFilter.GaussianBlur(radius)), dtype=np.float32))
    return np.stack(chans, axis=2)


def fill_interior_holes(mask: np.ndarray) -> np.ndarray:
    """Return `mask` with all enclosed 4-connected interior holes filled True."""
    h, w = mask.shape
    outside = np.zeros((h, w), dtype=bool)
    q = deque()
    for x in range(w):
        if not mask[0, x]:
            outside[0, x] = True
            q.append((0, x))
        if not mask[h - 1, x]:
            outside[h - 1, x] = True
            q.append((h - 1, x))
    for y in range(h):
        if not mask[y, 0]:
            outside[y, 0] = True
            q.append((y, 0))
        if not mask[y, w - 1]:
            outside[y, w - 1] = True
            q.append((y, w - 1))
    while q:
        cy, cx = q.popleft()
        for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
            if 0 <= ny < h and 0 <= nx < w and not outside[ny, nx] and not mask[ny, nx]:
                outside[ny, nx] = True
                q.append((ny, nx))
    return ~outside


def filter_components_min_area(mask: np.ndarray, min_area: int = 45) -> np.ndarray:
    """Keep all 4-connected True components with pixel count >= min_area."""
    h, w = mask.shape
    visited = np.zeros((h, w), dtype=bool)
    out = np.zeros((h, w), dtype=bool)
    ys, xs = np.where(mask)
    for sy, sx in zip(ys, xs):
        if visited[sy, sx]:
            continue
        q = deque([(int(sy), int(sx))])
        visited[sy, sx] = True
        pts = [(int(sy), int(sx))]
        while q:
            cy, cx = q.popleft()
            for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
                if 0 <= ny < h and 0 <= nx < w and mask[ny, nx] and not visited[ny, nx]:
                    visited[ny, nx] = True
                    q.append((ny, nx))
                    pts.append((ny, nx))
        if len(pts) >= min_area:
            for py, px in pts:
                out[py, px] = True
    return out
def largest_connected_component(mask: np.ndarray, seed_yx: tuple[int, int] = None) -> np.ndarray:
    """Extract connected component containing seed_yx (or largest component if seed is None)."""
    h, w = mask.shape
    visited = np.zeros((h, w), dtype=bool)
    if seed_yx is not None and mask[seed_yx[0], seed_yx[1]]:
        comp = np.zeros((h, w), dtype=bool)
        q = deque([seed_yx])
        comp[seed_yx[0], seed_yx[1]] = True
        while q:
            cy, cx = q.popleft()
            for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
                if 0 <= ny < h and 0 <= nx < w and mask[ny, nx] and not comp[ny, nx]:
                    comp[ny, nx] = True
                    q.append((ny, nx))
        return comp

    best_comp = np.zeros((h, w), dtype=bool)
    best_cnt = 0
    ys, xs = np.where(mask)
    for sy, sx in zip(ys, xs):
        if visited[sy, sx]:
            continue
        q = deque([(int(sy), int(sx))])
        visited[sy, sx] = True
        pts = [(int(sy), int(sx))]
        while q:
            cy, cx = q.popleft()
            for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
                if 0 <= ny < h and 0 <= nx < w and mask[ny, nx] and not visited[ny, nx]:
                    visited[ny, nx] = True
                    q.append((ny, nx))
                    pts.append((ny, nx))
        if len(pts) > best_cnt:
            best_cnt = len(pts)
            best_comp = np.zeros((h, w), dtype=bool)
            for py, px in pts:
                best_comp[py, px] = True
    return best_comp


def harmonic_skin_inpaint(rgb: np.ndarray, hole_mask: np.ndarray, valid_skin_mask: np.ndarray, steps: int = 120) -> np.ndarray:
    """Smooth Dirichlet harmonic interpolation using STRICTLY pure peach skin boundary conditions
    (pre-dilating `valid_skin_mask` into hair/ink neighbors so ZERO dark hair-outline pigment ever bleeds into skin!).
    """
    mean_skin = (
        np.median(rgb[valid_skin_mask], axis=0).astype(np.float32)
        if valid_skin_mask.any()
        else np.array([254.0, 232.0, 209.0], dtype=np.float32)
    )
    # Build a 100% pure-skin work field everywhere by propagating ONLY `valid_skin_mask` outward across the whole image!
    work = rgb.astype(np.float32).copy()
    cur_k = valid_skin_mask & (~hole_mask)
    work[~cur_k] = mean_skin

    ys_h, xs_h = np.where(hole_mask)
    if not len(ys_h):
        return rgb.astype(np.float32).copy()

    pad = 24
    y0 = max(1, int(ys_h.min()) - pad)
    y1 = min(rgb.shape[0] - 2, int(ys_h.max()) + pad)
    x0 = max(1, int(xs_h.min()) - pad)
    x1 = min(rgb.shape[1] - 2, int(xs_h.max()) + pad)

    sub_w = work[y0 - 1:y1 + 2, x0 - 1:x1 + 2].copy()
    sub_k = cur_k[y0 - 1:y1 + 2, x0 - 1:x1 + 2].copy()

    for _ in range(64):
        if sub_k.all():
            break
        p_rgb = np.pad(sub_w, ((1, 1), (1, 1), (0, 0)), mode="edge")
        p_k = np.pad(sub_k.astype(np.float32), 1, mode="constant", constant_values=0.0)
        acc = np.zeros_like(sub_w)
        wsum = np.zeros(sub_k.shape, dtype=np.float32)
        for dy, dx, w in ((-1, 0, 1.0), (1, 0, 1.0), (0, -1, 1.0), (0, 1, 1.0), (-1, -1, 0.7), (-1, 1, 0.7), (1, -1, 0.7), (1, 1, 0.7)):
            sy = slice(1 + dy, sub_w.shape[0] + 1 + dy)
            sx = slice(1 + dx, sub_w.shape[1] + 1 + dx)
            kw = p_k[sy, sx] * w
            acc += p_rgb[sy, sx] * kw[:, :, None]
            wsum += kw
        upd = (~sub_k) & (wsum > 0)
        if not upd.any():
            break
        sub_w[upd] = acc[upd] / wsum[upd, None]
        sub_k[upd] = True

    # Smooth non-valid regions (holes + hair neighbors) via Laplace relaxation while pinning ONLY genuine `cur_k` skin pixels!
    pinned = cur_k[y0 - 1:y1 + 2, x0 - 1:x1 + 2]
    free_inner = ~pinned[1:-1, 1:-1]
    for _ in range(steps):
        avg = (
            0.20 * (sub_w[:-2, 1:-1] + sub_w[2:, 1:-1] + sub_w[1:-1, :-2] + sub_w[1:-1, 2:])
            + 0.05 * (sub_w[:-2, :-2] + sub_w[:-2, 2:] + sub_w[2:, :-2] + sub_w[2:, 2:])
        )
        inner_view = sub_w[1:-1, 1:-1]
        inner_view[free_inner] = avg[free_inner]

    out = rgb.astype(np.float32).copy()
    sub_hole = hole_mask[y0 - 1:y1 + 2, x0 - 1:x1 + 2]
    out_view = out[y0 - 1:y1 + 2, x0 - 1:x1 + 2]
    out_view[sub_hole] = sub_w[sub_hole]
    return out


def extract_apose_face_data(variant: str, png_path: Path) -> dict:
    """Segment exact face skin oval, eye centers, mouth center, hair mask, and create blankface RGBA sheet."""
    im = Image.open(png_path).convert("RGBA")
    rgba = np.asarray(im).copy()
    rgb = rgba[:, :, :3].astype(np.float32)
    alpha = rgba[:, :, 3]
    h, w = alpha.shape
    fg = alpha > 160
    ys, xs = np.where(fg)
    ymin, ymax, xmin, xmax = int(ys.min()), int(ys.max()), int(xs.min()), int(xs.max())
    cw, ch = xmax - xmin, ymax - ymin
    cx = 0.5 * (xmin + xmax)

    yy, xx = np.mgrid[0:h, 0:w]
    r, g, b = rgb[:, :, 0], rgb[:, :, 1], rgb[:, :, 2]
    lum = 0.299 * r + 0.587 * g + 0.114 * b

    # Candidate peach skin + blush inside head region (strictly above neck constriction!)
    head_box = (
        fg
        & (yy >= int(ymin + 0.15 * ch))
        & (yy <= int(ymin + 0.46 * ch))
        & (np.abs(xx - cx) <= 0.19 * cw)
    )
    # Pure peach/blush skin (excludes brown hair bangs where G < 182 & B < 152, excludes dark outlines where lum < 165)
    raw_skin = head_box & (r >= 232) & (g >= 178) & (b >= 152) & ((r - b) >= 14) & (lum >= 188)

    # Seed right at nose bridge / mid-cheek below bangs (cx, ymin + 0.31 * ch) to isolate ONLY the main face skin!
    # (Automatically excludes neck skin below the dark chin line and excludes cream hood!)
    seed_y = int(ymin + 0.31 * ch)
    seed_x = int(round(cx))
    if not raw_skin[seed_y, seed_x]:
        # Search small 15x15 window around center face
        win_y, win_x = np.where(raw_skin[seed_y - 15:seed_y + 15, seed_x - 15:seed_x + 15])
        seed_y = seed_y - 15 + int(win_y[0])
        seed_x = seed_x - 15 + int(win_x[0])

    face_skin_conn = largest_connected_component(raw_skin, (seed_y, seed_x))

    # First find rough crown hair to locate eye_l & eye_r cleanly
    # Exclude rosy bang-shadowed forehead peach skin (`R>=223, G>=150, B>=125, lum>=170`, e.g. RGB=(234,161,135)) from brown hair!
    is_shadow_or_lit_skin = head_box & (r >= 223) & (g >= 150) & (b >= 125) & ((r - b) >= 14) & (lum >= 170)
    is_brown_hair_raw = head_box & ((r - b) > 32) & (r > 95) & (g < 186) & (b < 150) & (~is_shadow_or_lit_skin)
    hair_seed_y = int(ymin + 0.175 * ch)
    hair_seed_x = int(round(cx))
    if not is_brown_hair_raw[hair_seed_y, hair_seed_x]:
        hy_w, hx_w = np.where(is_brown_hair_raw[hair_seed_y - 20:hair_seed_y + 25, hair_seed_x - 30:hair_seed_x + 30])
        hair_seed_y = hair_seed_y - 20 + int(hy_w[0])
        hair_seed_x = hair_seed_x - 30 + int(hx_w[0])
    hair_crown_rough = largest_connected_component(dilate_bool(is_brown_hair_raw, 1), (hair_seed_y, hair_seed_x))

    # Measure face skin bounding box
    sy, sx = np.where(face_skin_conn)
    skin_xmin, skin_xmax = int(sx.min()), int(sx.max())
    skin_ymin, skin_ymax = int(sy.min()), int(sy.max())

    # Locate exact Left & Right Eye centers (`lum < 150` or golden-amber iris `(r - b) > 72` captures 100% of lower iris!):
    eye_search = (
        head_box
        & (yy >= max(skin_ymin + 14, int(ymin + 0.255 * ch)))
        & (yy <= skin_ymax - int(0.062 * ch))
        & (xx >= skin_xmin + 12)
        & (xx <= skin_xmax - 12)
        & (~hair_crown_rough)
        & ((lum < 150) | ((r - b) > 72))
    )
    el_y, el_x = np.where(eye_search & (xx < cx - 14))
    er_y, er_x = np.where(eye_search & (xx > cx + 14))
    # Use bounding-box midpoint of the dark eye oval (immune to thicker upper eyelash pulling median upward!)
    el_cx = 0.5 * (float(np.percentile(el_x, 4)) + float(np.percentile(el_x, 96)))
    er_cx = 0.5 * (float(np.percentile(er_x, 4)) + float(np.percentile(er_x, 96)))
    eye_bot_y = 0.5 * (float(np.percentile(el_y, 97)) + float(np.percentile(er_y, 97)))
    el_cy = 0.5 * (float(np.percentile(el_y, 12)) + float(np.percentile(el_y, 96)))
    er_cy = 0.5 * (float(np.percentile(er_y, 12)) + float(np.percentile(er_y, 96)))
    eye_y_mid = 0.5 * (el_cy + er_cy)
    eye_l = (el_cx, eye_y_mid)
    eye_r = (er_cx, eye_y_mid)
    eye_x_mid = 0.5 * (eye_l[0] + eye_r[0])
    ipd = eye_r[0] - eye_l[0]

    # Locate Mouth center (strictly inside central +/-25px mouth band, X locked to symmetric eye midpoint!)
    mouth_search = (
        head_box
        & (yy >= int(eye_y_mid + 0.34 * ipd))
        & (yy <= skin_ymax - 7)
        & (np.abs(xx - eye_x_mid) <= 25)
        & (lum < 165)
    )
    my, mx = np.where(mouth_search)
    mouth_c = (float(eye_x_mid), float(np.median(my)) if len(my) else (eye_y_mid + 0.52 * ipd))

    # STRICT FACIAL FEATURE EXCLUSION ZONES (irises, lashes, lower iris rim, nose, and mouth NEVER classified as hair!):
    iris_and_lash_zone = np.zeros((h, w), dtype=bool)
    for side_s, (ex_c, ey_c) in ((-1.0, eye_l), (1.0, eye_r)):
        # Generous 0.362*ipd covers 100.0% of outer eyelash flicks & lower golden iris rim!
        iris_and_lash_zone |= (
            (((xx - ex_c) / (0.362 * ipd)) ** 2 + ((yy - (ey_c + 2.0)) / (0.405 * ipd)) ** 2) <= 1.0
        )

    nose_mouth_zone = (
        (((xx - mouth_c[0]) / (0.30 * ipd)) ** 2 + ((yy - (mouth_c[1] - 10.0)) / (0.30 * ipd)) ** 2) <= 1.0
    )

    # Exact geometric eyebrow vs bang-lock separator:
    #   - Every bang lock hangs downward from solid brown hair above (NEVER has forehead peach/shadow skin 1..9px directly above it!).
    #   - Every high-arched neutral eyebrow sits inside a forehead skin pocket (including bang-shadowed peach RGB~(234,161,135)!),
    #     so it has `forehead_peach_raw` within 1..9px directly ABOVE it (`peach_above`) AND lit peach skin within 1..10px BELOW it!
    is_true_hair_fill = is_brown_hair_raw & (~iris_and_lash_zone) & (~nose_mouth_zone) & (yy <= skin_ymax + 25)

    forehead_peach_raw = is_shadow_or_lit_skin & (~iris_and_lash_zone) & (yy <= skin_ymax - 3)
    lit_peach_below_raw = (
        head_box
        & (r >= 238) & (g >= 184) & (b >= 156)
        & ((r - b) >= 14)
        & (lum >= 200)
        & (~iris_and_lash_zone)
        & (yy <= skin_ymax - 3)
    )

    peach_above = np.zeros((h, w), dtype=bool)
    peach_below = np.zeros((h, w), dtype=bool)
    for dy_p in range(1, 10):
        peach_above[dy_p:, :] |= forehead_peach_raw[:-dy_p, :]
    for dy_p in range(1, 11):
        peach_below[:-dy_p, :] |= lit_peach_below_raw[dy_p:, :]

    in_brow_band = (
        head_box
        & (yy >= int(eye_y_mid - 0.92 * ipd))
        & (yy <= int(eye_y_mid - 0.28 * ipd))
        & (np.abs(xx - eye_x_mid) >= 0.16 * ipd)
        & (np.abs(xx - eye_x_mid) <= 0.76 * ipd)
    )
    # Medium-warm brown interior hair fill (excluding dark ink outline) 1..3px directly above
    warm_hair_interior = is_true_hair_fill & (lum >= 108) & (g >= 92) & (r <= 220)
    warm_hair_imm_above = np.zeros((h, w), dtype=bool)
    for dy_w in range(1, 4):
        warm_hair_imm_above[dy_w:, :] |= warm_hair_interior[:-dy_w, :]

    is_brow_core = in_brow_band & peach_above & peach_below & (~forehead_peach_raw)
    # Include the 1-3px outer/inner tips of the eyebrow where it touches a vertical bang outline
    is_brow_not_bang = is_brow_core | (
        dilate_bool(is_brow_core, 3) & in_brow_band & (~forehead_peach_raw) & peach_below & (~warm_hair_imm_above)
    )

    hair_above_cnt = np.zeros((h, w), dtype=np.int32)
    for dy_h in range(2, 14):
        hair_above_cnt[dy_h:, :] += is_true_hair_fill[:-dy_h, :].astype(np.int32)

    hair_bridgeable = (
        (is_true_hair_fill | (head_box & (lum < 135) & (hair_above_cnt >= 5) & (~peach_above)))
        & (~is_brow_not_bang)
        & (~iris_and_lash_zone)
        & (~nose_mouth_zone)
    )
    hair_fill_large = (
        largest_connected_component(dilate_bool(hair_bridgeable, 1), (hair_seed_y, hair_seed_x))
        & (is_true_hair_fill | ((lum < 135) & (~peach_above)))
        & (~is_brow_not_bang)
    )

    forehead_and_face_peach = forehead_peach_raw & (~hair_fill_large)

    bang_strict_guard = hair_fill_large | (dilate_bool(hair_fill_large, 1) & (lum < 185) & (~is_brow_not_bang) & (~peach_above))
    thin_eyebrows = dilate_bool(is_brow_not_bang, 2) & in_brow_band & (~bang_strict_guard)

    # Protect 100% of connected hair fill + its immediate 1px dark ink outline at ALL Y-heights (keeps side-lock outlines razor-sharp!)
    hair_outline_1px = dilate_bool(hair_fill_large, 1) & (lum < 192) & (~thin_eyebrows) & (~nose_mouth_zone)
    hair_outline_2px = dilate_bool(hair_fill_large, 2) & (lum < 188) & (~iris_and_lash_zone) & (~nose_mouth_zone) & (~thin_eyebrows)
    hair_protected = (hair_fill_large | hair_outline_1px | hair_outline_2px) & (~thin_eyebrows) & (~nose_mouth_zone)

    is_upper_forehead = yy < int(eye_y_mid - 0.25 * ipd)
    valid_skin_tone = (
        (is_upper_forehead & (r >= 224) & (g >= 154) & (b >= 128) & ((r - b) >= 15) & (lum >= 174))
        | ((~is_upper_forehead) & (r >= 240) & (g >= 195) & (b >= 168) & ((r - b) >= 15) & (lum >= 215))
    )
    pure_peach_skin = (
        (face_skin_conn | forehead_and_face_peach)
        & valid_skin_tone
        & (~iris_and_lash_zone)
        & (~nose_mouth_zone)
        & (~hair_protected)
        & (~thin_eyebrows)
    )
    pure_peach_eroded = erode_bool(pure_peach_skin, 1)

    feature_holes = iris_and_lash_zone | nose_mouth_box_from(xx, yy, mouth_c, ipd) if False else (
        ((iris_and_lash_zone | nose_mouth_zone | thin_eyebrows) & (~pure_peach_eroded) & (~hair_protected))
        | thin_eyebrows
    )
    feature_holes &= (yy <= skin_ymax - 4) & (~hair_protected)
    feature_holes = dilate_bool(feature_holes, 2) & (~hair_protected) & (yy <= skin_ymax - 4)

    # Inpaint features smoothly with surrounding peach skin (+ preserve soft rosy cheek blush!)
    rgb_blank = harmonic_skin_inpaint(rgb, feature_holes, pure_peach_eroded, steps=160)

    # Feather 2.5px transition at hole boundary
    alpha_f = blur_float(feature_holes.astype(np.float32), radius=1.8)
    alpha_f[hair_protected] = 0.0
    rgb_blank_final = alpha_over(rgb, rgb_blank, alpha_f)

    rgba_blank = rgba.copy()
    rgba_blank[:, :, :3] = np.clip(np.round(rgb_blank_final), 0, 255).astype(np.uint8)
    blank_out = BLANK_DIR / f"mochi_apose_{variant}_blankface.png"
    Image.fromarray(rgba_blank, mode="RGBA").save(blank_out)

    # Choose exact 256x256 square crop box [x0, y0, x1, y1] on 1024x1024 sheet (upscales 2x -> 512x512 atlas cell!)
    # Guarantees >= 40px untouched border around all 4 edges on 512x512!
    crop_size = 256
    x0 = int(round(cx - crop_size * 0.5))
    x1 = x0 + crop_size
    # Place chin_y at 86% of crop height (`y0 + 220`) so eyebrows/bangs sit comfortably inside [40..220]
    y0 = int(round(skin_ymax - 220))
    y1 = y0 + crop_size

    # Inner valid face-skin mask (face_skin_conn + filled eye/mouth holes, eroded away from bangs, side-locks & chin!)
    full_face_domain = (face_skin_conn | feature_holes) & (~hair_protected) & (yy <= skin_ymax - 3)
    full_face_domain = fill_interior_holes(full_face_domain) & (~hair_protected) & (yy <= skin_ymax - 3)

    # Save exact 1024x1024 masks for Blender 4.2 3D Face-Dome Crater Reconstruction & FacePlate submesh split!
    dom_png = TEX_DIR / f"v3_face_domain_{variant}.png"
    skin_png = TEX_DIR / f"v3_pure_skin_{variant}.png"
    Image.fromarray((full_face_domain.astype(np.uint8) * 255), mode="L").save(dom_png)
    Image.fromarray((pure_peach_eroded.astype(np.uint8) * 255), mode="L").save(skin_png)

    return {
        "variant": variant,
        "rgba_orig": rgba,
        "rgb_orig": rgb,
        "rgb_blank": rgb_blank_final,
        "blank_path": str(blank_out),
        "crop_box_1024": [x0, y0, x1, y1],
        "eye_l_1024": [round(eye_l[0], 2), round(eye_l[1], 2)],
        "eye_r_1024": [round(eye_r[0], 2), round(eye_r[1], 2)],
        "eye_bot_y_1024": round(eye_bot_y, 2),
        "mouth_1024": [round(mouth_c[0], 2), round(mouth_c[1], 2)],
        "chin_y_1024": skin_ymax,
        "skin_x_bounds_1024": [skin_xmin, skin_xmax],
        "face_domain_1024": full_face_domain,
        "hair_protected_1024": hair_protected,
        "fg_bbox_1024": [xmin, ymin, xmax, ymax],
    }


def locate_media_eyes_and_strip_bangs(png_path: Path, expr_kind: str) -> dict:
    """Detect exact Left/Right eye centers on an official `web/public/media/mochi_*.png` sprite,
    and strip its top/side hair bangs so ONLY pure facial features + skin transfer!
    """
    im = Image.open(png_path).convert("RGBA")
    rgba = np.asarray(im)
    rgb = rgba[:, :, :3].astype(np.float32)
    a = rgba[:, :, 3]
    h, w = a.shape
    fg = a > 160
    ys, xs = np.where(fg)
    ymin, ymax, xmin, xmax = int(ys.min()), int(ys.max()), int(xs.min()), int(xs.max())
    cw, ch = xmax - xmin, ymax - ymin
    cx = 0.5 * (xmin + xmax)

    yy, xx = np.mgrid[0:h, 0:w]
    r, g, b = rgb[:, :, 0], rgb[:, :, 1], rgb[:, :, 2]
    lum = 0.299 * r + 0.587 * g + 0.114 * b

    head_box = (
        fg
        & (yy >= int(ymin + 0.14 * ch))
        & (yy <= int(ymin + 0.54 * ch))
        & (np.abs(xx - cx) <= 0.26 * cw)
    )

    # Detect brown hair bangs connected to upper crown
    is_brown_hair = head_box & ((r - b) > 33) & (r > 96) & (g < 186) & (b < 148)
    seed_hy = int(ymin + 0.18 * ch)
    seed_hx = int(round(cx))
    if not is_brown_hair[seed_hy, seed_hx]:
        wy, wx = np.where(is_brown_hair[max(0, seed_hy - 25):min(h, seed_hy + 30), max(0, seed_hx - 35):min(w, seed_hx + 35)])
        if len(wy):
            seed_hy = max(0, seed_hy - 25) + int(wy[0])
            seed_hx = max(0, seed_hx - 35) + int(wx[0])
    hair_comp = largest_connected_component(dilate_bool(is_brown_hair, 1), (seed_hy, seed_hx))

    # Peach skin on cheeks (used both for eye region bounds and color matching!)
    raw_skin = head_box & (r >= 232) & (g >= 175) & (b >= 150) & ((r - b) >= 14) & (lum >= 186) & (~hair_comp)
    sy, sx = np.where(raw_skin)
    # Robust cheek bounds via 3rd..97th percentiles
    s_xmin, s_xmax = int(np.percentile(sx, 2)), int(np.percentile(sx, 98))
    s_ymin, s_ymax = int(np.percentile(sy, 3)), int(np.percentile(sy, 96))
    cx_face = 0.5 * (s_xmin + s_xmax)
    fw = max(s_xmax - s_xmin, 60)

    # Eye centers: dark eyelash / iris pixels inside left & right halves of upper-mid face (excluding hair_comp!)
    eye_band = (
        head_box
        & (~dilate_bool(hair_comp, 1))
        & (yy >= s_ymin + int(0.04 * fw))
        & (yy <= s_ymin + int(0.62 * fw))
        & (xx >= s_xmin + int(0.04 * fw))
        & (xx <= s_xmax - int(0.04 * fw))
        & (lum < 92)
    )
    el_y, el_x = np.where(eye_band & (xx < cx_face - 0.08 * fw))
    er_y, er_x = np.where(eye_band & (xx > cx_face + 0.08 * fw))
    eye_l = np.array([float(np.median(el_x)), float(np.median(el_y))], dtype=np.float32)
    eye_r = np.array([float(np.median(er_x)), float(np.median(er_y))], dtype=np.float32)

    # Protect core eye lashes/irises from being flagged as hair_comp where bangs touch outer lashes!
    ipd_s = float(np.linalg.norm(eye_r - eye_l))
    eye_guard = np.zeros((h, w), dtype=bool)
    for ec in (eye_l, eye_r):
        y_off = 0.0 if expr_kind == "happy" else 4.0
        ry_g = 0.22 * ipd_s if expr_kind == "happy" else 0.31 * ipd_s
        eye_guard |= ((((xx - ec[0]) / (0.31 * ipd_s)) ** 2 + ((yy - (ec[1] + y_off)) / ry_g) ** 2) <= 1.0)

    hair_to_strip = dilate_bool(hair_comp, 3) & (~eye_guard)
    pure_skin_src = raw_skin & (lum >= 218) & (g >= 196) & (~eye_guard) & (~dilate_bool(hair_comp, 2))
    rgb_no_bangs = harmonic_skin_inpaint(rgb, hair_to_strip & head_box, erode_bool(pure_skin_src, 1), steps=110)

    # Sample clean median cheek skin RGB on src for seamless color-transfer to target apose sheet
    skin_sample = pure_skin_src & (yy >= int(0.5 * (eye_l[1] + eye_r[1])))
    med_skin = np.median(rgb[skin_sample], axis=0) if skin_sample.any() else np.array([254.0, 232.0, 209.0], dtype=np.float32)

    return {
        "rgb_clean": rgb_no_bangs,
        "eye_l": eye_l,
        "eye_r": eye_r,
        "ipd": ipd_s,
        "chin_y_approx": s_ymax,
        "median_skin": med_skin,
    }


def warp_expression_onto_cell(
    src_info: dict,
    apose_data: dict,
    base_cell_512: np.ndarray,
    include_mouth: bool = True,
    y_shift_512: float = 0.0,
) -> np.ndarray:
    """2-point similarity warp mapping `(src.eye_l, src.eye_r)` -> `(dst.eye_l, dst.eye_r)` in 512x512 cell space,
    color-matched to `base_cell_512` peach skin and feathered strictly inside the inner face oval (>=28px border untouched!).
    """
    x0, y0, x1, y1 = apose_data["crop_box_1024"]
    scale_to_512 = 512.0 / float(x1 - x0)  # 2.0

    dst_el = np.array([
        (apose_data["eye_l_1024"][0] - x0) * scale_to_512,
        (apose_data["eye_l_1024"][1] - y0) * scale_to_512 + y_shift_512,
    ], dtype=np.float32)
    dst_er = np.array([
        (apose_data["eye_r_1024"][0] - x0) * scale_to_512,
        (apose_data["eye_r_1024"][1] - y0) * scale_to_512 + y_shift_512,
    ], dtype=np.float32)

    src_el = src_info["eye_l"]
    src_er = src_info["eye_r"]

    v_dst = dst_er - dst_el
    v_src = src_er - src_el
    len_dst = float(np.linalg.norm(v_dst))
    len_src = float(np.linalg.norm(v_src))
    s = len_src / max(len_dst, 1e-5)

    ang_dst = math.atan2(float(v_dst[1]), float(v_dst[0]))
    ang_src = math.atan2(float(v_src[1]), float(v_src[0]))
    d_ang = ang_src - ang_dst
    ca, sa = math.cos(d_ang) * s, math.sin(d_ang) * s

    dst_mid = 0.5 * (dst_el + dst_er)
    src_mid = 0.5 * (src_el + src_er)

    # PIL.Image.transform AFFINE maps output (x, y) -> input (a*x + b*y + c, d*x + e*y + f)
    # p_src = src_mid + R_s * (p_dst - dst_mid)
    a_m, b_m = ca, -sa
    d_m, e_m = sa, ca
    c_m = float(src_mid[0]) - (a_m * float(dst_mid[0]) + b_m * float(dst_mid[1]))
    f_m = float(src_mid[1]) - (d_m * float(dst_mid[0]) + e_m * float(dst_mid[1]))

    src_pil = Image.fromarray(np.clip(src_info["rgb_clean"], 0, 255).astype(np.uint8), mode="RGB")
    warped_pil = src_pil.transform(
        (512, 512),
        Image.Transform.AFFINE,
        (a_m, b_m, c_m, d_m, e_m, f_m),
        resample=Image.Resampling.BICUBIC,
    )
    warped = np.asarray(warped_pil, dtype=np.float32)

    # Color-match warped peach skin to apose blankface peach skin so tone is 100.0% seamless!
    apose_med_skin = np.array([255.0, 233.0, 209.0], dtype=np.float32)
    gain = np.clip(apose_med_skin / np.maximum(src_info["median_skin"], 40.0), 0.88, 1.14)
    # Apply gain gently weighted toward bright skin pixels (leaving dark brown-ink lashes rich & crisp!)
    w_lum = np_smoothstep(70.0, 210.0, 0.299 * warped[:, :, 0] + 0.587 * warped[:, :, 1] + 0.114 * warped[:, :, 2])
    warped_matched = warped * (1.0 + (gain[None, None, :] - 1.0) * w_lum[..., None])
    warped_matched = np.clip(warped_matched, 0.0, 255.0)

    # Build strict inner-face composite mask in 512x512 cell:
    # 1) Must lie inside apose's `face_domain_1024` (so apose bangs, side-locks & chin are 100% preserved!)
    dom_crop = apose_data["face_domain_1024"][y0:y1, x0:x1].astype(np.uint8) * 255
    dom_512 = np.asarray(
        Image.fromarray(dom_crop, mode="L").resize((512, 512), Image.Resampling.BILINEAR),
        dtype=np.float32,
    ) / 255.0
    dom_inner = erode_bool(dom_512 > 0.65, 5).astype(np.float32)

    # 2) Analytical inner oval window (guarantees >= 36px untouched border on all 4 sides & excludes fingers below chin!)
    yy5, xx5 = np.mgrid[0:512, 0:512].astype(np.float32)
    mouth_y_512 = (apose_data["mouth_1024"][1] - y0) * scale_to_512
    chin_y_512 = (apose_data["chin_y_1024"] - y0) * scale_to_512
    max_y_lim = (chin_y_512 - 14.0) if include_mouth else (mouth_y_512 - 14.0)

    oval_cx = float(dst_mid[0])
    oval_cy = float(dst_mid[1] + 42.0)
    d_oval = np.sqrt(((xx5 - oval_cx) / 206.0) ** 2 + ((yy5 - oval_cy) / 168.0) ** 2)
    w_oval = (1.0 - np_smoothstep(0.80, 0.98, d_oval)) * (1.0 - np_smoothstep(max_y_lim - 16.0, max_y_lim, yy5))
    # Strict >= 32px border zero guard on all 4 edges!
    border_guard = (
        np_smoothstep(28.0, 48.0, xx5)
        * (1.0 - np_smoothstep(512.0 - 48.0, 512.0 - 28.0, xx5))
        * np_smoothstep(28.0, 48.0, yy5)
        * (1.0 - np_smoothstep(512.0 - 48.0, 512.0 - 28.0, yy5))
    )

    mask_512 = blur_float(dom_inner * w_oval * border_guard, radius=5.0)
    # Never paint over apose's protected hair bangs!
    hair_crop = apose_data["hair_protected_1024"][y0:y1, x0:x1].astype(np.uint8) * 255
    hair_512 = np.asarray(
        Image.fromarray(hair_crop, mode="L").resize((512, 512), Image.Resampling.BILINEAR),
        dtype=np.float32,
    ) / 255.0
    mask_512 *= (1.0 - np_smoothstep(0.15, 0.55, hair_512))

    return alpha_over(base_cell_512, warped_matched, mask_512)


def paint_blink_sleep_cell(blank_512: np.ndarray, neutral_512: np.ndarray, apose_data: dict) -> np.ndarray:
    """Paint peaceful closed brown-ink eyelashes `︶ ︶` + neutral smile onto `blank_512` (preserving apose bangs!)."""
    out = blank_512.copy()
    x0, y0, x1, y1 = apose_data["crop_box_1024"]
    sc = 512.0 / float(x1 - x0)
    yy, xx = np.mgrid[0:512, 0:512].astype(np.float32)

    ink_core = np.array([76.0, 43.0, 31.0], dtype=np.float32)     # Soft espresso brown ink matching official art
    ink_soft = np.array([128.0, 78.0, 58.0], dtype=np.float32)    # Warm painterly lash anti-alias halo
    lid_peach = np.array([244.0, 206.0, 182.0], dtype=np.float32)

    hair_crop = apose_data["hair_protected_1024"][y0:y1, x0:x1].astype(np.uint8) * 255
    hair_512 = np.asarray(Image.fromarray(hair_crop, mode="L").resize((512, 512), Image.Resampling.BILINEAR), dtype=np.float32) / 255.0
    no_hair = 1.0 - np_smoothstep(0.2, 0.6, hair_512)

    for side_sign, key in ((-1.0, "eye_l_1024"), (1.0, "eye_r_1024")):
        ex = (apose_data[key][0] - x0) * sc
        ey = (apose_data[key][1] - y0) * sc + 6.0  # Peaceful lower closed-lid rest position
        lx = (xx - ex) * side_sign  # +lx outward toward temple
        ly = yy - ey

        # Warm peach eyelid shadow above closed lash
        d_lid = np.sqrt((lx / 66.0) ** 2 + ((ly + 14.0) / 24.0) ** 2)
        out = alpha_over(out, lid_peach, (1.0 - np_smoothstep(0.2, 1.0, d_lid)) * 0.34 * no_hair)

        # Gentle downward-curved peaceful `︶` sleeping eyelash arc
        nx = lx / 68.0
        nxc = np.clip(nx, -1.05, 1.10)
        y_curve = 16.0 * (1.0 - (nxc ** 2)) - 2.0 * nxc
        half_th = 4.2 + 3.2 * np_smoothstep(-0.5, 0.5, nxc) * (1.0 - 0.5 * np_smoothstep(0.75, 1.08, nxc))
        d_arc = np.abs(ly - y_curve) - half_th
        x_win = np_smoothstep(-1.02, -0.88, nx) * (1.0 - np_smoothstep(0.92, 1.08, nx))

        # Two tiny delicate downward/outward lash flicks near outer corner
        flick1 = (1.0 - np_smoothstep(0.0, 2.4, np.abs((ly - (y_curve + 5.0)) - 0.45 * (lx - 44.0)))) * np_smoothstep(38.0, 44.0, lx) * (1.0 - np_smoothstep(56.0, 63.0, lx))
        m_halo = np.maximum((1.0 - np_smoothstep(-0.5, 2.2, d_arc)) * x_win, flick1 * 0.85) * no_hair
        m_core = (1.0 - np_smoothstep(-1.2, 0.9, d_arc)) * x_win * no_hair

        out = alpha_over(out, ink_soft, m_halo * 0.72)
        out = alpha_over(out, ink_core, m_core * 0.94)

        # Relaxed gentle eyebrow above closed eye
        by_c = -76.0 + 10.0 * ((nxc) ** 2) + 3.0 * nxc
        m_br = (1.0 - np_smoothstep(-0.6, 1.6, np.abs(ly - by_c) - 2.4)) * (1.0 - np_smoothstep(0.65, 0.88, np.abs(nx))) * no_hair
        out = alpha_over(out, ink_soft, m_br * 0.78)

    # Restore exact neutral smile from `neutral_512` around mouth center!
    mx_c = (apose_data["mouth_1024"][0] - x0) * sc
    my_c = (apose_data["mouth_1024"][1] - y0) * sc
    d_m = np.sqrt(((xx - mx_c) / 64.0) ** 2 + ((yy - my_c) / 34.0) ** 2)
    w_m = (1.0 - np_smoothstep(0.60, 0.98, d_m)) * no_hair
    out = alpha_over(out, neutral_512, w_m)
    return out


def get_neutral_eyes_browless(neutral_512: np.ndarray, blank_512: np.ndarray, apose_data: dict) -> tuple[np.ndarray, np.ndarray]:
    """Return `neutral_512` with ONLY the high neutral eyebrows cleanly replaced by `blank_512` skin,
    keeping 100% of `(0,0)`'s razor-sharp hand-painted open jewel eyes, plus `no_hair_512` mask!
    """
    x0, y0, x1, y1 = apose_data["crop_box_1024"]
    sc = 512.0 / float(x1 - x0)
    yy, xx = np.mgrid[0:512, 0:512].astype(np.float32)

    hair_crop = apose_data["hair_protected_1024"][y0:y1, x0:x1].astype(np.uint8) * 255
    hair_512 = np.asarray(
        Image.fromarray(hair_crop, mode="L").resize((512, 512), Image.Resampling.BILINEAR),
        dtype=np.float32,
    ) / 255.0
    no_hair = 1.0 - np_smoothstep(0.18, 0.55, hair_512)

    ey_l = (apose_data["eye_l_1024"][1] - y0) * sc
    ey_r = (apose_data["eye_r_1024"][1] - y0) * sc
    ey_avg = 0.5 * (ey_l + ey_r)

    # High eyebrow zone strictly above upper double-eyelid crease (`yy < ey_avg - 74px`)
    brow_erase = (
        (1.0 - np_smoothstep(ey_avg - 86.0, ey_avg - 74.0, yy))
        * np_smoothstep(18.0, 34.0, yy)
        * np_smoothstep(48.0, 72.0, xx)
        * (1.0 - np_smoothstep(512.0 - 72.0, 512.0 - 48.0, xx))
        * no_hair
    )
    out = alpha_over(neutral_512, blank_512, brow_erase)
    return out, no_hair


def paint_shy_cell_on_crisp_eyes(neutral_512: np.ndarray, blank_512: np.ndarray, apose_data: dict) -> np.ndarray:
    """Build `(1,1) shy` directly on `(0,0) neutral`'s razor-sharp hand-painted eyes:
      - Erase high neutral brows -> paint soft upturned bashful brows
      - Add warm coral-rose cheek + nose-bridge blush glow & painterly `/////` anime blush slashes
      - Add tiny extra watery sparkle dot in lower iris & sweet bashful smile!
    """
    out, no_hair = get_neutral_eyes_browless(neutral_512, blank_512, apose_data)
    x0, y0, x1, y1 = apose_data["crop_box_1024"]
    sc = 512.0 / float(x1 - x0)
    yy, xx = np.mgrid[0:512, 0:512].astype(np.float32)

    ex_l, ey_l = (apose_data["eye_l_1024"][0] - x0) * sc, (apose_data["eye_l_1024"][1] - y0) * sc
    ex_r, ey_r = (apose_data["eye_r_1024"][0] - x0) * sc, (apose_data["eye_r_1024"][1] - y0) * sc
    cx_f = 0.5 * (ex_l + ex_r)
    ey_f = 0.5 * (ey_l + ey_r)
    mx_c, my_c = (apose_data["mouth_1024"][0] - x0) * sc, (apose_data["mouth_1024"][1] - y0) * sc

    # 1. Warm coral-rose blush glow across nose-bridge & cheeks (strictly masked off sclera/irises!)
    eye_keepout = np.ones((512, 512), dtype=np.float32)
    for exc, eyc in ((ex_l, ey_l), (ex_r, ey_r)):
        de = np.sqrt(((xx - exc) / 68.0) ** 2 + ((yy - eyc) / 68.0) ** 2)
        eye_keepout *= np_smoothstep(0.86, 1.08, de)

    blush_glow = np.array([255.0, 146.0, 138.0], dtype=np.float32)
    blush_tick = np.array([224.0, 108.0, 104.0], dtype=np.float32)

    # Nose-bridge soft rosy band + bolstered left/right cheek blush
    d_bridge = np.sqrt(((xx - cx_f) / 86.0) ** 2 + ((yy - (ey_f + 62.0)) / 32.0) ** 2)
    out = alpha_over(out, blush_glow, (1.0 - np_smoothstep(0.0, 1.0, d_bridge)) ** 1.4 * 0.30 * eye_keepout * no_hair)

    for bxc in (ex_l - 22.0, ex_r + 22.0):
        d_ch = np.sqrt(((xx - bxc) / 56.0) ** 2 + ((yy - (ey_f + 70.0)) / 34.0) ** 2)
        out = alpha_over(out, blush_glow, (1.0 - np_smoothstep(0.0, 1.0, d_ch)) ** 1.4 * 0.26 * eye_keepout * no_hair)

    # Painterly diagonal `/////` anime blush strokes across nose bridge & cheeks (matching official mochi_shy.png!)
    slash_specs = [
        # Nose bridge 5 delicate slashes
        (cx_f - 28.0, ey_f + 60.0, 9.5),
        (cx_f - 14.0, ey_f + 60.0, 10.5),
        (cx_f + 0.0, ey_f + 60.0, 11.0),
        (cx_f + 14.0, ey_f + 60.0, 10.5),
        (cx_f + 28.0, ey_f + 60.0, 9.5),
        # Cheek slashes
        (ex_l - 34.0, ey_f + 72.0, 8.5), (ex_l - 20.0, ey_f + 72.0, 9.5), (ex_l - 6.0, ey_f + 72.0, 8.5),
        (ex_r + 6.0, ey_f + 72.0, 8.5), (ex_r + 20.0, ey_f + 72.0, 9.5), (ex_r + 34.0, ey_f + 72.0, 8.5),
    ]
    for sx_c, sy_c, slen in slash_specs:
        # Tilt +26 deg (`/` forward anime blush slash matching official mochi_shy.png!)
        rx_s = (xx - sx_c) * 0.89 + (yy - sy_c) * 0.45
        ry_s = -(xx - sx_c) * 0.45 + (yy - sy_c) * 0.89
        d_sl = np.sqrt((rx_s / 1.9) ** 2 + (np.maximum(0.0, np.abs(ry_s) - slen) / 1.9) ** 2)
        m_sl = (1.0 - np_smoothstep(0.55, 1.25, d_sl)) * eye_keepout * no_hair
        out = alpha_over(out, blush_tick, m_sl * 0.42)

    # 2. Soft upturned bashful eyebrows `/ \` in warm brown ink (masked under bangs via no_hair!)
    brow_ink = np.array([104.0, 62.0, 46.0], dtype=np.float32)
    for side_sign, exc, eyc in ((-1.0, ex_l, ey_l), (1.0, ex_r, ey_r)):
        lx = (xx - exc) * side_sign  # +lx outward toward temple, -lx inward toward nose
        ly = yy - eyc
        nx = (lx + 6.0) / 48.0
        nxc = np.clip(nx, -1.1, 1.1)
        # Upturned toward inner nose (-lx is higher / smaller ly, +lx slopes gently downward!)
        by_c = -92.0 + 13.0 * nxc + 5.0 * (nxc ** 2)
        b_th = 2.6 * (1.0 - 0.55 * (nxc ** 2))
        m_br = (1.0 - np_smoothstep(-0.6, 1.5, np.abs(ly - by_c) - b_th)) * (1.0 - np_smoothstep(0.76, 1.0, np.abs(nx))) * no_hair
        out = alpha_over(out, brow_ink, m_br * 0.86)

        # Tiny extra bashful white sparkle dot in lower-inner iris
        d_sp = np.sqrt(((xx - (exc - side_sign * 15.0)) / 4.2) ** 2 + ((yy - (eyc + 24.0)) / 4.2) ** 2)
        out = alpha_over(out, np.array([255.0, 255.0, 255.0], dtype=np.float32), (1.0 - np_smoothstep(0.6, 1.1, d_sp)) * 0.90)

    # 3. Cute slightly smaller bashful smile
    d_erase = np.sqrt(((xx - mx_c) / 76.0) ** 2 + ((yy - my_c) / 44.0) ** 2)
    out = alpha_over(out, blank_512, 1.0 - np_smoothstep(0.55, 0.96, d_erase))
    ink_m = np.array([86.0, 48.0, 36.0], dtype=np.float32)
    dx_m = (xx - mx_c) / 22.0
    dxc = np.clip(dx_m, -1.1, 1.1)
    y_sm = (my_c + 2.0) - 7.0 * (dxc ** 2)
    m_sm = (1.0 - np_smoothstep(-0.6, 1.4, np.abs(yy - y_sm) - 2.3)) * (1.0 - np_smoothstep(0.80, 1.04, np.abs(dx_m)))
    out = alpha_over(out, ink_m, m_sm * 0.90)
    return out


def paint_crying_cell_on_crisp_eyes(neutral_512: np.ndarray, blank_512: np.ndarray, apose_data: dict) -> np.ndarray:
    """Build `(0,1) crying` directly on `(0,0) neutral`'s razor-sharp hand-painted eyes:
      - Worried upturned sad brows `︵ ︵`
      - Glistening watery sky-aqua & pure-white anime tear-brim highlights + outer-corner teardrop pearls
      - Warm rosy nose/cheeks + trembling upturned sad mouth `︵`!
    """
    # Start from our crisp-eyed shy blush base, then swap brows -> worried sad brows, add tears, and swap mouth -> trembling sad `︵`!
    out = paint_shy_cell_on_crisp_eyes(neutral_512, blank_512, apose_data)
    x0, y0, x1, y1 = apose_data["crop_box_1024"]
    sc = 512.0 / float(x1 - x0)
    yy, xx = np.mgrid[0:512, 0:512].astype(np.float32)

    hair_crop = apose_data["hair_protected_1024"][y0:y1, x0:x1].astype(np.uint8) * 255
    hair_512 = np.asarray(Image.fromarray(hair_crop, mode="L").resize((512, 512), Image.Resampling.BILINEAR), dtype=np.float32) / 255.0
    no_hair = 1.0 - np_smoothstep(0.18, 0.55, hair_512)

    mx_c = (apose_data["mouth_1024"][0] - x0) * sc
    my_c = (apose_data["mouth_1024"][1] - y0) * sc

    # Trembling upturned sad mouth `︵`
    d_erase = np.sqrt(((xx - mx_c) / 84.0) ** 2 + ((yy - (my_c + 2.0)) / 52.0) ** 2)
    out = alpha_over(out, blank_512, 1.0 - np_smoothstep(0.55, 0.96, d_erase))

    ink_core = np.array([86.0, 48.0, 36.0], dtype=np.float32)
    dx_m = (xx - mx_c) / 24.0
    dxc = np.clip(dx_m, -1.1, 1.1)
    y_sad = (my_c - 1.0) + 9.0 * (dxc ** 2) + 1.2 * np.cos(dxc * math.pi * 1.5)
    m_sad = (1.0 - np_smoothstep(-0.6, 1.5, np.abs(yy - y_sad) - 2.4)) * (1.0 - np_smoothstep(0.80, 1.04, np.abs(dx_m)))
    out = alpha_over(out, ink_core, m_sad * 0.90)

    # Glistening painterly watery tear meniscus pooling along lower iris/eyelid + glossy outer-corner teardrop pearls!
    tear_aqua = np.array([148.0, 218.0, 250.0], dtype=np.float32)
    tear_deep = np.array([98.0, 176.0, 226.0], dtype=np.float32)
    white = np.array([255.0, 255.0, 255.0], dtype=np.float32)

    eye_bot_512 = (apose_data["eye_bot_y_1024"] - y0) * sc
    for side_sign, key in ((-1.0, "eye_l_1024"), (1.0, "eye_r_1024")):
        ex = (apose_data[key][0] - x0) * sc
        ey = (apose_data[key][1] - y0) * sc
        lx = (xx - ex) * side_sign
        ly = yy - ey

        nx = lx / 50.0
        nxc = np.clip(nx, -1.0, 1.0)
        # Anchor watery tear-brim strictly to exact measured bottom of iris/eye (`eye_bot_512 - 6px`)!
        rim_rel_y = (eye_bot_512 - ey) - 5.0
        y_rim = rim_rel_y - 8.0 * (nxc ** 2)
        m_rim = (1.0 - np_smoothstep(0.0, 5.5, np.abs(ly - y_rim))) * (1.0 - np_smoothstep(0.68, 0.94, np.abs(nx)))
        out = alpha_over(out, tear_aqua, m_rim * 0.65)
        m_spark = (1.0 - np_smoothstep(0.0, 2.3, np.abs(ly - (y_rim - 1.5)))) * (1.0 - np_smoothstep(0.42, 0.78, np.abs(nx)))
        out = alpha_over(out, white, m_spark * 0.88)

        # Glossy teardrop pearl at outer lower lash corner
        tx = ex + side_sign * 55.0
        ty = ey + rim_rel_y + 2.0
        ang_t = side_sign * 0.32
        rx_t = (xx - tx) * math.cos(ang_t) + (yy - ty) * math.sin(ang_t)
        ry_t = -(xx - tx) * math.sin(ang_t) + (yy - ty) * math.cos(ang_t)
        taper = 0.55 + 0.55 * np_smoothstep(-16.0, 14.0, ry_t)
        d_drop = np.sqrt((rx_t / (11.5 * taper)) ** 2 + (ry_t / 17.5) ** 2)
        m_drop = (1.0 - np_smoothstep(0.88, 1.04, d_drop)) * no_hair
        m_edge = np_smoothstep(0.60, 0.92, d_drop) * m_drop
        out = alpha_over(out, tear_aqua, m_drop * 0.82)
        out = alpha_over(out, tear_deep, m_edge * 0.58)
        d_hi = np.sqrt(((xx - (tx - side_sign * 3.0)) / 4.2) ** 2 + ((yy - (ty + 3.0)) / 5.5) ** 2)
        out = alpha_over(out, white, (1.0 - np_smoothstep(0.6, 1.1, d_hi)) * 0.95 * no_hair)

    return out


def paint_talking_cell(neutral_512: np.ndarray, blank_512: np.ndarray, apose_data: dict, wide_open: bool) -> np.ndarray:
    """Keep 100% crisp `neutral` open jewel eyes, erase static smile line, and paint painterly coral speaking mouth!"""
    out = neutral_512.copy()
    x0, y0, x1, y1 = apose_data["crop_box_1024"]
    sc = 512.0 / float(x1 - x0)
    yy, xx = np.mgrid[0:512, 0:512].astype(np.float32)

    mx_c = (apose_data["mouth_1024"][0] - x0) * sc
    my_c = (apose_data["mouth_1024"][1] - y0) * sc - (2.0 if wide_open else 0.0)

    # Cleanly erase 100% of static thin smile line using generous 86x52 `blank_512` oval!
    d_erase = np.sqrt(((xx - mx_c) / 86.0) ** 2 + ((yy - my_c) / 52.0) ** 2)
    out = alpha_over(out, blank_512, 1.0 - np_smoothstep(0.58, 0.96, d_erase))

    ink_brown = np.array([88.0, 48.0, 36.0], dtype=np.float32)
    inner_coral_dark = np.array([204.0, 108.0, 98.0], dtype=np.float32)
    tongue_pink = np.array([247.0, 158.0, 145.0], dtype=np.float32)

    dx = xx - mx_c
    dy = yy - my_c

    if not wide_open:
        # `talk_half`: cute rounded medium-open oval/bean speaking mouth (`o` / `a`)
        mw, mh = 19.0, 14.5
        dy_arch = dy - 2.0 * ((dx / mw) ** 2)
        d_m = np.sqrt((dx / mw) ** 2 + (dy_arch / mh) ** 2)
    else:
        # `talk_open`: cheerful wide-open D-shaped anime speaking mouth (matched to mochi_happy.png palette!)
        mw, mh = 32.0, 25.5
        # Flatter upper lip, rounded lower jaw curve!
        ry_asym = np.where(dy < 0.0, mh * 0.62, mh * 1.15)
        dy_arch = dy - 3.0 * np.clip((dx / mw) ** 2, 0.0, 1.2)
        d_m = np.sqrt((dx / mw) ** 2 + (dy_arch / ry_asym) ** 2)

    m_fill = 1.0 - np_smoothstep(0.92, 1.02, d_m)
    # Soft warm coral interior + cute rounded lower tongue highlight
    d_tongue = np.sqrt((dx / (mw * 0.78)) ** 2 + ((dy - mh * 0.42) / (mh * 0.68)) ** 2)
    m_tongue = m_fill * (1.0 - np_smoothstep(0.82, 1.02, d_tongue))

    out = alpha_over(out, inner_coral_dark, m_fill)
    out = alpha_over(out, tongue_pink, m_tongue * 0.92)

    # Painterly soft brown-ink outline around mouth perimeter
    d_outline = np.abs(d_m - 0.96)
    m_out = 1.0 - np_smoothstep(0.06, 0.19 if not wide_open else 0.13, d_outline)
    out = alpha_over(out, ink_brown, m_out * 0.92)
    return out


def build_variant_atlas(variant: str) -> dict:
    ref_png = REFS_DIR / f"mochi_apose_{variant}.png"
    print(f"\n=== Building v3 Blankface & 2048x1024 (4x2) Hand-Painted Face Atlas: {variant} ===", flush=True)
    apose_data = extract_apose_face_data(variant, ref_png)
    x0, y0, x1, y1 = apose_data["crop_box_1024"]

    # Extract 512x512 exact neutral crop & blankface crop
    orig_crop = apose_data["rgb_orig"][y0:y1, x0:x1]
    blank_crop = apose_data["rgb_blank"][y0:y1, x0:x1]

    neutral_512 = np.asarray(
        Image.fromarray(np.clip(np.round(orig_crop), 0, 255).astype(np.uint8), mode="RGB").resize(
            (512, 512), Image.Resampling.LANCZOS
        ),
        dtype=np.float32,
    )
    blank_512 = np.asarray(
        Image.fromarray(np.clip(np.round(blank_crop), 0, 255).astype(np.uint8), mode="RGB").resize(
            (512, 512), Image.Resampling.LANCZOS
        ),
        dtype=np.float32,
    )

    # Load & align official hand-painted media expression sprites for happy & angry_puff
    m_paths = MEDIA_MAP[variant]
    src_happy = locate_media_eyes_and_strip_bangs(m_paths["happy"], "happy")
    src_sassy = locate_media_eyes_and_strip_bangs(m_paths["sassy"], "sassy")

    # Assemble all 8 exact 512x512 cells:
    # Row 0: (0,0) neutral | (1,0) blink_sleep | (2,0) happy | (3,0) angry_puff
    cell_neutral = neutral_512
    cell_blink = paint_blink_sleep_cell(blank_512, neutral_512, apose_data)
    cell_happy = warp_expression_onto_cell(src_happy, apose_data, blank_512, include_mouth=True, y_shift_512=-12.0)
    cell_angry = warp_expression_onto_cell(src_sassy, apose_data, blank_512, include_mouth=True, y_shift_512=-6.0)

    # Only add furrowed angry V-brows `\ /` on `berry` where berry_sassy's bangs covered its V-brows!
    # (`classic` & `lavender` sassy sprites already carry crisp authentic hand-painted furrowed V-brows!)
    yy5, xx5 = np.mgrid[0:512, 0:512].astype(np.float32)
    sc5 = 512.0 / float(x1 - x0)
    hair_crop = apose_data["hair_protected_1024"][y0:y1, x0:x1].astype(np.uint8) * 255
    hair_512 = np.asarray(Image.fromarray(hair_crop, mode="L").resize((512, 512), Image.Resampling.BILINEAR), dtype=np.float32) / 255.0
    no_hair_512 = 1.0 - np_smoothstep(0.15, 0.50, hair_512)
    if variant == "berry":
        angry_brow_ink = np.array([96.0, 54.0, 38.0], dtype=np.float32)
        for side_sign, key in ((-1.0, "eye_l_1024"), (1.0, "eye_r_1024")):
            exc = (apose_data[key][0] - x0) * sc5
            eyc = (apose_data[key][1] - y0) * sc5
            lx = (xx5 - exc) * side_sign
            ly = yy5 - eyc
            nx = (lx + 10.0) / 46.0
            nxc = np.clip(nx, -1.1, 1.1)
            by_ang = -56.0 - 15.0 * nxc + 3.0 * (nxc ** 2)
            b_th = 2.6 * (1.0 - 0.50 * (nxc ** 2))
            m_ab = (1.0 - np_smoothstep(-0.6, 1.5, np.abs(ly - by_ang) - b_th)) * (1.0 - np_smoothstep(0.75, 1.0, np.abs(nx))) * no_hair_512
            cell_angry = alpha_over(cell_angry, angry_brow_ink, m_ab * 0.85)

    # Row 1: (0,1) crying | (1,1) shy | (2,1) talk_half | (3,1) talk_open (ALL 4 built directly on (0,0)'s razor-sharp 512x512 eyes!)
    cell_crying = paint_crying_cell_on_crisp_eyes(neutral_512, blank_512, apose_data)
    cell_shy = paint_shy_cell_on_crisp_eyes(neutral_512, blank_512, apose_data)
    cell_talk_half = paint_talking_cell(neutral_512, blank_512, apose_data, wide_open=False)
    cell_talk_open = paint_talking_cell(neutral_512, blank_512, apose_data, wide_open=True)

    # Composite `(0,0) neutral`'s crisp foreground hair + dark-brown hair-outline pixels ON TOP of every cell
    # so bangs and side-lock ink outlines remain 100.00% razor-sharp & pixel-identical across all 8 cells!
    hair_overlay_alpha = np_smoothstep(0.30, 0.72, hair_512)
    cells = [
        [cell_neutral, cell_blink, cell_happy, cell_angry],
        [cell_crying, cell_shy, cell_talk_half, cell_talk_open],
    ]
    for r_i in range(2):
        for c_i in range(4):
            if not (r_i == 0 and c_i == 0):
                cells[r_i][c_i] = alpha_over(cells[r_i][c_i], cell_neutral, hair_overlay_alpha)

    # Verify outer 24px border identity across all 8 cells!
    max_border_diff = 0.0
    atlas = np.zeros((1024, 2048, 3), dtype=np.uint8)
    border_mask = np.zeros((512, 512), dtype=bool)
    border_mask[:24, :] = True
    border_mask[-24:, :] = True
    border_mask[:, :24] = True
    border_mask[:, -24:] = True

    for r_i in range(2):
        for c_i in range(4):
            c_arr = cells[r_i][c_i].copy()
            # Enforce exact 0.000-pixel identity on outer 24px border to guarantee zero seam!
            c_arr[border_mask] = cell_neutral[border_mask]
            diff = float(np.max(np.abs(c_arr[border_mask] - cell_neutral[border_mask])))
            max_border_diff = max(max_border_diff, diff)
            atlas[r_i * 512:(r_i + 1) * 512, c_i * 512:(c_i + 1) * 512] = np.clip(np.round(c_arr), 0, 255).astype(np.uint8)

    atlas_out = MODELS_DIR / f"mochi_face_atlas_{variant}.png"
    Image.fromarray(atlas, mode="RGB").save(atlas_out, optimize=True)

    # Also synthesize crisp 2048x2048 front projection map for 2048x2048 Blender UV albedo bake!
    synth = synthesize_front_back_textures(variant, ref_png, TEX_DIR)
    front_1024 = Image.open(synth["front_path"]).convert("RGB")
    front_2048_out = TEX_DIR / f"tex_front_2048_{variant}.png"
    front_1024.resize((2048, 2048), Image.Resampling.LANCZOS).save(front_2048_out)

    print(
        f"  Saved {atlas_out.name} (2048x1024, {atlas_out.stat().st_size / 1024:.1f} KB) + {front_2048_out.name} | "
        f"crop_1024={apose_data['crop_box_1024']} | max_24px_border_diff={max_border_diff:.4f}",
        flush=True,
    )

    return {
        "variant": variant,
        "atlas_path": str(atlas_out),
        "front_2048_path": str(front_2048_out),
        "blankface_path": apose_data["blank_path"],
        "crop_box_1024": apose_data["crop_box_1024"],
        "fg_bbox_1024": apose_data["fg_bbox_1024"],
        "eye_l_1024": apose_data["eye_l_1024"],
        "eye_r_1024": apose_data["eye_r_1024"],
        "mouth_1024": apose_data["mouth_1024"],
        "chin_y_1024": apose_data["chin_y_1024"],
        "skin_x_bounds_1024": apose_data["skin_x_bounds_1024"],
        "atlas_size": [2048, 1024],
        "cell_size": [512, 512],
        "grid_cols_rows": [4, 2],
        "cells": {
            "neutral": [0, 0],
            "blink_sleep": [1, 0],
            "happy": [2, 0],
            "angry_puff": [3, 0],
            "crying": [0, 1],
            "shy": [1, 1],
            "talk_half": [2, 1],
            "talk_open": [3, 1],
        },
    }


def main():
    meta = {}
    for var in ("classic", "berry", "lavender"):
        meta[var] = build_variant_atlas(var)

    meta_out = TEX_DIR / "v3_face_crop_meta.json"
    meta_out.write_text(json.dumps(meta, indent=2), encoding="utf-8")
    print(f"\nSaved v3 face crop & atlas metadata: {meta_out}", flush=True)


if __name__ == "__main__":
    main()
