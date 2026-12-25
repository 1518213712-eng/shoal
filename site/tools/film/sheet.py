"""把检查图拼成一张：每半小节一格，一小节两格，左上角写小节和帧号。"""
import sys
from pathlib import Path
from PIL import Image, ImageDraw
name, kind, frames = sys.argv[1], sys.argv[2], [int(x) for x in sys.argv[3].split(',')]
root = Path('dist/film')
w, h, cols = (384, 216, 6) if name.startswith('wide') else (216, 384, 11)
sheet = Image.new('RGB', (cols*(w+4), -(-len(frames)//cols)*(h+4)), '#000')
for i, f in enumerate(frames):
    m = Image.open(root/name/f'{kind}{f}.jpg').convert('RGB').resize((w, h), Image.LANCZOS)
    ImageDraw.Draw(m).text((4, 3), f'{f//56+1} | {f}', fill='#ffe', stroke_width=2, stroke_fill='#000')
    sheet.paste(m, (i % cols*(w+4), i//cols*(h+4)))
sheet.save(root/f'{name}-sheet.jpg', quality=90)
