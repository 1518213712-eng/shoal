"""桌面特写和手机网页并排：左桌面、右网页，每格写明是哪处。先跑 safari.mjs 出图。"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
out = Path('dist/pocket/three')
font = ImageFont.truetype('/System/Library/Fonts/STHeiti Medium.ttc', 26)
# 桌面第几张、是哪处、网页哪一页、从哪截到哪（三倍图的像素）
rows = [
    (1, '左边栏顶上', 'sidebar', 200, 1040), (2, '选中的对话和子任务', 'sidebar', 1130, 1890), (3, '额度和底部入口', 'sidebar', 1870, 2300),
    (4, '水面线从面板后面穿过', 'chat', 170, 480), (5, '派出去的活', 'chat', 920, 2090), (6, '回复', 'chat', 650, 870),
    (7, '输入框', 'composer', 800, 1330), (8, '待确认', 'ask', 1170, 2110), (9, '设置（桌面这张是珊瑚礁）', 'settings', 350, 2310),
]
wide, gap = 760, 24
def fit(im):
    return im.resize((wide, round(im.height * wide / im.width)), Image.Resampling.LANCZOS)
for mode, day in [('night', ''), ('day', 'day-')]:
    ink, back = ('#e0eeff', '#0b1020') if mode == 'night' else ('#132339', '#edf3ff')
    cells = []
    for n, name, page, top, bottom in rows:
        desk = Image.open(next(Path('dist/look-ref').glob(f'{mode}-{n}-*.jpg'))).convert('RGB')
        web = Image.open(out / f'safari-{day}{page}.png').convert('RGB')
        cells.append((name, fit(desk), fit(web.crop((0, top, web.width, bottom)))))
    sheet = Image.new('RGB', (wide * 2 + gap * 3, sum(max(a.height, b.height) + 64 for _, a, b in cells) + gap), back)
    draw, y = ImageDraw.Draw(sheet), gap
    for name, desk, web in cells:
        for x, side, im in [(gap, '桌面', desk), (gap * 2 + wide, '网页', web)]:
            draw.text((x, y), f'{side} · {name}', ink, font=font)
            sheet.paste(im, (x, y + 40))
        y += max(desk.height, web.height) + 64
    sheet.save(out / f'compare-{mode}.jpg', quality=92)
