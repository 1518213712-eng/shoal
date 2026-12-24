"""只取模拟器截图。正文和副文分别在字画上下留出的窄带里找最差背景。"""
from pathlib import Path
import numpy as np
from PIL import Image
root=Path("dist/ios/look/two")
def pixels(path):
    return np.asarray(Image.open(path).convert("RGB"))
def region(rgb,rect):
    x,y,r,b=map(lambda v: round(v*rgb.shape[1]/390),rect)
    return rgb[y:b,x:r]
def luma(px):
    f=px.astype(np.float64)/255
    return np.where(f<=.04045,f/12.92,((f+.055)/1.055)**2.4) @ [.2126,.7152,.0722]
checks = []
for path in sorted((root/"waters").glob("live-*.png")):
    frames=[pixels(path)]
    other=root/"exposure"/path.name
    if other.exists(): frames.append(pixels(other))
    dark="-dark-" in path.name
    for kind,colors,rects in [
        ("body",("f3f5f8","0d1014"),[(18,193,301,198),(18,220,301,224),(43,274,174,277)]),
        ("small",("ced5dc","38414b"),[(40,223,84,225),(40,245,84,248),(43,295,174,298),(44,315,174,317)])]:
        ink=bytes.fromhex(colors[0 if dark else 1])
        fg=luma(np.array(list(ink)))
        bg=np.concatenate([luma(region(rgb,box)).flatten() for rgb in frames for box in rects])
        ratios=(np.maximum(fg,bg)+.05)/(np.minimum(fg,bg)+.05)
        checks.append((round(float(ratios.min()),3),path.stem,kind,round(float(bg.min()),4),round(float(bg.max()),4)))
for check in sorted(checks): print(*check)
for mode in ["water-live","calm"]:
    for path in sorted((root/mode).glob("*-b.png")):
        box={"menu":(4,255,15,456),"guide":(1,230,13,502),"paste":(12,470,360,600),"home":(3,190,18,414),"asks":(2,265,14,480),"scan":(83,49,300,87),"touch":(64,560,320,708),"sidebar":(349,250,380,400),"first":(15,140,375,320),"settings":(1,170,14,620),"computer":(1,201,15,620),"live":(22,705,370,730),"compose":(2,264,14,629)}[path.name.split("-")[0]]
        a=region(pixels(path),box)
        b=region(pixels(path.with_name(path.name.replace("-b.png",".png"))),box)
        print(mode,path.stem,int(np.count_nonzero((a!=b).any(axis=-1))),a.shape[0]*a.shape[1])
