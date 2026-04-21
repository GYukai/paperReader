#!/usr/bin/env python3
"""
Generate browser/native app icons from a drawn paper-sheet PNG.
Run from the project root or from src-tauri/:
    python3 frontend/src-tauri/gen-icons.py
"""
from __future__ import annotations

import shutil
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

HERE = Path(__file__).resolve().parent
ICONS = HERE / "icons"
ICONS.mkdir(exist_ok=True)
FRONTEND_PUBLIC = HERE.parent / "public"
FRONTEND_PUBLIC.mkdir(exist_ok=True)

def render_icon(size: int) -> Image.Image:
    image = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)

    pad = int(size * 0.08)
    radius = int(size * 0.24)
    bg_box = (pad, pad, size - pad, size - pad)
    draw.rounded_rectangle(bg_box, radius=radius, fill="#ecf3ff", outline="#cad8ef", width=max(1, size // 64))

    shadow = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    shadow_draw = ImageDraw.Draw(shadow)
    page_left = int(size * 0.25)
    page_top = int(size * 0.16)
    page_right = int(size * 0.76)
    page_bottom = int(size * 0.84)
    page_radius = int(size * 0.05)
    shadow_draw.rounded_rectangle(
        (page_left + int(size * 0.02), page_top + int(size * 0.03), page_right + int(size * 0.02), page_bottom + int(size * 0.03)),
        radius=page_radius,
        fill=(79, 98, 124, 50),
    )
    shadow = shadow.filter(ImageFilter.GaussianBlur(radius=max(1, size // 48)))
    image.alpha_composite(shadow)

    draw.rounded_rectangle((page_left, page_top, page_right, page_bottom), radius=page_radius, fill="#ffffff", outline="#c7d6ef", width=max(1, size // 80))

    fold = [
        (int(size * 0.63), page_top),
        (page_right, page_top),
        (page_right, int(size * 0.29)),
    ]
    draw.polygon(fold, fill="#dce8fb")
    draw.line([(int(size * 0.63), page_top), (int(size * 0.63), int(size * 0.22)), (page_right, int(size * 0.29))], fill="#bed0ef", width=max(1, size // 90))

    line_color = "#6e97d8"
    line_left = int(size * 0.33)
    line_right = int(size * 0.67)
    line_height = max(2, size // 64)
    starts = [0.34, 0.46, 0.58]
    widths = [1.0, 0.88, 0.74]
    for offset, width_scale in zip(starts, widths):
        y = int(size * offset)
        x2 = int(line_left + (line_right - line_left) * width_scale)
        draw.rounded_rectangle((line_left, y, x2, y + line_height), radius=line_height // 2 + 1, fill=line_color)

    accent_x = int(size * 0.35)
    draw.rounded_rectangle((accent_x, int(size * 0.69), accent_x + int(size * 0.08), int(size * 0.69) + line_height), radius=line_height // 2 + 1, fill="#f0b74d")
    draw.rounded_rectangle((accent_x + int(size * 0.11), int(size * 0.69), line_right - int(size * 0.02), int(size * 0.69) + line_height), radius=line_height // 2 + 1, fill=line_color)
    return image


def save_png(name: str, size: int) -> None:
    path = ICONS / name
    render_icon(size).save(path, format="PNG")
    print(f"  created {path}")


def save_ico() -> None:
    path = ICONS / "icon.ico"
    sizes = [(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
    render_icon(256).save(path, format="ICO", sizes=sizes)
    print(f"  created {path}")


def save_icns() -> None:
    path = ICONS / "icon.icns"
    render_icon(1024).save(path, format="ICNS")
    print(f"  created {path}")


def save_favicon() -> None:
    path = FRONTEND_PUBLIC / "favicon.png"
    render_icon(256).save(path, format="PNG")
    print(f"  created {path}")


def main() -> None:
    legacy_iconset = ICONS / "icon.iconset"
    if legacy_iconset.exists():
        shutil.rmtree(legacy_iconset)
    save_favicon()
    save_png("32x32.png", 32)
    save_png("128x128.png", 128)
    save_png("128x128@2x.png", 256)
    save_ico()
    save_icns()
    print(f"\nDone. Icon files written to {ICONS}")


if __name__ == "__main__":
    main()
