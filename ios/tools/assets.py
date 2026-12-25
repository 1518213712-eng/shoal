"""图标目录：各家的图标从 app/icons 来，应用图标和桌面版同一张脸、同一片点阵。用法：python3 ios/tools/assets.py
苹果要的应用图标是整张方图，圆角系统自己切。"""
import json
from pathlib import Path
from shutil import copyfile, rmtree
from PIL import Image, ImageChops, ImageDraw, ImageFilter

ios = Path(__file__).resolve().parent.parent
root = ios.parent
cat, faces = ios / "Shoal/Assets.xcassets", ios / "Shoal/Faces.xcassets"
for c in (cat, faces):
    if c.exists(): rmtree(c)
info = {"author": "xcode", "version": 1}
def write(folder, contents):
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "Contents.json").write_text(json.dumps({**contents, "info": info}, indent=2) + "\n")
write(cat, {})
# 小组件也用各家的图标，单独一份目录，不把整套图塞进去
write(faces, {})
for f in sorted((root / "app/icons").iterdir()):
    if f.suffix not in (".png", ".svg"): continue
    d = faces / f"face-{f.stem}.imageset"; d.mkdir(parents=True)
    copyfile(f, d / f.name)
    write(d, {"images": [{"idiom": "universal", "filename": f.name}], **({"properties": {"preserves-vector-representation": True}} if f.suffix == ".svg" else {})})
def color(hexa): return {"color-space": "srgb", "components": {"red": "0x" + hexa[0:2], "green": "0x" + hexa[2:4], "blue": "0x" + hexa[4:6], "alpha": "1.000"}}
write(cat / "LaunchWater.colorset", {"colors": [{"idiom": "universal", "color": color("F3F5FF")}, {"idiom": "universal", "appearances": [{"appearance": "luminosity", "value": "dark"}], "color": color("050918")}]})

S, k = 1024, 2
big = S * k
def icon(top, low, dots, glow, visor):
    base = Image.composite(Image.new("RGB", (big, big), low), Image.new("RGB", (big, big), top), Image.linear_gradient("L").resize((big, big)))
    d = ImageDraw.Draw(base)
    for y in range(20, S, 41):
        for x in range(20, S, 41):
            t = y / S
            d.rectangle([x * k, y * k, (x + 5) * k, (y + 5) * k], fill=tuple(int(a + (b - a) * t) for a, b in zip(*dots)))
    halo = Image.new("L", (big, big), 0)
    ImageDraw.Draw(halo).ellipse([190 * k, 110 * k, 930 * k, 850 * k], fill=150)
    base = Image.composite(Image.new("RGB", (big, big), glow), base, halo.filter(ImageFilter.GaussianBlur(120 * k)).point(lambda v: v * 0.62))
    face = Image.open(root / "app/person/bust-dark.webp").convert("RGBA")
    h = int(1060 * k); w = int(face.width * h / face.height)
    face = face.resize((w, h), Image.LANCZOS)
    layer = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    at = (int((S / 2 + 8) * k - w * 0.56), int(46 * k))
    layer.alpha_composite(face, (max(0, at[0]), at[1]), (max(0, -at[0]), 0))
    hot = Image.composite(layer.convert("L"), Image.new("L", (big, big), 0), layer.getchannel("A")).point(lambda v: 255 if v > 232 else 0)
    box = Image.new("L", (big, big), 0); ImageDraw.Draw(box).rectangle([440 * k, 360 * k, big, 660 * k], fill=255)
    hot = ImageChops.multiply(hot, box)
    for r, a in ((20, 1.6), (6, 1.2)):
        layer.alpha_composite(Image.merge("RGBA", [Image.new("L", (big, big), c) for c in visor] + [hot.filter(ImageFilter.GaussianBlur(r * k)).point(lambda v, a=a: min(255, int(v * a)))]))
    fade = Image.new("L", (big, big), 255); fd = ImageDraw.Draw(fade)
    for y in range(800, S + 1): fd.rectangle([0, y * k, big, (y + 1) * k], fill=int(255 * max(0, 1 - 0.75 * (y - 800) / (S - 800))))
    layer.putalpha(ImageChops.multiply(layer.getchannel("A"), fade))
    base = base.convert("RGBA"); base.alpha_composite(layer)
    return base.convert("RGB").resize((S, S), Image.LANCZOS)
d = cat / "AppIcon.appiconset"; d.mkdir()
icon("#2f4df0", "#070d33", ((96, 128, 255), (24, 36, 110)), "#5f86ff", (226, 240, 255)).save(d / "icon.png")
icon("#101a44", "#04060f", ((46, 62, 128), (16, 22, 52)), "#33509e", (226, 240, 255)).save(d / "icon-dark.png")
grey = icon("#26282e", "#050608", ((70, 74, 84), (24, 26, 32)), "#6c7480", (240, 240, 240)).convert("L"); grey.save(d / "icon-tinted.png")
size = {"idiom": "universal", "platform": "ios", "size": "1024x1024"}
write(d, {"images": [{**size, "filename": "icon.png"}, {**size, "filename": "icon-dark.png", "appearances": [{"appearance": "luminosity", "value": "dark"}]}, {**size, "filename": "icon-tinted.png", "appearances": [{"appearance": "luminosity", "value": "tinted"}]}]})
print("图标写好了")
