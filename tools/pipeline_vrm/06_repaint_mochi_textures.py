import math
import os
import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter

IN_DIR = r"d:\MochiAgent\tools\pipeline_3d\raw\vrm_sources\vivi_textures"
OUT_DIR = r"d:\MochiAgent\tools\pipeline_3d\raw\vrm_sources\mochi_textures"
os.makedirs(OUT_DIR, exist_ok=True)


def hex_rgb(h: str):
    h = h.lstrip("#")
    return np.array([int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)], dtype=np.float32)


def hex_rgba_tuple(h: str, a: int = 255):
    h = h.lstrip("#")
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), a)


def repaint_amber_honey_iris():
    """Repaint 09_F00_000_EyeIris_00.png -> 2048x1024 sparkling warm amber-honey gold anime irises!"""
    src = Image.open(os.path.join(IN_DIR, "09_F00_000_EyeIris_00.png")).convert("RGBA")
    src = src.resize((2048, 1024), Image.Resampling.LANCZOS)
    arr = np.array(src, dtype=np.float32)
    rgb = arr[:, :, :3]
    alpha = arr[:, :, 3]

    # Luminance of original hand-painted iris preserves upper shadow dome, pupil depth, outer limbal ring, & lower crescent glow!
    lum = (0.2126 * rgb[:, :, 0] + 0.7152 * rgb[:, :, 1] + 0.0722 * rgb[:, :, 2]) / 255.0

    # Map luminance through a 4-stop studio anime amber-honey palette:
    # 0.00 -> #2C1409 (deep espresso limbal ring & pupil)
    # 0.28 -> #6E3919 (rich roasted chestnut upper shadow)
    # 0.56 -> #D98A3C (warm honey-amber midtone)
    # 0.82 -> #FFE29A (luminous golden-butterscotch lower crescent)
    # 1.00 -> #FFF8DC (sparkling cream highlight)
    stops_x = np.array([0.0, 0.26, 0.54, 0.80, 1.0], dtype=np.float32)
    stops_c = np.vstack([
        hex_rgb("#2A1208"),
        hex_rgb("#6E3818"),
        hex_rgb("#D98A3C"),
        hex_rgb("#FFE29A"),
        hex_rgb("#FFF9E2"),
    ])

    out_rgb = np.zeros_like(rgb)
    for ch in range(3):
        out_rgb[:, :, ch] = np.interp(lum, stops_x, stops_c[:, ch])

    # Add subtle delicate radial anime iris striations & golden lower crescent bloom inside each eye circle
    # Scan left eye (x < 1024) and right eye (x >= 1024) centers from alpha mask
    yy, xx = np.mgrid[0:1024, 0:2048].astype(np.float32)
    for x0, x1 in [(100, 924), (1124, 1948)]:
        sub_m = (alpha[:, x0:x1] > 128) & (yy[:, x0:x1] < 860)
        if not np.any(sub_m):
            continue
        ys, xs = np.where(sub_m)
        cx = x0 + 0.5 * (xs.min() + xs.max())
        cy = 0.5 * (ys.min() + ys.max())
        rx = 0.5 * (xs.max() - xs.min())
        ry = 0.5 * (ys.max() - ys.min())

        dx = (xx - cx) / max(rx, 1.0)
        dy = (yy - cy) / max(ry, 1.0)
        r = np.sqrt(dx * dx + dy * dy)
        ang = np.arctan2(dy, dx)

        in_ring = (r > 0.34) & (r < 0.88) & (yy < 860)
        # Fine radial golden fibers
        rays = 0.5 + 0.5 * np.sin(ang * 34.0 + 0.4 * np.sin(ang * 7.0))
        fiber_boost = np.where(in_ring, (rays - 0.5) * 18.0 * np.clip(1.0 - np.abs(r - 0.62) / 0.28, 0.0, 1.0), 0.0)
        # Extra warm golden lower crescent glow (dy > 0.15)
        crescent = np.clip((dy - 0.10) / 0.65, 0.0, 1.0) * np.clip(1.0 - np.abs(r - 0.60) / 0.34, 0.0, 1.0)
        out_rgb[:, :, 0] += fiber_boost + crescent * 26.0
        out_rgb[:, :, 1] += fiber_boost * 0.82 + crescent * 22.0
        out_rgb[:, :, 2] += fiber_boost * 0.45 + crescent * 8.0

    out = np.dstack([np.clip(out_rgb, 0, 255), alpha]).astype(np.uint8)
    pil_out = Image.fromarray(out, mode="RGBA")

    # Add crisp secondary anime sparkle dots on top of iris for extra life
    draw = ImageDraw.Draw(pil_out)
    for x0, x1 in [(100, 924), (1124, 1948)]:
        sub_m = (alpha[:, x0:x1] > 128) & (yy[:, x0:x1] < 860)
        ys, xs = np.where(sub_m)
        cx = x0 + 0.5 * (xs.min() + xs.max())
        cy = 0.5 * (ys.min() + ys.max())
        rx = 0.5 * (xs.max() - xs.min())
        ry = 0.5 * (ys.max() - ys.min())
        # Tiny bright golden-white pinpoint dot on lower-right rim
        sx, sy = cx + 0.36 * rx, cy + 0.34 * ry
        draw.ellipse([sx - 12, sy - 12, sx + 12, sy + 12], fill=(255, 250, 230, 235))

    out_path = os.path.join(OUT_DIR, "iris_amber_honey.png")
    pil_out.save(out_path)
    print("Saved iris:", out_path)


def repaint_face_skin():
    """Upsample 11_F00_000_Face_00.png -> 2048x2048 creamy porcelain-peach skin with warm coral anime cheek blush & subtle /// blush strokes!"""
    src = Image.open(os.path.join(IN_DIR, "11_F00_000_Face_00.png")).convert("RGBA")
    src = src.resize((2048, 2048), Image.Resampling.LANCZOS)
    arr = np.array(src, dtype=np.float32)

    # Gently brighten & warm porcelain-peach tone while keeping artist eye-socket & lip details
    rgb = arr[:, :, :3]
    rgb[:, :, 0] = np.clip(rgb[:, :, 0] * 1.015 + 3.0, 0, 255)
    rgb[:, :, 1] = np.clip(rgb[:, :, 1] * 1.008 + 2.0, 0, 255)
    rgb[:, :, 2] = np.clip(rgb[:, :, 2] * 1.002 + 1.0, 0, 255)

    # Add soft airbrushed coral-pink anime cheek blush ovals around left cheek (645, 1300) and right cheek (1403, 1300)
    yy, xx = np.mgrid[0:2048, 0:2048].astype(np.float32)
    blush_color = hex_rgb("#F7948E")
    for cx in (650.0, 1398.0):
        cy = 1306.0
        d2 = ((xx - cx) / 175.0) ** 2 + ((yy - cy) / 105.0) ** 2
        w = 0.24 * np.exp(-1.6 * d2)
        for ch in range(3):
            rgb[:, :, ch] = rgb[:, :, ch] * (1.0 - w) + blush_color[ch] * w

    pil_face = Image.fromarray(np.dstack([np.clip(rgb, 0, 255), arr[:, :, 3]]).astype(np.uint8), mode="RGBA")

    # Subtle hand-drawn diagonal anime blush strokes (///) on cheeks just like mochi_idle.png!
    overlay = Image.new("RGBA", (2048, 2048), (0, 0, 0, 0))
    d = ImageDraw.Draw(overlay)
    for cx in (648, 1400):
        cy = 1288
        for k in (-1, 0, 1):
            ox = cx + k * 24
            d.line([(ox - 7, cy + 16), (ox + 7, cy - 16)], fill=(238, 118, 116, 88), width=4)
    overlay = overlay.filter(ImageFilter.GaussianBlur(radius=1.2))
    pil_face = Image.alpha_composite(pil_face, overlay)

    out_path = os.path.join(OUT_DIR, "face_porcelain_peach.png")
    pil_face.save(out_path)
    print("Saved face:", out_path)


def repaint_warm_hair_textures():
    """Purify hair strand textures (19, 22, 25, 26) removing cool purple gradient at bottom -> warm golden-honey tips & crisp strand sheen!"""
    for fname in ["19_F00_000_HairBack_00.png", "22_F00_000_Hair_00_01.png", "25_F00_000_Hair_00_02.png", "26_F00_000_Hair_00_03.png"]:
        src = Image.open(os.path.join(IN_DIR, fname)).convert("RGBA")
        arr = np.array(src, dtype=np.float32)
        rgb = arr[:, :, :3]
        # Extract clean strand luminance so MToon lit/shade brown tint isn't muddied by purple!
        lum = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]
        # Boost midtone & angel-ring specular contrast slightly, warm golden-cream tint
        norm_l = np.clip(lum / 255.0, 0.0, 1.0)
        # Soft S-curve keeping dark shadows around 0.62 so MToon _Color (#9E6B4B) stays bright warm chestnut!
        l_lifted = 0.60 + 0.40 * (norm_l ** 0.82)
        h, w = lum.shape
        yy = np.linspace(0.0, 1.0, h, dtype=np.float32)[:, None]
        # Subtle warm angel-ring sheen band around y = 0.36
        angel = 0.10 * np.exp(-((yy - 0.36) / 0.085) ** 2) * (0.5 + 0.5 * norm_l)
        val = np.clip(l_lifted + angel, 0.0, 1.0)

        out_rgb = np.zeros_like(rgb)
        out_rgb[:, :, 0] = val * 255.0
        out_rgb[:, :, 1] = val * 246.0
        out_rgb[:, :, 2] = val * 232.0
        out = np.dstack([np.clip(out_rgb, 0, 255), arr[:, :, 3]]).astype(np.uint8)
        Image.fromarray(out, mode="RGBA").save(os.path.join(OUT_DIR, f"warm_{fname}"))
    print("Saved purified warm hair strand textures")


def repaint_body_and_shoes_variants():
    """Create variant-specific Body_00 (2048x2048) & Shoes_01 (1024x1024) so calf boots shorten into cute short ankle boots (classic/berry) or cozy cream plush slippers with bare calves (lavender)!"""
    body_src = Image.open(os.path.join(IN_DIR, "15_F00_002_Body_00.png")).convert("RGBA")
    body_arr = np.array(body_src, dtype=np.float32)

    shoe_src = Image.open(os.path.join(IN_DIR, "18_F00_002_Shoes_01.png")).convert("RGBA").resize((1024, 1024), Image.Resampling.LANCZOS)
    shoe_arr = np.array(shoe_src, dtype=np.float32)

    # Extract clean calf skin row profile from y=1560..1595 on left (x: 0..492) and right (x: 1556..2048) leg islands!
    skin_row_left = body_arr[1560:1590, 0:492, :3].mean(axis=0)  # (492, 3)
    skin_row_right = body_arr[1560:1590, 1556:2048, :3].mean(axis=0)  # (492, 3)

    # Also compute clean shading fold map of shoe texture (removing bright orange crisscrossing laces!)
    # Notice on shoe_arr, orange laces have high R - B (> 65), whereas brown boot leather has R - B ~ 35..48!
    s_rgb = shoe_arr[:, :, :3].copy()
    lace_mask = ((s_rgb[:, :, 0] - s_rgb[:, :, 2]) > 56.0) & (shoe_arr[:, :, 3] > 20)
    # Replace lace pixels with smooth neighborhood leather tone before blurring fold shading
    s_clean = s_rgb.copy()
    s_clean[lace_mask] = np.array([122.0, 92.0, 77.0], dtype=np.float32)
    s_blur = np.array(Image.fromarray(s_clean.astype(np.uint8)).filter(ImageFilter.GaussianBlur(radius=8)), dtype=np.float32)
    s_clean[lace_mask] = s_blur[lace_mask]
    shoe_lum = (0.299 * s_clean[:, :, 0] + 0.587 * s_clean[:, :, 1] + 0.114 * s_clean[:, :, 2]) / 125.0
    shoe_shade = np.clip(0.72 + 0.30 * (shoe_lum - 0.85), 0.52, 1.08)

    configs = {
        "classic": {
            "sock_y": 1885,
            "boot_y": 1918,
            "sock_col": hex_rgb("#FBF2E3"),
            "boot_col": hex_rgb("#8E5E43"),
            "boot_dark": hex_rgb("#653F2B"),
        },
        "berry": {
            "sock_y": 1880,
            "boot_y": 1916,
            "sock_col": hex_rgb("#FAF0E4"),
            "boot_col": hex_rgb("#D99696"),
            "boot_dark": hex_rgb("#AE6E72"),
        },
        "lavender": {
            "sock_y": 1968,
            "boot_y": 1992,
            "sock_col": hex_rgb("#FFF9F0"),
            "boot_col": hex_rgb("#F5EAD8"),
            "boot_dark": hex_rgb("#D6C5AE"),
        },
    }

    for variant, cfg in configs.items():
        b_out = body_arr.copy()
        sy = cfg["sock_y"]
        by = cfg["boot_y"]

        # 1) Bare warm-peach lower legs from y=1600 down to sy!
        for y in range(1600, sy):
            # Subtle warm ankle blush taper
            t = (y - 1600) / max(1, sy - 1600)
            ankle_warm = np.array([1.0, 1.0 - 0.015 * t, 1.0 - 0.020 * t], dtype=np.float32)
            b_out[y, 0:492, :3] = np.clip(skin_row_left * ankle_warm, 0, 255)
            b_out[y, 1556:2048, :3] = np.clip(skin_row_right * ankle_warm, 0, 255)

        # Add delicate rosy knee blush around y=1440..1530 on front of knees (x~246 and x~1802)
        yy, xx = np.mgrid[1380:1580, 0:492].astype(np.float32)
        kw = 0.14 * np.exp(-(((xx - 246.0) / 95.0) ** 2 + ((yy - 1475.0) / 65.0) ** 2))
        knee_pink = hex_rgb("#F5A69B")
        for ch in range(3):
            b_out[1380:1580, 0:492, ch] = b_out[1380:1580, 0:492, ch] * (1.0 - kw) + knee_pink[ch] * kw
            b_out[1380:1580, 1556:2048, ch] = b_out[1380:1580, 1556:2048, ch] * (1.0 - kw) + knee_pink[ch] * kw

        # 2) Cozy ribbed cream sock cuff / fluffy slipper cuff (sy .. by)
        xs = np.arange(492, dtype=np.float32)[None, :]
        rib = 0.94 + 0.06 * np.sin(xs * (2.0 * math.pi / 16.0))
        for ch in range(3):
            b_out[sy:by, 0:492, ch] = np.clip(cfg["sock_col"][ch] * rib, 0, 255)
            b_out[sy:by, 1556:2048, ch] = np.clip(cfg["sock_col"][ch] * rib, 0, 255)

        # 3) Short ankle boot / slipper shaft (by .. 2048) with smooth cylindrical shading (no tall laces!)
        cyl = 0.86 + 0.14 * np.sin(np.pi * xs / 492.0)
        for ch in range(3):
            b_out[by:2048, 0:492, ch] = np.clip(cfg["boot_col"][ch] * cyl, 0, 255)
            b_out[by:2048, 1556:2048, ch] = np.clip(cfg["boot_col"][ch] * cyl, 0, 255)
        # Soft top seam shadow right below cuff
        b_out[by : by + 6, 0:492, :3] = cfg["boot_dark"]
        b_out[by : by + 6, 1556:2048, :3] = cfg["boot_dark"]

        # Also tint the inner shorts/undergarment area (x: 495..1553, y: 950..1300) soft warm cream instead of stark cool blue-white!
        ug_mask = (b_out[930:1320, 492:1556, 2] > b_out[930:1320, 492:1556, 0] - 5.0)
        ug_sub = b_out[930:1320, 492:1556, :3]
        ug_lum = (0.299 * ug_sub[:, :, 0] + 0.587 * ug_sub[:, :, 1] + 0.114 * ug_sub[:, :, 2]) / 255.0
        cream_ug = hex_rgb("#FAF0E4")
        for ch in range(3):
            ug_sub[:, :, ch] = np.where(ug_mask, np.clip(cream_ug[ch] * (0.82 + 0.20 * ug_lum), 0, 255), ug_sub[:, :, ch])
        b_out[930:1320, 492:1556, :3] = ug_sub

        Image.fromarray(np.clip(b_out, 0, 255).astype(np.uint8), mode="RGBA").save(
            os.path.join(OUT_DIR, f"body_{variant}.png")
        )

        # 4) Repaint Shoes_01 (1024x1024) preserving artist leather AO & sole shading!
        sh_out = np.zeros_like(shoe_arr)
        # Upper sole oval (y < 210) slightly darker grounded sole color
        sole_mask = np.arange(1024)[:, None] < 205
        for ch in range(3):
            upper_c = cfg["boot_col"][ch] * shoe_shade
            sole_c = cfg["boot_dark"][ch] * np.clip(shoe_shade * 0.95, 0.5, 1.05)
            sh_out[:, :, ch] = np.where(sole_mask, sole_c, upper_c)
        sh_out[:, :, 3] = shoe_arr[:, :, 3]
        Image.fromarray(np.clip(sh_out, 0, 255).astype(np.uint8), mode="RGBA").save(
            os.path.join(OUT_DIR, f"shoes_{variant}.png")
        )

    print("Saved variant body & shoes textures")


def draw_star_polygon(draw: ImageDraw.ImageDraw, cx: float, cy: float, r_out: float, r_in: float, fill, outline=None, width=2, rot_deg=-90.0):
    pts = []
    for i in range(10):
        ang = math.radians(rot_deg + i * 36.0)
        r = r_out if i % 2 == 0 else r_in
        pts.append((cx + r * math.cos(ang), cy + r * math.sin(ang)))
    draw.polygon(pts, fill=fill, outline=outline)
    if outline and width > 1:
        draw.line(pts + [pts[0]], fill=outline, width=width, joint="curve")


def draw_crescent_moon(img: Image.Image, cx: int, cy: int, radius: int, color_rgba, outline_rgba, tilt_deg: float = -25.0):
    sz = radius * 4
    layer = Image.new("RGBA", (sz, sz), (0, 0, 0, 0))
    c = sz // 2

    m1 = Image.new("L", (sz, sz), 0)
    ImageDraw.Draw(m1).ellipse([c - radius, c - radius, c + radius, c + radius], fill=255)
    m2 = Image.new("L", (sz, sz), 0)
    off_x = int(radius * 0.46 * math.cos(math.radians(tilt_deg)))
    off_y = int(radius * 0.46 * math.sin(math.radians(tilt_deg)))
    r2 = int(radius * 0.84)
    ImageDraw.Draw(m2).ellipse([c + off_x - r2, c + off_y - r2, c + off_x + r2, c + off_y + r2], fill=255)

    cres_mask = ImageChops.subtract(m1, m2)
    # Soft outline dilation
    dil = cres_mask.filter(ImageFilter.MaxFilter(5))
    out_layer = Image.new("RGBA", (sz, sz), outline_rgba)
    layer.paste(out_layer, (0, 0), dil)
    fill_layer = Image.new("RGBA", (sz, sz), color_rgba)
    layer.paste(fill_layer, (0, 0), cres_mask)

    img.alpha_composite(layer, (cx - c, cy - c))


def repaint_three_signature_outfits():
    """Repaint 17_F00_002_Onepiece_01.png (2048x2048 RGBA) into Mochi's 3 signature studio anime outfits!"""
    src = Image.open(os.path.join(IN_DIR, "17_F00_002_Onepiece_01.png")).convert("RGBA")
    arr = np.array(src, dtype=np.float32)
    rgb = arr[:, :, :3]
    alpha = arr[:, :, 3]

    yy, xx = np.mgrid[0:2048, 0:2048]
    is_sleeve = (yy < 865) & ((xx < 535) | (xx > 1513))

    # Extract clean sleeve & bodice cloth fold shading without green-strap or apron-albedo ghosting!
    raw_lum = (0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]) / 255.0
    clean_lum = raw_lum.copy()
    # Neutralize green straps (G > R + 4), peach collar/cuffs (R - G > 22), brown buttons, and red stitches to base cream (~0.93)
    is_green_part = rgb[:, :, 1] > (rgb[:, :, 0] + 3.0)
    is_peach_part = (rgb[:, :, 0] - rgb[:, :, 1]) > 22.0
    is_dark_decal = (raw_lum < 0.72) & (yy < 1070)
    clean_lum[is_green_part | is_peach_part | is_dark_decal] = 0.93

    lum_img = Image.fromarray(np.clip(clean_lum * 255.0, 0, 255).astype(np.uint8), mode="L")
    fold_upper = np.array(lum_img.filter(ImageFilter.GaussianBlur(radius=9)), dtype=np.float32) / 255.0
    fold_sleeve = np.array(lum_img.filter(ImageFilter.GaussianBlur(radius=3)), dtype=np.float32) / 255.0
    upper_factor = np.clip(0.84 + 0.20 * ((np.where(is_sleeve, 0.4 * fold_upper + 0.6 * fold_sleeve, fold_upper) - 0.72) / 0.22), 0.84, 1.03)

    # Pure, seamless 360-deg organic anime cloth drape shading for skirt/lower cardigan (y >= 1068) — zero apron ghosting!
    u_ang = (xx.astype(np.float32) / 2048.0) * 2.0 * math.pi
    v_sk = np.clip((yy.astype(np.float32) - 1068.0) / 800.0, 0.0, 1.0)
    waist_ao = 1.0 - 0.065 * np.exp(-v_sk / 0.09)
    drape_folds = 0.965 + 0.035 * (0.6 * np.cos(6.0 * u_ang) + 0.4 * np.sin(10.0 * u_ang + 0.7)) * (0.35 + 0.65 * v_sk)
    skirt_factor = np.clip(waist_ao * drape_folds, 0.86, 1.03)

    fold_factor = np.where(yy >= 1068, skirt_factor, upper_factor)

    # Subtle cozy knit weave micro-pattern for sweaters!
    knit_x = 0.5 + 0.5 * np.sin(xx.astype(np.float32) * (2.0 * math.pi / 18.0))
    knit_y = 0.5 + 0.5 * np.sin(yy.astype(np.float32) * (2.0 * math.pi / 10.0) + np.pi * (xx // 9 % 2))
    cable_knit = 0.974 + 0.030 * (0.65 * knit_x + 0.35 * knit_y)

    # Exact curved Peter-Pan collar mask following Vivi's peach collar contour (excluding top button at x~1024, y>682 & closing floral pinholes!)
    is_cuff = is_sleeve & ((yy >= 742) | is_peach_part)
    raw_collar = (
        (yy >= 545)
        & (yy <= 728)
        & (xx >= 535)
        & (xx <= 1513)
        & ~((np.abs(xx - 1024) < 38) & (yy > 680))
        & ((rgb[:, :, 0] - rgb[:, :, 1]) > 21.0)
        & (alpha > 40)
    )
    col_img = Image.fromarray((raw_collar.astype(np.uint8) * 255), mode="L")
    col_closed = col_img.filter(ImageFilter.MaxFilter(9)).filter(ImageFilter.MinFilter(9))
    is_collar = (np.array(col_closed) > 128) & (alpha > 40) & ~((np.abs(xx - 1024) < 38) & (yy > 680))
    is_lace_hem = yy >= 1856
    rib_cuff = 0.94 + 0.06 * np.sin(xx.astype(np.float32) * (2.0 * math.pi / 14.0))

    # =========================================================================
    # 1) CLASSIC: 奶油熊耳卫衣 (Warm Cream-Oatmeal Cable-Knit Hoodie/Sweater)
    # =========================================================================
    c_cream = hex_rgb("#FBF2E3")
    c_biscuit = hex_rgb("#F2E1C9")
    c_caramel = hex_rgb("#DFA05B")
    c_lace = hex_rgb("#FFF9F0")

    classic_rgb = np.zeros_like(rgb)
    for ch in range(3):
        base = c_cream[ch] * fold_factor * cable_knit
        # Ribbed sleeve cuffs & cozy ribbed hoodie bottom band (y: 1765..1856)
        cuff_val = c_biscuit[ch] * fold_factor * rib_cuff
        hem_rib = (yy >= 1765) & (yy < 1856)
        val = np.where(is_cuff | hem_rib, cuff_val, base)
        # Warm caramel collar trim & twin subtle caramel accent stripes above ribbed hem
        stripe = ((yy >= 1752) & (yy < 1762)) | (is_sleeve & (yy >= 726) & (yy < 735))
        val = np.where(is_collar | stripe, c_caramel[ch] * fold_factor, val)
        val = np.where(is_lace_hem, c_lace[ch] * fold_factor, val)
        classic_rgb[:, :, ch] = val

    classic_pil = Image.fromarray(np.dstack([np.clip(classic_rgb, 0, 255), alpha]).astype(np.uint8), mode="RGBA")
    # Draw subtle hand-painted hoodie kangaroo pocket seam on front lower torso/skirt!
    d_cl = ImageDraw.Draw(classic_pil)
    d_cl.arc([820, 1210, 1228, 1560], start=195, end=345, fill=hex_rgba_tuple("#D8BE9E", 165), width=7)
    d_cl.line([(836, 1345), (866, 1510)], fill=hex_rgba_tuple("#D8BE9E", 165), width=6)
    d_cl.line([(1212, 1345), (1182, 1510)], fill=hex_rgba_tuple("#D8BE9E", 165), width=6)
    d_cl.line([(866, 1510), (1182, 1510)], fill=hex_rgba_tuple("#D8BE9E", 150), width=6)
    # Re-apply original alpha strictly so transparent UV gutter stays 100% clean
    cl_np = np.array(classic_pil)
    cl_np[:, :, 3] = alpha.astype(np.uint8)
    Image.fromarray(cl_np, mode="RGBA").save(os.path.join(OUT_DIR, "outfit_classic.png"))

    # =========================================================================
    # 2) BERRY: 草莓兔耳针织 (Pastel Strawberry-Pink Knit Top + Ivory Pleated Skirt)
    # =========================================================================
    b_pink = hex_rgb("#F9C2CF")
    b_pink_rib = hex_rgb("#F4AEBF")
    b_rose_trim = hex_rgb("#E2738E")
    b_skirt_ivory = hex_rgb("#FAF0E4")

    # Crisp 28-pleat anime box-pleat shading across 360-deg skirt (x: 0..2048)!
    pleat_phase = (xx.astype(np.float32) / 2048.0) * 28.0 * 2.0 * math.pi
    # Asymmetric crisp anime pleat: flat lit pleat face + sharp soft crease shadow
    pleat_wave = 0.945 + 0.055 * np.tanh(1.8 * np.sin(pleat_phase)) - 0.055 * np.exp(-((np.sin(0.5 * pleat_phase)) ** 2) / 0.035)
    # Pleats fade in smoothly below waist seam (y: 1060..1140)
    pleat_blend = np.clip((yy.astype(np.float32) - 1060.0) / 80.0, 0.0, 1.0)
    skirt_pleat_factor = (1.0 - pleat_blend) + pleat_blend * pleat_wave

    berry_rgb = np.zeros_like(rgb)
    is_skirt = yy >= 1068
    is_waist_rib = (yy >= 985) & (yy < 1068)
    for ch in range(3):
        top_val = b_pink[ch] * fold_factor * cable_knit
        top_val = np.where(is_cuff | is_waist_rib, b_pink_rib[ch] * fold_factor * rib_cuff, top_val)
        top_val = np.where(is_collar, b_skirt_ivory[ch] * fold_factor, top_val)

        sk_val = b_skirt_ivory[ch] * fold_factor * skirt_pleat_factor
        # Delicate strawberry-pink & berry-rose twin ribbon trim near bottom of pleated skirt!
        trim_pink = (yy >= 1790) & (yy < 1824)
        trim_rose = ((yy >= 1776) & (yy < 1785)) | ((yy >= 1828) & (yy < 1836))
        sk_val = np.where(trim_pink, b_pink[ch] * fold_factor * skirt_pleat_factor, sk_val)
        sk_val = np.where(trim_rose, b_rose_trim[ch] * fold_factor, sk_val)
        sk_val = np.where(is_lace_hem, c_lace[ch] * fold_factor, sk_val)

        berry_rgb[:, :, ch] = np.where(is_skirt, sk_val, top_val)

    berry_pil = Image.fromarray(np.dstack([np.clip(berry_rgb, 0, 255), alpha]).astype(np.uint8), mode="RGBA")
    br_np = np.array(berry_pil)
    br_np[:, :, 3] = alpha.astype(np.uint8)
    Image.fromarray(br_np, mode="RGBA").save(os.path.join(OUT_DIR, "outfit_berry.png"))

    # =========================================================================
    # 3) LAVENDER: 星夜薰衣草睡衣 (Pastel Lavender Starry Cardigan + Cream Lounge Bottom)
    # =========================================================================
    l_lav = hex_rgb("#D8CBF5")
    l_lav_rib = hex_rgb("#C8B7EE")
    l_lav_trim = hex_rgb("#B39EE3")
    l_cream = hex_rgb("#FAF0E4")
    l_gold = hex_rgb("#F4D47C")

    # Cardigan extends cozily down to y = 1520 (mid-thigh pajama cardigan over soft cream shorts/skirt hem y: 1520..1905!)
    is_lav_bottom = yy >= 1520
    is_cardigan_hem = (yy >= 1445) & (yy < 1520)

    lav_rgb = np.zeros_like(rgb)
    for ch in range(3):
        card_val = l_lav[ch] * fold_factor * (0.985 + 0.015 * knit_x)
        card_val = np.where(is_cuff | is_cardigan_hem, l_lav_rib[ch] * fold_factor * rib_cuff, card_val)
        card_val = np.where(is_collar, l_lav_rib[ch] * fold_factor, card_val)

        bot_val = l_cream[ch] * fold_factor
        gold_piping = (yy >= 1795) & (yy < 1812)
        lav_piping = (yy >= 1816) & (yy < 1830)
        bot_val = np.where(gold_piping, l_gold[ch] * fold_factor, bot_val)
        bot_val = np.where(lav_piping, l_lav_trim[ch] * fold_factor, bot_val)
        bot_val = np.where(is_lace_hem, c_lace[ch] * fold_factor, bot_val)

        lav_rgb[:, :, ch] = np.where(is_lav_bottom, bot_val, card_val)

    lav_pil = Image.fromarray(np.dstack([np.clip(lav_rgb, 0, 255), alpha]).astype(np.uint8), mode="RGBA")
    d_lv = ImageDraw.Draw(lav_pil)

    # Central cardigan button placket (x = 1024, y = 665..1518)
    d_lv.rectangle([1002, 665, 1046, 1518], fill=hex_rgba_tuple("#CEBEF2", 215))
    d_lv.line([(1002, 665), (1002, 1518)], fill=hex_rgba_tuple("#9F8AD3", 220), width=4)
    d_lv.line([(1046, 665), (1046, 1518)], fill=hex_rgba_tuple("#9F8AD3", 220), width=4)
    d_lv.line([(1024, 665), (1024, 1518)], fill=hex_rgba_tuple("#8A74C0", 160), width=3)

    # 4 Cute Golden 5-Point Star Buttons along the front placket!
    for by in (765, 935, 1125, 1315):
        draw_star_polygon(
            d_lv,
            1024,
            by,
            r_out=22,
            r_in=10,
            fill=hex_rgba_tuple("#FFE386", 255),
            outline=hex_rgba_tuple("#B88435", 240),
            width=3,
        )

    # Two cozy rounded patch pockets on front cardigan (around x=835 and x=1213, y=1215..1405)
    for px in (835, 1213):
        d_lv.rounded_rectangle(
            [px - 88, 1225, px + 88, 1405],
            radius=28,
            fill=hex_rgba_tuple("#D0C0F2", 210),
            outline=hex_rgba_tuple("#9D88D0", 225),
            width=5,
        )
        d_lv.line([(px - 84, 1258), (px + 84, 1258)], fill=hex_rgba_tuple("#9D88D0", 180), width=3)

    # Golden Crescent-Moon + Twinkling Stars Embroidery on Left Chest (x~1155, y~850) & Right Pocket (x~840, y~1165)!
    draw_crescent_moon(
        lav_pil,
        cx=1150,
        cy=845,
        radius=44,
        color_rgba=hex_rgba_tuple("#FFE794", 250),
        outline_rgba=hex_rgba_tuple("#C49442", 210),
        tilt_deg=-30.0,
    )
    draw_crescent_moon(
        lav_pil,
        cx=842,
        cy=1168,
        radius=40,
        color_rgba=hex_rgba_tuple("#FFE794", 250),
        outline_rgba=hex_rgba_tuple("#C49442", 210),
        tilt_deg=145.0,
    )
    d_lv = ImageDraw.Draw(lav_pil)
    for sx, sy, sr in [
        (1102, 902, 15),
        (1196, 908, 11),
        (1188, 790, 10),
        (888, 1122, 14),
        (902, 1182, 10),
        (792, 1118, 9),
        (1228, 1318, 13),
    ]:
        draw_star_polygon(
            d_lv,
            sx,
            sy,
            r_out=sr,
            r_in=sr * 0.46,
            fill=hex_rgba_tuple("#FFEA9E", 245),
            outline=hex_rgba_tuple("#C49442", 200),
            width=2,
        )

    lv_np = np.array(lav_pil)
    lv_np[:, :, 3] = alpha.astype(np.uint8)
    Image.fromarray(lv_np, mode="RGBA").save(os.path.join(OUT_DIR, "outfit_lavender.png"))
    print("Saved 3 signature 2048x2048 outfit textures: classic, berry, lavender!")


def main():
    repaint_amber_honey_iris()
    repaint_face_skin()
    repaint_warm_hair_textures()
    repaint_body_and_shoes_variants()
    repaint_three_signature_outfits()


if __name__ == "__main__":
    main()
