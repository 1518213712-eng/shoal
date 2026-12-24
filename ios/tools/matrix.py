"""调试版由 Gallery 换页，只接本机随机端口的演示截图信号。"""
from http.server import BaseHTTPRequestHandler,HTTPServer
from pathlib import Path
from subprocess import run,check_output
import sys,time,re
device,mode=sys.argv[1:3]
app="io.github.1518213712-eng.shoal"
simctl=check_output(["xcrun","--find","simctl"],text=True).strip()
def sim(cmd,*args,check=True):
    run([simctl,cmd,device,*args],check=check,capture_output=True,timeout=35)
folder=Path("dist/ios/look/four" if "--round4" in sys.argv else "dist/ios/look/three")/mode
folder.mkdir(parents=True,exist_ok=True)
(folder.parent/"exposure").mkdir(exist_ok=True)
class Camera(BaseHTTPRequestHandler):
    def log_message(self,*args): pass
    def do_GET(self):
        name=self.path[1:]
        if not re.fullmatch("[a-z-]+",name):
            self.send_error(400)
            return
        if "--round4" in sys.argv and name.startswith(("windows-", "asks-", "menu-")):
            time.sleep(1.5)
        if "--four" not in sys.argv or name.split("-")[0] in ["live","sidebar","menu","asks","touch"]:
            sim("io","screenshot","--type=png",str(folder/(name+".png")))
        if (mode in ("waters","compare") and name.startswith(("live-","sidebar-","menu-","asks-","compose-")) or mode in ["water-live","calm"]) and name.split("-")[0] in ["live","sidebar","settings","computer","first","compose","asks","scan","touch","paste","guide","home","menu"]:
            time.sleep(1)
            sim("io","screenshot","--type=png",str((folder if mode not in ("waters","compare") else folder.parent/"exposure")/(name+("-b" if mode not in ("waters","compare") else "")+".png")))
        seen.add(name)
        self.send_response(200)
        self.send_header("Content-Length","0")
        self.end_headers()
seen=set()
with HTTPServer(("127.0.0.1",0),Camera) as server:
    server.timeout=30
    sim("terminate",app,check=False)
    sim("ui","content_size","accessibility-extra-extra-extra-large" if "max" in mode else "large")
    sim("ui","increase_contrast","enabled" if mode=="contrast" else "disabled")
    try:
        args=["-"+mode] if mode in ["calm","solid","waters","round1","compare"] else []
        if mode.endswith("four"): args=["-four"]
        if "--windows" in sys.argv: args=["-four","-windowsOnly"]
        en=mode.startswith("en")
        sim("launch",app,"-demo","home","-gallery",str(server.server_port),"-AppleLanguages","(en)" if en else "(zh-Hans)","-AppleLocale","en_US" if en else "zh_CN",*args)
        while len(seen)<(3 if "--windows" in sys.argv else 9 if mode.endswith("four") else 18 if mode=="compare" else 38 if mode=="waters" else 14 if mode=="round1" else 13):
            before=len(seen)
            server.handle_request()
            if before==len(seen): raise RuntimeError(f"截图信号超时 {before}")
        print(mode,len(seen))
    finally:
        sim("terminate",app,check=False)
        sim("ui","content_size","large")
        sim("ui","increase_contrast","disabled")
