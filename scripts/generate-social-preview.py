"""Create the Guidearr repository social preview (requires Pillow)."""

import argparse
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


ROOT = Path(__file__).resolve().parent.parent
SCALE = 2


def font(size, bold=False):
    candidates = [
        Path("/System/Library/Fonts/Supplemental") / ("Arial Bold.ttf" if bold else "Arial.ttf"),
        Path("/usr/share/fonts/truetype/dejavu") / ("DejaVuSans-Bold.ttf" if bold else "DejaVuSans.ttf"),
    ]
    for path in candidates:
        if path.exists():
            return ImageFont.truetype(str(path), size * SCALE)
    return ImageFont.load_default(size=size * SCALE)


def banner(logo):
    image = Image.new("RGB", (1280 * SCALE, 640 * SCALE))
    draw = ImageDraw.Draw(image)
    for y in range(image.height):
        blend = y / (image.height - 1)
        color = tuple(round(a + (b - a) * blend) for a, b in zip((249, 250, 253), (237, 242, 249)))
        draw.line((0, y, image.width, y), fill=color)

    def box(bounds, fill, radius=12, outline=None, width=1):
        draw.rounded_rectangle(tuple(value * SCALE for value in bounds), radius=radius * SCALE,
                               fill=fill, outline=outline, width=width * SCALE)

    def text(position, value, size, fill, bold=False, anchor="lt"):
        draw.text(tuple(value * SCALE for value in position), value, font=font(size, bold), fill=fill, anchor=anchor)

    box((24, 24, 1256, 616), None, radius=28, outline="#d8e0eb")
    box((64, 88, 454, 552), "#ffffff", radius=36, outline="#dfe5ee")
    box((512, 88, 566, 93), "#7653e8", radius=2)
    box((576, 88, 610, 93), "#a0e91c", radius=2)
    logo = Image.open(logo).convert("RGBA").resize((360 * SCALE, 360 * SCALE), Image.Resampling.LANCZOS)
    image.paste(logo, (79 * SCALE, 140 * SCALE), logo)

    box((512, 134, 746, 166), "#eae5fb", radius=12)
    text((526, 143), "TV SHOWS  /  MOVIES", 15, "#5930bc", bold=True)
    title_font = font(104, bold=True)
    text((506, 277), "Guide", 104, "#202536", bold=True, anchor="ls")
    offset = draw.textlength("Guide", font=title_font) / SCALE
    text((506 + offset, 277), "arr", 104, "#6540df", bold=True, anchor="ls")
    text((512, 330), "Your TV & movie release guide", 30, "#29344a")
    text((512, 380), "Powered by Sonarr & Radarr", 23, "#657087")
    draw.line((512 * SCALE, 438 * SCALE, 1192 * SCALE, 438 * SCALE), fill="#d7dfeb", width=SCALE)
    text((512, 465), "github.com/cbneufeld/guidearr", 22, "#56647b")

    x = 512
    for label in ("READ-ONLY", "SELF-HOSTED", "DOCKER-READY"):
        width = draw.textlength(label, font=font(13, bold=True)) / SCALE + 24
        box((x, 510, x + width, 542), "#e6ebf3", radius=9)
        text((x + 12, 520), label, 13, "#536078", bold=True)
        x += width + 10
    return image.resize((1280, 640), Image.Resampling.LANCZOS)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--logo", type=Path, default=ROOT / "public" / "guidearr.png")
    parser.add_argument("--output", type=Path, default=ROOT / "artwork" / "guidearr-social-preview.png")
    args = parser.parse_args()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    banner(args.logo).save(args.output, optimize=True)
    if args.output.stat().st_size >= 1_000_000:
        raise ValueError("The social preview must remain under 1 MB.")
    print(f"Created {args.output} (1280x640, {args.output.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
