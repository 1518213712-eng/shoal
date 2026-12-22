"""应用图标：人物的头像放在一块近黑的水里，面罩那道光照亮边缘。用法：python3 tools/icon.py 输出.png"""
import sys
from pathlib import Path
from PIL import Image, ImageChops, ImageDraw, ImageFilter

root = Path(__file__).resolve().parent.parent
S, M, R = 1024, 100, 186  # 苹果的图标格：824 的圆角方块，四周留 100
k = 2
big = S * k

def rounded(inset=0):
    m = Image.new("L", (big, big), 0)
    ImageDraw.Draw(m).rounded_rectangle([(M + inset) * k, (M + inset) * k, (S - M - inset) * k, (S - M - inset) * k], (R - inset) * k, fill=255)
    return m

# 底：上面亮一点、下面沉进黑里
grad = Image.linear_gradient("L").resize((big, big))
base = Image.composite(Image.new("RGB", (big, big), "#07080b"), Image.new("RGB", (big, big), "#1c222b"), grad)
# 水里的点阵
d = ImageDraw.Draw(base)
for y in range(M + 30, S - M, 34):
    for x in range(M + 30, S - M, 34):
        v = int(58 - 30 * (y - M) / (S - 2 * M))
        d.rectangle([x * k, y * k, (x + 4) * k, (y + 4) * k], fill=(v, v + 6, v + 14))
# 背后一团光，把轮廓托出来
glow = Image.new("L", (big, big), 0)
ImageDraw.Draw(glow).ellipse([250 * k, 190 * k, 880 * k, 820 * k], fill=120)
base = Image.composite(Image.new("RGB", (big, big), "#6f8197"), base, glow.filter(ImageFilter.GaussianBlur(110 * k)).point(lambda v: v * 0.3))

face = Image.open(root / "app/person/bust-dark.webp").convert("RGBA")
h = int(930 * k); w = int(face.width * h / face.height)
face = face.resize((w, h), Image.LANCZOS)
layer = Image.new("RGBA", (big, big), (0, 0, 0, 0))
layer.alpha_composite(face, (max(0, int((S / 2 + 6) * k - w * 0.56)), int((M + 62) * k)))
# 面罩和衣领的光晕开一点，缩到 32 像素也看得见那道线
hot = Image.composite(layer.convert("L"), Image.new("L", (big, big), 0), layer.getchannel("A")).point(lambda v: 255 if v > 232 else 0)
box = Image.new("L", (big, big), 0); ImageDraw.Draw(box).rectangle([470 * k, 400 * k, 900 * k, 600 * k], fill=255)
hot = ImageChops.multiply(hot, box)
for r, a in ((16, 1.5), (5, 1.2)):
    layer.alpha_composite(Image.merge("RGBA", [Image.new("L", (big, big), c) for c in (226, 240, 255)] + [hot.filter(ImageFilter.GaussianBlur(r * k)).point(lambda v, a=a: min(255, int(v * a)))]))
# 肩膀往下沉进黑里
fade = Image.new("L", (big, big), 255)
fd = ImageDraw.Draw(fade)
for y in range(720, S - M + 1):
    fd.rectangle([0, y * k, big, (y + 1) * k], fill=int(255 * max(0, 1 - (y - 720) / (S - M - 720)) ** 0.8))
layer.putalpha(ImageChops.multiply(layer.getchannel("A"), fade))
base = base.convert("RGBA"); base.alpha_composite(layer)
# 边缘一圈细光，和应用里的玻璃一样
rim = ImageChops.subtract(rounded(), rounded(3)); shine = Image.linear_gradient("L").transpose(Image.FLIP_TOP_BOTTOM).resize((big, big)).point(lambda v: 30 + v * 0.45)
base.alpha_composite(Image.merge("RGBA", [Image.new("L", (big, big), 255)] * 3 + [ImageChops.multiply(rim, shine)]))
out = Image.new("RGBA", (big, big), (0, 0, 0, 0))
shadow = Image.new("RGBA", (big, big), (0, 0, 0, 0)); shadow.putalpha(rounded().filter(ImageFilter.GaussianBlur(10 * k)).point(lambda v: v * 0.4))
out.alpha_composite(shadow, (0, 8 * k)); out.paste(base, (0, 0), rounded())
out.resize((S, S), Image.LANCZOS).save(sys.argv[1])
