"""Rasterize the selected cubic SVG paths deterministically using the stdlib."""
from pathlib import Path
import math
import re
import struct
import xml.etree.ElementTree as ET
import zlib

root = Path(__file__).resolve().parent.parent
svg = ET.parse(root / 'media/xedoc-icon-E.svg').getroot()
size, supersample = 128, 4
side = size * supersample
pixels = [None] * (side * side)
background, accent = (38, 38, 36), (217, 119, 87)
corner = 24 * supersample
for y in range(side):
    for x in range(side):
        cx = min(max(x + .5, corner), side - corner)
        cy = min(max(y + .5, corner), side - corner)
        if (x + .5 - cx) ** 2 + (y + .5 - cy) ** 2 <= corner ** 2:
            pixels[y * side + x] = background
scale, offset = 4 * supersample, 16 * supersample
radius = float(svg.attrib['stroke-width']) * scale / 2
for path in svg.findall('{http://www.w3.org/2000/svg}path'):
    assert re.fullmatch(r'M[\d. -]+c[\d. -]+', path.attrib['d']), 'Unexpected selected icon path'
    x0, y0, dx1, dy1, dx2, dy2, dx3, dy3 = map(float, re.findall(r'-?\d+(?:\.\d+)?', path.attrib['d']))
    for step in range(401):
        t = step / 400
        u = 1 - t
        x = offset + scale * (u**3 * x0 + 3*u*u*t*(x0+dx1) + 3*u*t*t*(x0+dx2) + t**3*(x0+dx3))
        y = offset + scale * (u**3 * y0 + 3*u*u*t*(y0+dy1) + 3*u*t*t*(y0+dy2) + t**3*(y0+dy3))
        for py in range(max(0, math.floor(y-radius)), min(side, math.ceil(y+radius))):
            for px in range(max(0, math.floor(x-radius)), min(side, math.ceil(x+radius))):
                if (px+.5-x)**2 + (py+.5-y)**2 <= radius**2:
                    pixels[py * side + px] = accent
raw = bytearray()
for y in range(size):
    raw.append(0)
    for x in range(size):
        samples = [pixels[(y*supersample+dy)*side+x*supersample+dx] for dy in range(supersample) for dx in range(supersample)]
        samples = [p for p in samples if p is not None]
        raw.extend([round(sum(p[c] for p in samples)/len(samples)) if samples else 0 for c in range(3)] + [round(255*len(samples)/(supersample**2))])
def chunk(kind, data):
    return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data) & 0xffffffff)
png = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b'')
(root / 'media/xedoc-icon.png').write_bytes(png)
print('Rendered selected icon E: media/xedoc-icon.png (128x128)')
