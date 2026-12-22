"""
Step 1 of v4+ 3A-Purified Anime Cozy Bedroom Pipeline:
  1. Queries the official `ambientCG.com` v3 public CC0 API (`https://ambientCG.com/api/v3/assets`)
     to retrieve real physical PBR material sets (Color, NormalGL, Roughness, AmbientOcclusion)
     and caches raw `.zip` archives in gitignored `d:/MochiAgent/tools/pipeline_3d/raw/cc0_pbr/`.
  2. Runs the **Anime Stylized Purification Pass**:
       - Seamless periodic edge-preserving Bilateral Filtering (removes gritty scan noise & dirt pores
         while keeping 100% of authentic wood plank seams, grain fibers, waffle cotton weave, bouclé
         wool loops, linen threads, and cork granules).
       - Soft-knee dark knot / grime lifting (zero black knots or uncanny grunge).
       - Warm HoYoverse / Makoto Shinkai pastel palette harmonization + warm-tinted micro-AO.
       - Tactile NormalGL slope attenuation (tactile grazing relief without harsh specular aliasing).
       - Physically plausible anime interior Roughness calibration.
  3. Generates upgraded high-detail anime illustrated art sheets for `PC_Monitor_Screen`,
     `Desk_Notebook`, `Decor_WallArt_Back`, and `Decor_Corkboard` Polaroids.
"""

from __future__ import annotations

import io
import json
import math
import zipfile
from dataclasses import dataclass
from pathlib import Path
import httpx
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

RAW_CACHE_DIR = Path(r"d:\MochiAgent\tools\pipeline_3d\raw\cc0_pbr")
OUT_TEX_DIR = Path(r"d:\MochiAgent\tools\pipeline_3d\env_textures")
PBR_OUT_DIR = OUT_TEX_DIR / "v4_pbr"
TARGET_RES = 1024


@dataclass
class CC0MaterialSpec:
    key: str
    query: str
    preferred_id: str
    # Palette stops in linear-like sRGB [0..1]: (shadow_tint, mid_color, highlight_color)
    c_low: tuple[float, float, float]
    c_mid: tuple[float, float, float]
    c_high: tuple[float, float, float]
    normal_strength: float
    rough_min: float
    rough_max: float
    ao_influence: float = 0.20
    bilateral_sigma_r: float = 0.085
    contrast_keep: float = 0.78


MATERIAL_SPECS: list[CC0MaterialSpec] = [
    CC0MaterialSpec(
        key="oak_floor",
        query="Wood Floor",
        preferred_id="WoodFloor051",
        c_low=(0.790, 0.595, 0.405),   # Warm caramel-oak plank seam / deep grain
        c_mid=(0.905, 0.748, 0.558),   # Honey light oak body
        c_high=(0.968, 0.858, 0.705),  # Silky sunlit oak highlight fiber
        normal_strength=0.44,
        rough_min=0.52,
        rough_max=0.78,
        ao_influence=0.24,
        bilateral_sigma_r=0.09,
        contrast_keep=0.84,
    ),
    CC0MaterialSpec(
        key="birch_wood",
        query="Birch",
        preferred_id="Wood090A",
        c_low=(0.825, 0.678, 0.512),   # Warm honey-birch grain
        c_mid=(0.922, 0.806, 0.660),   # Pale Nordic birch furniture body
        c_high=(0.976, 0.905, 0.802),  # Satin pale maple/birch highlight
        normal_strength=0.30,
        rough_min=0.48,
        rough_max=0.74,
        ao_influence=0.18,
        bilateral_sigma_r=0.08,
        contrast_keep=0.76,
    ),
    CC0MaterialSpec(
        key="cotton_quilt",
        query="Fabric",
        preferred_id="Fabric008",
        c_low=(0.942, 0.804, 0.764),   # Delicate pastel sakura-peach waffle pocket (#F0CDC3)
        c_mid=(0.982, 0.866, 0.826),   # Luminous sakura-peach / cream waffle-cotton (#FADCD2)
        c_high=(0.998, 0.948, 0.925),  # Fluffy warm cream cotton crest (#FFF2EC)
        normal_strength=0.40,
        rough_min=0.84,
        rough_max=0.96,
        ao_influence=0.12,
        bilateral_sigma_r=0.08,
        contrast_keep=0.58,
    ),
    CC0MaterialSpec(
        key="linen_curtain",
        query="Fabric",
        preferred_id="Fabric036",
        c_low=(0.910, 0.858, 0.788),   # Soft warm linen thread valley
        c_mid=(0.974, 0.942, 0.892),   # Airy cream sheer drapery
        c_high=(0.998, 0.985, 0.962),  # Translucent sunlit linen highlight
        normal_strength=0.34,
        rough_min=0.78,
        rough_max=0.93,
        ao_influence=0.15,
        bilateral_sigma_r=0.075,
        contrast_keep=0.70,
    ),
    CC0MaterialSpec(
        key="boucle_rug",
        query="Carpet",
        preferred_id="Carpet016",
        c_low=(0.862, 0.792, 0.706),   # Toasted oatmeal wool tuft shadow
        c_mid=(0.954, 0.908, 0.842),   # Plush cream-ivory bouclé yarn
        c_high=(0.994, 0.972, 0.936),  # Soft fluffy wool tip
        normal_strength=0.56,
        rough_min=0.86,
        rough_max=0.98,
        ao_influence=0.25,
        bilateral_sigma_r=0.095,
        contrast_keep=0.82,
    ),
    CC0MaterialSpec(
        key="natural_cork",
        query="Cork",
        preferred_id="Cork004",
        c_low=(0.715, 0.512, 0.345),   # Warm cinnamon cork fleck
        c_mid=(0.838, 0.652, 0.472),   # Cozy biscuit corkboard
        c_high=(0.925, 0.778, 0.618),  # Light natural cork grain
        normal_strength=0.40,
        rough_min=0.78,
        rough_max=0.92,
        ao_influence=0.20,
        bilateral_sigma_r=0.09,
        contrast_keep=0.80,
    ),
    CC0MaterialSpec(
        key="matte_plaster",
        query="Plaster",
        preferred_id="PaintedPlaster017",
        c_low=(0.930, 0.874, 0.798),   # Subtle warm biscuit plaster undertone
        c_mid=(0.972, 0.932, 0.874),   # Cozy anime cream-apricot matte wall
        c_high=(0.995, 0.972, 0.935),  # Soft warm ivory plaster peak
        normal_strength=0.18,
        rough_min=0.85,
        rough_max=0.96,
        ao_influence=0.10,
        bilateral_sigma_r=0.065,
        contrast_keep=0.55,
    ),
]


def resolve_and_download_cc0_zip(client: httpx.Client, spec: CC0MaterialSpec) -> Path:
    """Query ambientCG v3 API for `spec.query`, pick `spec.preferred_id` (1K-JPG or 2K-JPG), and cache zip."""
    RAW_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cached_1k = RAW_CACHE_DIR / f"{spec.preferred_id}_1K-JPG.zip"
    if cached_1k.exists() and cached_1k.stat().st_size > 50_000:
        print(f"[Cache Hit] {cached_1k.name} ({cached_1k.stat().st_size / 1024:.0f} KB)")
        return cached_1k

    resp = client.get(
        "https://ambientCG.com/api/v3/assets",
        params={"type": "material", "q": spec.query, "limit": 50, "include": "downloads,tags"},
    )
    resp.raise_for_status()
    assets = resp.json().get("assets", [])
    if not assets:
        raise RuntimeError(f"ambientCG v3 returned 0 assets for query={spec.query!r}")

    chosen = None
    for a in assets:
        if a.get("id") == spec.preferred_id:
            chosen = a
            break
    if chosen is None:
        # Direct ID lookup via v3 API in case pagination ordered differently
        r_id = client.get(
            "https://ambientCG.com/api/v3/assets",
            params={"id": spec.preferred_id, "include": "downloads,tags"},
        )
        r_id.raise_for_status()
        id_assets = r_id.json().get("assets", [])
        chosen = id_assets[0] if id_assets else assets[0]

    aid = chosen["id"]
    downloads = chosen.get("downloads", [])
    dl_entry = None
    for pref_attr in ("1K-JPG", "2K-JPG", "1K-PNG", "2K-PNG"):
        for d in downloads:
            if d.get("attributes") == pref_attr:
                dl_entry = d
                break
        if dl_entry:
            break
    if not dl_entry:
        raise RuntimeError(f"No 1K/2K download found for ambientCG asset {aid}")

    attr = dl_entry["attributes"]
    out_zip = RAW_CACHE_DIR / f"{aid}_{attr}.zip"
    if out_zip.exists() and out_zip.stat().st_size > 50_000:
        print(f"[Cache Hit] {out_zip.name} ({out_zip.stat().st_size / 1024:.0f} KB)")
        return out_zip

    url = dl_entry["url"]
    print(f"[Downloading CC0] {aid} ({attr}) from {url} ...")
    dl_resp = client.get(url)
    dl_resp.raise_for_status()
    out_zip.write_bytes(dl_resp.content)
    print(f"  -> Saved {out_zip.name} ({len(dl_resp.content) / 1024:.0f} KB)")
    return out_zip


def extract_pbr_maps_from_zip(zip_path: Path, res: int = TARGET_RES) -> dict[str, np.ndarray]:
    """Extract Color, NormalGL, Roughness, and optional AmbientOcclusion as float32 [0..1] arrays."""
    maps: dict[str, np.ndarray] = {}
    with zipfile.ZipFile(zip_path, "r") as zf:
        names = zf.namelist()
        print(f"  Archive {zip_path.name} contents: {names}")

        def load_matching(suffixes: tuple[str, ...], mode: str) -> np.ndarray | None:
            for n in names:
                nl = n.lower()
                if not nl.endswith((".jpg", ".jpeg", ".png")):
                    continue
                if any(s in nl for s in suffixes):
                    raw_bytes = zf.read(n)
                    img = Image.open(io.BytesIO(raw_bytes)).convert(mode)
                    if img.size != (res, res):
                        img = img.resize((res, res), resample=Image.Resampling.LANCZOS)
                    return np.asarray(img, dtype=np.float32) / 255.0
            return None

        color = load_matching(("_color.", "_albedo.", "_basecolor."), "RGB")
        normal_gl = load_matching(("_normalgl.",), "RGB")
        if normal_gl is None:
            normal_dx = load_matching(("_normaldx.", "_normal."), "RGB")
            if normal_dx is not None:
                # Flip green channel if DirectX normal
                normal_gl = normal_dx.copy()
                normal_gl[:, :, 1] = 1.0 - normal_gl[:, :, 1]
        rough = load_matching(("_roughness.",), "L")
        ao = load_matching(("_ambientocclusion.", "_ao."), "L")

        if color is None:
            raise RuntimeError(f"Missing Color map in {zip_path}")
        if normal_gl is None:
            normal_gl = np.dstack([
                np.full((res, res), 0.5, dtype=np.float32),
                np.full((res, res), 0.5, dtype=np.float32),
                np.ones((res, res), dtype=np.float32),
            ])
        if rough is None:
            rough = np.full((res, res), 0.75, dtype=np.float32)
        if ao is None:
            ao = np.ones((res, res), dtype=np.float32)

        maps["color"] = color
        maps["normal_gl"] = normal_gl
        maps["roughness"] = rough
        maps["ao"] = ao
    return maps


# ---------------------------------------------------------------------------
# Anime Stylized Purification Algorithms (100% Seamless Periodic Wrapping!)
# ---------------------------------------------------------------------------

def periodic_bilateral_filter_rgb(
    img: np.ndarray,
    radius: int = 3,
    sigma_s: float = 2.0,
    sigma_r: float = 0.085,
) -> np.ndarray:
    """
    Edge-preserving bilateral filter using periodic `np.roll` shifts so 100% of seamless
    tiling continuity at image borders is preserved while eliminating realistic grit/noise!
    """
    acc = np.zeros_like(img, dtype=np.float32)
    w_sum = np.zeros(img.shape[:2], dtype=np.float32)
    inv_2ss = 1.0 / (2.0 * sigma_s * sigma_s)
    inv_2sr = 1.0 / (2.0 * sigma_r * sigma_r)

    for dy in range(-radius, radius + 1):
        shifted_y = np.roll(img, shift=dy, axis=0)
        for dx in range(-radius, radius + 1):
            shifted = np.roll(shifted_y, shift=dx, axis=1)
            w_spatial = math.exp(-(dx * dx + dy * dy) * inv_2ss)
            diff = img - shifted
            dist2 = np.sum(diff * diff, axis=2)
            w = w_spatial * np.exp(-dist2 * inv_2sr)
            acc += shifted * w[:, :, None]
            w_sum += w

    return acc / np.maximum(w_sum[:, :, None], 1e-6)


def periodic_gaussian_blur(arr: np.ndarray, radius_px: float) -> np.ndarray:
    """Seamless tile-safe Gaussian blur by 3x3 tiling margin crop."""
    if radius_px <= 0.05:
        return arr
    pad = max(4, int(math.ceil(radius_px * 3.5)))
    if arr.ndim == 2:
        padded = np.pad(arr, ((pad, pad), (pad, pad)), mode="wrap")
        pil = Image.fromarray(np.clip(padded * 255.0, 0, 255).astype(np.uint8), mode="L")
        pil = pil.filter(ImageFilter.GaussianBlur(radius=radius_px))
        out = np.asarray(pil, dtype=np.float32) / 255.0
        return out[pad:-pad, pad:-pad]
    else:
        padded = np.pad(arr, ((pad, pad), (pad, pad), (0, 0)), mode="wrap")
        pil = Image.fromarray(np.clip(padded * 255.0, 0, 255).astype(np.uint8), mode="RGB")
        pil = pil.filter(ImageFilter.GaussianBlur(radius=radius_px))
        out = np.asarray(pil, dtype=np.float32) / 255.0
        return out[pad:-pad, pad:-pad, :]


def purify_albedo(
    raw_rgb: np.ndarray,
    raw_ao: np.ndarray,
    c_low: tuple[float, float, float],
    c_mid: tuple[float, float, float],
    c_high: tuple[float, float, float],
    sigma_r: float = 0.085,
    ao_influence: float = 0.20,
    contrast_keep: float = 0.78,
) -> np.ndarray:
    """
    Transform raw photorealistic CC0 Albedo + AO into a warm Makoto Shinkai / HoYoverse
    anime interior texture:
      1. Two-stage edge-preserving bilateral purification removes micro-grime & noise
         while preserving crisp wood plank seams, grain flow, and textile weave threads.
      2. Soft-knee lower-tail lift removes harsh dark knots, stains, and mold spots.
      3. Harmonizes color ramp onto warm pastel low -> mid -> high stops + warm-tinted AO.
    """
    clean = periodic_bilateral_filter_rgb(raw_rgb, radius=2, sigma_s=1.6, sigma_r=sigma_r)
    clean = periodic_bilateral_filter_rgb(clean, radius=3, sigma_s=2.4, sigma_r=sigma_r * 0.85)

    # Extract perceptual luminance of the purified grain/weave
    lum = 0.299 * clean[:, :, 0] + 0.587 * clean[:, :, 1] + 0.114 * clean[:, :, 2]

    # Remove low-frequency lighting unevenness across the scan while keeping plank/weave structure
    macro = periodic_gaussian_blur(lum, radius_px=96.0)
    lum_even = lum - (macro - float(np.mean(macro))) * 0.65

    # Normalize luminance using robust 3rd..97th percentiles
    p03, p50, p97 = np.percentile(lum_even, [3.0, 50.0, 97.0])
    span = max(0.06, float(p97 - p03))
    t = (lum_even - float(p50)) / (0.5 * span)  # centered roughly around [-1, +1]

    # Soft-knee dark outlier compression: lifts harsh black knots/crevices gently so t >= -0.92
    neg_mask = t < -0.35
    t_lifted = t.copy()
    t_lifted[neg_mask] = -0.35 - 0.57 * np.tanh((-0.35 - t[neg_mask]) / 0.65)

    # Map to [0, 1] centered at 0.52 with controlled anime contrast
    u = np.clip(0.52 + 0.44 * contrast_keep * t_lifted, 0.0, 1.0)

    # Fold in gentle real micro-AO (softened slightly so it's never gritty black)
    ao_clean = periodic_gaussian_blur(raw_ao, radius_px=0.65)
    ao_norm = np.clip((ao_clean - float(np.percentile(ao_clean, 4.0))) / max(0.08, float(1.0 - np.percentile(ao_clean, 4.0))), 0.0, 1.0)
    u = np.clip(u * (1.0 - ao_influence * (1.0 - ao_norm)), 0.0, 1.0)

    # Piecewise smooth quadratic-blended 3-stop warm anime palette (c_low -> c_mid -> c_high)
    low = np.array(c_low, dtype=np.float32)[None, None, :]
    mid = np.array(c_mid, dtype=np.float32)[None, None, :]
    high = np.array(c_high, dtype=np.float32)[None, None, :]

    u_lo = np.clip(u / 0.52, 0.0, 1.0)[:, :, None]
    u_hi = np.clip((u - 0.52) / 0.48, 0.0, 1.0)[:, :, None]
    rgb_lo = low * (1.0 - u_lo) + mid * u_lo
    rgb_hi = mid * (1.0 - u_hi) + high * u_hi
    out = np.where(u[:, :, None] <= 0.52, rgb_lo, rgb_hi)

    # Preserve subtle natural hue variation from original clean scan (12% chroma blend)
    raw_chroma = clean - lum[:, :, None]
    out = np.clip(out + 0.14 * raw_chroma, 0.0, 1.0)
    return out


def purify_normal_gl(raw_normal: np.ndarray, strength: float) -> np.ndarray:
    """Attenuate high-frequency normal noise while keeping crisp tactile wood/fabric relief."""
    n = raw_normal * 2.0 - 1.0
    nx = periodic_gaussian_blur(n[:, :, 0], radius_px=0.55) * strength
    ny = periodic_gaussian_blur(n[:, :, 1], radius_px=0.55) * strength
    nz = np.maximum(0.15, n[:, :, 2])
    norm = np.sqrt(nx * nx + ny * ny + nz * nz)
    nx /= norm
    ny /= norm
    nz /= norm
    return np.clip(0.5 + 0.5 * np.dstack([nx, ny, nz]), 0.0, 1.0)


def purify_roughness(raw_rough: np.ndarray, r_min: float, r_max: float) -> np.ndarray:
    """Calibrate CC0 roughness map into physically plausible anime satin-wood / matte-fabric range."""
    r = periodic_gaussian_blur(raw_rough, radius_px=0.5)
    p05, p95 = np.percentile(r, [5.0, 95.0])
    t = np.clip((r - float(p05)) / max(0.05, float(p95 - p05)), 0.0, 1.0)
    return np.clip(r_min + t * (r_max - r_min), 0.0, 1.0)


def save_jpg_rgb(arr: np.ndarray, path: Path, quality: int = 93) -> None:
    u8 = np.clip(arr * 255.0 + 0.5, 0, 255).astype(np.uint8)
    Image.fromarray(u8, mode="RGB").save(path, format="JPEG", quality=quality, optimize=True, subsampling=0)
    print(f"  -> Saved {path.name} ({path.stat().st_size / 1024:.1f} KB)")


def save_jpg_gray(arr: np.ndarray, path: Path, quality: int = 92) -> None:
    u8 = np.clip(arr * 255.0 + 0.5, 0, 255).astype(np.uint8)
    Image.fromarray(u8, mode="L").save(path, format="JPEG", quality=quality, optimize=True)
    print(f"  -> Saved {path.name} ({path.stat().st_size / 1024:.1f} KB)")


# ---------------------------------------------------------------------------
# High-Detail Anime Illustrated Art Sheets (Monitor, Journal, Framed Art, Polaroids)
# ---------------------------------------------------------------------------

def generate_upgraded_anime_art_textures() -> None:
    """Generate rich anime illustrated textures for monitor RPG screen, open journal, & framed art."""
    OUT_TEX_DIR.mkdir(parents=True, exist_ok=True)

    # 1. Vibrant Cozy Anime RPG Screen (`pc_game_screen.png`, 1024x512)
    w, h = 1024, 512
    py, px = np.mgrid[0:h, 0:w].astype(np.float32)
    u = px / float(w)
    v = py / float(h)

    # Makoto Shinkai / Serenitea Pot sky gradient: luminous cerulean -> sakura horizon -> golden glow
    c_zenith = np.array([0.42, 0.74, 0.98], dtype=np.float32)
    c_midsky = np.array([0.74, 0.88, 1.00], dtype=np.float32)
    c_horizon = np.array([1.00, 0.86, 0.88], dtype=np.float32)
    t1 = np.clip(v / 0.36, 0.0, 1.0)[:, :, None]
    t2 = np.clip((v - 0.36) / 0.32, 0.0, 1.0)[:, :, None]
    sky = np.where(v[:, :, None] < 0.36, c_zenith * (1 - t1) + c_midsky * t1, c_midsky * (1 - t2) + c_horizon * t2)

    # Distant floating islands & mountain silhouette + lush emerald-mint hills
    mtn_y = 0.49 + 0.055 * np.sin(u * 7.5 + 0.8) + 0.025 * np.cos(u * 15.0)
    hill1_y = 0.58 + 0.05 * np.sin(u * 5.0 + 0.3)
    hill2_y = 0.68 + 0.045 * np.cos(u * 3.8 - 0.7)
    rgb = sky.copy()
    c_mtn = np.array([0.68, 0.76, 0.92], dtype=np.float32)
    c_h1 = np.array([0.56, 0.86, 0.69], dtype=np.float32)
    c_h2 = np.array([0.43, 0.79, 0.58], dtype=np.float32)
    rgb = np.where((v >= mtn_y)[:, :, None], c_mtn, rgb)
    rgb = np.where((v >= hill1_y)[:, :, None], c_h1, rgb)
    rgb = np.where((v >= hill2_y)[:, :, None], c_h2, rgb)

    img = Image.fromarray(np.clip(rgb * 255.0, 0, 255).astype(np.uint8), mode="RGB")
    draw = ImageDraw.Draw(img)

    # Glowing anime sun halo & billowing sunlit cumulus clouds
    draw.ellipse([(610, 88), (726, 204)], fill=(255, 246, 214))
    for cx, cy, sc in [(195, 120, 1.05), (520, 140, 0.85), (815, 108, 1.15)]:
        for ox, oy, rr in [(-42, 12, 26), (-12, 0, 34), (18, -10, 38), (46, 10, 28)]:
            r_px = int(rr * sc)
            draw.ellipse([(int(cx + ox * sc - r_px), int(cy + oy * sc - r_px)),
                          (int(cx + ox * sc + r_px), int(cy + oy * sc + r_px))], fill=(255, 234, 236))
            r_hi = int(rr * sc * 0.88)
            draw.ellipse([(int(cx + ox * sc - r_hi), int(cy + oy * sc - r_hi - 3)),
                          (int(cx + ox * sc + r_hi), int(cy + oy * sc + r_hi - 3))], fill=(255, 252, 248))

    # Winding sunlit cobblestone path & cozy fantasy windmill cottage
    draw.polygon([(425, 512), (470, 425), (522, 365), (508, 332), (546, 332), (578, 368), (562, 430), (618, 512)], fill=(252, 228, 188))
    draw.rounded_rectangle([(710, 238), (812, 316)], radius=10, fill=(255, 246, 232), outline=(212, 178, 150), width=3)
    draw.polygon([(692, 246), (761, 192), (830, 246)], fill=(244, 138, 152), outline=(204, 104, 118))
    draw.rounded_rectangle([(748, 268), (776, 316)], radius=7, fill=(210, 156, 116))
    draw.ellipse([(724, 260), (742, 278)], fill=(255, 236, 152))

    # Blooming sakura trees on left meadow
    for tx, ty, sc in [(168, 290, 1.05), (266, 312, 0.92)]:
        draw.rectangle([(tx - 7, ty), (tx + 7, ty + 46)], fill=(176, 126, 98))
        draw.ellipse([(int(tx - 42 * sc), int(ty - 50 * sc)), (int(tx + 42 * sc), int(ty + 14 * sc))], fill=(255, 182, 204))
        draw.ellipse([(int(tx - 28 * sc), int(ty - 62 * sc)), (int(tx + 30 * sc), int(ty - 8 * sc))], fill=(255, 214, 228))

    # Cute anime chibi adventurer character & party HUD + minimap + skill hotbar
    mcx, mcy = 486, 352
    draw.ellipse([(mcx - 42, mcy + 28), (mcx + 42, mcy + 45)], fill=(88, 168, 116))
    draw.ellipse([(mcx - 38, mcy - 54), (mcx - 12, mcy - 26)], fill=(255, 238, 220), outline=(206, 168, 144), width=3)
    draw.ellipse([(mcx + 12, mcy - 54), (mcx + 38, mcy - 26)], fill=(255, 238, 220), outline=(206, 168, 144), width=3)
    draw.ellipse([(mcx - 42, mcy - 42), (mcx + 42, mcy + 34)], fill=(255, 248, 238), outline=(206, 168, 144), width=3)
    draw.ellipse([(mcx - 19, mcy - 10), (mcx - 10, mcy + 2)], fill=(72, 46, 38))
    draw.ellipse([(mcx + 10, mcy - 10), (mcx + 19, mcy + 2)], fill=(72, 46, 38))
    draw.ellipse([(mcx - 30, mcy + 2), (mcx - 17, mcy + 10)], fill=(255, 162, 176))
    draw.ellipse([(mcx + 17, mcy + 2), (mcx + 30, mcy + 10)], fill=(255, 162, 176))

    # RPG HUD: Top-left circular minimap + hearts, bottom translucent hotbar
    draw.ellipse([(28, 22), (116, 110)], fill=(232, 248, 238), outline=(255, 252, 245), width=4)
    draw.ellipse([(66, 60), (78, 72)], fill=(255, 118, 148))
    for hi in range(3):
        hx, hy = 150 + hi * 42, 48
        draw.ellipse([(hx - 13, hy - 11), (hx + 2, hy + 3)], fill=(255, 114, 144))
        draw.ellipse([(hx - 2, hy - 11), (hx + 13, hy + 3)], fill=(255, 114, 144))
        draw.polygon([(hx - 13, hy - 2), (hx + 13, hy - 2), (hx, hy + 14)], fill=(255, 114, 144))
    draw.rounded_rectangle([(848, 24), (992, 66)], radius=18, fill=(255, 250, 238), outline=(244, 206, 140), width=3)
    draw.ellipse([(862, 33), (886, 57)], fill=(255, 212, 84))
    draw.rounded_rectangle([(898, 40), (972, 50)], radius=4, fill=(166, 130, 96))
    draw.rounded_rectangle([(330, 442), (694, 494)], radius=15, fill=(255, 250, 245), outline=(234, 198, 190), width=3)
    for si in range(5):
        sx = 348 + si * 68
        draw.rounded_rectangle([(sx, 450), (sx + 52, 486)], radius=9, fill=(255, 226, 232) if si == 0 else (245, 238, 232))

    img = img.filter(ImageFilter.GaussianBlur(radius=0.35))
    img.save(OUT_TEX_DIR / "pc_game_screen.png", format="PNG", optimize=True)
    print("  -> Saved pc_game_screen.png (1024x512)")

    # 2. Framed Wall Illustrations (`wall_art_pastel.png`, 1024x512)
    art = Image.new("RGB", (1024, 512), (253, 245, 234))
    ad = ImageDraw.Draw(art)
    # Left panel: Warm Makoto Shinkai golden afternoon meadow, fluffy clouds, & bunny silhouette
    for y in range(512):
        ty = y / 511.0
        r = int(252 * (1 - ty) + 255 * ty)
        g = int(218 * (1 - ty) + 240 * ty)
        b = int(192 * (1 - ty) + 212 * ty)
        ad.line([(0, y), (511, y)], fill=(r, g, b))
    ad.ellipse([(168, 84), (344, 260)], fill=(255, 228, 166))
    ad.ellipse([(188, 104), (324, 240)], fill=(255, 244, 204))
    for cx, cy in [(135, 190), (380, 165)]:
        ad.ellipse([(cx - 58, cy - 22), (cx + 58, cy + 22)], fill=(255, 248, 240))
        ad.ellipse([(cx - 32, cy - 38), (cx + 34, cy + 10)], fill=(255, 252, 246))
    ad.chord([(10, 258), (508, 620)], start=180, end=360, fill=(172, 210, 166))
    ad.chord([(-60, 316), (470, 660)], start=180, end=360, fill=(142, 188, 142))
    ad.ellipse([(232, 314), (282, 358)], fill=(255, 251, 246))
    ad.ellipse([(242, 284), (274, 320)], fill=(255, 251, 246))
    ad.ellipse([(244, 252), (256, 292)], fill=(255, 251, 246))
    ad.ellipse([(260, 254), (272, 292)], fill=(255, 251, 246))

    # Right panel: Dreamy twilight periwinkle-lavender sky, glowing crescent moon, shooting star & sakura clouds
    for y in range(512):
        ty = y / 511.0
        r = int(172 * (1 - ty) + 236 * ty)
        g = int(176 * (1 - ty) + 206 * ty)
        b = int(224 * (1 - ty) + 232 * ty)
        ad.line([(512, y), (1023, y)], fill=(r, g, b))
    ad.ellipse([(690, 104), (850, 264)], fill=(255, 238, 170))
    ad.ellipse([(732, 90), (878, 238)], fill=(186, 184, 226))
    ad.line([(602, 108), (676, 152)], fill=(255, 248, 214), width=3)
    for cx, cy in [(635, 345), (885, 322), (762, 392)]:
        ad.ellipse([(cx - 78, cy - 26), (cx + 78, cy + 26)], fill=(248, 212, 226))
        ad.ellipse([(cx - 44, cy - 46), (cx + 44, cy + 12)], fill=(254, 228, 238))
    for sx, sy, sr in [(610, 175, 5), (918, 132, 6), (656, 230, 4), (898, 242, 5), (776, 74, 5), (945, 200, 4)]:
        ad.ellipse([(sx - sr, sy - sr), (sx + sr, sy + sr)], fill=(255, 246, 202))
    art = art.filter(ImageFilter.GaussianBlur(radius=0.45))
    art.save(OUT_TEX_DIR / "wall_art_pastel.png", format="PNG", optimize=True)
    print("  -> Saved wall_art_pastel.png (1024x512)")

    # 3. Ensure `notebook_spread.png` exists cleanly (reuse/refresh if needed)
    nb_path = OUT_TEX_DIR / "notebook_spread.png"
    if not nb_path.exists():
        import env_generate_textures
        env_generate_textures.generate_notebook_spread()


def main() -> None:
    PBR_OUT_DIR.mkdir(parents=True, exist_ok=True)
    manifest: dict[str, dict] = {}

    with httpx.Client(follow_redirects=True, timeout=45.0) as client:
        for spec in MATERIAL_SPECS:
            print(f"\n=== Processing CC0 PBR Material [{spec.key}] (preferred={spec.preferred_id}) ===")
            zip_path = resolve_and_download_cc0_zip(client, spec)
            raw_maps = extract_pbr_maps_from_zip(zip_path, res=TARGET_RES)

            # For anime bedroom plaster walls, blend half-period wrap so any faint hairline plaster
            # crack in the scan vanishes while 100% of the matte micro-stucco texture remains!
            if spec.key == "matte_plaster":
                raw_maps["color"] = 0.5 * (
                    raw_maps["color"] + np.roll(raw_maps["color"], shift=(256, 384), axis=(0, 1))
                )
                n_half = np.roll(raw_maps["normal_gl"], shift=(256, 384), axis=(0, 1))
                raw_maps["normal_gl"] = 0.5 * (raw_maps["normal_gl"] + n_half)
                raw_maps["roughness"] = 0.5 * (
                    raw_maps["roughness"] + np.roll(raw_maps["roughness"], shift=(256, 384), axis=(0, 1))
                )

            albedo = purify_albedo(
                raw_maps["color"],
                raw_maps["ao"],
                c_low=spec.c_low,
                c_mid=spec.c_mid,
                c_high=spec.c_high,
                sigma_r=spec.bilateral_sigma_r,
                ao_influence=spec.ao_influence,
                contrast_keep=spec.contrast_keep,
            )
            normal_gl = purify_normal_gl(raw_maps["normal_gl"], strength=spec.normal_strength)
            roughness = purify_roughness(raw_maps["roughness"], r_min=spec.rough_min, r_max=spec.rough_max)

            albedo_path = PBR_OUT_DIR / f"{spec.key}_albedo.jpg"
            normal_path = PBR_OUT_DIR / f"{spec.key}_normal.jpg"
            rough_path = PBR_OUT_DIR / f"{spec.key}_roughness.jpg"

            save_jpg_rgb(albedo, albedo_path, quality=93)
            save_jpg_rgb(normal_gl, normal_path, quality=92)
            save_jpg_gray(roughness, rough_path, quality=92)

            manifest[spec.key] = {
                "source_zip": zip_path.name,
                "albedo": str(albedo_path),
                "normal_gl": str(normal_path),
                "roughness": str(rough_path),
                "mean_srgb": [round(float(x * 255.0), 1) for x in albedo.mean(axis=(0, 1))],
            }

            # Derive warm rich caramel-walnut wood trim albedo from real birch wood CC0 scan
            if spec.key == "birch_wood":
                rich_albedo = purify_albedo(
                    raw_maps["color"],
                    raw_maps["ao"],
                    c_low=(0.640, 0.445, 0.295),
                    c_mid=(0.775, 0.578, 0.405),
                    c_high=(0.875, 0.695, 0.525),
                    sigma_r=spec.bilateral_sigma_r,
                    ao_influence=0.22,
                    contrast_keep=0.80,
                )
                rich_path = PBR_OUT_DIR / "rich_wood_albedo.jpg"
                save_jpg_rgb(rich_albedo, rich_path, quality=93)
                manifest["rich_wood"] = {
                    "source_zip": zip_path.name,
                    "albedo": str(rich_path),
                    "normal_gl": str(normal_path),
                    "roughness": str(rough_path),
                    "mean_srgb": [round(float(x * 255.0), 1) for x in rich_albedo.mean(axis=(0, 1))],
                }

            # Derive soft ivory-cream cotton albedo from real waffle cotton CC0 scan (for pillows, mattress, cuff)
            if spec.key == "cotton_quilt":
                cream_cotton = purify_albedo(
                    raw_maps["color"],
                    raw_maps["ao"],
                    c_low=(0.910, 0.858, 0.790),
                    c_mid=(0.974, 0.942, 0.892),
                    c_high=(0.998, 0.985, 0.962),
                    sigma_r=spec.bilateral_sigma_r,
                    ao_influence=0.16,
                    contrast_keep=0.68,
                )
                cream_path = PBR_OUT_DIR / "cotton_cream_albedo.jpg"
                save_jpg_rgb(cream_cotton, cream_path, quality=93)
                manifest["cotton_cream"] = {
                    "source_zip": zip_path.name,
                    "albedo": str(cream_path),
                    "normal_gl": str(normal_path),
                    "roughness": str(rough_path),
                    "mean_srgb": [round(float(x * 255.0), 1) for x in cream_cotton.mean(axis=(0, 1))],
                }

    generate_upgraded_anime_art_textures()

    manifest_path = PBR_OUT_DIR / "cc0_purified_manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(f"\nSaved CC0 Purified PBR Manifest -> {manifest_path}")


if __name__ == "__main__":
    main()
