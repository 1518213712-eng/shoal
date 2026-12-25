// 短片：看得见才载入，静音循环；点一下从头带声音放。
import { lang, t } from "./i18n";
import { asset } from "./prefs";
export function initFilm() {
  const reel = document.querySelector<HTMLElement>(".reel")!, video = reel.querySelector("video")!, play = reel.querySelector<HTMLButtonElement>(".play")!;
  const calm = document.documentElement.classList.contains("calm");
  let near = false, src = "";
  const load = () => {
    const base = `${asset("media/film/")}${innerWidth <= 760 ? "tall" : "wide"}-${lang()}`;
    video.poster = base + "-poster.webp"; video.setAttribute("aria-label", t("看它们") + t("一起开工。"));
    if (!near || src === base) return; src = base;
    video.replaceChildren(Object.assign(document.createElement("track"), { kind: "captions", srclang: lang(), src: base + ".vtt", label: lang() === "zh" ? "中文" : "English" }));
    video.src = base + ".mp4"; if (!calm) void video.play().catch(() => {});
  };
  const loud = () => { near = true; load(); video.muted = false; video.controls = true; video.loop = false; video.currentTime = 0; reel.classList.add("on"); void video.play().catch(() => { video.muted = true; }); };
  play.onclick = loud;
  video.onclick = () => { if (video.muted) loud(); };
  new IntersectionObserver(([e]) => {
    if (e!.isIntersecting) { near = true; load(); if (!calm && video.muted) void video.play().catch(() => {}); } else if (src) video.pause();
  }, { rootMargin: "10% 0px" }).observe(reel);
  return { load, watch() { document.getElementById("film")!.scrollIntoView({ block: "center" }); loud(); play.blur(); } };
}
