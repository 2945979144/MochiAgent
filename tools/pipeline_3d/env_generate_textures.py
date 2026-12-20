"""
Generate 6 high-res (1024x1024) warm hand-painted / painterly procedural albedo + AO textures
for the MochiAgent 3D Cutaway Cozy Bedroom (`cozy_bedroom.glb`).

Output directory: d:/MochiAgent/tools/pipeline_3d/env_textures/
  - oak_floor.png
  - oak_floor_tile.png  (clean periodically tileable non-vignetted planks for Floor_Apron)
  - cream_wall.png
  - bed_quilt.png
  - boucle_rug.png
  - wood_furniture.png
  - notebook_spread.png
  - pc_game_screen.png  (cute pastel adventure game HUD & meadow vista for PC_Monitor_Screen)
  - wall_art_pastel.png (2-panel pastel bunny hill & dreamy crescent moon art for framed wall prints)
"""

from pathlib import Path
import math
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

OUT_DIR = Path(r"d:\MochiAgent\tools\pipeline_3d\env_textures")
SIZE = 1024


def smooth_noise(h: int, w: int, scale: int, seed: int) -> np.ndarray:
    """Generate smooth tile-friendly bilinear/bicubic upsampled noise in [0, 1]."""
    rng = np.random.default_rng(seed)
    gh = max(2, h // scale)
    gw = max(2, w // scale)
    small = rng.random((gh, gw), dtype=np.float32)
    img = Image.fromarray((small * 255.0).astype(np.uint8), mode="L")
    img = img.resize((w, h), resample=Image.Resampling.BICUBIC)
    arr = np.asarray(img, dtype=np.float32) / 255.0
    return arr


def fbm_noise(h: int, w: int, scales=(128, 64, 32, 16, 8), weights=(0.35, 0.25, 0.20, 0.12, 0.08), seed=42) -> np.ndarray:
    acc = np.zeros((h, w), dtype=np.float32)
    total_w = 0.0
    for idx, (sc, wt) in enumerate(zip(scales, weights)):
        acc += wt * smooth_noise(h, w, sc, seed + idx * 17)
        total_w += wt
    acc /= max(total_w, 1e-6)
    return acc


def aniso_wood_grain(h: int, w: int, horizontal: bool, seed: int) -> np.ndarray:
    """Generate silky painterly wood grain fibers in [0, 1]."""
    rng = np.random.default_rng(seed)
    if horizontal:
        # Stretched along X (width)
        low = rng.random((h // 3, w // 48), dtype=np.float32)
        fine = rng.random((h, w // 18), dtype=np.float32)
    else:
        # Stretched along Y (height)
        low = rng.random((h // 48, w // 3), dtype=np.float32)
        fine = rng.random((h // 18, w), dtype=np.float32)

    low_img = Image.fromarray((low * 255).astype(np.uint8), mode="L").resize((w, h), Image.Resampling.BICUBIC)
    fine_img = Image.fromarray((fine * 255).astype(np.uint8), mode="L").resize((w, h), Image.Resampling.BICUBIC)

    low_arr = np.asarray(low_img, dtype=np.float32) / 255.0
    fine_arr = np.asarray(fine_img, dtype=np.float32) / 255.0

    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    warp = fbm_noise(h, w, scales=(128, 64, 32), weights=(0.5, 0.3, 0.2), seed=seed + 99)
    if horizontal:
        wave = 0.5 + 0.5 * np.sin((yy * 0.11) + warp * 7.5 + np.sin(xx * 0.012) * 1.8)
    else:
        wave = 0.5 + 0.5 * np.sin((xx * 0.11) + warp * 7.5 + np.sin(yy * 0.012) * 1.8)

    grain = 0.45 * low_arr + 0.30 * fine_arr + 0.25 * wave
    return np.clip(grain, 0.0, 1.0)


def save_rgb(arr_float_0_1: np.ndarray, path: Path) -> None:
    arr_u8 = np.clip(arr_float_0_1 * 255.0, 0, 255).astype(np.uint8)
    Image.fromarray(arr_u8, mode="RGB").save(path, format="PNG", optimize=True)
    print(f"Saved {path.name} ({arr_u8.shape[1]}x{arr_u8.shape[0]})")


def box_soft_mask(u: np.ndarray, v: np.ndarray, x0: float, x1: float, z0: float, z1: float) -> np.ndarray:
    """Convert glTF room floor box [x0, x1] x [z0, z1] to floor UV [0..1] mask."""
    u0 = (x0 + 2.20) / 4.40
    u1 = (x1 + 2.20) / 4.40
    v0 = (z0 + 1.90) / 3.80
    v1 = (z1 + 1.90) / 3.80
    mask = ((u >= u0) & (u <= u1) & (v >= v0) & (v <= v1)).astype(np.float32)
    mask_img = Image.fromarray((mask * 255).astype(np.uint8), mode="L").filter(ImageFilter.GaussianBlur(radius=24))
    return np.asarray(mask_img, dtype=np.float32) / 255.0


def periodic_grid_upsample(grid: np.ndarray, h: int, w: int) -> np.ndarray:
    """Upsample a 2D float32 grid [0..1] to (h, w) with periodic wrap boundary continuity."""
    gh, gw = grid.shape
    tiled = np.tile(grid, (3, 3))
    img = Image.fromarray((tiled * 255.0).astype(np.uint8), mode="L")
    img_up = img.resize((w * 3, h * 3), resample=Image.Resampling.BICUBIC)
    arr = np.asarray(img_up, dtype=np.float32) / 255.0
    return arr[h:2 * h, w:2 * w]


def periodic_fbm_noise(h: int, w: int, scales=(128, 64, 32), weights=(0.5, 0.3, 0.2), seed=42) -> np.ndarray:
    acc = np.zeros((h, w), dtype=np.float32)
    total_w = 0.0
    for idx, (sc, wt) in enumerate(zip(scales, weights)):
        rng = np.random.default_rng(seed + idx * 19)
        gh = max(2, h // sc)
        gw = max(2, w // sc)
        grid = rng.random((gh, gw), dtype=np.float32)
        acc += wt * periodic_grid_upsample(grid, h, w)
        total_w += wt
    return acc / max(total_w, 1e-6)


def periodic_oak_grain(h: int, w: int, seed: int) -> np.ndarray:
    """100% seamlessly tileable horizontal oak wood grain fibers in [0, 1]."""
    rng = np.random.default_rng(seed)
    low = periodic_grid_upsample(rng.random((h // 4, w // 32), dtype=np.float32), h, w)
    fine = periodic_grid_upsample(rng.random((h // 2, w // 16), dtype=np.float32), h, w)
    warp = periodic_fbm_noise(h, w, scales=(128, 64, 32), weights=(0.5, 0.3, 0.2), seed=seed + 99)

    py, px = np.mgrid[0:h, 0:w].astype(np.float32)
    u = px / float(w)
    v = 1.0 - (py / float(h))
    # Integer angular frequencies (2*pi*k) so wave is strictly periodic in both u and v!
    wave = 0.5 + 0.5 * np.sin(
        v * (2.0 * math.pi * 18.0) + warp * 6.5 + np.sin(u * (2.0 * math.pi * 2.0)) * 1.6
    )
    return np.clip(0.45 * low + 0.30 * fine + 0.25 * wave, 0.0, 1.0)


def generate_oak_floor() -> None:
    """
    Warm honey-oak planks running along X, mapped to glTF floor:
      u = (X + 2.20) / 4.40  (0 at Left wall X=-2.20, 1 at Right edge X=+2.20)
      v = (Z + 1.90) / 3.80  (0 at Back wall Z=-1.90, 1 at Front edge Z=+1.90)
    Generates BOTH:
      - oak_floor_tile.png: 100% seamless periodic non-vignetted planks for Floor_Apron
      - oak_floor.png: identical planks + interior wall/furniture AO that fades cleanly
                       to 0 at open cutaway edges so Floor_Plinth -> Floor_Apron is invisible!
    """
    h = w = SIZE
    py, px = np.mgrid[0:h, 0:w].astype(np.float32)
    u = px / float(w)
    v = 1.0 - (py / float(h))

    grain = periodic_oak_grain(h, w, seed=101)
    mottle = periodic_fbm_noise(h, w, scales=(128, 64, 32), weights=(0.5, 0.3, 0.2), seed=107)

    # 14 plank rows across Z (integer!) & 4 staggered planks per row along X (integer!)
    num_rows = 14
    num_cols = 4
    row_f = v * num_rows
    row_idx = np.floor(row_f).astype(np.int32) % num_rows
    row_frac = row_f - np.floor(row_f)

    rng = np.random.default_rng(2026)
    row_offsets = rng.uniform(0.0, 1.0, size=(num_rows,)).astype(np.float32)
    row_tint = rng.uniform(-0.042, 0.042, size=(num_rows, num_cols)).astype(np.float32)

    u_shifted = u * float(num_cols) + row_offsets[row_idx]
    col_idx = np.floor(u_shifted).astype(np.int32) % num_cols
    col_frac = u_shifted - np.floor(u_shifted)

    plank_variation = row_tint[row_idx, col_idx]

    # Base warm honey-oak palette
    c_light = np.array([0.925, 0.760, 0.560], dtype=np.float32)  # #ECC28F
    c_dark = np.array([0.805, 0.595, 0.385], dtype=np.float32)   # #CD9862

    t = np.clip(0.58 * grain + 0.28 * mottle + 0.5 * plank_variation + 0.12, 0.0, 1.0)
    base_rgb = c_dark[None, None, :] * (1.0 - t[:, :, None]) + c_light[None, None, :] * t[:, :, None]

    # Rounded plank seams (horizontal & staggered vertical joints) with subtle painterly bevel highlight
    seam_h = np.exp(-((np.minimum(row_frac, 1.0 - row_frac) / 0.024) ** 2))
    seam_v = np.exp(-((np.minimum(col_frac, 1.0 - col_frac) / 0.010) ** 2))
    seam = np.clip(np.maximum(seam_h, 0.85 * seam_v), 0.0, 1.0)

    bevel_hi = np.exp(-(((row_frac - 0.045) / 0.022) ** 2)) * 0.045
    base_rgb = base_rgb + bevel_hi[:, :, None]

    seam_color = np.array([0.56, 0.37, 0.22], dtype=np.float32)
    base_rgb = base_rgb * (1.0 - 0.42 * seam[:, :, None]) + seam_color[None, None, :] * (0.42 * seam[:, :, None])

    # 1) Save clean seamlessly tileable apron floor texture (zero dark vignette borders!)
    save_rgb(base_rgb, OUT_DIR / "oak_floor_tile.png")

    # 2) Build interior room floor texture with wall & furniture contact AO
    rgb = base_rgb.copy()

    # Smoothly taper AO to 0 right at cutaway edges (u -> 0 outside left wall, u -> 1 right edge, v -> 1 front edge)
    # Note: u=0 is inside face of Left Wall (X=-2.20, covered by Wall_Left for Z<=1.90);
    # tapering fade_front->0 as v->1 and fade_right->0 as u->1 makes open cutaway seams 100% invisible!
    fade_front = np.clip((1.0 - v) / 0.075, 0.0, 1.0)
    fade_right = np.clip((1.0 - u) / 0.075, 0.0, 1.0)
    interior_fade = fade_front * fade_right

    ao_left = np.exp(-u / 0.085) * 0.16
    ao_back = np.exp(-v / 0.095) * 0.16
    ao_corner = np.exp(-(u * u + v * v) / (0.16 * 0.16)) * 0.12

    ao_bed = box_soft_mask(u, v, -2.06, -0.90, -1.82, 0.02) * 0.14
    ao_nightstand = box_soft_mask(u, v, -0.86, -0.48, -1.84, -1.48) * 0.12
    ao_desk = box_soft_mask(u, v, -2.12, -1.44, 0.45, 1.55) * 0.11
    ao_wardrobe = box_soft_mask(u, v, 1.54, 2.08, -1.84, -1.06) * 0.15
    ao_pc_desk = box_soft_mask(u, v, 1.46, 2.08, -0.12, 1.22) * 0.12
    ao_monstera = box_soft_mask(u, v, 1.66, 2.02, -0.78, -0.42) * 0.11
    ao_mirror = box_soft_mask(u, v, 1.68, 2.06, 1.36, 1.76) * 0.10

    total_ao = np.clip(
        (ao_left + ao_back + ao_corner + ao_bed + ao_nightstand + ao_desk + ao_wardrobe + ao_pc_desk + ao_monstera + ao_mirror)
        * interior_fade,
        0.0,
        0.34,
    )
    ao_tint = np.array([0.62, 0.41, 0.25], dtype=np.float32)
    rgb = rgb * (1.0 - total_ao[:, :, None]) + (rgb * ao_tint[None, None, :]) * total_ao[:, :, None]

    # Subtle sunlit warm pool near center-window floor (X ~ 0.45, Z ~ -0.55)
    u_sun = (0.45 + 2.20) / 4.40
    v_sun = (-0.55 + 1.90) / 3.80
    sun_glow = np.exp(-(((u - u_sun) / 0.30) ** 2 + ((v - v_sun) / 0.28) ** 2)) * 0.055 * interior_fade
    rgb += sun_glow[:, :, None] * np.array([1.0, 0.92, 0.76], dtype=np.float32)[None, None, :]

    save_rgb(rgb, OUT_DIR / "oak_floor.png")


def generate_cream_wall() -> None:
    """
    Warm cream-apricot plaster/linen wall texture with cozy lower wainscot paneling,
    soft floor AO gradient (v -> 0), and gentle corner AO gradient (u -> 0 at X=-2.2, Z=-1.9).
    """
    h = w = SIZE
    py, px = np.mgrid[0:h, 0:w].astype(np.float32)
    u = px / float(w)
    v = 1.0 - (py / float(h))

    plaster = fbm_noise(h, w, scales=(128, 64, 32, 16), weights=(0.42, 0.28, 0.18, 0.12), seed=303)

    # Fine linen cross-weave micro-texture
    weave_x = 0.5 + 0.5 * np.sin(px * (2.0 * math.pi / 6.0))
    weave_y = 0.5 + 0.5 * np.sin(py * (2.0 * math.pi / 6.0))
    linen = 0.5 * (weave_x + weave_y)

    c_upper_a = np.array([0.985, 0.946, 0.888], dtype=np.float32)  # #FBF1E2 warm cream
    c_upper_b = np.array([0.958, 0.900, 0.824], dtype=np.float32)  # #F4E6D2 apricot cream

    mix_t = np.clip(0.72 * plaster + 0.28 * linen, 0.0, 1.0)
    upper_rgb = c_upper_b[None, None, :] * (1.0 - mix_t[:, :, None]) + c_upper_a[None, None, :] * mix_t[:, :, None]

    # Lower wainscot zone (v in [0.0, 0.31], ~0.82m high) with vertical beadboard grooves
    c_wainscot = np.array([0.935, 0.872, 0.788], dtype=np.float32)  # #EEDFCA warm biscuit
    wain_rgb = c_wainscot[None, None, :] * (0.96 + 0.06 * plaster[:, :, None])
    groove_phase = (u * 26.0) % 1.0
    groove = np.exp(-((np.minimum(groove_phase, 1.0 - groove_phase) / 0.055) ** 2))
    groove_hi = np.exp(-(((groove_phase - 0.10) / 0.05) ** 2))
    wain_rgb = wain_rgb * (1.0 - 0.075 * groove[:, :, None]) + 0.03 * groove_hi[:, :, None]

    is_wainscot = 1.0 / (1.0 + np.exp(np.clip((v - 0.31) / 0.004, -30.0, 30.0)))
    rgb = upper_rgb * (1.0 - is_wainscot[:, :, None]) + wain_rgb * is_wainscot[:, :, None]

    # Crisp painted chair-rail trim band around v = 0.31..0.332
    rail_hi = np.exp(-(((v - 0.324) / 0.007) ** 2)) * 0.055
    rail_sh = np.exp(-(((v - 0.307) / 0.008) ** 2)) * 0.075
    rgb = rgb + rail_hi[:, :, None] - rail_sh[:, :, None] * np.array([0.25, 0.32, 0.40], dtype=np.float32)[None, None, :]

    # Soft warm AO gradient toward floor (v -> 0), ceiling (v -> 1), and Back-Left corner (u -> 0)
    ao_floor = np.exp(-v / 0.09) * 0.13
    ao_corner = np.exp(-u / 0.095) * 0.14
    ao_top = np.exp(-(1.0 - v) / 0.07) * 0.05
    total_ao = np.clip(ao_floor + ao_corner + ao_top, 0.0, 0.26)

    warm_shadow = np.array([0.82, 0.71, 0.59], dtype=np.float32)
    rgb = rgb * (1.0 - total_ao[:, :, None]) + (rgb * warm_shadow[None, None, :]) * total_ao[:, :, None]

    save_rgb(rgb, OUT_DIR / "cream_wall.png")


def generate_bed_quilt() -> None:
    """
    Soft pastel peach-cream quilted fabric with plush diamond puffs, dashed stitching, and fabric weave.
    """
    h = w = SIZE
    py, px = np.mgrid[0:h, 0:w].astype(np.float32)
    u = px / float(w)
    v = py / float(h)

    mottle = fbm_noise(h, w, scales=(128, 64, 32, 16), weights=(0.4, 0.3, 0.2, 0.1), seed=404)
    weave = (
        0.5
        + 0.25 * np.sin(px * (2.0 * math.pi / 5.0))
        + 0.25 * np.sin(py * (2.0 * math.pi / 5.0))
    )

    # Diamond grid coordinates
    freq = 9.0
    d1 = (u + v) * freq
    d2 = (u - v + 2.0) * freq
    f1 = d1 - np.floor(d1)
    f2 = d2 - np.floor(d2)

    # Distance from diamond seams (0 at seam, 1 at diamond center)
    dist1 = np.minimum(f1, 1.0 - f1) * 2.0
    dist2 = np.minimum(f2, 1.0 - f2) * 2.0
    puff = np.sqrt(np.clip(dist1 * dist2, 0.0, 1.0))

    c_peach = np.array([0.976, 0.835, 0.755], dtype=np.float32)   # #F9D5C0 pastel peach
    c_cream = np.array([0.994, 0.916, 0.862], dtype=np.float32)   # #FDEADC warm peach-cream

    # Subtle checkerboard tonal quilt warmth across diamonds
    cell_id = (np.floor(d1).astype(np.int32) + np.floor(d2).astype(np.int32)) % 2
    tone = np.clip(0.35 + 0.42 * puff + 0.15 * mottle + 0.08 * weave + 0.06 * cell_id, 0.0, 1.0)
    rgb = c_peach[None, None, :] * (1.0 - tone[:, :, None]) + c_cream[None, None, :] * tone[:, :, None]

    # Crease valley shading along diamond lines
    valley1 = np.exp(-((dist1 / 0.13) ** 2))
    valley2 = np.exp(-((dist2 / 0.13) ** 2))
    valley = np.clip(np.maximum(valley1, valley2), 0.0, 1.0)

    c_valley = np.array([0.875, 0.690, 0.600], dtype=np.float32)
    rgb = rgb * (1.0 - 0.34 * valley[:, :, None]) + c_valley[None, None, :] * (0.34 * valley[:, :, None])

    # Dashed hand-stitching thread marks along diamond seams
    dash1 = (np.sin(d2 * math.pi * 7.0) > 0.15).astype(np.float32) * np.exp(-((dist1 / 0.038) ** 2))
    dash2 = (np.sin(d1 * math.pi * 7.0) > 0.15).astype(np.float32) * np.exp(-((dist2 / 0.038) ** 2))
    stitch = np.clip(np.maximum(dash1, dash2), 0.0, 1.0)
    c_stitch = np.array([0.78, 0.56, 0.47], dtype=np.float32)
    rgb = rgb * (1.0 - 0.45 * stitch[:, :, None]) + c_stitch[None, None, :] * (0.45 * stitch[:, :, None])

    save_rgb(rgb, OUT_DIR / "bed_quilt.png")


def generate_boucle_rug() -> None:
    """
    Fluffy warm cream-ivory woven boucle concentric oval rug texture (mapped u,v in [0..1]).
    """
    h = w = SIZE
    py, px = np.mgrid[0:h, 0:w].astype(np.float32)
    dx = (px / float(w) - 0.5) * 2.0
    dy = (py / float(h) - 0.5) * 2.0
    r = np.sqrt(dx * dx + dy * dy)
    theta = np.arctan2(dy, dx)

    # Curly nubby boucle yarn tufts (multi-scale soft bumps)
    tuft_fine = smooth_noise(h, w, 4, seed=501)
    tuft_med = smooth_noise(h, w, 9, seed=502)
    tuft_macro = fbm_noise(h, w, scales=(64, 32, 16), weights=(0.5, 0.3, 0.2), seed=503)
    boucle = 0.45 * tuft_fine + 0.35 * tuft_med + 0.20 * tuft_macro

    # Concentric braided rings + subtle scalloped yarn twist
    braid_rings = 0.5 + 0.5 * np.sin(r * 38.0 * math.pi + np.sin(theta * 28.0) * 0.35)

    # Concentric warm color bands (cream center -> oatmeal band -> warm ivory -> toasted cream border)
    c_ivory = np.array([0.985, 0.955, 0.902], dtype=np.float32)   # #FBF3E6
    c_oat = np.array([0.932, 0.878, 0.798], dtype=np.float32)     # #EEE0CB
    c_peach_oat = np.array([0.952, 0.872, 0.805], dtype=np.float32)

    band1 = np.exp(-(((r - 0.52) / 0.11) ** 2))
    band2 = np.exp(-(((r - 0.82) / 0.07) ** 2))
    border = 1.0 / (1.0 + np.exp(-(r - 0.91) / 0.015))

    rgb = c_ivory[None, None, :] * (0.91 + 0.11 * boucle[:, :, None])
    rgb = rgb * (1.0 - 0.55 * band1[:, :, None]) + c_peach_oat[None, None, :] * (0.55 * band1[:, :, None])
    rgb = rgb * (1.0 - 0.65 * band2[:, :, None]) + c_oat[None, None, :] * (0.65 * band2[:, :, None])
    rgb = rgb * (1.0 - 0.70 * border[:, :, None]) + (c_oat * 0.95)[None, None, :] * (0.70 * border[:, :, None])

    # Subtle ring groove shading
    rgb *= (0.955 + 0.065 * braid_rings[:, :, None])

    save_rgb(rgb, OUT_DIR / "boucle_rug.png")


def generate_wood_furniture() -> None:
    """
    Smooth warm natural birch/light honey-oak furniture grain for bed, desk, wardrobe, sill, and shelf.
    """
    h = w = SIZE
    grain = aniso_wood_grain(h, w, horizontal=False, seed=606)
    warmth = fbm_noise(h, w, scales=(128, 64, 32), weights=(0.5, 0.3, 0.2), seed=609)

    c_light = np.array([0.922, 0.780, 0.605], dtype=np.float32)  # #EBC79A silky birch-oak
    c_mid = np.array([0.835, 0.655, 0.465], dtype=np.float32)    # #D5A777 warm honey

    t = np.clip(0.62 * grain + 0.38 * warmth, 0.0, 1.0)
    rgb = c_mid[None, None, :] * (1.0 - t[:, :, None]) + c_light[None, None, :] * t[:, :, None]

    save_rgb(rgb, OUT_DIR / "wood_furniture.png")


def generate_notebook_spread() -> None:
    """
    Open two-page cream journal spread with warm brown handwritten lines, sticky note, and doodle heart.
    """
    h = w = SIZE
    py, px = np.mgrid[0:h, 0:w].astype(np.float32)
    u = px / float(w)
    v = py / float(h)

    paper_noise = fbm_noise(h, w, scales=(64, 32, 16, 8), weights=(0.4, 0.3, 0.2, 0.1), seed=707)
    base = np.array([0.992, 0.968, 0.918], dtype=np.float32)[None, None, :] * (0.975 + 0.035 * paper_noise[:, :, None])

    # Center spine crease shading + outer page border subtle warm vignette
    spine = np.exp(-(((u - 0.50) / 0.028) ** 2)) * 0.16
    edge_ao = (np.exp(-u / 0.025) + np.exp(-(1.0 - u) / 0.025) + np.exp(-v / 0.025) + np.exp(-(1.0 - v) / 0.025)) * 0.06
    shade = np.clip(spine + edge_ao, 0.0, 0.25)
    c_spine = np.array([0.82, 0.72, 0.60], dtype=np.float32)
    rgb = base * (1.0 - shade[:, :, None]) + c_spine[None, None, :] * shade[:, :, None]

    img = Image.fromarray(np.clip(rgb * 255.0, 0, 255).astype(np.uint8), mode="RGB")
    draw = ImageDraw.Draw(img)

    # Ruled warm light-tan journal lines on left & right pages
    rule_col = (232, 214, 192)
    for row_y in range(130, 910, 44):
        draw.line([(72, row_y), (464, row_y)], fill=rule_col, width=2)
        draw.line([(560, row_y), (952, row_y)], fill=rule_col, width=2)

    # Cute pastel peach sticky note on top-left page
    draw.rounded_rectangle([(84, 128), (275, 295)], radius=14, fill=(255, 232, 204), outline=(236, 198, 162), width=3)

    # Warm brown handwritten squiggly diary lines
    ink = (122, 84, 62)
    ink_soft = (152, 110, 86)
    rng = np.random.default_rng(808)

    def draw_handwriting_line(x_start: int, x_end: int, y_base: int, color=ink, width=5):
        pts = []
        x = x_start
        step = 10
        phase = rng.uniform(0, 6.28)
        while x <= x_end:
            wobble = math.sin(x * 0.16 + phase) * 3.8 + math.cos(x * 0.37) * 2.2
            pts.append((x, y_base + wobble))
            x += step
        if len(pts) >= 2:
            draw.line(pts, fill=color, width=width, joint="curve")

    # Sticky note mini lines
    draw_handwriting_line(106, 235, 168, color=ink, width=5)
    draw_handwriting_line(106, 250, 206, color=ink_soft, width=4)
    draw_handwriting_line(106, 210, 244, color=ink_soft, width=4)

    # Left page diary lines
    left_lengths = [445, 420, 452, 380, 440, 448, 410, 435, 310, 442, 425, 360]
    for idx, x_end in enumerate(left_lengths):
        y_line = 342 + idx * 44
        x_st = 86 if idx not in (0, 9) else 112
        draw_handwriting_line(x_st, x_end, y_line, color=ink if idx % 3 != 2 else ink_soft, width=5)

    # Right page header & lines
    draw_handwriting_line(585, 780, 162, color=ink, width=7)
    draw.line([(580, 184), (795, 184)], fill=(235, 160, 148), width=4)
    right_lengths = [930, 915, 938, 860, 922, 880]
    for idx, x_end in enumerate(right_lengths):
        y_line = 254 + idx * 44
        draw_handwriting_line(576, x_end, y_line, color=ink, width=5)

    # Cute hand-drawn pastel coral-pink DOODLE HEART on lower right page!
    cx, cy = 760, 685
    heart_pts = []
    for i in range(120):
        t = (i / 120.0) * 2.0 * math.pi
        hx = 16.0 * (math.sin(t) ** 3)
        hy = -(13.0 * math.cos(t) - 5.0 * math.cos(2 * t) - 2.0 * math.cos(3 * t) - math.cos(4 * t))
        heart_pts.append((cx + hx * 6.2, cy + hy * 6.2))
    draw.polygon(heart_pts, fill=(246, 152, 152), outline=(196, 98, 98))
    draw.line(heart_pts + [heart_pts[0]], fill=(186, 92, 92), width=7, joint="curve")

    # Cute little highlight & sparkle dashes around the doodle heart
    draw.arc([(cx - 58, cy - 52), (cx - 18, cy - 12)], start=195, end=260, fill=(255, 224, 224), width=6)
    sparkles = [
        ((cx - 130, cy - 70), (cx - 108, cy - 58)),
        ((cx - 128, cy - 20), (cx - 104, cy - 22)),
        ((cx + 108, cy - 66), (cx + 132, cy - 78)),
        ((cx + 112, cy - 18), (cx + 136, cy - 16)),
        ((cx + 95, cy + 52), (cx + 116, cy + 68)),
    ]
    for p0, p1 in sparkles:
        draw.line([p0, p1], fill=(232, 148, 132), width=5)

    # Cute warm rose-terracotta bookmark ribbon draping down center spine
    ribbon_pts = [(508, 40), (517, 40), (524, 965), (512, 948), (501, 965)]
    draw.polygon(ribbon_pts, fill=(222, 122, 108))

    img = img.filter(ImageFilter.GaussianBlur(radius=0.55))
    img.save(OUT_DIR / "notebook_spread.png", format="PNG", optimize=True)
    print(f"Saved notebook_spread.png ({SIZE}x{SIZE})")


def generate_pc_game_screen() -> None:
    """
    Cute pastel cozy adventure game screen (1024x512) for PC_Monitor_Screen:
    sky gradient, fluffy clouds, rolling pastel mint hills, cottage, cute mochi sprite, and kawaii HUD!
    """
    w, h = 1024, 512
    py, px = np.mgrid[0:h, 0:w].astype(np.float32)
    u = px / float(w)
    v = py / float(h)  # 0 at top, 1 at bottom

    # Dreamy pastel sky gradient (#AEE0FF top -> #FFE2EE horizon)
    c_top = np.array([0.68, 0.88, 1.00], dtype=np.float32)
    c_hor = np.array([1.00, 0.88, 0.93], dtype=np.float32)
    t_sky = np.clip(v / 0.65, 0.0, 1.0)
    rgb = c_top[None, None, :] * (1.0 - t_sky[:, :, None]) + c_hor[None, None, :] * t_sky[:, :, None]

    # Rolling background pastel hill & foreground meadow hill
    hill_back_y = 0.56 + 0.06 * np.sin(u * 5.2 + 0.4)
    hill_front_y = 0.66 + 0.05 * np.cos(u * 4.0 - 0.8)

    c_hill_back = np.array([0.62, 0.88, 0.72], dtype=np.float32)
    c_hill_front = np.array([0.48, 0.81, 0.61], dtype=np.float32)
    mask_back = (v >= hill_back_y).astype(np.float32)
    mask_front = (v >= hill_front_y).astype(np.float32)
    rgb = rgb * (1.0 - mask_back[:, :, None]) + c_hill_back[None, None, :] * mask_back[:, :, None]
    rgb = rgb * (1.0 - mask_front[:, :, None]) + c_hill_front[None, None, :] * mask_front[:, :, None]

    img = Image.fromarray(np.clip(rgb * 255.0, 0, 255).astype(np.uint8), mode="RGB")
    draw = ImageDraw.Draw(img)

    # Fluffy pastel cream clouds
    for cx, cy, sc in [(210, 115, 1.0), (770, 95, 1.15), (510, 145, 0.75)]:
        for ox, oy, rr in [(-38, 8, 28), (0, -8, 36), (38, 8, 28), (15, 12, 26)]:
            r_px = int(rr * sc)
            x0, y0 = int(cx + ox * sc - r_px), int(cy + oy * sc - r_px)
            x1, y1 = int(cx + ox * sc + r_px), int(cy + oy * sc + r_px)
            draw.ellipse([(x0, y0), (x1, y1)], fill=(255, 250, 246))

    # Winding warm sandy meadow path
    path_pts = [(430, 512), (470, 430), (525, 375), (505, 338), (545, 338), (580, 375), (560, 430), (610, 512)]
    draw.polygon(path_pts, fill=(250, 224, 184))

    # Cute miniature cottage on the right hill
    draw.rounded_rectangle([(715, 245), (805, 315)], radius=8, fill=(255, 244, 230), outline=(214, 184, 158), width=3)
    draw.polygon([(698, 252), (760, 202), (822, 252)], fill=(242, 146, 154), outline=(206, 112, 122))
    draw.rounded_rectangle([(748, 272), (774, 315)], radius=6, fill=(214, 162, 122))
    draw.ellipse([(726, 265), (742, 281)], fill=(255, 232, 148))

    # Pastel sakura trees on left hill
    for tx, ty in [(180, 295), (265, 315)]:
        draw.rectangle([(tx - 7, ty), (tx + 7, ty + 42)], fill=(182, 132, 102))
        draw.ellipse([(tx - 38, ty - 48), (tx + 38, ty + 14)], fill=(255, 192, 210))
        draw.ellipse([(tx - 26, ty - 58), (tx + 28, ty - 8)], fill=(255, 214, 226))

    # Cute chubby round Mochi player character in center foreground!
    mcx, mcy = 485, 355
    draw.ellipse([(mcx - 46, mcy + 26), (mcx + 46, mcy + 46)], fill=(102, 178, 126))  # soft shadow
    # Bear hood ears
    draw.ellipse([(mcx - 42, mcy - 52), (mcx - 14, mcy - 24)], fill=(255, 236, 218), outline=(212, 176, 152), width=3)
    draw.ellipse([(mcx + 14, mcy - 52), (mcx + 42, mcy - 24)], fill=(255, 236, 218), outline=(212, 176, 152), width=3)
    # Chubby head/body
    draw.ellipse([(mcx - 46, mcy - 42), (mcx + 46, mcy + 36)], fill=(255, 246, 236), outline=(212, 176, 152), width=3)
    # Cute eyes & rosy cheeks
    draw.ellipse([(mcx - 20, mcy - 10), (mcx - 11, mcy + 1)], fill=(74, 48, 38))
    draw.ellipse([(mcx + 11, mcy - 10), (mcx + 20, mcy + 1)], fill=(74, 48, 38))
    draw.ellipse([(mcx - 32, mcy + 1), (mcx - 18, mcy + 10)], fill=(255, 168, 178))
    draw.ellipse([(mcx + 18, mcy + 1), (mcx + 32, mcy + 10)], fill=(255, 168, 178))

    # Kawaii Game HUD: top-left 3 hearts, top-right star counter, bottom item hotbar
    for hi in range(3):
        hx = 58 + hi * 46
        hy = 44
        draw.ellipse([(hx - 14, hy - 12), (hx + 2, hy + 4)], fill=(255, 118, 146))
        draw.ellipse([(hx - 2, hy - 12), (hx + 14, hy + 4)], fill=(255, 118, 146))
        draw.polygon([(hx - 14, hy - 2), (hx + 14, hy - 2), (hx, hy + 15)], fill=(255, 118, 146))

    draw.rounded_rectangle([(855, 26), (988, 66)], radius=18, fill=(255, 248, 232), outline=(242, 204, 138), width=3)
    draw.ellipse([(868, 34), (892, 58)], fill=(255, 210, 88))
    draw.rounded_rectangle([(904, 41), (970, 51)], radius=4, fill=(168, 132, 98))

    # Bottom hotbar slots
    draw.rounded_rectangle([(342, 444), (682, 494)], radius=14, fill=(255, 248, 242), outline=(232, 198, 188), width=3)
    for si in range(5):
        sx = 358 + si * 64
        draw.rounded_rectangle([(sx, 452), (sx + 50, 486)], radius=8, fill=(252, 232, 226) if si == 0 else (246, 238, 232))

    img = img.filter(ImageFilter.GaussianBlur(radius=0.4))
    img.save(OUT_DIR / "pc_game_screen.png", format="PNG", optimize=True)
    print("Saved pc_game_screen.png (1024x512)")


def generate_wall_art_pastel() -> None:
    """
    2-panel pastel illustration atlas (1024x512) for Decor_WallArt_Back & Decor_Corkboard Polaroids:
      Left half (0..512): Pastel Golden Sun & Bunny Meadow
      Right half (512..1024): Dreamy Lavender Night & Crescent Moon
    """
    w, h = 1024, 512
    img = Image.new("RGB", (w, h), (252, 244, 232))
    draw = ImageDraw.Draw(img)

    # Left panel: Warm apricot sky, pastel sun, sage hills, tiny white bunny silhouette
    draw.rectangle([(0, 0), (511, 512)], fill=(253, 236, 216))
    draw.ellipse([(176, 96), (336, 256)], fill=(255, 206, 142))
    draw.chord([(20, 260), (500, 620)], start=180, end=360, fill=(176, 208, 168))
    draw.chord([(-60, 320), (460, 660)], start=180, end=360, fill=(148, 188, 144))
    # Cute white bunny on hill
    draw.ellipse([(232, 316), (282, 358)], fill=(255, 250, 245))
    draw.ellipse([(242, 286), (274, 320)], fill=(255, 250, 245))
    draw.ellipse([(244, 254), (256, 294)], fill=(255, 250, 245))
    draw.ellipse([(260, 256), (272, 294)], fill=(255, 250, 245))

    # Right panel: Soft lavender-periwinkle twilight, golden crescent moon, pastel pink clouds & stars
    draw.rectangle([(512, 0), (1024, 512)], fill=(216, 208, 236))
    draw.ellipse([(690, 110), (850, 270)], fill=(255, 234, 162))
    draw.ellipse([(730, 96), (875, 245)], fill=(216, 208, 236))  # crescent cutout
    for cx, cy in [(635, 340), (880, 320), (760, 385)]:
        draw.ellipse([(cx - 75, cy - 26), (cx + 75, cy + 26)], fill=(248, 214, 224))
        draw.ellipse([(cx - 42, cy - 44), (cx + 42, cy + 12)], fill=(252, 226, 234))
    for sx, sy in [(610, 120), (915, 135), (650, 225), (895, 240), (775, 78)]:
        draw.ellipse([(sx - 5, sy - 5), (sx + 5, sy + 5)], fill=(255, 244, 196))

    img = img.filter(ImageFilter.GaussianBlur(radius=0.6))
    img.save(OUT_DIR / "wall_art_pastel.png", format="PNG", optimize=True)
    print("Saved wall_art_pastel.png (1024x512)")


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    generate_oak_floor()
    generate_cream_wall()
    generate_bed_quilt()
    generate_boucle_rug()
    generate_wood_furniture()
    generate_notebook_spread()
    generate_pc_game_screen()
    generate_wall_art_pastel()
    print("All cozy bedroom v2 textures generated successfully!")


if __name__ == "__main__":
    main()
