"""只拍 MoreGallery 的模拟器演示。每次拍一种语言和字号，两种明暗。"""
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from subprocess import run, check_output
import sys, re, time

device, language, size = sys.argv[1:4]
app = "io.github.1518213712-eng.shoal"
simctl = check_output(["xcrun", "--find", "simctl"], text=True).strip()
root = Path(__file__).resolve().parents[2] / "dist/ios/look/seven/more"
seen = set()


def sim(cmd, *args, check=True):
    run([simctl, cmd, device, *args], check=check, capture_output=True, timeout=20)


class Camera(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        found = re.fullmatch("/(dark|light)-([a-z]+)", self.path)
        if not found:
            self.send_error(400)
            return
        tone, scene = found.groups()
        folder = root / f"{language}-{tone}-{size}"
        folder.mkdir(parents=True, exist_ok=True)
        sim("io", "screenshot", "--type=png", str(folder / (scene + ".png")))
        seen.add(self.path)
        self.send_response(200)
        self.send_header("Content-Length", "0")
        self.end_headers()


with HTTPServer(("127.0.0.1", 0), Camera) as server:
    server.timeout = 12
    sim("terminate", app, check=False)
    sim("ui", "content_size", "accessibility-extra-extra-extra-large" if size == "max" else "large")
    try:
        en = language == "en"
        sim("launch", app, "-demo", "home", "-gallery", str(server.server_port), "-moreGallery",
            "-AppleLanguages", "(en)" if en else "(zh-Hans)", "-AppleLocale", "en_US" if en else "zh_CN")
        end = time.monotonic() + 110
        while len(seen) < 28 and time.monotonic() < end:
            before = len(seen)
            server.handle_request()
            if before == len(seen):
                break
        print(language, size, len(seen))
        if len(seen) != 28:
            raise RuntimeError("截图未收齐")
    finally:
        sim("terminate", app, check=False)
        sim("ui", "content_size", "large")
