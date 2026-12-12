"""Generate transparent Guidearr icons from the supplied JPEG (requires Pillow)."""

import argparse
from collections import deque
from pathlib import Path

from PIL import Image, ImageChops, ImageFilter, ImageOps


def transparent_logo(source):
    image = ImageOps.exif_transpose(Image.open(source)).convert("RGB")
    width, height = image.size
    pixels = image.load()
    visited = bytearray(width * height)
    background = bytearray(width * height)
    pending = deque()

    def visit(x, y):
        if not (0 <= x < width and 0 <= y < height):
            return
        index = y * width + x
        if visited[index]:
            return
        visited[index] = 1
        color = pixels[x, y]
        if min(color) >= 205 and max(color) - min(color) <= 45:
            background[index] = 255
            pending.append((x, y))

    for x in range(width):
        visit(x, 0)
        visit(x, height - 1)
    for y in range(height):
        visit(0, y)
        visit(width - 1, y)
    while pending:
        x, y = pending.popleft()
        for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            visit(x + dx, y + dy)

    mask = Image.frombytes("L", image.size, bytes(background))
    result = image.convert("RGBA")
    result.putalpha(ImageOps.invert(mask))

    # Unmatte the outer antialiased edge, without touching the enclosed white ring.
    band = ImageChops.difference(mask.filter(ImageFilter.MaxFilter(5)), mask.filter(ImageFilter.MinFilter(5)))
    band_pixels = band.load()
    dark = image.filter(ImageFilter.MinFilter(5)).load()
    output = result.load()
    matte = image.getpixel((0, 0))
    for y in range(height):
        for x in range(width):
            if not band_pixels[x, y] or min(dark[x, y]) >= 180:
                continue
            color, foreground = pixels[x, y], dark[x, y]
            alpha = max(0, min(1, max(
                (matte[c] - color[c]) / max(1, matte[c] - foreground[c]) for c in range(3)
            )))
            if alpha < 0.02:
                output[x, y] = (0, 0, 0, 0)
            else:
                rgb = tuple(max(0, min(255, round((color[c] - (1 - alpha) * matte[c]) / alpha))) for c in range(3))
                output[x, y] = (*rgb, round(alpha * 255))

    bounds = result.getchannel("A").getbbox()
    if not bounds:
        raise ValueError("No foreground logo found.")
    cropped = result.crop(bounds)
    padding = round(max(cropped.size) * 0.04)
    side = max(cropped.size) + padding * 2
    canvas = Image.new("RGBA", (side, side))
    canvas.alpha_composite(cropped, ((side - cropped.width) // 2, (side - cropped.height) // 2))
    return canvas.resize((512, 512), Image.Resampling.LANCZOS)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("--output", type=Path, default=Path(__file__).resolve().parent.parent / "public")
    args = parser.parse_args()
    logo = transparent_logo(args.source)
    args.output.mkdir(parents=True, exist_ok=True)
    logo.save(args.output / "guidearr.png", optimize=True)
    for size in (16, 32, 64, 128, 180):
        logo.resize((size, size), Image.Resampling.LANCZOS).save(args.output / f"guidearr-{size}.png", optimize=True)
    logo.save(args.output / "guidearr.ico", sizes=[(size, size) for size in (16, 32, 48, 64)])
    print(f"Generated transparent Guidearr PNG and ICO assets in {args.output}")


if __name__ == "__main__":
    main()
