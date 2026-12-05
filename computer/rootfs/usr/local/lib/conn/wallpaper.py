#!/usr/bin/env python3
"""The computer's wallpaper, drawn once while the image builds.

A dark vertical gradient with two soft glows, one of the accent blue up and
to the left, one cooler and fainter low on the right, so the desktop reads as
lit rather than flat and the dock and windows still stand off it. Written
with nothing but the standard library: a PNG is a few chunks around a zlib
stream, and the image already carries python3 for websockify.

A little noise is mixed in before rounding to 8 bits. Without it a gradient
this dark shows bands, and VNC's compression makes them worse.

    wallpaper.py OUT.png WIDTH HEIGHT
"""
import math
import random
import struct
import sys
import zlib

TOP = (0x10, 0x16, 0x24)
BOTTOM = (0x09, 0x0c, 0x13)
# (centre x, centre y, radius) as fractions of the width, then colour and strength.
GLOWS = [
    ((0.28, 0.22, 0.62), (0x60, 0xa5, 0xfa), 0.16),
    ((0.86, 0.92, 0.55), (0x81, 0x8c, 0xf8), 0.09),
]


def pixel(x, y, w, h, rnd):
    t = y / (h - 1)
    c = [TOP[i] + (BOTTOM[i] - TOP[i]) * t for i in range(3)]
    for (gx, gy, gr), colour, strength in GLOWS:
        dx = x / w - gx
        dy = (y / w) - gy * h / w
        d = math.sqrt(dx * dx + dy * dy) / gr
        if d < 1:
            # Smoothstep falloff squared: no visible edge where the glow ends.
            f = 1 - d
            a = strength * f * f * (3 - 2 * f)
            c = [c[i] + (colour[i] - c[i]) * a for i in range(3)]
    n = rnd() - 0.5
    return bytes(max(0, min(255, int(v + n + 0.5))) for v in c)


def main():
    out, w, h = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
    # Seeded, so every build draws the same picture and the layer caches.
    rnd = random.Random(1280800).random
    raw = bytearray()
    for y in range(h):
        raw.append(0)  # filter: none
        for x in range(w):
            raw += pixel(x, y, w, h, rnd)

    def chunk(kind, data):
        body = kind + data
        return struct.pack('>I', len(data)) + body + struct.pack('>I', zlib.crc32(body) & 0xffffffff)

    png = b'\x89PNG\r\n\x1a\n'
    png += chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0))
    png += chunk(b'IDAT', zlib.compress(bytes(raw), 9))
    png += chunk(b'IEND', b'')
    with open(out, 'wb') as f:
        f.write(png)


if __name__ == '__main__':
    main()
