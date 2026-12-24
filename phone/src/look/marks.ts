import { look, lane, reach } from './source';
/** 满一小时写成 1:03:26，和桌面一样。 */
export const tick = (ms: number) => {
    const s = Math.max(0, Math.floor(ms / 1000)), two = (n: number) => String(n).padStart(2, '0');
    return (s < 3600 ? '' : Math.floor(s / 3600) + ':') + two(Math.floor(s % 3600 / 60)) + ':' + two(s % 60);
};
export type Job = Parameters<typeof lane>[0] & {
    color: string;
};
export function tracks(rows: HTMLCanvasElement[], jobs: Job[], now: number) {
    const start = Math.min(...jobs.map(j => j.from)), span = reach(now - start), m = look.track;
    rows.forEach((c, i) => {
        const j = jobs[i], d = Math.min(3, devicePixelRatio), pitch = Math.round(m.pitch * d), width = Math.round(m.cell * d);
        c.width = Math.round(c.clientWidth * d);
        c.height = m.head * d;
        const g = c.getContext('2d')!, cells = lane(j, start, span, Math.max(1, Math.floor((c.width + pitch - width) / pitch)), now), end = cells.findLastIndex(v => v !== -1);
        const ink = getComputedStyle(c).color, color = j.color;
        cells.forEach((v, k) => {
            const head = k === end, h = (head ? (j.to ? m.cap : m.head) : m.tall) * d;
            g.fillStyle = v === -1 || head && !j.to ? ink : color;
            g.globalAlpha = head ? 1 : v === -1 ? .105 : Number.isNaN(v) ? .42 : v ? .52 + .048 * v : .24;
            g.fillRect(k * pitch, Math.round((c.height - h) / 2), width, h);
        });
    });
    return tick(span);
}

import type { DeskJob } from "../../../product/desk";
import { colorOf, dye } from "../fish";
import { buzz } from "../feel";
import { el } from "../ui/base";
import { busiest } from "../../../product/trail";
import { stand } from "../ui/facts";

export function kin(jobs: DeskJob[]) {
  const blocks = el("span","kin");
  for (const j of jobs.slice(0,5)) {
    const b = dye(el("i"), j.face);
    if (stand(j) === "back" || stand(j) === "lost") b.style.opacity = ".38";
    blocks.append(b);
  }
  return blocks;
}
export function clock(from: number, to?: number) {
  const text = document.createTextNode(""), n = el("time","",text);
  const refresh = () => text.data = tick(Math.max(0,(to ?? Date.now())-from));
  refresh();
  if (!to) n.addEventListener("beat", refresh);
  return n;
}
const over = (j: DeskJob) => stand(j) === "back" || stand(j) === "lost";
export function timeline(box: HTMLElement, list: DeskJob[]) {
  const rows = [...box.querySelectorAll("canvas")];
  if (!rows.length) return;
  const jobs: Job[] = list.filter(j => j.from != null).map(j => ({
    from:j.from!, to:j.to, get color() { return colorOf(j.face); }, trail:j.trail,
    state:over(j) ? "done" : "work"
  }));
  const start = Math.min(...jobs.map(j => j.from));
  const end = () => jobs.some(j => !j.to && j.state !== "done") ? Date.now() : Math.max(...jobs.map(j => j.to ?? j.from));
  const current = document.createTextNode(""), total = document.createTextNode(""), line = el("i","needle");
  const axis = el("div","axis",el("time","",current),el("time","",total));
  box.append(line,axis);
  line.hidden = true;
  let span = reach(end()-start), timer = 0, at = 0;
  // 一放进页面就要有字：滚出去再回来时高度是当场量的，等下一帧再填，这一条会矮掉一行
  current.data = tick(end()-start);
  total.data = "+" + tick(span);
  function paint() {
    if (!box.isConnected || !line.hidden || !rows[0].clientWidth) return;
    const now = end();
    span = reach(now-start);
    current.data = tick(Math.max(0,now-start));
    total.data = "+" + tracks(rows,jobs,now);
  }
  requestAnimationFrame(paint);
  box.addEventListener("beat", paint);
  function scrub(x:number) {
    const r = rows[0].getBoundingClientRect(), wrap = box.getBoundingClientRect();
    const fraction = Math.max(0,Math.min(1,(x-r.left)/r.width));
    const next = start + fraction*span;
    current.data = tick(next-start);
    line.style.left = r.left-wrap.left + fraction*r.width+"px";
    line.style.top = r.top-wrap.top+"px";
    line.style.height = rows.at(-1)!.getBoundingClientRect().bottom-r.top+"px";
    jobs.forEach((j,i) => {
      if (at && [j.from,j.to].some(b => b != null && (at < b) !== (next < b))) buzz(6);
      const off = next < j.from || next > (j.to ?? Date.now()) ||
        !!j.trail && !busiest(j.trail,next-j.from,next-j.from+1);
      rows[i].parentElement!.classList.toggle("muted",off);
    });
    at = next;
  }
  function reset() {
    clearTimeout(timer);
    if (line.hidden) return;
    at = 0;
    line.hidden = true;
    for (const row of rows) row.parentElement!.classList.remove("muted");
    paint();
  }
  for (const c of rows) {
    let y = 0;
    c.onpointerdown = e => {
      if (!e.isPrimary) return;
      c.setPointerCapture(e.pointerId);
      y = e.clientY;
      timer = window.setTimeout(() => { line.hidden=false; scrub(e.clientX); },200);
    };
    c.onpointermove = e => {
      if (!c.hasPointerCapture(e.pointerId)) return;
      if (!line.hidden) scrub(e.clientX);
      else if (Math.abs(e.clientY-y)>8) reset();
    };
    c.onpointerup = c.onpointercancel = c.onlostpointercapture = reset;
    c.onclick = e => e.stopPropagation();
  }
}
