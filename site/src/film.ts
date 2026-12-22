import { lang, onChange } from "./prefs";
import { t } from "./i18n";
import { drawScene } from "./scene";
import { overlay } from "./tour";
import { ease, lerp, pin } from "./scrub";

type Cut = "wide" | "tall";
type Caption = [number, number, string, string?];

declare global {
  interface Window { MEDIA?: { film?: Record<string, boolean>; words?: Record<string, Caption[]> } }
}

const keyFor = (cut: Cut) => `${cut}-${lang()}`;
const mediaPath = (cut: Cut, ext: string) => ext === "poster.webp" ? `media/film/${keyFor(cut)}-poster.webp` : `media/film/${keyFor(cut)}.${ext}`;
const available = (cut: Cut) => window.MEDIA?.film?.[keyFor(cut)] === true;

function preferredCut(): Cut { return matchMedia("(max-width: 600px)").matches ? "tall" : "wide"; }

function fallbackCanvas(host: HTMLElement, cut: Cut) {
  let canvas = host.querySelector<HTMLCanvasElement>("canvas.film-still");
  if (!canvas) { canvas = document.createElement("canvas"); canvas.className = "film-still"; canvas.setAttribute("aria-hidden", "true"); host.prepend(canvas); }
  const paint = () => {
    const width = Math.max(320, host.clientWidth), height = Math.max(220, Math.round(width * (cut === "tall" ? 16 / 9 : 9 / 16)));
    const dpr = Math.min(2, devicePixelRatio || 1); canvas!.width = width * dpr; canvas!.height = height * dpr; canvas!.style.aspectRatio = `${width}/${height}`;
    const ctx = canvas!.getContext("2d"); if (!ctx) return; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawScene(ctx, width, height, 12, { theme: document.documentElement.dataset.theme === "white" ? "white" : "black", waterline: height * .66, moonX: width * .72, moonY: height * .38, school: 9, hues: ["#e07a55", "#12ab86", "#4186f5"] });
  };
  paint();
  new ResizeObserver(paint).observe(host);
  return canvas;
}

function setVideo(video: HTMLVideoElement, cut: Cut) {
  if (!available(cut)) return false;
  const src = mediaPath(cut, "mp4");
  if (video.src !== new URL(src, document.baseURI).href) { video.src = src; video.load(); }
  video.poster = mediaPath(cut, "poster.webp");
  video.controls = true;
  video.playsInline = true;
  video.muted = false;
  return true;
}

function fillTranscript(root: HTMLElement, captions: Caption[], video: HTMLVideoElement) {
  const list = root.querySelector("ol") ?? root;
  list.replaceChildren();
  for (const [start, , line] of captions) {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = line;
    button.addEventListener("click", () => { video.currentTime = start; video.focus({ preventScroll: true }); void video.play().catch(() => {}); });
    item.append(button); list.append(item);
  }
  root.hidden = captions.length === 0;
}

/** 片头画面里月亮在哪、多大（占画面宽高的比例）。 */
const MOON = { wide: { ratio: 16 / 9, x: 0.714, y: 0.548, r: 0.236 }, tall: { ratio: 9 / 16, x: 0.555, y: 0.596, r: 0.443 } };

export function initFilm() {
  const section = document.querySelector<HTMLElement>("#film");
  const frame = section?.querySelector<HTMLElement>(".film-frame");
  const inline = section?.querySelector<HTMLVideoElement>("video");
  const play = section?.querySelector<HTMLButtonElement>("[data-film-play]");
  const dialog = document.querySelector<HTMLDialogElement>("#cinema");
  if (!section || !frame || !inline || !dialog) return;
  const open = overlay(dialog);
  const release = dialog.querySelector<HTMLVideoElement>("#release") ?? dialog.querySelector<HTMLVideoElement>("video")!;
  const problem = dialog.querySelector<HTMLElement>("#problem");
  const transcript = dialog.querySelector<HTMLElement>(".transcript");
  const raw = dialog.querySelector<HTMLAnchorElement>("#raw-movie");
  const cuts = [...dialog.querySelectorAll<HTMLButtonElement>("[data-cut]")];

  const update = (cut: Cut, target: HTMLVideoElement, isDialog = false) => {
    const has = setVideo(target, cut);
    cuts.forEach((button) => { const active = button.dataset.cut === cut; button.setAttribute("aria-pressed", String(active)); button.disabled = !available(button.dataset.cut as Cut); });
    if (!has) {
      target.removeAttribute("src"); target.load(); target.hidden = true;
      if (problem) { problem.hidden = false; problem.textContent = t("短片还在做"); }
      const host = isDialog ? (target.parentElement ?? frame) : frame;
      fallbackCanvas(host, cut);
      if (raw) raw.removeAttribute("href");
      return;
    }
    target.hidden = false;
    frame.querySelector<HTMLElement>(".media-missing")?.setAttribute("hidden", "");
    if (problem) problem.hidden = true;
    if (raw) raw.href = mediaPath(cut, "mp4");
    const key = keyFor(cut);
    const captions = window.MEDIA?.words?.[key] ?? [];
    if (transcript) fillTranscript(transcript, captions, target);
  };

  update(preferredCut(), inline);
  if (!available(preferredCut())) {
    frame.querySelector(".media-missing")?.remove();
    const missing = document.createElement("p"); missing.className = "media-missing"; missing.textContent = t("短片还在做"); frame.append(missing); fallbackCanvas(frame, preferredCut());
  }

  // 舷窗：一轮月亮大的圆，越滚越大，直到铺满；标题往两边让开
  const track = section.querySelector<HTMLElement>(".film-track")!, stage = section.querySelector<HTMLElement>(".film-stage")!, words = [...section.querySelectorAll<HTMLElement>("h2 span")];
  pin(track, 1, (p) => {
    const W = stage.clientWidth, H = stage.clientHeight, tall = W < H, k = ease(0.08, 0.62, p), least = Math.min(W, H) * (tall ? 0.3 : 0.26), r = lerp(least, Math.hypot(W, H) / 2 + 20, k * k);
    frame.style.clipPath = k >= 1 ? "none" : `circle(${r.toFixed(1)}px at 50% 50%)`;
    // 开场时把片头那轮月亮缩到正好填满这个圆，放大时再退回原来的取景
    const cut = MOON[preferredCut()], w = Math.max(W, H * cut.ratio), h = w / cut.ratio, spare = w - W, off = lerp(Math.min(spare, Math.max(spare * 0.2, (cut.x + cut.r) * w - W)), spare * 0.2, ease(0, 0.62, k)), mx = cut.x * w - off, my = cut.y * h - (h - H) / 2;
    const kk = ease(0, 0.62, k), z = lerp(Math.max((least * 1.03) / (cut.r * w), least / Math.min(mx, W - mx), least / Math.min(my, H - my)), 1, kk), x = lerp(W / 2, mx, kk) - mx * z, y = lerp(H / 2, my, kk) - my * z;
    frame.style.setProperty("--cut", `${-off.toFixed(1)}px`); frame.style.setProperty("--fit", `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) scale(${z.toFixed(4)})`);
    words.forEach((w, i) => { const s = i ? 1 : -1; w.style.transform = tall ? `translateY(${s * k * H * 0.5}px)` : `translateX(${s * k * W * 0.55}px)`; w.style.opacity = String(1 - ease(0.45, 0.9, k)); });
    stage.classList.toggle("wide", k > 0.92);
  });

  // 影片铺满以后，压在它上面的导航跟着换成浅色
  const mast = document.querySelector<HTMLElement>("#mast")!;
  const over = () => { const r = track.getBoundingClientRect(), room = r.height - innerHeight; mast.classList.toggle("on-film", r.bottom > 40 && (room < 8 ? r.top <= 20 : -r.top / room > 0.6)); };
  document.addEventListener("scroll", over, { passive: true }); over();

  if (play) inline.controls = false; // 开始放之前只有中间那一个按钮
  play?.addEventListener("click", () => { inline.controls = true; void inline.play().catch(() => {}); });
  inline.addEventListener("play", () => play?.classList.add("is-playing"));
  inline.addEventListener("pause", () => play?.classList.remove("is-playing"));

  document.querySelectorAll<HTMLButtonElement>("[data-cinema]").forEach((button) => button.addEventListener("click", () => {
    open(button);
    update(preferredCut(), release, true);
    release.currentTime = 0;
    void release.play().catch(() => {}); // 点的就是「看短片」，打开就放；浏览器不让就留着控制条
    dialog.querySelector("details")?.removeAttribute("open");
  }));
  cuts.forEach((button) => button.addEventListener("click", () => update(button.dataset.cut as Cut, release, true)));
  release.addEventListener("error", () => { if (release.src && problem) { problem.hidden = false; problem.textContent = t("短片还在做"); } });
  dialog.addEventListener("close", () => { release.pause(); release.removeAttribute("src"); release.load(); });
  onChange(() => { const cut = preferredCut(); update(cut, inline); if (dialog.open) update(cut, release, true); });
}
