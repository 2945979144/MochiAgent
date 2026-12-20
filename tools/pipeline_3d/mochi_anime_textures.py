"""Procedural 1024x1024 SDF Anime Texture Painter for Paimon/Nendoroid-Quality Mochi (Blender Python + NumPy).

Generates crisp, anti-aliased, zero-artifact 1024x1024 PNG textures for:
  1. `Mat_MochiFace`: `#FFF0E2` porcelain skin + soft baby-cheek blush + Paimon jewel amber eyes at
     exact `(290, 470)` & `(734, 470)` + delicate arched brows + cute anime smile at `(512, 738)`.
  2. `Mat_MochiHair`: Warm honey-chestnut `#8D563A` + dark tip/root AO `#643924` + stylized golden
     anime angel-ring highlight `#C98B63` / `#F3CAA2`.
  3. `Mat_MochiBody`: Clean 4x4 UV palette atlas with soft cloth shading, knit ribbing, lavender
     moon-and-star embroidery, rosy knee/finger skin, and charm/boot accents.
"""
from pathlib import Path
import bpy
import numpy as np


def hex_to_rgb(h: str) -> np.ndarray:
    h = h.lstrip("#")
    return np.array([int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)], dtype=np.float32) / 255.0


def np_smoothstep(e0: float, e1: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - e0) / max(e1 - e0, 1e-6), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def alpha_over(dst: np.ndarray, src_rgb: np.ndarray, alpha: np.ndarray) -> np.ndarray:
    a = np.clip(alpha, 0.0, 1.0)[..., None]
    if src_rgb.ndim == 1:
        src_rgb = src_rgb[None, None, :]
    return dst * (1.0 - a) + src_rgb * a


def save_numpy_rgba_via_bpy(name: str, rgb: np.ndarray, out_path: Path):
    """Save HxWx3 float [0..1] top-to-bottom image (row 0 = top = v_gltf 0 = v_blender 1) as PNG via bpy."""
    h, w, _ = rgb.shape
    # Blender Image.pixels row 0 is BOTTOM (v_blender = 0), so flip vertically!
    flipped = np.flipud(np.clip(rgb, 0.0, 1.0))
    rgba = np.concatenate([flipped, np.ones((h, w, 1), dtype=np.float32)], axis=2)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    if name in bpy.data.images:
        bpy.data.images.remove(bpy.data.images[name])
    img = bpy.data.images.new(name=name, width=w, height=h, alpha=False)
    img.pixels[:] = rgba.ravel().tolist()
    img.filepath_raw = str(out_path)
    img.file_format = "PNG"
    img.save()
    bpy.data.images.remove(img)
    return bpy.data.images.load(str(out_path))


def paint_paimon_face_texture(variant: str, out_dir: Path) -> bpy.types.Image:
    """Paint crisp 1024x1024 v2.1 True Paimon/Nendoroid Kawaii Face Texture (shared 1:1 with Three.js):
      - Canvas (px, py) in [0..1024]: py=0 is forehead top (v_blender=1), py=1024 is chin bottom (v_blender=0)
      - Porcelain skin base: #FFF0E2 (corner (0.03, 0.95) kept pure #FFF0E2 for neck/back-head)
      - Viewer-Left Eye Center : (306, 536), half-size rx=142, ry=152
      - Viewer-Right Eye Center: (718, 536), half-size rx=142, ry=152
      - Eyebrows               : y ~ 358..386
      - Nose Dot + Pearl Hi    : (512, 668)
      - Rosy Baby-Cheek Blush  : (205, 688) & (819, 688)
      - Sweet Compact Mouth    : (512, 768)
    """
    S = 1024
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)

    skin_base = hex_to_rgb("#FFF0E2")
    canvas = np.broadcast_to(skin_base, (S, S, 3)).copy()

    # Subtle warm peach lower-cheek / chin porcelain subsurface glow (keeping top corners pure #FFF0E2)
    cheek_warm = hex_to_rgb("#FFE2CE")
    chin_grad = np_smoothstep(560.0, 980.0, yy) * (1.0 - np_smoothstep(320.0, 495.0, np.abs(xx - 512.0))) * 0.24
    canvas = alpha_over(canvas, cheek_warm, chin_grad)

    # 1. Rosy Baby-Cheek Blush at exact (205, 688) & (819, 688) + cute diagonal anime `//` blush ticks!
    blush_pink = hex_to_rgb("#FF8F8A")
    blush_slash = hex_to_rgb("#EB676B")
    for bx in (205.0, 819.0):
        by = 688.0
        d_blush = np.sqrt(((xx - bx) / 96.0) ** 2 + ((yy - by) / 54.0) ** 2)
        a_blush = (1.0 - np_smoothstep(0.0, 1.0, d_blush)) ** 1.45 * 0.44
        canvas = alpha_over(canvas, blush_pink, a_blush)

        for dx_s in (-17.0, 13.0):
            sx_c = bx + dx_s
            sy_c = by + 3.0
            rx_t = (xx - sx_c) * 0.906 - (yy - sy_c) * 0.422
            ry_t = (xx - sx_c) * 0.422 + (yy - sy_c) * 0.906
            d_tick = np.sqrt((rx_t / 3.8) ** 2 + (np.maximum(0.0, np.abs(ry_t) - 11.0) / 3.8) ** 2)
            a_tick = (1.0 - np_smoothstep(0.65, 1.15, d_tick)) * 0.48
            canvas = alpha_over(canvas, blush_slash, a_tick)

    # 2. 1.48x Bigger, Lower-Set Sparkling Paimon Jewel Eyes at (306, 536) & (718, 536), rx=142, ry=152!
    sclera_col = hex_to_rgb("#FFFDFB")
    sclera_shad = hex_to_rgb("#E6D0DA")
    lash_dark = hex_to_rgb("#311711")
    lash_warm = hex_to_rgb("#5F3123")
    iris_ring = hex_to_rgb("#3A1B11")
    iris_top = hex_to_rgb("#582C19")
    iris_mid = hex_to_rgb("#C47232")
    iris_glow = hex_to_rgb("#FFC456")
    iris_spark = hex_to_rgb("#FFF4B8")
    pupil_col = hex_to_rgb("#26100B")
    white_col = np.array([1.0, 1.0, 1.0], dtype=np.float32)

    for side_sign, ex in ((-1.0, 306.0), (1.0, 718.0)):
        ey = 536.0
        # +lx points outward toward temple, -lx points inward toward nose bridge, +ly points downward
        lx = (xx - ex) * side_sign
        ly = yy - ey

        # Large soulful Paimon sclera oval (ew=135, eh=145; full lash span reaches rx=142, ry=152!)
        ew, eh = 135.0, 145.0
        arch_y = ly + 12.0 * ((lx / ew) ** 2)
        d_eye = np.sqrt((lx / ew) ** 2 + (arch_y / eh) ** 2)
        m_sclera = 1.0 - np_smoothstep(0.975, 1.008, d_eye)

        # Paint sclera + soft anime upper-lid cast shadow
        canvas = alpha_over(canvas, sclera_col, m_sclera)
        m_lid_shad = m_sclera * (1.0 - np_smoothstep(-96.0, -16.0, arch_y)) * 0.52
        canvas = alpha_over(canvas, sclera_shad, m_lid_shad)

        # Huge Luminous Jewel Iris (irx=107, iry=129, gently focused inward for soulful anime gaze)
        ix = lx + 5.0
        iy = ly + 4.0
        irx, iry = 107.0, 129.0
        d_iris = np.sqrt((ix / irx) ** 2 + (iy / iry) ** 2)
        m_iris = m_sclera * (1.0 - np_smoothstep(0.965, 1.00, d_iris))

        # Multi-stop vertical jewel iris gradient (deep espresso top -> honey amber -> radiant golden bottom)
        vt = np.clip((iy + iry) / (2.0 * iry), 0.0, 1.0)
        iris_rgb = (
            iris_top[None, None, :] * (1.0 - np_smoothstep(0.15, 0.58, vt))[..., None]
            + iris_mid[None, None, :] * (np_smoothstep(0.15, 0.58, vt) * (1.0 - np_smoothstep(0.54, 0.86, vt)))[..., None]
            + iris_glow[None, None, :] * np_smoothstep(0.54, 0.86, vt)[..., None]
        )

        # Subtle Genshin crystalline radial jewel facets in lower iris
        ang_i = np.arctan2(iy, ix)
        facets = 0.5 + 0.5 * np.cos(ang_i * 12.0)
        m_facet = np_smoothstep(0.38, 0.78, d_iris) * (1.0 - np_smoothstep(0.78, 0.94, d_iris)) * np_smoothstep(0.42, 0.76, vt) * facets * 0.28
        iris_rgb = iris_rgb * (1.0 - m_facet[..., None]) + iris_spark[None, None, :] * m_facet[..., None]

        # Luminous U-crescent gem rim in lower iris
        d_cresc = np.abs(d_iris - 0.67)
        m_cresc = (1.0 - np_smoothstep(0.035, 0.17, d_cresc)) * np_smoothstep(0.44, 0.78, vt) * 0.86
        iris_rgb = iris_rgb * (1.0 - m_cresc[..., None]) + iris_spark[None, None, :] * m_cresc[..., None]

        # Rich dark limbal outer ring + soft upper-iris shadow dome
        m_limbal = np_smoothstep(0.80, 0.96, d_iris) * 0.86 + (1.0 - np_smoothstep(0.0, 0.40, vt)) * 0.42
        m_limbal = np.clip(m_limbal, 0.0, 0.95)
        iris_rgb = iris_rgb * (1.0 - m_limbal[..., None]) + iris_ring[None, None, :] * m_limbal[..., None]
        canvas = alpha_over(canvas, iris_rgb, m_iris)

        # Soft espresso central pupil + warm golden core heart glow below pupil center
        d_pupil = np.sqrt((ix / 42.0) ** 2 + ((iy + 1.0) / 53.0) ** 2)
        m_pupil = m_iris * (1.0 - np_smoothstep(0.82, 1.02, d_pupil)) * 0.94
        canvas = alpha_over(canvas, pupil_col, m_pupil)
        d_core = np.sqrt((ix / 19.0) ** 2 + ((iy - 10.0) / 20.0) ** 2)
        canvas = alpha_over(canvas, iris_glow, m_iris * (1.0 - np_smoothstep(0.35, 1.0, d_core)) * 0.56)

        # Crisp thick arched Upper Eyelash + cute outer lash wing (reaching rx=142, ry=152; ZERO horizontal leak!)
        raw_norm_x = lx / 141.0
        norm_x_clamped = np.clip(raw_norm_x, -1.04, 1.10)
        y_arc = -136.0 * np.sqrt(np.maximum(0.0, 1.0 - np.clip(lx / 140.0, -0.996, 0.996) ** 2)) - 9.0 * (norm_x_clamped ** 2) + 4.0
        half_th = 8.0 + 12.5 * np_smoothstep(-0.62, 0.55, norm_x_clamped) * (1.0 - 0.52 * np_smoothstep(0.82, 1.08, norm_x_clamped))
        d_lash = np.abs(ly - y_arc) - half_th
        x_mask_lash = np_smoothstep(-1.02, -0.93, raw_norm_x) * (1.0 - np_smoothstep(0.96, 1.06, raw_norm_x))
        m_lash = (1.0 - np_smoothstep(-1.3, 1.3, d_lash)) * x_mask_lash

        # Cute outer lash wing flick
        wing_dx = lx - 127.0
        wing_dy = ly - (-22.0 + 0.36 * wing_dx)
        d_wing = np.sqrt((np.maximum(0.0, np.abs(wing_dx - 8.5) - 11.5)) ** 2 + (wing_dy * 1.30) ** 2) - 7.0
        m_wing = (1.0 - np_smoothstep(-1.2, 1.2, d_wing)) * np_smoothstep(108.0, 120.0, lx) * (1.0 - np_smoothstep(140.0, 152.0, lx))
        canvas = alpha_over(canvas, lash_dark, np.maximum(m_lash, m_wing))

        # Delicate warm lower eyelash accent arc
        y_bot = 136.0 * np.sqrt(np.maximum(0.0, 1.0 - np.clip(lx / 114.0, -0.99, 0.99) ** 2)) - 3.0
        m_bot = (1.0 - np_smoothstep(0.8, 3.0, np.abs(ly - y_bot))) * (1.0 - np_smoothstep(0.42, 0.76, np.abs(lx / 114.0))) * 0.48
        canvas = alpha_over(canvas, lash_warm, m_bot)

        # Soft double-eyelid crease line above upper lash
        y_crease = y_arc - 25.0 + 5.0 * (norm_x_clamped ** 2)
        m_crease = (1.0 - np_smoothstep(0.9, 2.6, np.abs(ly - y_crease))) * (1.0 - np_smoothstep(0.52, 0.84, np.abs(raw_norm_x))) * 0.44
        canvas = alpha_over(canvas, lash_warm, m_crease)

        # Big glossy white upper-left anime catchlight (coherent light direction across both eyes!)
        hx1 = (xx - (ex - 42.0)) * 0.86 - (yy - (ey - 50.0)) * 0.50
        hy1 = (xx - (ex - 42.0)) * 0.50 + (yy - (ey - 50.0)) * 0.86
        d_h1 = np.sqrt((hx1 / 29.0) ** 2 + (hy1 / 21.0) ** 2)
        canvas = alpha_over(canvas, white_col, (1.0 - np_smoothstep(0.86, 1.02, d_h1)))

        # Crisp secondary lower-right sparkle dot
        d_h2 = np.sqrt(((xx - (ex + 43.0)) / 12.5) ** 2 + ((yy - (ey + 48.0)) / 12.5) ** 2)
        canvas = alpha_over(canvas, white_col, (1.0 - np_smoothstep(0.78, 1.04, d_h2)) * 0.96)

        # Tiny 4-point Paimon starlight twinkle inside upper-right iris!
        st_dx = np.abs(xx - (ex + 46.0))
        st_dy = np.abs(yy - (ey - 34.0))
        d_star = (st_dx ** 0.58 + st_dy ** 0.58) ** (1.0 / 0.58) - 11.5
        canvas = alpha_over(canvas, white_col, (1.0 - np_smoothstep(-1.2, 1.4, d_star)) * 0.88)

        # Sweet arched Eyebrows in exact y ~ 358..386 band (ey=536 -> ly in [-178 .. -150])!
        bx_rel = lx + 4.0
        by_curve = -175.0 + 24.0 * ((bx_rel / 96.0) ** 2) + 4.0 * (bx_rel / 96.0)
        b_th = 4.6 * (1.0 - 0.62 * (np.clip(bx_rel / 96.0, -1.0, 1.0) ** 2))
        m_brow = (1.0 - np_smoothstep(-0.9, 1.2, np.abs(ly - by_curve) - b_th)) * (1.0 - np_smoothstep(0.82, 1.02, np.abs(bx_rel / 96.0))) * 0.84
        canvas = alpha_over(canvas, lash_warm, m_brow)

    # 3. Tiny Anime Nose Dot + Pearl Highlight at exact (512, 668)!
    nose_col = hex_to_rgb("#CC876E")
    d_nose = np.sqrt(((xx - 512.0) / 5.0) ** 2 + ((yy - 670.0) / 3.8) ** 2)
    canvas = alpha_over(canvas, nose_col, (1.0 - np_smoothstep(0.6, 1.2, d_nose)) * 0.72)
    d_pearl = np.sqrt(((xx - 510.0) / 3.6) ** 2 + ((yy - 663.0) / 2.8) ** 2)
    canvas = alpha_over(canvas, white_col, (1.0 - np_smoothstep(0.5, 1.2, d_pearl)) * 0.65)

    # 4. Sweet Compact Anime Mouth at exact (512, 768)
    lip_glow = hex_to_rgb("#FFA59B")
    d_lip = np.sqrt(((xx - 512.0) / 32.0) ** 2 + ((yy - 771.0) / 14.0) ** 2)
    canvas = alpha_over(canvas, lip_glow, (1.0 - np_smoothstep(0.0, 1.0, d_lip)) * 0.22)

    mouth_col = hex_to_rgb("#6E362A")
    mx = xx - 512.0
    my_curve = 772.0 - 11.5 * (np.clip(mx / 34.0, -1.15, 1.15) ** 2)
    m_th = 3.5 * (1.0 - 0.35 * (np.clip(mx / 34.0, -1.0, 1.0) ** 2))
    m_smile = (1.0 - np_smoothstep(-0.9, 1.1, np.abs(yy - my_curve) - m_th)) * (1.0 - np_smoothstep(0.86, 1.04, np.abs(mx / 34.0))) * 0.93
    canvas = alpha_over(canvas, mouth_col, m_smile)

    out_png = out_dir / f"mochi_{variant}_face_paimon.png"
    return save_numpy_rgba_via_bpy(f"mochi_{variant}_face_tex", canvas, out_png)


def paint_anime_hair_texture(out_dir: Path) -> bpy.types.Image:
    """Paint 1024x1024 warm honey-chestnut anime hair texture (#8D563A + #C98B63 angel-ring + #643924 tips).
    v_blender=1 (row 0) is hair root, v_blender=0 (row 1023) is hair tip!
    """
    S = 1024
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)
    u = xx / float(S)
    v_tip = yy / float(S)  # 0 at root -> 1 at tip

    base_c = hex_to_rgb("#8D563A")
    dark_c = hex_to_rgb("#643924")
    warm_mid = hex_to_rgb("#A66A49")
    hi_soft = hex_to_rgb("#C98B63")
    hi_bright = hex_to_rgb("#F0C399")

    # Subtle multi-frequency strand variation along U
    strands = (
        0.50 * np.sin(u * 2.0 * np.pi * 14.0)
        + 0.32 * np.sin(u * 2.0 * np.pi * 29.0 + 1.1)
        + 0.18 * np.sin(u * 2.0 * np.pi * 53.0 + 2.4)
    )

    canvas = np.broadcast_to(base_c, (S, S, 3)).copy()
    # Warm midtone body
    m_mid = (1.0 - np_smoothstep(0.55, 0.92, v_tip)) * np_smoothstep(0.08, 0.30, v_tip) * (0.45 + 0.20 * strands)
    canvas = alpha_over(canvas, warm_mid, np.clip(m_mid, 0.0, 0.75))

    # Root AO & Tip dark espresso shading (#643924)
    m_dark = (1.0 - np_smoothstep(0.0, 0.20, v_tip)) * 0.65 + np_smoothstep(0.68, 0.98, v_tip + 0.03 * strands) * 0.82
    canvas = alpha_over(canvas, dark_c, np.clip(m_dark, 0.0, 0.88))

    # Stylized Genshin anime zig-zag golden angel-halo highlight band around v_tip ~ 0.44
    zig = 0.44 + 0.018 * np.sin(u * 2.0 * np.pi * 10.0) + 0.008 * strands
    d_hi = np.abs(v_tip - zig)
    m_hi_soft = (1.0 - np_smoothstep(0.030, 0.110, d_hi)) * 0.68
    canvas = alpha_over(canvas, hi_soft, m_hi_soft)

    m_hi_core = (1.0 - np_smoothstep(0.008, 0.030, d_hi)) * np.clip(0.55 + 0.45 * strands, 0.0, 1.0) * 0.48
    canvas = alpha_over(canvas, hi_bright, m_hi_core)

    out_png = out_dir / "mochi_anime_hair_chestnut.png"
    return save_numpy_rgba_via_bpy("mochi_anime_hair_tex", canvas, out_png)


def paint_body_outfit_atlas(variant: str, out_dir: Path) -> bpy.types.Image:
    """Paint a crisp 1024x1024 4x4 Tile UV Atlas (each tile 256x256, safe interior [32..224]) for `Mochi_Body`:
      Row 0 (top, v_blender in [0.75, 1.00]):
        (0,0) Hoodie Main Cloth   | (1,0) Hoodie Ribbing / Lavender Moon-Star Front | (2,0) Inner Ear Pink | (3,0) Inner Hood Shadow
      Row 1 (v_blender in [0.50, 0.75]):
        (0,1) Porcelain Limb Skin | (1,1) Skirt / Pajama Shorts Cream               | (2,1) Charm Primary  | (3,1) Charm Secondary
      Row 2 (v_blender in [0.25, 0.50]):
        (0,2) Boot / Slipper Main | (1,2) Boot Cuff / Welt Cream                    | (2,2) Boot Sole Dark | (3,2) Rosy Knee/Tip Skin
      Row 3 (v_blender in [0.00, 0.25]):
        (0,3) Pocket / Placket    | (1,3) Gold Star Button                          | (2,3) Soft Blush     | (3,3) Extra Trim
    """
    THEMES = {
        "classic": {
            "cloth": "#FBF1E1",
            "cloth_lo": "#EFE0C9",
            "ear_in": "#F7B9B7",
            "hood_in": "#DFCDB6",
            "skirt": "#F6EAD7",
            "charm1": "#EE9E56",  # Warm amber bow
            "charm2": "#D8823B",
            "boot": "#8C5A3E",
            "boot_cuff": "#F5E7D3",
            "sole": "#5E3925",
        },
        "berry": {
            "cloth": "#F8C5CF",
            "cloth_lo": "#EAABB8",
            "ear_in": "#FDE2E6",
            "hood_in": "#DF9EAC",
            "skirt": "#F6EAD7",
            "charm1": "#EA4E63",  # Strawberry red
            "charm2": "#FFF5E4",  # Cream ribbon bow
            "boot": "#DE99A2",
            "boot_cuff": "#FFF3E6",
            "sole": "#9E636B",
        },
        "lavender": {
            "cloth": "#D8CBF2",
            "cloth_lo": "#C2B1E4",
            "ear_in": "#F2C2D4",
            "hood_in": "#B3A1D8",
            "skirt": "#F6EAD7",
            "charm1": "#F9D978",  # Pastel gold moon & stars
            "charm2": "#FFF5E4",
            "boot": "#F5EAD8",    # Fluffy cream slippers
            "boot_cuff": "#FFF8EE",
            "sole": "#C4A78B",
        },
    }
    th = THEMES[variant]
    S = 1024
    T = 256
    canvas = np.zeros((S, S, 3), dtype=np.float32)

    def fill_tile(col_i: int, row_i: int, c_top: str, c_bot: str = None):
        y0, y1 = row_i * T, (row_i + 1) * T
        x0, x1 = col_i * T, (col_i + 1) * T
        ct = hex_to_rgb(c_top)
        cb = hex_to_rgb(c_bot if c_bot else c_top)
        t = np.linspace(0.0, 1.0, T, dtype=np.float32)[:, None, None]
        canvas[y0:y1, x0:x1] = ct[None, None, :] * (1.0 - t) + cb[None, None, :] * t

    # Row 0
    fill_tile(0, 0, th["cloth"], th["cloth_lo"])
    fill_tile(1, 0, th["cloth"], th["cloth_lo"])
    fill_tile(2, 0, th["ear_in"], th["cloth"])
    fill_tile(3, 0, th["hood_in"], th["hood_in"])

    # Add subtle knit ribbing lines to Tile (0, 3) & lavender moon-star motif to Tile (1, 0)
    yy_t, xx_t = np.mgrid[0:T, 0:T].astype(np.float32)
    if variant == "lavender":
        gold = hex_to_rgb("#FAE08C")
        tile10 = canvas[0:T, T : 2 * T].copy()
        # Cute crescent moon + twinkling stars on front cardigan tile (1, 0)
        for mx, my, mr, ox in ((82.0, 145.0, 24.0, 9.0), (174.0, 96.0, 22.0, -9.0)):
            d_outer = np.sqrt((xx_t - mx) ** 2 + (yy_t - my) ** 2) - mr
            d_inner = np.sqrt((xx_t - (mx + ox)) ** 2 + (yy_t - (my - 5.0)) ** 2) - (mr * 0.82)
            m_moon = (1.0 - np_smoothstep(-1.2, 1.2, d_outer)) * np_smoothstep(-1.2, 1.2, d_inner)
            tile10 = alpha_over(tile10, gold, m_moon * 0.92)
        for sx, sy, sr in ((108.0, 118.0, 8.0), (154.0, 152.0, 9.0), (188.0, 174.0, 7.0), (72.0, 96.0, 7.0)):
            dx_s = np.abs(xx_t - sx)
            dy_s = np.abs(yy_t - sy)
            d_star = (dx_s ** 0.65 + dy_s ** 0.65) ** (1.0 / 0.65) - sr
            tile10 = alpha_over(tile10, gold, (1.0 - np_smoothstep(-0.9, 1.1, d_star)) * 0.90)
        canvas[0:T, T : 2 * T] = tile10
    else:
        # Subtle cozy vertical knit rib texture on Tile (1, 0) for cuffs/hem
        rib = 0.96 + 0.04 * np.sin((xx_t / T) * 2.0 * np.pi * 24.0)
        canvas[0:T, T : 2 * T] = np.clip(canvas[0:T, T : 2 * T] * rib[..., None], 0.0, 1.0)

    # Row 1
    fill_tile(0, 1, "#FFF0E2", "#FFE6D4")
    fill_tile(1, 1, th["skirt"], "#EADAC3")
    fill_tile(2, 1, th["charm1"], th["charm1"])
    fill_tile(3, 1, th["charm2"], th["charm2"])

    if variant == "berry":
        # Tiny golden strawberry seeds on Tile (2, 1) + green calyx leaf tile on (1, 3)!
        seed_col = hex_to_rgb("#FFE29A")
        t21 = canvas[T : 2 * T, 2 * T : 3 * T].copy()
        for r_s in range(40, 220, 36):
            for c_s in range(40, 220, 36):
                off = 18 if ((r_s // 36) % 2 == 1) else 0
                d_sd = np.sqrt(((xx_t - (c_s + off)) / 3.0) ** 2 + ((yy_t - r_s) / 4.5) ** 2)
                t21 = alpha_over(t21, seed_col, (1.0 - np_smoothstep(0.7, 1.2, d_sd)) * 0.75)
        canvas[T : 2 * T, 2 * T : 3 * T] = t21

    # Row 2
    fill_tile(0, 2, th["boot"], th["boot"])
    fill_tile(1, 2, th["boot_cuff"], th["boot_cuff"])
    fill_tile(2, 2, th["sole"], th["sole"])
    fill_tile(3, 2, "#FFE3D3", "#FFD2C2")  # Rosy knee/fingertip warm skin

    # Row 3
    fill_tile(0, 3, th["cloth_lo"], th["cloth"])
    rib3 = 0.955 + 0.045 * np.sin((xx_t / T) * 2.0 * np.pi * 22.0)
    canvas[3 * T : 4 * T, 0:T] = np.clip(canvas[3 * T : 4 * T, 0:T] * rib3[..., None], 0.0, 1.0)
    fill_tile(1, 3, "#74BF5E" if variant == "berry" else "#F9D978", "#5CA648" if variant == "berry" else "#E8C058")
    fill_tile(2, 3, "#FFD8CC", "#FFEAE0")
    fill_tile(3, 3, th["cloth"], th["cloth_lo"])  # Smooth un-ribbed pocket cloth tile!

    out_png = out_dir / f"mochi_{variant}_body_atlas.png"
    return save_numpy_rgba_via_bpy(f"mochi_{variant}_body_tex", canvas, out_png)


def tile_uv_box(col_i: int, row_i: int) -> tuple[float, float, float, float]:
    """Return safe interior Blender UV rect (u0, v0, u1, v1) for 4x4 atlas tile (col_i, row_i from top)."""
    pad = 0.035  # 36px safety padding inside 256px tile -> zero mipmap bleeding!
    u0 = (col_i + pad) * 0.25
    u1 = (col_i + 1.0 - pad) * 0.25
    # row_i=0 is top of image => v_blender in [0.75, 1.00]
    v_top = 1.0 - row_i * 0.25
    v_bot = 1.0 - (row_i + 1.0) * 0.25
    v0 = v_bot + pad * 0.25
    v1 = v_top - pad * 0.25
    return (u0, v0, u1, v1)
