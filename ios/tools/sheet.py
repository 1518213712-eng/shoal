"""把截图拼成一张。用法：python3 sheet.py 输出.jpg 每行高度 宽度 图…"""
import sys
from pathlib import Path
from PIL import Image, ImageDraw
out, row, width, files = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), sys.argv[4:]
gap, x, y, line, lines = 16, 0, 0, [], []
for f in files:
    i = Image.open(f).convert("RGB"); i = i.resize((round(i.width * row / i.height), row), Image.LANCZOS)
    if line and sum(a.width + gap for a, _ in line) + i.width + gap > width: lines.append(line); line = []
    line.append((i, Path(f).stem))
lines.append(line)
used = max(sum(i.width + gap for i, _ in l) + gap for l in lines)
sheet = Image.new("RGB", (min(width, used), len(lines) * (row + 30) + gap), "#30343c"); d = ImageDraw.Draw(sheet)
for n, l in enumerate(lines):
    x = gap
    for i, name in l:
        sheet.paste(i, (x, gap + n * (row + 30))); d.text((x, gap + n * (row + 30) + row + 6), name, fill="#c8ccd4"); x += i.width + gap
Path(out).parent.mkdir(parents=True, exist_ok=True)
sheet.save(out, quality=88); print(sheet.size)
