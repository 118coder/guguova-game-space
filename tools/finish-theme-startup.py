"""Finish the two resolutions printed by make-theme-startup.js (Pillow)."""
from pathlib import Path
import sys
from PIL import Image, ImageChops, ImageColor, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
BUILD = ROOT / 'build/startup'
LARGE = ROOT / 'src/assets/startup'


def edge_mask(size, fade):
    # Fade to a known solid matte so contain never leaves a rectangular seam.
    def strip(n):
        span = int(n * fade)
        row = Image.new('L', (n, 1), 255)
        for i in range(span):
            t = i / span
            v = round(255 * t * t * (3 - 2 * t))
            row.putpixel((i, 0), v)
            row.putpixel((n - i - 1, 0), v)
        return row
    x = strip(size[0]).resize(size)
    y = strip(size[1]).transpose(Image.Transpose.ROTATE_90).resize(size)
    return ImageChops.multiply(x, y)


def finish(scratch, name, paper, frame):
    base = ImageColor.getrgb('#' + paper)
    for compact in (True, False):
        src = scratch / ('cards' if compact else 'plates') / (name + '.png')
        im = Image.open(src).convert('RGB')
        if im.size != ((1280, 720) if compact else (2048, 1280)):
            raise ValueError(f'Unexpected print size {src}: {im.size}')
        if compact:
            im = im.resize((640, 360), Image.Resampling.LANCZOS)
            # Native frame corners are part of the window only in the large view.
            draw = ImageDraw.Draw(im)
            for x, dx in ((19, 1), (620, -1)):
                for y, dy in ((19, 1), (340, -1)):
                    draw.line(((x+dx*17,y), (x,y), (x,y+dy*17)), fill='#'+frame)
            out = BUILD / (name + '.card.png')
        else:
            fade = 0.16 if name in ('dusk','steam') else 0.075
            im = Image.composite(im, Image.new('RGB', im.size, base), edge_mask(im.size, fade))
            out = LARGE / (name + '.png')
        # The full sunset needs true colour: indexing creates rings around the sun.
        if name == 'dusk':
            im.save(out, optimize=True)
            print(out.name, out.stat().st_size)
            continue
        # Use indexed PNGs for the other plates. Preserve the exact matte entry.
        plate = im.quantize(255, dither=Image.Dither.NONE)
        if not compact:
            palette = plate.getpalette()
            i = plate.getpixel((0, 0)) * 3
            palette[i:i+3] = base
            plate.putpalette(palette)
        plate.save(out, optimize=True)
        print(out.name, out.stat().st_size)


if __name__ == '__main__':
    scratch = Path(sys.argv[1])
    LARGE.mkdir(exist_ok=True)
    for row in (BUILD / 'palette.txt').read_text(encoding='ascii').splitlines()[1:]:
        name, paper, frame, _, _ = row.split()
        if name != 'nova' and (len(sys.argv) == 2 or name in sys.argv[2:]):
            finish(scratch, name, paper, frame)
