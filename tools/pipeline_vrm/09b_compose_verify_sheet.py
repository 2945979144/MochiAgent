import os
from PIL import Image, ImageDraw, ImageFont

PANEL_DIR = r"d:\MochiAgent\tools\pipeline_3d\raw\vrm_sources\verify_panels"
OUT_SHEET = r"d:\MochiAgent\tools\pipeline_vrm\renders\mochi_v4_vrm_verify.png"
os.makedirs(os.path.dirname(OUT_SHEET), exist_ok=True)


def get_font(size: int):
    for p in [r"C:\Windows\Fonts\msyhbd.ttc", r"C:\Windows\Fonts\segoeui.ttf", r"C:\Windows\Fonts\arialbd.ttf"]:
        if os.path.exists(p):
            try:
                return ImageFont.truetype(p, size)
            except Exception:
                pass
    return ImageFont.load_default()


def main():
    sheet = Image.new("RGB", (1920, 1080), (36, 30, 44))
    draw = ImageDraw.Draw(sheet)

    f_title = get_font(22)
    f_label = get_font(15)

    # Top title header bar (40px)
    draw.rectangle([0, 0, 1920, 40], fill=(48, 38, 58))
    draw.text(
        (18, 8),
        "MochiAgent v4+ VRM 1.0 Modular Anime Avatars (1.22m, 54 Bones, 33 SpringBone Chains, MToon 2K) + 16-Clip Mocap VRMA Library",
        fill=(255, 238, 214),
        font=f_title,
    )

    row1 = [
        ("p1_classic.png", "1. Classic (idle_relax | Clean Bow + Curled Fingers)"),
        ("p2_berry.png", "2. Berry (react_angry | Zero Sleeve-Cuff Clip + Bow)"),
        ("p3_lavender.png", "3. Lavender (idle_look_around | Curled Fingers)"),
        ("p4_sit_pc_headset.png", "4. Sit_PC_Game (Headset ON / Ears OFF + WASD Reach)"),
    ]
    for i, (fn, title) in enumerate(row1):
        x = i * 480
        p = os.path.join(PANEL_DIR, fn)
        if os.path.exists(p):
            im = Image.open(p).convert("RGB").resize((476, 556), Image.Resampling.LANCZOS)
            sheet.paste(im, (x + 2, 42))
        draw.rectangle([x + 2, 42, x + 478, 72], fill=(44, 34, 54))
        draw.text((x + 10, 47), title, fill=(255, 240, 220), font=f_label)

    row2 = [
        ("p5_macro_eyes_aa.png", "5. Macro Clean Collar Bow + 3D Amber Eyes + 'aa'"),
        ("p6_macro_happy_headset.png", "6. Macro Berry Headset ON / PlushEars OFF (+7mm Arch)"),
        ("p7_macro_angry_bunny.png", "7. Macro 'angry' Pout + SpringBone Lop-Bunny Ears"),
        ("p8_sleep_bed.png", "8. Sleep_Bed (+16deg Pillow Head Incline + Tummy Hands)"),
    ]
    for i, (fn, title) in enumerate(row2):
        x = i * 480
        y0 = 602
        p = os.path.join(PANEL_DIR, fn)
        if os.path.exists(p):
            im = Image.open(p).convert("RGB").resize((476, 474), Image.Resampling.LANCZOS)
            sheet.paste(im, (x + 2, y0))
        draw.rectangle([x + 2, y0, x + 478, y0 + 30], fill=(44, 34, 54))
        draw.text((x + 10, y0 + 5), title, fill=(255, 240, 220), font=f_label)

    sheet.save(OUT_SHEET, quality=95)
    print("Saved 1920x1080 verification sheet ->", OUT_SHEET)


if __name__ == "__main__":
    main()
