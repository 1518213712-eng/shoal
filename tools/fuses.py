"""关掉 Electron 里用不上、但能被别的进程拿来钻进应用的入口。

同一台电脑上的 agent 能起任何程序。应用要是认 NODE_OPTIONS 或 --inspect，它就能让应用替它跑代码，拿到对话口令。
这些开关写在 Electron 的程序里（官方叫 fuses），一个字节管一个：0 关 1 开。只认得出的版本才改，认不出就停下。
用法：python3 tools/fuses.py 鲨鱼池.app
"""
import sys
from pathlib import Path

MARK = b"dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX"
# 次序是 Electron 定的；RunAsNode 要留着，后台就是用它跑的
OFF = {2: "NODE_OPTIONS", 3: "--inspect"}
f = Path(sys.argv[1]) / "Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework"
data = bytearray(f.read_bytes())
at = data.find(MARK)
if at < 0 or data.find(MARK, at + 1) >= 0 or data[at + len(MARK)] != 1:
    sys.exit("认不出这个版本的 Electron 开关，没改")
wire = at + len(MARK) + 2
for i, name in OFF.items():
    if data[wire + i] not in b"01":
        sys.exit(f"{name} 的开关不对，没改")
    data[wire + i] = ord("0")
f.write_bytes(data)
print("关了：" + "、".join(OFF.values()) + f"；现在是 {bytes(data[wire:wire + data[wire - 1]]).decode()}")
