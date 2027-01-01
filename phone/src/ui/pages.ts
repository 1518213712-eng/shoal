import { shift } from "../look/scene";
import { by, layer, button, t, tool } from "./base";
import { tokens } from "../gen";
import { look } from "../look/source";
import { calm } from "../theme";
export function pages(changed: (page: number) => void) {
  const app = by("app"), side = by("sidebar"), chat = by("chat"), screen = by("screen"), shade = by("shade");
  let x = 0, v = 0, target = 0, frame = 0, width = 0, drawer = 0;
  let finger: {
    id: number;
    from: number;
    start: number;
    y: number;
    last: number;
    time: number;
    moving: boolean;
  } | undefined;
  const point = () => target > 0 ? drawer : target < 0 ? -width : 0;
  function paint() {
    shift(x);
    chat.style.transform = "translate3d(" + (x > 0 ? x * .34 : x) + "px,0,0)";
    const opening=Math.max(0,Math.min(1,x/drawer));
    // 收着时多退一截，不然它的影子会漏进屏幕左边
    side.style.transform = "translate3d(" + ((opening-1)*(drawer+10) - 30*Math.max(0,1-opening*6)) + "px,0,0)";
    chat.style.opacity=String(1-opening*(1-look.hush.side));
    chat.style.filter=opening?"blur("+look.hush.blur*opening+"px)":"";
    screen.style.transform = "translate3d(" + (width + Math.min(x, 0)) + "px,0,0)";
    shade.style.pointerEvents = x > 0 ? "auto" : "none";
  }
  let wide = false, folded = false, full = false;
  const expand = button("", () => {
    full = !full;
    window.shoalFar?.full(full);
    go(-1);
  }, "expand");
  const collapse = tool("收起屏幕", "side", hide);
  function labels() {
    expand.textContent = t(full ? "退出全屏" : "放大");
    expand.setAttribute("aria-label", expand.textContent);
    collapse.title = t("收起屏幕");
    collapse.setAttribute("aria-label", collapse.title);
  }
  by("topbar").append(expand, collapse);
  function hide() {
    if (full) window.shoalFar?.full(false);
    full = false;
    folded = true;
    go(0);
  }
  function accessibility() {
    side.inert = wide ? full : target !== 1;
    screen.inert = wide ? folded : target !== -1;
    chat.inert = wide ? full : target !== 0;
  }
  function resize() {
    if (width === app.clientWidth) return;
    width = app.clientWidth;
    drawer = Math.min(tokens.drawer, width * tokens.fraction);
    const next = width >= 900;
    if (wide !== next) {
      wide = next;
      if (full && !wide) {
        window.shoalFar?.full(false);
        full = false;
      }
      go(target);
    }
    if (!wide) {
      side.style.width = drawer + "px";
      x = point();
      paint();
    }
  }
  function go(page: number) {
    cancelAnimationFrame(frame);
    side.style.opacity="";
    finger = undefined;
    if (page === -1) folded = false;
    if (full && page !== -1) {
      full = false;
      window.shoalFar?.full(false);
    }
    target = page;
    if (page === 0) document.dispatchEvent(new Event("preview"));
    accessibility();
    if (chat.inert && document.activeElement instanceof HTMLElement && chat.contains(document.activeElement))
      document.activeElement.blur();
    app.dataset.page = String(wide && !full ? 0 : page);
    app.dataset.layout = !wide ? "phone" : full ? "full" : folded ? "folded" : "wide";
    expand.hidden = !wide;
    collapse.hidden = !wide || full;
    labels();
    changed(wide ? (folded ? 0 : -1) : page);
    if (wide) {
      shift(0);
      v = 0;
      for (const node of [chat, side, screen]) node.style.transform = "";
      side.style.width = "";
      chat.style.opacity=chat.style.filter="";
      return;
    }
    let last = performance.now();
    const freq = Math.PI * 2 / tokens.spring.response;
    function tick(now: number) {
      let dt = Math.min(.05, (now - last) / 1000);
      last = now;
      while (dt > 0) {
        const step = Math.min(dt, 1 / 120);
        v += ((point() - x) * freq * freq - 2 * tokens.spring.damping * freq * v) * step;
        x += v * step;
        dt -= step;
      }
      if (calm() || Math.abs(point() - x) < .35 && Math.abs(v) < 8) {
        x = point();
        v = 0;
      }
      else
        frame = requestAnimationFrame(tick);
      paint();
    }
    if (calm() && x !== point())
      (page === 1 ? side : page === 0 ? chat : screen).animate([{ opacity: 0 }, { opacity: 1 }], tokens.fade);
    tick(last);
  }
  function finish(cancel = false) {
    const f = finger;
    finger = undefined;
    if (!f)
      return;
    if (performance.now() - f.time > 90)
      v = 0;
    const at = x + v * .16;
    go(cancel || !f.moving ? target : at > drawer * .45 && target !== -1 ? 1 : at < -width * .45 && target !== 1 ? -1 : 0);
  }
  app.addEventListener("touchstart", e => {
    if (wide) return;
    if (e.touches.length !== 1)
      return finish(true);
    const p = e.touches[0], left = p.clientX <= tokens.edge, right = p.clientX >= width - tokens.edge;
    if (!(left && target < 1 || right && target > -1) || !layer().hidden || !(by("status-layer").hidden) ||
      (e.target as Element).closest(".ask-bar,.sheet-layer,.pop-layer,.keybar,#game-keys"))
      return;
    cancelAnimationFrame(frame);
    finger = { id: p.identifier, from: x, start: p.clientX, last: p.clientX, y: p.clientY, time: performance.now(), moving: false };
    if (target === -1)
      e.stopPropagation();
  }, { capture: true, passive: true });
  app.addEventListener("touchmove", e => {
    if (!finger)
      return;
    const f = finger, p = e.touches[0], dx = p.clientX - f.start;
    if (p.identifier !== f.id || e.touches.length > 1)
      return finish(true);
    if (!f.moving && Math.abs(p.clientY - f.y) > Math.abs(dx) + 4)
      return finish(true);
    if (!f.moving && Math.abs(dx) < 4)
      return;
    f.moving = true;
    side.style.opacity="";
    e.preventDefault();
    e.stopPropagation();
    const now = performance.now();
    v = .4 * v + .6 * (p.clientX - f.last) * 1000 / Math.max(8, now - f.time);
    f.last = p.clientX;
    f.time = now;
    if (!calm()) {
      x = Math.min(drawer, Math.max(-width, f.from + dx));
      paint();
    }
    else
      x = f.from + dx;
  }, { capture: true, passive: false });
  app.addEventListener("touchend", () => finish(), true);
  app.addEventListener("touchcancel", () => finish(true), true);
  shade.onclick = () => go(0);
  document.addEventListener("cover", accessibility);
  window.addEventListener("resize", resize);
  resize();
  if (!wide) go(0);
  document.addEventListener("screen", () => go(-1));
  // 空闲时创建侧栏合成层和折射图，避免第一次触摸才生成。
  const warm = () => {
    if (wide || target || finger) return;
    side.style.willChange = "transform";
    // 首次合成前让浏览器实际绘制这一层。透明度为零或完全在视口外都会被剔除。
    side.style.opacity = ".002";
    side.style.transform = "translate3d(0,0,0)";
    requestAnimationFrame(()=>requestAnimationFrame(()=>{
      side.style.opacity="";
      if(!wide) paint();
    }));
  };
  if (typeof window.requestIdleCallback === "function") requestIdleCallback(warm);
  else setTimeout(warm, 100);
  return { go, labels, hide };
}
