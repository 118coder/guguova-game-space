"""Render the two offline star-core frames (Windows, Python + Pillow).

The small Win32 window must not decode the full-size WPF/WebView artwork.
The latter has seamless ink edges; the host positions the corners and meter
relative to the actual window. Run from anywhere; no font files are shipped.
"""
from pathlib import Path
import os
import re

from PIL import Image, ImageColor, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parents[1]
FONTS = Path(os.environ['WINDIR']) / 'Fonts'
CSS = (ROOT / 'src/intro.css').read_text('utf-8')
INTRO = (ROOT / 'src/intro.js').read_text('utf-8')


def tokens(selector):
    block = CSS.split(selector + ' {', 1)[1].split('}', 1)[0]
    return dict(re.findall(r'--intro-([\w-]+): (#[\da-fA-F]{6});', block))


palette = {**tokens('.intro'), **tokens('.intro[data-intro="gilded"]')}
ink, warm, gold, light, jade, ivory = (palette[k] for k in
                                      ('bg', 'bg-2', 'mark', 'mark-2', 'accent', 'text'))
# Use the three actual path radii from the star-core preset, not the legacy orbit.
svg = INTRO.split('class="intro-nv-diamond"', 1)[1].split('</svg>', 1)[0]
radii = [130 - int(y) for y in re.findall(r'd="M130 (\d+) ', svg)]
assert len(radii) == 3


def render(width, height, compact):
    # Compose in a 900-unit space and supersample the fine luminous lines.
    samples = 5 if compact else 2
    scale = samples * height / 900
    w = 900 * width / height
    frame = Image.new('RGB', (width * samples, height * samples), ink)

    def point(x, y):
        return round(frame.width/2 + x * scale), round(frame.height/2 + y * scale)

    def halo(x, y, rx, ry, color, strength):
        box = (*point(x - rx, y - ry), *point(x + rx, y + ry))
        mask = gradient.point(lambda v: round(255 * strength * max(0, 1 - v / 180) ** 2))
        frame.paste(ImageColor.getrgb(color), box, mask.resize((box[2]-box[0], box[3]-box[1])))

    gradient = Image.radial_gradient('L')
    halo(0, 0, w * .495, 442, warm, 1)
    halo(0, 0, 695, 447, gold, .15)
    halo(0, 0, 475, 443, jade, .16)
    draw = ImageDraw.Draw(frame, 'RGBA')

    def line(a, b, color, opacity, weight=1):
        draw.line([point(*a), point(*b)], (*ImageColor.getrgb(color), opacity),
                  width=max(1, round(weight * scale)))

    def jewel(x, y, radius, color):
        draw.polygon([point(x, y-radius), point(x+radius, y), point(x, y+radius),
                      point(x-radius, y)], color)

    def label(text, y, size, tracking, weight, color, glow=False):
        variable = FONTS / 'NotoSansSC-VF.ttf'
        font = ImageFont.truetype(str(variable if variable.exists() else
                                     FONTS / ('msyhbd.ttc' if weight >= 600 else 'msyh.ttc')),
                                  round(size * scale))
        if variable.exists():
            font.set_variation_by_axes([weight])
        mask = Image.new('L', frame.size)
        brush = ImageDraw.Draw(mask)
        lengths = [font.getlength(c) for c in text]
        x = frame.width/2 - (sum(lengths) + (len(text)-1) * tracking * scale) / 2
        top, bottom = font.getbbox(text)[1::2]
        for c, advance in zip(text, lengths):
            brush.text((round(x), round(frame.height/2 + y*scale - (top+bottom)/2)), c, 255, font)
            x += advance + tracking * scale
        if glow:
            blur = mask.filter(ImageFilter.GaussianBlur(17 * scale))
            frame.paste(gold, (0, 0, *frame.size), blur.point(lambda v: v * .44))
        frame.paste(color, (0, 0, *frame.size), mask)

    # Draw continuous paths, then dim them in the three text bands. Keeping
    # the gaps in the line layer also keeps the halo under the type unbroken.
    def geometry(points, color, weight, opacity, break_for_caption=False):
        mask = Image.new('L', frame.size)
        ImageDraw.Draw(mask).line([point(*p) for p in points], 255,
                                  width=round(weight * scale), joint='curve')
        ramp = Image.new('L', (1, frame.height))
        values = []
        for row in range(frame.height):
            y = abs(row/scale - 450)
            fade = max(0, min(1, (y-37)/43, (426-y)/200))
            if break_for_caption:
                fade *= max(0, min(1, (abs(y-111) - (22 if compact else 16))/13))
            values.append(round(opacity * fade))
        ramp.putdata(values)
        mask.paste(0, (0, 0, *mask.size), ramp.point(lambda v: 255-v).resize(mask.size))
        frame.paste(color, (0, 0, *frame.size), mask)

    geometry([(0, -426), (0, 426)], gold, 1.1, 167, True)
    outer = 277
    for radius, color, alpha, stroke in zip(radii, (gold, jade, light),
                                             (236, 185, 230), (1.9, 1.5, 2.5)):
        r = outer * radius / radii[0]
        geometry([(0, -r), (r, 0), (0, r), (-r, 0), (0, -r)],
                 color, stroke, alpha, radius == radii[1])

    for sign in (-1, 1):
        y = sign * outer
        halo(0, y, 98, 98, gold, .34)
        halo(0, y, 128, 5, light, .76)
        jewel(0, y, 6, ivory)
        jewel(0, sign * 178, 4, jade)
    # Eight small glints from the incoming particles in .intro-nv-bit.
    for x, y in re.findall(r'\.intro-nv-bit\.b\d+ \{ --tx: (-?\d+)px; --ty: (-?\d+)px;', CSS):
        x, y = float(x) * 1.64, float(y) * 1.44
        halo(x, y, 19, 19, jade, .29)
        jewel(x, y, 2.6, jade)

    label('GAME SPACE', -111, 20 if compact else 16, 6, 650, jade)
    label('GUGUOVA', 0, 108 if compact else 91, 23, 720, ivory, glow=True)
    label('正在启动', 111, 32 if compact else 25, 6, 500, ivory)
    if compact:
        for sx in (-1, 1):
            for sy in (-1, 1):
                x, y = sx * (w/2 - 48), sy * 402
                line((x, y), (x-sx*43, y), gold, 155, 2)
                line((x, y), (x, y-sy*43), gold, 155, 2)
    return frame.resize((width, height), Image.Resampling.LANCZOS)


if __name__ == '__main__':
    render(640, 360, True).save(ROOT / 'build/startup-card.png', optimize=True)
    render(2048, 1280, False).save(ROOT / 'src/assets/startup.png', optimize=True)
