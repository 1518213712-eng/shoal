import { t } from "./i18n";
import { lang, theme, onChange, calm } from "./prefs";
import { ease, lerp, pin } from "./scrub";
import { shell } from "../../app/src/shell-phone";

// 镜头：每一站给出看哪里（图上的百分比）、多近、怎么歪。站与站之间镜头先退一点再推上去。
interface Stop { id: "team" | "ask" | "table" | "quota" | "phone"; title: string; body: string; x: number; y: number; zoom: number; rx: number; ry: number }
const STOPS: Stop[] = [
  { id: "team", title: "任务分派", body: "一个 AI 负责拆分和汇总，其他 AI 同时执行子任务，进度实时显示。", x: 50, y: 50, zoom: 1, rx: 0, ry: 0 },
  { id: "ask", title: "操作确认", body: "执行命令前征求确认，并显示完整命令。可以允许一次，也可以对当前项目始终允许。", x: 46.5, y: 78, zoom: 1.95, rx: 5, ry: -7 },
  { id: "table", title: "分工设置", body: "按任务类型指定首选和备选 AI。首选不可用时，新任务交给备选。", x: 60, y: 47, zoom: 1.22, rx: 7, ry: 9 },
  { id: "quota", title: "额度总览", body: "集中显示各订阅的剩余额度和恢复时间。", x: 64, y: 30, zoom: 1.4, rx: -5, ry: -8 },
  { id: "phone", title: "手机查看", body: "用手机浏览器查看进度、处理确认，无需安装应用。", x: 50, y: 50, zoom: 1, rx: 0, ry: 0 },
];

const shotPath = (stop: Stop) => `media/shots/${stop.id}-${lang()}-${theme()}.webp`;

export function overlay(dialog: HTMLDialogElement) {
  let origin: HTMLElement | null = null;
  const close = () => { if (dialog.open) dialog.close(); };
  dialog.querySelector("[data-close]")?.addEventListener("click", close);
  let outside = false;
  dialog.addEventListener("pointerdown", (event) => { outside = event.target === dialog; });
  dialog.addEventListener("click", (event) => { if (outside && event.target === dialog) close(); });
  dialog.addEventListener("cancel", (event) => { event.preventDefault(); close(); });
  dialog.addEventListener("close", () => {
    document.documentElement.classList.remove("inspecting");
    if (origin?.isConnected) origin.focus({ preventScroll: true });
    origin = null;
  });
  return (button: HTMLElement) => {
    origin = button;
    document.documentElement.classList.add("inspecting");
    dialog.showModal();
    dialog.scrollTop = 0;
    dialog.querySelector<HTMLElement>("[data-close]")?.focus({ preventScroll: true });
  };
}

function initMasthead() {
  const header = document.querySelector<HTMLElement>("#mast");
  const trigger = document.querySelector<HTMLButtonElement>(".nav-trigger");
  const links = document.querySelector<HTMLElement>("#chapters");
  if (!header || !trigger || !links) return;
  const toggle = (open: boolean) => {
    header.classList.toggle("expanded", open);
    trigger.setAttribute("aria-expanded", String(open));
  };
  trigger.addEventListener("click", () => toggle(!header.classList.contains("expanded")));
  links.addEventListener("click", () => toggle(false));
  document.addEventListener("pointerdown", (event) => { if (!header.contains(event.target as Node)) toggle(false); }, { passive: true });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && header.classList.contains("expanded")) { toggle(false); trigger.focus(); }
  });
  const surface = document.querySelector("#surface");
  if (surface) new IntersectionObserver(([entry]) => header.classList.toggle("above", !entry?.isIntersecting), { rootMargin: "-80px 0px 0px" }).observe(surface);
  const dock = () => header.classList.toggle("lifted", scrollY > 24);
  document.addEventListener("scroll", dock, { passive: true });
  dock();
}

export function initTour() {
  initMasthead();
  initDive();
}

function initDive() {
  const track = document.querySelector<HTMLElement>("#dive .dive-track"), plane = document.querySelector<HTMLElement>("#plane"), list = document.querySelector<HTMLElement>(".stops"), says = document.querySelector<HTMLElement>(".dive-says"), phone = document.querySelector<HTMLElement>("#dive-phone");
  if (!track || !plane || !list || !says || !phone) return;
  const last = STOPS.length - 1;
  phone.innerHTML = shell(`<div class="dive-page"><i></i><i></i></div>`, "live", "23:47");
  const shots = STOPS.slice(0, last).map(() => { const i = document.createElement("img"); i.width = 2880; i.height = 1800; i.decoding = "async"; i.alt = ""; plane.append(i); return i; });
  const lines = STOPS.map(() => { const d = document.createElement("div"); d.innerHTML = "<h3></h3><p></p>"; says.append(d); return d; });
  let near = 0;
  const tabs = STOPS.map((stop, i) => {
    const b = document.createElement("button"); b.type = "button"; b.id = `shot-${stop.id}`; b.setAttribute("role", "tab"); b.setAttribute("aria-controls", "product-shot");
    b.addEventListener("click", () => stage.go(i / last)); list.append(b); return b;
  });
  const text = () => STOPS.forEach((s, i) => {
    tabs[i]!.textContent = t(s.title); lines[i]!.querySelector("h3")!.textContent = t(s.title); lines[i]!.querySelector("p")!.textContent = t(s.body);
    if (shots[i]) { shots[i]!.src = shotPath(s); shots[i]!.alt = i ? "" : t(s.title); }
    phone.style.setProperty("--page", `url("${new URL(shotPath(STOPS[last]!), document.baseURI).href}")`);
  });
  const mark = (i: number) => { near = i; tabs.forEach((b, n) => { b.setAttribute("aria-selected", String(n === i)); b.tabIndex = n === i ? 0 : -1; }); lines.forEach((l, n) => l.setAttribute("aria-hidden", String(n !== i))); };

  const stage = pin(track, 0, (p) => {
    const W = track.clientWidth, H = innerHeight, small = W < 900, at = p * last, i = Math.min(last - 1, Math.floor(at)), k = ease(0.3, 0.86, at - i), a = STOPS[i]!, b = STOPS[i + 1]!;
    const hop = Math.sin(Math.PI * k), wide = small ? W * 1.5 : Math.min(W * 0.63, (H - 120) * 1.6), high = wide / 1.6;
    // 开场：界面平躺在海底，浮上来正对着你
    const rise = calm() ? 1 : ease(0, 0.5, Math.max(0, (innerHeight - track.getBoundingClientRect().top) / innerHeight - 0.35));
    const zoom = lerp(a.zoom, b.zoom, k) * (small ? 1.05 : 1.08) * (1 - 0.13 * hop), fx = lerp(a.x, b.x, k) / 100, fy = lerp(a.y, b.y, k) / 100;
    const rx = lerp(a.rx, b.rx, k) + hop * 9 + (1 - rise) * 62, ry = lerp(a.ry, b.ry, k), tx = W * (small ? 0.5 : 0.665), ty = H * (small ? 0.36 : 0.5) + (1 - rise) * H * 0.3;
    plane.style.width = `${wide}px`; plane.style.height = `${high}px`;
    plane.style.transform = `translate3d(${tx}px,${ty}px,0) rotateX(${rx.toFixed(3)}deg) rotateY(${ry.toFixed(3)}deg) scale(${(zoom * lerp(0.86, 1, rise)).toFixed(4)}) translate(${-fx * wide}px,${-fy * high}px)`;
    const gone = i === last - 1 ? ease(0.1, 0.6, k) : 0;
    shots.forEach((s, n) => { s.style.opacity = String(n === i ? 1 : n === i + 1 ? ease(0.3, 0.7, k) : 0); });
    plane.style.opacity = String((1 - gone) * lerp(0.35, 1, rise));
    phone.style.opacity = String(gone); phone.style.transform = `translate(-50%,-50%) translateY(${(1 - gone) * 60}px) rotate(${(1 - gone) * 4}deg)`; phone.style.visibility = gone ? "visible" : "hidden";
    lines.forEach((l, n) => { const d = at - n, o = ease(0.46, 0.2, Math.abs(d)); l.style.opacity = String(Math.min(o, n ? 1 : rise)); l.style.transform = `translateY(${-d * 90}px)`; l.style.visibility = o > 0.01 ? "visible" : "hidden"; });
    list.style.setProperty("--at", String(at));
    const to = Math.round(at); if (to !== near) mark(to);
  });
  list.addEventListener("keydown", (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key], to = e.key === "Home" ? 0 : e.key === "End" ? last : step === undefined ? -1 : (near + step + STOPS.length) % STOPS.length;
    if (to < 0) return; e.preventDefault(); stage.go(to / last); mark(to); tabs[to]!.focus({ preventScroll: true });
  });
  text(); mark(0); onChange(() => { text(); stage.wake(); });

  const dialog = document.querySelector<HTMLDialogElement>("#viewer");
  if (!dialog) return;
  const show = overlay(dialog);
  const large = dialog.querySelector<HTMLImageElement>("#large");
  const zoom = dialog.querySelector<HTMLButtonElement>(".zoom");
  const pane = dialog.querySelector<HTMLElement>(".lightbox");
  if (!large || !zoom || !pane) return;
  let current = 0;
  const magnify = (expand: boolean) => {
    pane.classList.toggle("expanded", expand);
    zoom.setAttribute("aria-pressed", String(expand));
    zoom.textContent = t(expand ? "适合窗口" : "查看原尺寸");
    pane.scrollLeft = pane.scrollTop = 0;
  };
  const load = (index: number) => {
    current = (index + STOPS.length) % STOPS.length;
    large.alt = t(STOPS[current]!.title); dialog.querySelector("#view-title")!.textContent = large.alt;
    large.src = shotPath(STOPS[current]!);
    magnify(false);
  };
  document.querySelector<HTMLButtonElement>("#enlarge")?.addEventListener("click", (event) => { load(near); show(event.currentTarget as HTMLElement); });
  dialog.querySelector<HTMLButtonElement>(".previous")?.addEventListener("click", () => load(current - 1));
  dialog.querySelector<HTMLButtonElement>(".next")?.addEventListener("click", () => load(current + 1));
  zoom.addEventListener("click", () => magnify(!pane.classList.contains("expanded")));
  dialog.addEventListener("keydown", (event) => {
    if (!["ArrowLeft", "ArrowRight"].includes(event.key) || pane.classList.contains("expanded")) return;
    event.preventDefault(); load(current + (event.key === "ArrowRight" ? 1 : -1));
  });
}
