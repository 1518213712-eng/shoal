"""检查解包后的资源、可执行文件和内嵌框架。"""
from pathlib import Path
from subprocess import run, check_output
import hashlib, plistlib, re, sys
root = Path(sys.argv[1])
info = plistlib.loads((root/"Info.plist").read_bytes())
font_sums = {
    "ShoalSerif-400.otf": "65e67e54f5701a5bfd0708033d7caaee6b7fb9cd5b32765aaeb2f38cd696f4ad",
    "ShoalSerif-600.otf": "727103b92569aa99b26c4b9582eb876b759cd84b589bd6a14eff856c03174797",
}
fonts = set(font_sums)
assert set(info["UIAppFonts"])==fonts and all((root/f).is_file() for f in fonts|{"ShoalSerif-OFL.txt"})
print("构建号",info["CFBundleVersion"])
mails = re.compile(rb"[A-Za-z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}")
for f in root.rglob("*"):
    assert f.name in fonts or f.suffix.lower() not in {".otf",".ttf",".ttc",".woff",".woff2",".mobileprovision"}
    if not f.is_file():
        continue
    data = f.read_bytes()
    for needle in ["/Users/","/private/var/folders/","ShoalSC-Black","ShoalLatin-ExtraBold"]:
        assert all(needle.encode(enc) not in data for enc in ["ascii","utf-16le","utf-16be"]), f.name
    # 两份字库的二进制偏移表恰好有形似邮箱的字节。只认逐字节一致的两份。
    if f.name in fonts:
        assert hashlib.sha256(data).hexdigest()==font_sums[f.name], f.name
        continue
    for enc in ["ascii","utf-16le","utf-16be"]:
        content = data if enc=="ascii" else data.decode(enc,errors="ignore").encode("ascii",errors="replace")
        for address in set(mails.findall(content)):
            # 签名清单里列着图标的文件名，AppIcon60x60@2x.png 长得像邮箱
            if f.name == "CodeResources" and re.fullmatch(rb"[A-Za-z0-9]+@[23]x\.png", address):
                continue
            # WebRTC 内嵌的上游作者署名必须保留，只接受这一处。
            assert f.name == "WebRTC" and address == b"appro@openssl.org" and b"CRYPTOGAMS by <"+address+b">" in data, f.name
            print("WebRTC 含 OpenSSL 作者署名邮箱")
    if data.startswith((b"\xcf\xfa\xed\xfe", b"\xca\xfe\xba\xbe", b"\xca\xfe\xba\xbf")):
        assert check_output(["lipo","-archs",f]).strip()==b"arm64"
        # 只许是临时签名：没有证书，也没有团队号
        seal = run(["codesign","-dvv",f], capture_output=True, text=True).stderr
        assert "Signature=adhoc" in seal and "TeamIdentifier=not set" in seal and "Authority=" not in seal, f.name
        print(f.name,"arm64 临时签名")
print("仅两款衬线字重，无本机路径和开发者邮箱")
