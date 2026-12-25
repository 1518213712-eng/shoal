#!/usr/bin/env python3
"""屏里正文用的衬线体、代码用的等宽体，按录像里真出现的字裁小。录像重录以后跑一遍：python3 site/src/live/fonts.py

来访者自己打的字不在里面，落到系统字体上，照样看得见。"""
import re
from pathlib import Path
from fontTools import subset
from fontTools.ttLib import TTFont

here = Path(__file__).resolve().parent
fonts = here.parents[2] / "app/fonts"
chars = set(range(32, 127)) | set(range(0xA0, 0x180)) | {ord(c) for c in "–—‘’“”…·•、。，：；？！（）《》「」『』【】→←↑↓×÷≤≥✓"}
for f in here.glob("*.json"):
    chars |= {ord(c) for c in f.read_text("utf-8") if ord(c) >= 32}
for f in [here / "world.ts", here / "brain.ts"]:  # 只要界面上会出现的那几句，注释不算
    chars |= {ord(c) for q in re.findall(r"""["`][^"`\n]*["`]""", f.read_text("utf-8")) for c in q}
(here / "fonts").mkdir(exist_ok=True)
for source, name in [("source/shoalserif-400.woff2", "serif-400"), ("source/shoalserif-600.woff2", "serif-600"), ("jetbrainsmono.woff2", "mono")]:
    font = TTFont(fonts / source, recalcTimestamp=False)
    # pwid：界面上西文段落用比例宽度的弯引号，丢了它英文里的引号两边会空出一截
    options = subset.Options(hinting=False, layout_features=["kern", "liga", "calt", "tnum", "mark", "pwid"])
    cutter = subset.Subsetter(options=options)
    cutter.populate(unicodes=chars)
    cutter.subset(font)
    font.flavor = "woff2"
    font.save(here / "fonts" / f"{name}.woff2")
    print(name, len(font.getBestCmap()), "个字", (here / "fonts" / f"{name}.woff2").stat().st_size, "字节")
