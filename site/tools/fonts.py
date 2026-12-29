#!/usr/bin/env python3
"""按官网实际用字生成 WOFF2 子集。"""
from pathlib import Path
from shutil import copyfile
from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

site = Path(__file__).resolve().parents[1]
src = site.parent / "dist/fonts-src"
dest = site / "fonts"
files = [site / "index.html", site / "release.json", site / "changelog.json", site / "src/page/changelog.mjs", *site.glob("src/*.ts"), *site.glob("src/page/*.ts"),
         *site.glob("src/*.css"), *site.glob("media/film/*.vtt")]
chars = set(range(32, 127))
for path in files:
    chars.update(ord(c) for c in path.read_text(encoding="utf-8") if ord(c) >= 32)


def save_subset(source, name, axes=None):
    font = TTFont(source, recalcTimestamp=False)
    options = subset.Options()
    options.name_IDs = [0, 1, 2, 3, 4, 5, 6, 7, 13, 14, 16, 17]
    cutter = subset.Subsetter(options=options)
    cutter.populate(unicodes=chars)
    cutter.subset(font)
    if axes:
        instantiateVariableFont(font, axes, inplace=True)
    font.flavor = "woff2"
    target = dest / f"{name}-subset.woff2"
    font.save(target)
    print(name, len(font.getBestCmap()), "个字符", target.stat().st_size, "字节")


for folder, family in [("noto", "NotoSansSC")]:
    license_file = src / folder / "OFL.txt"
    if license_file.exists():
        copyfile(license_file, dest / f"{family}-OFL.txt")
    elif not (dest / f"{family}-OFL.txt").exists():
        raise FileNotFoundError(license_file)

for weight in [400, 600]:
    save_subset(next((src / "noto").glob("*.ttf")), "notosanssc" if weight == 400 else "notosanssc600", {"wght": weight})
save_subset(site.parent / "app/fonts/jetbrainsmono.woff2", "jetbrainsmono")
total = sum(p.stat().st_size for p in dest.glob("*.woff2"))
print("合计", total)
if total > 400000:
    raise SystemExit("字体超过 400 KB")
