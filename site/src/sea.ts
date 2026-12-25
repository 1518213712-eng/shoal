// 一个循环管全部：滚到哪一章、两块屏在哪、水有多深、鱼在干什么。
import { createOcean, type Fish, type Ring, type Shade } from "./ocean";
import { glass, canRefract } from "../../app/src/glass";
import type { Hue } from "../../shared/waters";
import { live, type LiveEvent, type Scene } from "./live";
import { lang, SIX, t } from "./i18n";
import { still } from "./prefs";
import { VENDORS } from "./vendors";
import { blend, paint, pick, shade } from "./page/theme";
import { CAMERA, Trip, between, clamp, fish, giant, lerp, smooth, who, type Pose, type Pt, type View } from "./page/school";
import { CHAPTERS, createStage } from "./page/stage";
import { createParade, march } from "./page/parade";
import { createNight, hueAt, minuteAt, outAt, tintAt } from "./page/night";

const $ = <T extends HTMLElement>(q: string) => document.querySelector<T>(q)!;
const root = document.documentElement;
type Chap = "hero" | "night" | "phone" | "app" | "others" | "nod" | "film" | "fleet" | "download" | "faq";
const ORDER: Chap[] = ["hero", "night", "phone", "app", "others", "nod", "film", "fleet", "download", "faq"];
const APP = 3, OTHERS = 4, NOD = 5, FLEET = 7, DOWN = 8;

export function initSea() {
  const show = root.classList.contains("show"), far = $<HTMLCanvasElement>("#far"), near = $<HTMLCanvasElement>("#near"), brand = $("#brand");
  let back: ReturnType<typeof createOcean> = null, front: ReturnType<typeof createOcean> = null;
  try { back = createOcean(far, { layer: show ? "far" : "all" }); front = show ? createOcean(near, { layer: "near" }) : null; } catch { back = null; }
  if (!back || (show && !front)) { root.classList.remove("alive", "show"); root.classList.add("calm"); return null; }
  if (!show) near.remove();
  const stage = show ? createStage($("#show")) : null;
  const sections = ORDER.map((id) => document.getElementById(id)!), panes = CHAPTERS.map((id) => document.querySelector<HTMLElement>(`#${id} .pane`)!);
  const night = createNight($<HTMLCanvasElement>("#clock"), $<HTMLCanvasElement>(".course canvas"), $(".course ol"), $(".log"));
  let w = 0, h = 0, m = 0, small = false, stops: { from: number; to: number }[] = [], born = performance.now(), raf = 0, prev = 0, lastMove = 0;

  // ---- 屏里的真软件 ----
  const macBox = $("#mac .live"), phoneBox = $("#phone-dev .live"), otherBox = $("#other .live");
  const screens = live(show ? { mac: macBox, phone: phoneBox, other: otherBox } : { phone: phoneBox }, { lang: lang(), water: pick.hue, night: pick.night });
  /** 屏里真有东西了没有：空壳什么都不画，静图留着。 */
  const real = () => !!(phoneBox.childElementCount || macBox.childElementCount);
  let running = true;
  let rolled = -1e9, glided = false; addEventListener("scroll", () => { rolled = performance.now(); }, { passive: true });
  const run = (on: boolean) => { if (on === running) return; running = on; if (on) screens.resume(); else screens.pause(); };
  const stills = (mac: string, phone: string, other = "mac-typed") => {
    if (real()) return;
    for (const [sel, name] of [["#mac", mac], ["#phone-dev", phone], ["#other", other]] as const) {
      if (!show && sel !== "#phone-dev") continue;
      const img = $<HTMLImageElement>(sel + " .scr .still"), src = still(name); if (img.getAttribute("src") === src) continue;
      // 先解码再换，不闪白
      const next = new Image(); next.src = src; img.dataset.want = src; void next.decode().catch(() => {}).then(() => { if (img.dataset.want !== src) return; img.src = src; const n = sel === "#mac" ? "mac" : sel === "#other" ? "other" : "phone"; if (stage) stage.mirror[n].src = src; });
    }
  };
  let shot: [string, string] = ["mac-typed", "phone-start"];
  const repaint = () => stills(...shot);
  const see = (mac: string, phone: string) => { shot = [mac, phone]; repaint(); };

  // ---- 水 ----
  let cur: Shade = shade(pick.hue, pick.night), hue: Hue = pick.hue, flood: { from: Shade; to: Shade; x: number; y: number; at: number } | null = null;
  const lamp = { x: 0, y: 0, k: 0, on: false }, rings: { x: number; y: number; at: number; color: string }[] = [];
  const ring = (p: Pt | null, id: string) => { if (p) rings.push({ x: p[0], y: p[1], at: performance.now(), color: who(id).night }); if (rings.length > 4) rings.shift(); };
  let asked: Pt | null = null, heldLook = "";
  const lookTo = (water: Hue, dark: boolean) => { const k = `${lang()}${water}${dark}`; if (k === heldLook) return; heldLook = k; screens.look({ lang: lang(), water, night: dark }); repaint(); };

  // ---- 鱼 ----
  const trips: Trip[] = [], mid = (r: DOMRect | null, fx = .5, fy = .5): Pt | null => r ? [r.x + r.width * fx, r.y + r.height * fy] : null;
  const at = (name: Parameters<typeof screens.spot>[0], on: "mac" | "phone" = "mac", fx = .5, fy = .5) => () => mid(screens.spot(name, on), fx, fy);
  const swim = (...a: ConstructorParameters<typeof Trip>) => { if (scene === "story" && !show) return; const old = trips.findIndex((x) => x.id === a[0]); if (old >= 0) trips.splice(old, 1); if (scrollY < h * 1.2 || scene !== "story") trips.push(new Trip(...a)); };
  const lane: Record<string, number> = { codex: .2, antigravity: .5, claude: .8, grok: .95 };
  let scene: Scene | "" = "", waiting = false, handed = false, nod: "wait" | "go" | "back" = "wait", linked = false, pointer: Pt = [.5, .5], pick6 = 0;
  const cue = $("#cue"), say = $("#cue [role=status]"), again = $("#cue .again"), nodSay = $("#nod .now"), line = $("#amber"), join = $("#join");
  const word = (s: string) => { say.textContent = t(s); if (scene === "nod") nodSay.textContent = t(s); };
  screens.on((e: LiveEvent) => {
    const id = e.who ?? "codex", story = scene === "story";
    if (e.at === "typing") { waiting = false; again.hidden = true; if (story) see("mac-typed", "phone-start"); }
    if (e.at === "sent") { ring(at("send")(), "claude"); }
    if (e.at === "split" && story) see("mac-talk", "phone-talk");
    if (e.at === "out" && story) {
      const go: Record<string, [Pt, Pt, Pt]> = { codex: [[w * .8, h * .74], [w * .82, h * .56], [w * .72, h * .5]], claude: [[w * .3, h * .9], [w * .05, h * .64], [w * .1, h * .4]], antigravity: [[w * .46, h * .97], [w * .56, h * .7], [w * .45, h * .43]] };
      const [a, b, c] = go[id] ?? go.codex!, k = h * .42;
      ring(at("send")(), id);
      swim(id, [{ t: 0, at: at("send"), len: 34 }, { t: .75, at: a, len: k * .8, z: .5 }, { t: 1.6, at: b, len: k, z: .1 }, { t: 2.4, at: c, len: k * .62 }, { t: 3.2, at: at("jobs", "mac", .3, lane[id] ?? .5), len: 34 }], "gone", () => ring(at("jobs", "mac", .3, lane[id] ?? .5)(), id));
    }
    if (e.at === "ask") {
      waiting = true; word("Codex 要运行一条命令，等你点头。"); if (story) see("mac-ask", "phone-ask");
      if (story && stage) swim("codex", [{ t: 0, at: at("jobs", "mac", .3, .2), len: 34 }, { t: .8, at: [w * .5, h * .5], len: h * .26 }, { t: 1.7, at: () => { const [x, y] = stage.point("phone", 0, .53); return [x - h * .17, y]; }, len: h * .33, z: .3 }], "hold");
    }
    if (e.at === "allowed" || e.at === "refused") {
      const yes = e.at === "allowed"; waiting = false; word(yes ? "允许了，Codex 接着做。" : "拒绝了，Codex 换个办法。"); nod = yes ? "go" : "back"; nodAt = performance.now();
      if (story) {
        see("mac-talk", "phone-talk");
        if (stage) {
          const from = stage.point("phone", 0, .53); from[0] -= h * .17;
          if (yes) swim("codex", [{ t: 0, at: from, len: h * .33 }, { t: .55, at: () => stage.point("phone", .5, .6), len: h * .15 }, { t: 1.1, at: () => stage.point("phone", .2, .8), len: h * .2 }, { t: 2.1, at: at("jobs", "mac", .3, .2), len: 34 }], "gone", () => ring(at("jobs", "mac", .3, .2)(), "codex"));
          else swim("codex", [{ t: 0, at: from, len: h * .33 }, { t: .8, at: [from[0] - h * .1, from[1] - h * .16], len: h * .3 }, { t: 2.2, at: [w * .3, h * .5], len: h * .36 }, { t: 3.6, at: [-h * .4, h * .7], len: h * .4 }], "gone");
          ring(stage.point("phone", .5, .75), "codex");
        }
      }
    }
    if (e.at === "back" && story) { ring(at("jobs", "mac", .3, lane[id] ?? .5)(), id); swim(id, [{ t: 0, at: at("jobs", "mac", .3, lane[id] ?? .5), len: 34 }, { t: .8, at: at("reply", "mac", .75, .4), len: h * .2 }, { t: 1.7, at: at("reply", "mac", .35, .5), len: 34 }], "gone", () => ring(at("reply", "mac", .35, .5)(), id)); }
    if (e.at === "end" && story) { again.hidden = false; word("都交回来了。"); see("mac-story", "phone-talk"); }
    if (e.at === "pointer") pointer = [e.x ?? .5, e.y ?? .5];
    if (e.at === "dimmed" && scene === "night") ring(at("dim", "phone")(), "codex");
    if (e.at === "coded") ring(at("link")(), "claude");
    if (e.at === "linked") joined();
    paintCue();
  });
  let nodAt = -9e9;
  const paintCue = () => { cue.classList.toggle("ask", waiting && scene === "story"); };
  /** 数字对上了：鱼从这台游到那台。 */
  const joined = () => {
    if (linked) return; linked = true; join.dataset.t = "再连一次"; join.textContent = t(join.dataset.t);
    if (stage) swim("claude", [{ t: 0, at: () => stage.point("other", .3, .5), len: 40 }, { t: .8, at: [w * .56, h * .74], len: h * .46, z: .5 }, { t: 1.8, at: () => stage.point("mac", .62, .62), len: h * .24 }, { t: 2.4, at: () => stage.point("mac", .55, .5), len: 40 }], "gone", () => ring(stage.point("mac", .55, .5), "claude"));
  };
  const apart = () => { linked = false; join.dataset.t = "连上那台 Mac"; join.textContent = t(join.dataset.t); };
  join.onclick = () => { apart(); screens.answer("once"); if (!real()) setTimeout(joined, 900); };
  document.querySelectorAll<HTMLElement>("[data-answer]").forEach((b) => b.addEventListener("click", () => {
    const v = b.dataset.answer as "once" | "always" | "no";
    if (b.closest("#nod") && nod !== "wait" && scene === "nod") { screens.go("nod"); nod = "wait"; }
    if (!show && b.closest("#nod")) { nodSay.textContent = t(v === "no" ? "拒绝了，Codex 换个办法。" : v === "always" ? "本项目以后不再问这条。" : "允许了，Codex 接着做。"); return; }
    screens.answer(v); if (v === "always") nodSay.textContent = t("本项目以后不再问这条。");
  }));
  again.addEventListener("click", () => { again.hidden = true; trips.length = 0; screens.go("story"); });
  const handoff = $("#handoff");
  handoff.onclick = () => { handed = !handed; handoff.dataset.t = handed ? "还是等它回来" : "不等了，改派给 Claude"; handoff.textContent = t(handoff.dataset.t); screens.move(handed); if (handed && stage) ring(at("jobs")(), "claude"); touch(); };

  /** 换场要重画整块屏，留到这一帧画完再做，不和镜头抢同一帧。 */
  let later: Scene | "" = "";
  const settle = () => { if (!later) return; const s = later; later = ""; setTimeout(() => { if (scene === s) screens.go(s); }); };
  const enter = (next: Scene) => {
    if (next === scene) return; scene = next; trips.length = 0; waiting = false; later = next;
    nod = "wait"; nodAt = -9e9; nodSay.textContent = ""; if (linked || next === "other") apart(); opened = false; if (next === "night" && handed) { handed = false; handoff.dataset.t = "不等了，改派给 Claude"; handoff.textContent = t(handoff.dataset.t); }
    if (next !== "story") again.hidden = true;
    const shots: Partial<Record<Scene, [string, string]>> = { story: ["mac-typed", "phone-start"], night: ["mac-talk", "phone-talk"], ask: ["mac-ask", "phone-ask"], nod: ["mac-ask", "phone-ask"], app: ["mac-talk", "phone-talk"], other: ["mac-other", "phone-talk"] };
    see(...(shots[next] ?? ["mac-talk", `phone-${next}`])); if (stage && next !== "night") stage.el.mac.classList.remove("dark"), stage.el.phone.classList.remove("dark");
    paintCue();
  };

  // ---- 六件事 ----
  const six = [...document.querySelectorAll<HTMLElement>(".six button")], glide = $(".six .glide");
  const mark = (i: number) => { pick6 = i; six.forEach((b, j) => { b.setAttribute("aria-selected", String(i === j)); b.tabIndex = i === j ? 0 : -1; }); };
  const spot6 = () => { const b = six[pick6]!; glide.style.transform = `translateY(${b.offsetTop}px)`; glide.style.height = b.offsetHeight + "px"; };
  if (show) {
    six.forEach((b, i) => { b.onclick = () => { const s = stops[2]!; scrollTo({ top: s.from + (s.to - s.from) * (i + .5) / 6, behavior: "smooth" }); }; });
    $(".six").addEventListener("keydown", (e) => { const d = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (!d) return; e.preventDefault(); const n = clamp(pick6 + d, 0, 5); six[n]!.focus({ preventScroll: true }); six[n]!.click(); });
    new ResizeObserver(spot6).observe($(".six"));
  }

  // ---- iPhone App ----
  const tellers = [...document.querySelectorAll<HTMLElement>("#app .beat")], beats = tellers.map((e) => e.dataset.beat!), parade = show && beats.length ? createParade($("#stage"), beats, window.SHOTS ?? {}) : null;
  let appQ = 0, beat = -1, opened = false;

  // ---- 每章里常驻的四条鱼 ----
  let fleetAt = 0, fleetDir = 1, fleetSince = -9e9;
  /** 「先问你」那屏，字底下还剩多高给那条等点头的鱼。 */
  let room = 100;
  /** 首屏那条大锤头鲨让着标题和按钮：字的右边到哪儿，它从哪儿开始。 */
  let titleEnd = 0, buttonsEnd = 0;
  const heroX = (len: number) => Math.min(w * .985, Math.max(w * .905, buttonsEnd + 22 + len * .49, titleEnd + 16 + len * .44));
  const cast = (c: Chap, id: string, minute: number): Pose => {
    const u = Math.min(w / 1440, h / 900), away = (side: number, y: number): Pose => ({ x: side < 0 ? -h * .4 : w + h * .4, y: h * y, len: h * .3, dir: [side, 0], deep: 5 });
    if (c === "hero") return ({
      claude: { x: heroX(470 * u), y: h * (lang() === "en" ? .245 : .222), len: 470 * u, dir: [-1, .05], z: .5, roll: .72, deep: 2.6, bright: 1.18 },
      codex: { x: w * .985, y: h * .83, len: 250 * u, dir: [-1, -.12], deep: 5 },
      antigravity: { x: w * .035, y: h * .8, len: 300 * u, dir: [1, -.2], deep: 5 },
      grok: { ...away(1, .5) }
    } as Record<string, Pose>)[id]!;
    if (c === "night") return ({
      codex: { x: w * .455, y: h * .745, len: 470 * u, dir: [1, -.03], z: .16, roll: .3, near: true, off: outAt(minute), swing: outAt(minute) > .9 ? .012 : .06, bright: 1.18 },
      claude: { ...away(-1, .3) }, antigravity: { x: w * .39, y: h * .15, len: 170 * u, dir: [1, 0], deep: 8 }, grok: { x: w * .985, y: h * .14, len: 260 * u, dir: [-1, .1], deep: 6 }
    } as Record<string, Pose>)[id]!;
    if (c === "phone") return ({
      codex: { x: w * .945, y: h * .15, len: 330 * u, dir: [-1, .1], z: .3, deep: 3 }, claude: { x: w * .415, y: h * .905, len: 330 * u, dir: [1, -.1], z: .46, roll: .62, near: true },
      antigravity: { x: w * .97, y: h * .84, len: 330 * u, dir: [-1, -.12], deep: 4 }, grok: { ...away(1, .2) }
    } as Record<string, Pose>)[id]!;
    // 从停着的那部手机背后钻出来，换一部就换一边
    if (c === "app") { const [l, r] = parade?.edge() ?? [w * .5, w * .8], q = smooth((appQ % 1) * 2), flip = Math.floor(appQ + .5) % 2; return ({
      claude: { x: lerp(flip ? r + 215 * u : l - 195 * u, flip ? l - 195 * u : r + 215 * u, appQ % 1 > .5 ? 0 : q), y: h * (.80 - .16 * flip), len: 430 * u, dir: [flip ? -1 : 1, -.12], z: .46, roll: .62, near: true }, codex: { x: w * .30, y: h * .93, len: 250 * u, dir: [1, -.06], deep: 4 },
      antigravity: { x: w * .985, y: h * .84, len: 260 * u, dir: [-1, -.1], deep: 5 }, grok: { ...away(1, .2) }
    } as Record<string, Pose>)[id]!; }
    if (c === "others") return ({
      claude: { x: w * .60, y: h * .87, len: 390 * u, dir: [1, -.3], z: .46, roll: .6 }, codex: { x: w * .97, y: h * .84, len: 280 * u, dir: [-1, -.1], deep: 4 },
      antigravity: { x: w * .7, y: h * .135, len: 180 * u, dir: [1, 0], deep: 7 }, grok: { ...away(1, .2) }
    } as Record<string, Pose>)[id]!;
    if (c === "nod") return ({
      codex: { x: m + room * 1.45, y: h - room * .56, len: room * 2.7, dir: [1, -.03], z: .22, near: true }, claude: { x: w * .96, y: h * .19, len: 330 * u, dir: [-1, .1], z: .4, roll: .6, deep: 4 },
      antigravity: { ...away(-1, .9) }, grok: { x: w * .36, y: h * .13, len: 170 * u, dir: [1, 0], deep: 8 }
    } as Record<string, Pose>)[id]!;
    if (c === "film") return ({ claude: { x: w * .07, y: h * .62, len: 460 * u, dir: [1, -.15], z: .5, roll: .6 }, codex: { x: w * .95, y: h * .34, len: 420 * u, dir: [-1, .1], z: .3 }, antigravity: { x: w * .94, y: h * .84, len: 320 * u, dir: [-1, -.1], deep: 4 }, grok: { x: w * .08, y: h * .2, len: 260 * u, dir: [1, 0], deep: 5 } } as Record<string, Pose>)[id]!;
    return away(id === "claude" || id === "grok" ? -1 : 1, .5);
  };

  /** 点了允许：线放下，鱼游进窗口。点了拒绝：掉头走开。过一会儿都回到线前。 */
  const gated = (a: Pose, q: number): Pose => {
    if (q > 6.2) return { ...a, x: lerp(-h * .3, a.x, smooth((q - 6.2) / 1.6)) };
    if (nod === "go") return { ...a, x: a.x + smooth(q / 2) * w * .36, y: a.y - smooth(q / 1.9) * h * .2, len: lerp(a.len, 30, smooth((q - .7) / 1.2)), dir: [1, -.4], swing: .11, bright: q > 1.9 ? 0 : 1.2, off: q > 1.9 ? 1 : 0 };
    const k = smooth(q / .9); return { ...a, x: a.x - smooth((q - .4) / 1.8) * w * .6, dir: [Math.cos(Math.PI * k), .04], z: .22 + Math.sin(Math.PI * k), swing: .1 };
  };
  let cueW = 0, paneW: number[] = [];
  function size() {
    w = innerWidth; h = innerHeight; small = !show && w <= 760; m = parseFloat(getComputedStyle($("#hero .pane")).paddingLeft) || 20;
    const r = Math.min(devicePixelRatio || 1, 2), step = small ? 4.5 : 5;
    for (const [o, c] of [[back, far], [front, near]] as const) if (o) o.resize(Math.round(c.clientWidth * r), Math.round(c.clientHeight * r), Math.round(step * r));
    stage?.size(w, h, m); parade?.size(w, h); night.size(); cueW = cue.offsetWidth; paneW = panes.map((x) => (x.firstElementChild as HTMLElement).offsetWidth);
    if (show) { const end = (q: string) => Math.max(...[...document.querySelectorAll(q)].map((e) => e.getBoundingClientRect().right)); titleEnd = end("#hero h1 span"); buttonsEnd = end("#hero .acts :is(.btn,small)"); }
    if (show) { const f = $("#nod .facts"), pane = panes[NOD]!; room = clamp(h - (f.getBoundingClientRect().bottom - pane.getBoundingClientRect().top) - h * .02, 56, h * .16); }
    const top = (e: HTMLElement) => { let y = 0; for (let n: HTMLElement | null = e; n; n = n.offsetParent as HTMLElement | null) y += n.offsetTop; return y; }, most = document.documentElement.scrollHeight - h;
    stops = sections.map((e, i) => {
      const y = top(e), high = e.offsetHeight;
      if (show && i < 6) return { from: y, to: y + high - h };
      if (ORDER[i] === "faq") return { from: Math.min(most, y - h * .3), to: most };
      const c = y + high / 2 - h / 2; return high > h * 1.05 ? { from: y - h * .04, to: y + high - h } : { from: c, to: c };
    });
    for (let i = 1; i < stops.length; i++) stops[i]!.from = Math.max(stops[i]!.from, stops[i - 1]!.to + 1), stops[i]!.to = Math.max(stops[i]!.to, stops[i]!.from);
    const s = still("mac-typed"); if (s) touch();
  }
  const touch = () => { lastMove = performance.now(); if (!raf && !document.hidden) { prev = performance.now(); raf = requestAnimationFrame(tick); } };

  let odd = false, lastPane = "", lastMin = -1, brandAt = "";
  function tick(now: number) {
    raf = document.hidden ? 0 : requestAnimationFrame(tick);
    // 半分钟没人碰，降到一半帧，省电
    if (now - lastMove > 30000 && !flood && !trips.length && (odd = !odd)) return;
    prev = now; const y = Math.max(0, scrollY), time = now / 1000, age = (now - born) / 1000;
    let i = 0; while (i < stops.length - 1 && y >= stops[i + 1]!.from) i++;
    const p = i < stops.length - 1 ? clamp((y - stops[i]!.to) / Math.max(1, stops[i + 1]!.from - stops[i]!.to)) : 0, j = Math.min(i + 1, ORDER.length - 1);
    const u = (k: number) => clamp((y - stops[k]!.from) / Math.max(1, stops[k]!.to - stops[k]!.from));
    const here = p > .5 ? j : i, minute = minuteAt(u(1)), inShow = y < stops[NOD]!.to + h;

    // 台上
    const enterAt = clamp((age - .5) / 1.15);
    if (stage) {
      const last = Math.min(i, NOD), leaning = stage.place(last, i < NOD ? p : 0, 0, enterAt, now); void leaning;
      run(inShow);
      const key = panes.map((_, k) => (k === i && k < NOD ? 1 - smooth(p / .3) : k === j && i < NOD ? smooth((p - .68) / .32) : k === i ? 1 : 0).toFixed(3)).join();
      if (key !== lastPane) { lastPane = key; key.split(",").forEach((v, k) => { const e = panes[k]!; e.style.setProperty("--seen", v); e.classList.toggle("in", +v > .5); }); }
      if (inShow) enter(here === 0 ? "story" : here === 1 ? "night" : here === 2 ? (SIX[Math.min(5, Math.floor((p > .5 && i === 1 ? 0 : i > 2 ? 1 : u(2)) * 5.999))]![0] as Scene) : here === APP ? "app" : here === OTHERS ? "other" : "nod");
      if (here === 2) { const n = SIX.findIndex((x) => x[0] === scene); if (n >= 0 && n !== pick6) mark(n); }
      // 停在半路的人也要看得见它在动，所以只在真滚着的时候才让
      const gliding = i <= NOD && p > .01 && p < .99 && now - rolled < 160; if (gliding !== glided) screens.drift(glided = gliding);
      if (parade) {
        // 上一章快走完就进场，下一章一开始就散
        if (i >= 2) parade.load();
        const inn = i === APP - 1 ? smooth((p - .3) / .7) : i === APP ? 1 : 0, out = i === APP ? smooth(p / .55) : 0; appQ = i < APP ? 0 : i > APP ? beats.length - 1 : march(u(APP), beats.length);
        parade.place(appQ - (1 - inn) * .8 + out * .9, i === APP - 1 ? smooth((p - .3) / .3) : i === APP ? 1 - smooth((p - .2) / .4) : 0, (1 - inn) * .10);
        const n = Math.round(appQ); if (here === APP && n !== beat) { beat = n; tellers.forEach((e, k) => e.setAttribute("aria-current", String(k === n))); }
        // 面容认出来了：后面那台锁着的 Mac 亮起来
        const open = beats[n] === "unlock" && Math.abs(appQ - n) < .08; if (scene === "app" && !later && open !== opened) { opened = open; screens.answer(open ? "once" : "no"); if (open) ring(stage.point("mac", .3, .5), "claude"); }
      }
      // 提示跟着手机走
      const card = stage.point("phone", 0, .775), c = cue.style; c.opacity = here === 0 && enterAt >= 1 ? String(1 - smooth(p / .2)) : "0"; c.visibility = c.opacity === "0" ? "hidden" : "visible";
      if (here === 0) c.transform = `translate(${Math.round(card[0] - cueW - 16)}px,${Math.round(card[1] - 22)}px)`;
      const demo = $(".demo"), mac = stage.at.mac; demo.style.opacity = p > .04 && i < NOD || enterAt < 1 || i === APP ? "0" : "1"; if (mac) demo.style.transform = `translate(${Math.round(mac.x + 6)}px,${Math.round(mac.y - 25)}px)`;
      if (scene === "night") {
        if (handed && minute < 9.5) { handed = false; handoff.dataset.t = "不等了，改派给 Claude"; handoff.textContent = t(handoff.dataset.t); }
        screens.seek(minute);
        // 真屏自己会黑，这里只补上玻璃的反光
        stage.el.mac.classList.toggle("dark", minute >= 25 && minute < 512); if (!real()) see(minute >= 281 ? "mac-story" : "mac-talk", minute >= 240 ? "phone-n0300" : "phone-talk");
      }
      const gate = here === NOD && p < .02, gx = (stage.at.mac?.x ?? 0) - 15;
      line.classList.toggle("on", gate && nod !== "go"); line.classList.toggle("open", nod === "go"); line.style.height = Math.round(room * 1.1) + "px"; line.style.transform = `translate(${Math.round(gx)}px,${Math.round(h - room * 1.14)}px)`;
      if (nod !== "wait" && scene === "nod" && now - nodAt > 8000) { nod = "wait"; nodSay.textContent = ""; screens.go("nod"); }
    } else {
      const r = $("#stage").getBoundingClientRect(); if (r.bottom > 0 && r.top < h) { run(true); if (!scene) enter("story"); } else run(false);
    }

    // 颜色：夜里那段借走，最后天亮
    const w1 = !show ? 0 : i === 0 ? smooth(p) : i === 1 ? 1 - smooth(p) : 0;
    const dawn = here >= DOWN || (i === FLEET && p > .5); let goal = shade(pick.hue, pick.night), goalHue: Hue = pick.hue;
    if (w1 > .5 || (w1 > 0 && pick.night)) { goal = blend(pick.night ? goal : tintAt(minute), tintAt(minute), w1); if (w1 > .5) goalHue = hueAt(minute); }
    if (dawn) goal = shade(pick.hue, false);
    if (asked || goal.night !== (flood?.to ?? cur).night) { flood = { from: flood ? (now - flood.at > 400 ? flood.to : flood.from) : cur, to: goal, x: asked?.[0] ?? w / 2, y: asked?.[1] ?? (dawn ? -h * .15 : h * 1.15), at: now }; asked = null; }
    if (flood) flood.to = goal;
    root.classList.toggle("tide", !!flood);
    let k = 0; if (flood) { k = clamp((now - flood.at) / 950); paint(blend(flood.from, flood.to, smooth((k - .1) / .5)), goalHue); if (k >= 1) { cur = flood.to; flood = null; } } else { cur = goal; paint(goal, goalHue); }
    hue = goalHue; if (show) lookTo(goalHue, goal.night); else lookTo(pick.hue, pick.night);
    const tone = flood ? (k > .4 ? flood.to : flood.from) : cur;

    // 夜里的钟
    if (show ? here === 1 : Math.abs(sections[1]!.getBoundingClientRect().top) < h * 1.4) {
      const mi = show ? minute : minuteAt(clamp((y + h * .75 - (sections[1]!.offsetTop + 0)) / (sections[1]!.offsetHeight + h * .1)));
      night.draw(show ? u(1) : 0, mi, tone, handed, now);
      const line = handed && mi >= 10 ? "Claude 接手，从停下的地方继续。" : ""; const text = line ? t(line) : night.label(mi), e = $("#night .now"); if (e.textContent !== text) e.textContent = text; lastMin = mi;
      const off = mi < 10 || mi >= 240; handoff.style.visibility = off && !handed && show && document.activeElement !== handoff ? "hidden" : "visible";
    }

    // 水有多深：越往下滚越沉，到下载那一屏浮回水面
    const drop = open(age), up = smooth(i === FLEET ? (p - .1) / .9 : i > FLEET ? 1 : 0), deep = 46 - y * .26, surf = lerp(deep, 46 - Math.max(0, y - stops[DOWN]!.from) * .26, up) + drop * (h + 40);
    const v: View = { w, h, day: !tone.night }, all: Fish[] = [];
    if (small) for (let g = 0; g < 7; g++) {
      const top = sections[g]!.getBoundingClientRect().top, id = ["claude", "codex", "antigravity", "grok", "claude", "codex", "antigravity"][g]!, py = g ? top + 48 : top + 98, side = g % 2 ? 1 : -1;
      if (py < -90 || py > h + 90) continue;
      all.push(fish(id, { x: g ? w * (.5 - side * .42 + side * .7 * clamp(1 - py / h)) : w * (lang() === "en" ? .925 : .87), y: py + Math.sin(time * .8 + g) * 4, len: w * (g ? .4 : lang() === "en" ? .3 : .33), dir: [side, 0], z: id === "claude" ? .5 : .24, roll: id === "claude" ? .66 : .3, bright: 1.2 }, v, time));
    }
    else for (const id of ["claude", "codex", "antigravity", "grok"]) {
      let a = cast(ORDER[i]!, id, minute); const b = cast(ORDER[j]!, id, minute);
      if (scene === "nod" && id === "codex" && nod !== "wait" && i === NOD) a = gated(a, (now - nodAt) / 1000);
      if (i === 1 && handed && id === "claude" && minute >= 8) a = { x: w * .455, y: h * .56, len: h * .4, dir: [1, .04], z: .3, near: true, roll: .55 };
      if (scene === "control" && id === "codex" && i === 2 && stage) { const q = stage.point("mac", pointer[0], pointer[1]); a = { ...a, x: q[0] + 60, y: q[1], len: h * .18, near: false }; }
      const o = between(a, b, p), f = lerp(0, 1, clamp((age - .7) / 1.2));
      if (o.x < -h * .7 || o.x > w + h * .7) continue;
      o.x += Math.sin(time * .45 + o.len) * 7 + (1 - smooth(f)) * (o.x > w / 2 ? w * .5 : -w * .5); o.y += Math.sin(time * .62 + o.len * 2) * 6;
      if ((o.off ?? 0) > .02) { const ghost = fish(id, { ...o, off: 0, bright: .5 }, v, time); ghost.color = blendHex(tone.deep, tone.mid, .42); ghost.position = [ghost.position[0], ghost.position[1], ghost.position[2] - .04]; all.push(ghost); }
      if ((o.off ?? 0) < .995) all.push(fish(id, o, v, time));
    }
    for (let n = trips.length - 1; n >= 0; n--) { const o = trips[n]!.pose(now); if (!o) { trips.splice(n, 1); continue; } all.push(fish(trips[n]!.id, i > 0 || p > .3 ? { ...o, bright: 1.2 } : o, v, time)); }
    // 开场：还在水面上，一条大锤头鲨从镜头底下游过去
    // 每个鱼种头一次出场要现搭身体，二十毫秒：开场时就在画面外一条一条搭好，不留到滚动里
    if (show && warm < VENDORS.length && age > 1.4) { for (const near of [false, true]) all.push(fish(VENDORS[warm]!.id, { x: -w, y: h / 2, len: 60, dir: [1, 0], near }, v, time)); warm++; }
    if (drop > 0) { const q = clamp(age / 1.25); all.length = 0; all.push(fish("claude", { x: lerp(-w * .25, w * 1.02, q), y: lerp(h * .72, h * .4, q), len: Math.max(w, h) * .62, dir: [1, -.24], z: 0, roll: 1.35, near: false, bright: .92 }, { ...v, day: v.day }, time)); }
    // 鱼群那一屏：一条占七成宽，光染上那家的颜色
    const glow: Ring[] = [], f0 = i === FLEET - 1 ? smooth((p - .25) / .75) : i === FLEET ? 1 - smooth(p / .6) : 0;
    if (f0 > 0) {
      const r = sections[FLEET]!.querySelector(".swim")!.getBoundingClientRect(), s = clamp((now - fleetSince) / 650), e = 1 - (1 - s) ** 3, put = (n: number, dx: number) => all.push(fish(VENDORS[n]!.id, { x: w * .5 + dx + (1 - f0) * w * .9, y: r.top + r.height * .5 + Math.sin(time * .8) * 7, len: Math.min(w * (small ? .84 : .66), r.height * 2.1), dir: [-1, .07], z: n === 0 || n === 8 ? .5 : .26, roll: n === 0 || n === 8 ? .74 : .3, near: show, bright: 1.2 }, v, time));
      if (s < 1) put(prevFleet, -fleetDir * e * w * 1.2); put(fleetAt, fleetDir * (1 - e) * w * 1.2);
      glow.push({ x: w / 2, y: r.top + r.height / 2, r: -Math.min(w * .3, 420), k: .42 * f0, color: VENDORS[fleetAt]!.night });
      const name = t(VENDORS[fleetAt]!.name), id = name + small; if (id !== brandAt) { brandAt = id; brand.innerHTML = "<span></span>"; brand.firstElementChild!.textContent = name; brand.style.fontSize = Math.min(h * .44, w * .94 / Math.max(2.1, [...name].reduce((n, c) => n + (c > "ÿ" ? 1 : .6), 0))) + "px"; }
      brand.style.setProperty("--c", v.day ? VENDORS[fleetAt]!.day : VENDORS[fleetAt]!.night); (brand.firstElementChild as HTMLElement).style.transform = `translateY(${Math.round(r.top + r.height * .5 - h / 2)}px)`; brand.style.opacity = String(f0 * .34);
    } else if (brand.style.opacity !== "0") brand.style.opacity = "0";
    // 收尾：四面游来，排成一条巨鲨
    if (i >= FLEET) { const r = sections[DOWN]!.getBoundingClientRect(), wide = Math.min(w * (small ? .94 : .86), h * 1.5), g = i === FLEET ? smooth((p - (small ? .5 : .15)) / (small ? .48 : .8)) : 1, box = small ? 170 : h * .46; if (r.top + box * 2 > -h * .2 && g > 0) all.push(...giant(v, g, r.top + (small ? 200 : 56 + h * .225), wide * (small ? 1 : .8), time, small).map((f) => ({ ...f, near: show }))); }

    for (const r of rings) { const a = (now - r.at) / 1000; if (a < 1.6) glow.push({ x: r.x, y: r.y, r: 20 + a * 420, k: .85 * (1 - a / 1.6), color: r.color }); }
    lamp.k += ((lamp.on ? .55 : 0) - lamp.k) * .08;
    const pane = here <= NOD && show ? panes[here]!.firstElementChild : null, q = pane && here > 0 ? [m - 20, h * .1, m + paneW[here]!, h * .86] : [m - 40, 92, m + w * (lang() === "en" ? .8 : .68), h * .34];
    const frame = { time, camera: CAMERA, fog: .1, light: 1, fish: all, water: v.day ? shade("abyss", true) : tone, pool: { surface: surf, tint: flood ? flood.from : cur, flood: flood ? { x: flood.x, y: flood.y, r: (1 - (1 - k) ** 2.2) * Math.hypot(w, h) * 1.15, to: flood.to } : undefined, over: drop > 0 ? 1 : 0, lamp, rings: glow, quiet: (show ? q : [0, 80, w, h]) as [number, number, number, number], ratio: far.width / far.clientWidth } };
    back!.draw(frame); front?.draw(frame); settle();
  }
  let prevFleet = 0, warm = 0;
  const open = (age: number) => show || small ? Math.max(0, 1 - clamp((age - .35) / .85)) ** 2.4 : 0;
  const blendHex = (a: string, b: string, k: number) => "#" + [1, 3, 5].map((i) => Math.round(lerp(parseInt(a.slice(i, i + 2), 16), parseInt(b.slice(i, i + 2), 16), k)).toString(16).padStart(2, "0")).join("");

  // 用 Tab 走到还没轮到的那一章：滚过去，别让焦点落在看不见的字上
  if (show) document.addEventListener("focusin", (e) => {
    const el = e.target as HTMLElement, k = panes.findIndex((x) => x.contains(el)); if (k < 0 || !el.matches(":focus-visible")) return;
    const s = stops[k]!, y = scrollY; if (y >= s.from - 2 && y <= s.to + 2 && (el !== handoff || (lastMin >= 12 && lastMin < 230))) return;
    const go = k === 1 ? lerp(s.from, s.to, .3) : k === 0 ? 0 : k === 2 ? s.from + (s.to - s.from) * (pick6 + .5) / 6 : k === APP ? s.to : (s.from + s.to) / 2;
    scrollTo({ top: go, behavior: "instant" as ScrollBehavior });
  });

  // 顶栏和软件用同一块会弯的玻璃
  if (canRefract) glass($(".bar"), { radius: small ? 18 : 20 });
  addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch") return; lamp.x = e.clientX; lamp.y = e.clientY; lamp.on = true;
    const bar = $(".bar").getBoundingClientRect(); if (e.clientY < 240) { $(".bar").style.setProperty("--gx", e.clientX - bar.x + "px"); $(".bar").style.setProperty("--gy", e.clientY - bar.y + "px"); }
    stage?.nudge(e.clientX, e.clientY, !!(e.target as HTMLElement).closest(".dev,#cue,a,button"), performance.now()); touch();
  }, { passive: true });
  document.addEventListener("pointerleave", () => { lamp.on = false; });
  addEventListener("scroll", touch, { passive: true }); addEventListener("resize", size); document.addEventListener("visibilitychange", () => { if (document.hidden) { run(false); cancelAnimationFrame(raf); raf = 0; } else touch(); });
  far.addEventListener("webglcontextlost", () => location.reload());
  new ResizeObserver(size).observe(document.body);
  void document.fonts.ready.then(size);
  size(); mark(0); apart(); born = performance.now();
  void screens.ready.then(() => { if (real()) root.classList.add("real"); });
  return {
    /** 换水色：从点的地方漫开。 */
    recolor(at: Pt) { asked = at; touch(); },
    words() { repaint(); brandAt = ""; handoff.textContent = t(handoff.dataset.t!); join.textContent = t(join.dataset.t!); parade?.load(); size(); },
    fleet(n: number, dir: number) { prevFleet = fleetAt; fleetAt = n; fleetDir = dir; fleetSince = performance.now(); touch(); },
    get minute() { return lastMin; }, get hue() { return hue; }, get prev() { return prev; }
  };
}

