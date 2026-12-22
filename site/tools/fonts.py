#!/usr/bin/env python3
"""按官网实际用字生成三个 WOFF2 子集。用法见 site/README.md。"""
import argparse
import os
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

site = Path(__file__).resolve().parents[1]
fonts = site.parent / "app/fonts"
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("noto", nargs="?", type=Path, default=os.environ.get("NOTO_SANS_SC"),
                    help="Noto Sans SC 可变字体路径，也可设 NOTO_SANS_SC")
args = parser.parse_args()
if not args.noto or not args.noto.is_file():
    parser.error("请从 https://github.com/google/fonts/tree/main/ofl/notosanssc 下载 "
                 "NotoSansSC[wght].ttf，传入文件路径或设置 NOTO_SANS_SC")

files = [site / "index.html", site / "release.json", *site.glob("src/*.ts"),
         *site.glob("src/*.css"), *site.glob("media/film/*.vtt")]
chars = set(range(32, 127))
for path in files:
    chars.update(ord(c) for c in path.read_text(encoding="utf-8") if ord(c) >= 32)


def save_subset(src, name):
    font = TTFont(src, recalcTimestamp=False)
    if name == "notosanssc":
        # 源字体缺少菜单符号，沿用同一字体中的三横线字形。
        for table in font["cmap"].tables:
            if table.isUnicode() and ord("≡") in table.cmap:
                table.cmap.setdefault(ord("☰"), table.cmap[ord("≡")])
        # 弯引号在这套字体里默认占一个汉字宽，英文的撇号会空出一大截；换成它自带的半角字形。
        # 中文用的是「」，不受影响。
        gsub = font["GSUB"].table
        narrow = {}
        for record in gsub.FeatureList.FeatureRecord:
            if record.FeatureTag == "pwid":
                for index in record.Feature.LookupListIndex:
                    for sub in gsub.LookupList.Lookup[index].SubTable:
                        narrow.update(getattr(getattr(sub, "ExtSubTable", sub), "mapping", {}))
        for table in font["cmap"].tables:
            if table.isUnicode():
                for mark in map(ord, "‘’“”"):
                    if table.cmap.get(mark) in narrow:
                        table.cmap[mark] = narrow[table.cmap[mark]]
    options = subset.Options()
    options.layout_features = ["*"]
    options.name_IDs = [0, 1, 2, 3, 4, 5, 6, 7, 13, 14, 16, 17]
    cutter = subset.Subsetter(options=options)
    cutter.populate(unicodes=chars)
    cutter.subset(font)
    if name == "notosanssc":
        instantiateVariableFont(font, {"wght": 400}, inplace=True, updateFontNames=True)
    font.flavor = "woff2"
    font.save(site / "fonts" / f"{name}-subset.woff2")
    print(name, len(font.getBestCmap()), "个字符")


save_subset(args.noto, "notosanssc")
save_subset(fonts / "shoalserif-400.woff2", "shoalserif")
save_subset(fonts / "jetbrainsmono.woff2", "jetbrainsmono")
