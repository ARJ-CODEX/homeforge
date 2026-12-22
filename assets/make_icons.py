#!/usr/bin/env python3
"""HomeForge icon generator — A.R.J (FORGE).

Distinctive flat 2D mark: a bold shiny-gold house whose doorway is a glossy
red warranty shield with a gold check, plus a four-point service spark above
the roof slope. Glossy black only inside the brand frame, transparent
outside it, no white or off-white anywhere. All meaningful artwork stays
inside the maskable safe zone (central 80% circle) and reads at 32px.
Rendered at 4x and downsampled for smooth edges.
"""
from PIL import Image, ImageChops, ImageDraw, ImageFont
import math
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
S = 1024          # design space
SS = 4            # supersampling factor
R = S * SS        # render size

GOLD = (212, 175, 55, 255)
GOLD_L = (248, 197, 66, 255)    # shiny gold highlight (never off-white)
GOLD_D = (138, 109, 31, 255)
RED = (217, 4, 41, 255)
RED_L = (255, 64, 82, 255)
RED_D = (122, 2, 24, 255)
BLACK = (11, 11, 15, 255)
BLACK_L = (42, 42, 51, 255)


def p(points):
    return [(x * SS, y * SS) for x, y in points]


def box(b):
    return [v * SS for v in b]


def w(v):
    return max(1, int(round(v * SS)))


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(4))


def vgrad(top, mid, bot):
    strip = Image.new('RGBA', (1, R))
    px = strip.load()
    for y in range(R):
        t = y / max(1, R - 1)
        px[0, y] = lerp(top, mid, t * 2) if t < .5 else lerp(mid, bot, (t - .5) * 2)
    return strip.resize((R, R))


def masked(shape_fn, top, mid, bot):
    mask = Image.new('L', (R, R), 0)
    shape_fn(ImageDraw.Draw(mask))
    out = Image.new('RGBA', (R, R), (0, 0, 0, 0))
    out.paste(vgrad(top, mid, bot), (0, 0), mask)
    return out


def shield_points(cx=512, top=452, half=152, bottom=798):
    """Warranty-shield outline: flat-ish curved top, sides sweeping to a point."""
    pts = []
    # top edge, gently arched (left corner -> right corner)
    for i in range(21):
        t = i / 20
        x = cx - half + 2 * half * t
        y = top + 26 * math.sin(math.pi * t) - 10
        pts.append((x, y))
    # right side: quadratic bezier corner -> bottom point
    p0, p1, p2 = (cx + half, top), (cx + half - 6, top + 210), (cx, bottom)
    for i in range(1, 31):
        t = i / 30
        x = (1 - t) ** 2 * p0[0] + 2 * (1 - t) * t * p1[0] + t ** 2 * p2[0]
        y = (1 - t) ** 2 * p0[1] + 2 * (1 - t) * t * p1[1] + t ** 2 * p2[1]
        pts.append((x, y))
    # left side mirrored back up
    p0, p1, p2 = (cx, bottom), (cx - half + 6, top + 210), (cx - half, top)
    for i in range(1, 30):
        t = i / 30
        x = (1 - t) ** 2 * p0[0] + 2 * (1 - t) * t * p1[0] + t ** 2 * p2[0]
        y = (1 - t) ** 2 * p0[1] + 2 * (1 - t) * t * p1[1] + t ** 2 * p2[1]
        pts.append((x, y))
    return pts


def scaled(pts, cx, cy, f):
    return [(cx + (x - cx) * f, cy + (y - cy) * f) for x, y in pts]


def spark_points(cx, cy, rv, rh, waist=0.20):
    """Four-point service spark (concave star)."""
    pts = []
    for ang, rad in [(-90, rv), (0, rh), (90, rv), (180, rh)]:
        a = math.radians(ang)
        pts.append((cx + rad * math.cos(a), cy + rad * math.sin(a)))
        a2 = math.radians(ang + 45)
        pts.append((cx + waist * rv * math.cos(a2), cy + waist * rv * math.sin(a2)))
    return pts


def draw_icon():
    # One complete framed mark for every purpose, including maskable:
    # transparent outside the brand frame, glossy black only inside it.
    # The frame (inset 112/1024, radius 184/1024) lies entirely inside a
    # full-canvas circle mask (farthest frame point ~0.479 of canvas
    # width from center, vs 0.5 circle radius), so circle, squircle, and
    # rounded-square launchers show the complete icon with no cropping.
    img = Image.new('RGBA', (R, R), (0, 0, 0, 0))
    inset, rad = 112, 184
    frame = masked(
        lambda dr: dr.rounded_rectangle(box([inset, inset, S - inset, S - inset]), w(rad), fill=255),
        BLACK_L, BLACK, BLACK)
    img.alpha_composite(frame)
    d = ImageDraw.Draw(img)
    d.rounded_rectangle(box([inset, inset, S - inset, S - inset]), w(rad), outline=GOLD, width=w(20))
    d.rounded_rectangle(box([inset + 26, inset + 26, S - inset - 26, S - inset - 26]),
                        w(rad - 26), outline=(120, 92, 28, 255), width=w(5))

    cx = 512
    # --- House: thick gold roof chevron + pillars + foundation bar ---
    roof = [(cx, 232), (782, 478), (694, 478), (cx, 330), (330, 478), (242, 478)]
    house_parts = lambda dr: (
        dr.polygon(p(roof), fill=255),
        dr.rectangle(box([330, 470, 394, 752]), fill=255),
        dr.rectangle(box([630, 470, 694, 752]), fill=255),
        dr.rounded_rectangle(box([300, 744, 724, 784]), w(20), fill=255),
    )
    img.alpha_composite(masked(house_parts, GOLD_L, GOLD, GOLD_D))
    d = ImageDraw.Draw(img)

    # --- Warranty shield as the doorway: gold rim, glossy red body ---
    shield = shield_points()
    d.polygon(p(scaled(shield, cx, 618, 1.065)), fill=GOLD)
    img.alpha_composite(masked(lambda dr: dr.polygon(p(shield), fill=255), RED_L, RED, RED_D))
    d = ImageDraw.Draw(img)
    # Bold gold check inside the shield (warranty confirmed / service done).
    check = [(434, 598), (494, 664), (598, 532)]
    d.line(p(check), fill=GOLD_L, width=w(46), joint='curve')
    for x, y in check:
        d.ellipse(box([x - 23, y - 23, x + 23, y + 23]), fill=GOLD_L)

    # --- Service spark above the right roof slope (gold, red core) ---
    spark = spark_points(716, 282, 84, 62)
    d.polygon(p(spark), fill=GOLD_L)
    d.polygon(p(scaled(spark, 716, 282, 0.42)), fill=RED)
    # Small companion spark, upper left, for balance at large sizes.
    d.polygon(p(spark_points(300, 300, 40, 30)), fill=RED_L)

    return clean_alpha(img.resize((S, S), Image.LANCZOS))


def clean_alpha(img):
    # Drop faint Lanczos halo (alpha <= 8) so pixels outside the brand
    # frame are strictly transparent, even at 16-32px favicon sizes.
    r, g, b, a = img.split()
    a = a.point(lambda v: 0 if v <= 8 else v)
    return Image.merge('RGBA', (r, g, b, a))

def resized(img, size):
    return clean_alpha(img.resize((size, size), Image.LANCZOS))

def make_maskable(icon, size=512):
    # Maskable icons must be opaque full-bleed: launchers mask them to
    # circle/squircle/rounded shapes, so transparency would show through
    # as holes. The complete framed mark is scaled down onto glossy
    # black so its farthest frame point (~0.478 of the mark's width
    # from center) stays inside the central 80% safe-zone circle
    # (radius 0.4 of canvas): 0.776 * 0.478 ~= 0.371 < 0.4, no cropping.
    canvas = Image.new('RGBA', (size, size), BLACK)
    inner = round(size * 0.776)
    canvas.alpha_composite(resized(icon, inner),
                           ((size - inner) // 2, (size - inner) // 2))
    return canvas


def save(img, name, size):
    resized(img, size).save(os.path.join(ROOT, name))
    print(name, size)


if __name__ == '__main__':
    icon = draw_icon()
    save(icon, 'icon-192.png', 192)
    save(icon, 'icon-512.png', 512)
    make_maskable(icon, 512).save(os.path.join(ROOT, 'icon-maskable-512.png'))
    print('icon-maskable-512.png', 512)  # opaque full-bleed, frame in safe zone
    save(icon, 'apple-touch-icon.png', 180)
    save(icon, 'assets/icon-1024.png', 1024)
    entries = [resized(icon, s) for s in (16, 24, 32, 48, 64, 128, 256)]
    entries[-1].save(os.path.join(ROOT, 'favicon.ico'), format='ICO',
                     append_images=entries[:-1])
    print('favicon.ico')
    # Launcher framing proof: unmasked + circle / squircle / rounded-square
    # masks at 192/96/64/48/32px over dark checker tiles (never white), so
    # transparency outside the frame and any cropping would be visible.
    # The masked columns mask the framed icon itself, with no filler.
    sizes = [192, 96, 64, 48, 32]
    kinds = ['original', 'circle', 'squircle', 'rounded']
    labels = ['Full icon (transparent)', 'Circle mask', 'Squircle mask', 'Rounded-square mask']
    proof = Image.new('RGBA', (4 * 300 + 110, 150 + 5 * 240 + 20), (18, 18, 24, 255))
    pd = ImageDraw.Draw(proof)
    try:
        font = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', 34)
        small = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 25)
    except Exception:
        font = small = ImageFont.load_default()
    pd.text((40, 30), 'HomeForge launcher framing proof', fill=(248, 197, 66), font=font)
    pd.text((40, 82), 'Complete framed icon - transparent outside frame - no mask cropping at any size',
            fill=(212, 175, 55), font=small)
    for col, label in enumerate(labels):
        pd.text((90 + col * 300 + 12, 122), label, fill=(248, 197, 66), font=small)
    for col, kind in enumerate(kinds):
        for row, size in enumerate(sizes):
            tile = resized(icon, size)
            x = 90 + col * 300 + (300 - size) // 2
            y = 170 + row * 240 + (240 - size) // 2
            for yy in range(y, y + size, 16):
                for xx in range(x, x + size, 16):
                    c = (34, 34, 44, 255) if ((xx // 16 + yy // 16) % 2 == 0) else (24, 24, 32, 255)
                    pd.rectangle([xx, yy, min(xx + 16, x + size), min(yy + 16, y + size)], fill=c)
            if kind != 'original':
                m = Image.new('L', (size, size), 0)
                md = ImageDraw.Draw(m)
                if kind == 'circle':
                    md.ellipse([0, 0, size - 1, size - 1], fill=255)
                elif kind == 'squircle':
                    md.rounded_rectangle([0, 0, size - 1, size - 1], int(size * .38), fill=255)
                else:
                    md.rounded_rectangle([0, 0, size - 1, size - 1], int(size * .22), fill=255)
                proof.paste(tile, (x, y), ImageChops.multiply(tile.split()[3], m))
            else:
                proof.alpha_composite(tile, (x, y))
            if col == 0:
                pd.text((24, y + size // 2 - 14), f'{size}px', fill=(212, 175, 55), font=small)
    proof.save(os.path.join(ROOT, 'assets/icon-framing-proof.png'))
    print('assets/icon-framing-proof.png')
