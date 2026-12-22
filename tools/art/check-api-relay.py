"""离线检查自绘 API 中转图标和桌面端稳定 id 映射。"""
from __future__ import annotations

import json
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
SVG = ROOT / "app/public/icons/api.svg"
META = ROOT / "tools/art/api-relay-icon.json"
DATA = ROOT / "app/src/data.ts"


def fail(message: str) -> None:
    print(f"FAIL {message}")
    raise SystemExit(1)


def main() -> None:
    if not SVG.is_file() or not META.is_file() or not DATA.is_file():
        fail("icon, metadata, or binding file is missing")

    try:
        root = ET.parse(SVG).getroot()
    except ET.ParseError as exc:
        fail(f"SVG XML parse error: {exc}")

    if root.tag.rsplit("}", 1)[-1] != "svg":
        fail("root element is not svg")
    if root.get("viewBox") != "0 0 24 24":
        fail("viewBox must be 0 0 24 24")
    if root.find("{http://www.w3.org/2000/svg}title") is None:
        fail("SVG title is missing")
    if root.find("{http://www.w3.org/2000/svg}desc") is None:
        fail("SVG description is missing")
    raw = SVG.read_text(encoding="utf-8")
    if re.search(r"(?:href|src)=[\"'](?:https?:|data:|//)", raw, re.IGNORECASE):
        fail("SVG contains an external or data URL")
    for size in (16, 24, 32):
        if not re.search(rf'width="{size}" height="{size}"', (ROOT / "tools/art/api-relay-icon-preview.html").read_text(encoding="utf-8")):
            fail(f"preview is missing {size}px sample")

    metadata = json.loads(META.read_text(encoding="utf-8"))
    if metadata.get("stableId") != "custom" or metadata.get("asset") != "app/public/icons/api.svg":
        fail("metadata does not map stable id custom to the local asset")
    binding = DATA.read_text(encoding="utf-8")
    if 'import relayIcon from "../public/icons/api.svg";' not in binding:
        fail("desktop binding does not import the local asset")
    if not re.search(r'custom:\s*\{[^\n]*icon:\s*relayIcon', binding):
        fail("custom stable id does not use relayIcon")
    if 'custom: { color:' not in binding:
        fail("custom stable id is missing")

    print("PASS API relay SVG, metadata, 16/24/32 preview, and custom binding")


if __name__ == "__main__":
    main()
