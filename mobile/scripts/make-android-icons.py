#!/usr/bin/env python3
"""Generate Android launcher icons from the HomeForge brand icon. A.R.J

Capacitor's generated Android project ships a default launcher icon and a
white adaptive-icon background. This script replaces them with the real
HomeForge mark: the complete framed icon (transparent outside the frame)
for legacy/round icons, the same mark padded into the adaptive safe zone
for the foreground, and a glossy-black adaptive background (never white).
Run after `cap add android` / `cap sync android`, before Gradle builds.
Requires Pillow (pip install pillow).
"""
import pathlib
import sys

try:
    from PIL import Image
except ImportError:
    sys.exit("Pillow is required: pip install pillow")

ROOT = pathlib.Path(__file__).resolve().parents[2]
RES = ROOT / "mobile" / "android" / "app" / "src" / "main" / "res"
SOURCE = ROOT / "assets" / "icon-1024.png"
if not RES.is_dir():
    sys.exit(f"Android resources not found at {RES} (run cap add android first)")
icon = Image.open(SOURCE).convert("RGBA")

# Legacy + round launcher sizes per density bucket.
SIZES = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}
for density, size in SIZES.items():
    folder = RES / f"mipmap-{density}"
    folder.mkdir(parents=True, exist_ok=True)
    resized = icon.resize((size, size), Image.LANCZOS)
    resized.save(folder / "ic_launcher.png")
    resized.save(folder / "ic_launcher_round.png")
    # Adaptive foreground canvas is 108dp; launchers show the central
    # 72dp and mask it (circle radius 36dp = 1/3 of the canvas). The
    # frame's farthest point is ~0.478 of the mark's width from center,
    # so the mark must be <= 0.697 of the canvas or a circle mask crops
    # the frame corners (0.72 cropped them); 0.66 keeps a safe margin.
    fg_size = round(size * 108 / 48)
    foreground = Image.new("RGBA", (fg_size, fg_size), (0, 0, 0, 0))
    inner = round(fg_size * 0.66)
    foreground.alpha_composite(
        icon.resize((inner, inner), Image.LANCZOS),
        ((fg_size - inner) // 2, (fg_size - inner) // 2),
    )
    foreground.save(folder / "ic_launcher_foreground.png")

# Adaptive background: glossy black inside the launcher mask, never white.
values = RES / "values"
values.mkdir(parents=True, exist_ok=True)
(values / "ic_launcher_background.xml").write_text(
    '<?xml version="1.0" encoding="utf-8"?>\n'
    "<resources>\n"
    '    <color name="ic_launcher_background">#0B0B0F</color>\n'
    "</resources>\n",
    encoding="utf-8",
)
print("HomeForge Android launcher icons generated in", RES)
