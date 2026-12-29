import type { DeskPush } from "../../../product/desk";
import type { TrayItem } from "../../../product/tray";
import { isDemoMode } from "../demo";
import { formatRelativeTime } from "../progress";
import { TEXT } from "../text";
import { call, can, client, desk, offline, problem, run, whenBack } from "./api";
import { button, el, float, icon, lang, layer, panel, row, small, t, tile, toast, tool } from "./base";
import { Download, Dropped, mb, MOST, save, sized, Upload } from "./carry";
import { choose, download } from "./transfer";
// 中转站：一台电脑一份，连着它的设备看到的都一样。
const SEEN = "shoal.shelf.seen", PREVIEW = 25 * 1048576, WORDS = 128 * 1024;
let items: TrayItem[] = [], seen: number | undefined, draw: (() => void) | undefined, showing = "";
/** 只连这一次的设备没有编号，靠放的时候记下来认出是自己放的。 */
const mine = new Set<string>(), thumbs = new Map<string, string>();
interface Job { file: File; up: Upload; at: number; state: "wait" | "work" | "fail" | "gone"; why?: string; again?: true; node?: HTMLElement }
const jobs: Job[] = [];
try { if (!window.shoalFar && !isDemoMode()) seen = Number(localStorage.getItem(SEEN)) || undefined; } catch { /* 记不下来就当头一次 */ }

const own = (x: TrayItem) => mine.has(x.id) || !!x.from.id && x.from.id === client.snapshot().me;
const newest = () => Math.max(0, ...items.map(x => x.at));
const news = () => items.filter(x => x.at > (seen ?? 0) && !own(x)).length;
/** 入口上那个小牌：在传就写传了多少，不然写有几件新的。 */
export function badge() {
  const busy = jobs.filter(j => j.state !== "fail"), total = busy.reduce((n, j) => n + j.file.size, 0);
  if (busy.length) return total ? Math.floor(100 * busy.reduce((n, j) => n + j.at, 0) / total) + "%" : "";
  return news() ? String(news()) : "";
}
function changed() {
  // 先画：页面已经关了它会自己退出，不能当成看过
  draw?.();
  if (draw && !document.hidden) look();
  for (const n of document.querySelectorAll<HTMLElement>(".shelf-badge")) label(n);
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) changed(); });
export function label(n: HTMLElement) {
  const text = badge(), entry = n.closest("button");
  n.textContent = text;
  n.hidden = !text;
  entry?.setAttribute("aria-label", [t("中转站"), text && (text.endsWith("%") ? text : t("{n} 件新的", { n: text }))].filter(Boolean).join(", "));
}
function look() {
  if (seen !== undefined && newest() <= seen) return;
  seen = newest();
  try { if (!window.shoalFar && !isDemoMode()) localStorage.setItem(SEEN, String(seen)); } catch { /* 下次还会出数字 */ }
}
/** 每次接上叫一次：断着的时候少收到的都在这一份里。 */
export async function shelfSync() {
  if (!can("tray")) return;
  try {
    items = (await call("tray.list", {})).items.sort((a, b) => b.at - a.at);
    // 头一次来，以前的都不算新
    seen ??= isDemoMode() ? Date.now() - 15 * 60000 : newest();
    changed();
  } catch (e) { if (!offline()) problem(e); }
  void pump();
}
export function shelfPush(p: Extract<DeskPush, { t: "tray" | "tray-gone" }>) {
  const id = p.t === "tray" ? p.item.id : p.id;
  items = items.filter(x => x.id !== id);
  if (p.t === "tray") items = [p.item, ...items].sort((a, b) => b.at - a.at);
  else {
    thumbs.delete(id);
    if (showing === id) { toast(t("文件已经不在了")); shelf(); }
  }
  changed();
}

// ---------- 放进去 ----------
let pumping = false;
/** 一个一个传。断线就停在那儿，接上以后从电脑收到的地方接着来；离开这一页也不停。 */
async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    for (let job; !offline() && (job = jobs.find(j => j.state === "wait"));) {
      const j = job;
      j.state = "work";
      changed();
      try {
        const path = await j.up.run(at => { j.at = at; paint(j); return j.state === "work"; });
        try { mine.add((await call("tray.add", { path })).id); }
        catch (e) {
          // 断了线电脑也替这台留着，接上再说一遍就行。电脑重启过、放太久才会不认，那就自己重传一次
          if (!offline()) {
            j.up = new Upload(j.file);
            if (!j.again) { j.again = true; j.at = 0; j.state = "wait"; continue; }
          }
          throw e;
        }
        done(j);
        toast(t("已放进中转站"));
      } catch (e) {
        if ((j.state as Job["state"]) === "gone" || e instanceof Dropped) continue;
        j.state = offline() ? "wait" : "fail";
        j.why = e instanceof Error ? e.message : t("稍后再试");
        if (j.state === "fail" && !draw) toast(j.why);
      }
      changed();
    }
  } finally { pumping = false; }
  changed();
}
function done(j: Job) { const i = jobs.indexOf(j); if (i >= 0) jobs.splice(i, 1); }
export function put(files: File[]) {
  const fits = files.filter(f => f.size <= MOST);
  if (fits.length < files.length) toast(t("单个文件不能超过 1 GB"));
  for (const file of fits) jobs.push({ file, up: new Upload(file), at: 0, state: "wait" });
  changed();
  void pump();
}
/** 换了一台电脑：上一台的单子和没放完的都不带过来。有没放完的回 true。 */
export function shelfLeave() {
  const had = jobs.length > 0;
  for (const j of jobs.splice(0)) j.state = "gone";
  items = [];
  mine.clear();
  thumbs.clear();
  showing = "";
  changed();
  return had;
}
async function putText(text: string) {
  // 太长的一段字一帧装不下，当文件传
  if (new TextEncoder().encode(text).length > WORDS) return put([new File([text], "text.txt", { type: "text/plain" })]);
  mine.add((await call("tray.add", { text })).id);
  toast(t("已放进中转站"));
  changed();
}
function paint(j: Job) {
  const n = j.node;
  if (n?.isConnected) {
    const bar = n.querySelector("progress")!;
    bar.max = j.file.size || 1;
    bar.value = j.file.size ? j.at : 0;
    n.querySelector(".much")!.textContent = mb(j.at) + " / " + mb(j.file.size) + " MB";
  }
  for (const b of document.querySelectorAll<HTMLElement>(".shelf-badge")) label(b);
}
function jobRow(j: Job) {
  const stop = tool("取消", "close", () => { const begun = j.state !== "gone"; j.state = "gone"; done(j); if (begun) j.up.drop(); changed(); });
  const n = el("div", "sending", el("div", "grow", el("b", "", j.file.name), row(el("progress"), el("small", "sub much"))), stop);
  if (j.state === "fail") {
    n.querySelector(".line")!.replaceWith(el("span", "why", j.why ?? t("没传完")));
    stop.before(button(t("接着传"), () => { j.state = "wait"; changed(); void pump(); }));
  }
  else if (offline()) n.querySelector(".grow")!.append(small(t("等连上接着传")));
  j.node = n;
  if (j.state !== "fail") paint(j);
  return n;
}
/** 普通输入框在 iPhone 上贴不进图片，要用可编辑的一块。 */
function pasteBox() {
  const box = el("div", "paste"), send = tile("放进中转站", "tray", () => run(add));
  box.contentEditable = "true";
  box.dataset.hint = t("粘贴到这里，电脑上就能看到");
  box.dataset.scroll = "";
  box.setAttribute("role", "textbox");
  box.setAttribute("aria-multiline", "true");
  box.setAttribute("aria-label", box.dataset.hint);
  send.hidden = true;
  const text = () => box.innerText.replace(/\u00a0/g, " ");
  const settle = () => { if (!text().trim()) box.replaceChildren(); send.hidden = !text().trim(); };
  let busy = false;
  async function add() {
    const value = text();
    if (busy || !value.trim()) return;
    busy = send.disabled = true;
    // 没放成就留着，不用再复制一遍
    try { await putText(value); box.replaceChildren(); box.blur(); }
    finally { busy = send.disabled = false; settle(); }
  }
  box.onpaste = e => {
    const files = [...e.clipboardData?.files ?? []], value = e.clipboardData?.getData("text/plain") ?? "";
    if (!files.length && !value) return;
    e.preventDefault();
    if (files.length) return put(files);
    const empty = !text().trim();
    document.execCommand("insertText", false, value);
    settle();
    if (empty) run(add);
  };
  box.oninput = () => {
    // 有的 Safari 不把图片交给上面，直接塞进来一张
    for (const img of box.querySelectorAll("img")) {
      const { src } = img;
      img.remove();
      if (/^(blob|data):/.test(src)) run(async () => { const blob = await (await fetch(src)).blob(); put([new File([blob], "image." + (blob.type.split("/")[1] ?? "png"), { type: blob.type })]); });
    }
    settle();
  };
  return [box, send];
}
/** 文件拖进这个窗口的哪儿都算放进中转站；拖到对话上的是附件，那边自己拦下了。 */
export function shelfDrop() {
  const veil = float(el("div", "drop-veil", icon("tray"), t("松手，放进中转站")));
  veil.hidden = true;
  const ok = () => !!can("tray") && !!can("files") && document.getElementById("status-layer")!.hidden;
  let timer = 0;
  document.addEventListener("dragover", e => {
    if (!e.dataTransfer?.types.includes("Files")) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = ok() ? "copy" : "none";
    veil.hidden = !ok();
    // 拖出窗口时有的浏览器不说一声
    clearTimeout(timer);
    timer = window.setTimeout(() => veil.hidden = true, 400);
  });
  document.addEventListener("drop", e => {
    veil.hidden = true;
    if (!e.dataTransfer?.types.includes("Files")) return;
    e.preventDefault();
    const files = [...e.dataTransfer.files];
    if (ok() && files.length) put(files);
  });
}

// ---------- 样子 ----------
const who = (x: TrayItem) => t("来自 {name}", { name: x.from.id === "mac" ? desk?.mac.name || client.snapshot().mac : x.from.name });
const about = (x: TrayItem) => [who(x), formatRelativeTime(x.at, Date.now(), TEXT[lang]), sized(x.size)].join(" · ");
let lane = Promise.resolve();
const near = typeof IntersectionObserver === "undefined" ? undefined : new IntersectionObserver(all => {
  for (const { isIntersecting, target } of all) {
    if (!isIntersecting) continue;
    near!.unobserve(target);
    const id = (target as HTMLElement).dataset.thumb!;
    // 看得到才去要，一张一张来
    lane = lane.then(async () => {
      if (!thumbs.has(id)) {
        const { image } = await call("tray.thumb", { id });
        if (image) thumbs.set(id, "data:image/jpeg;base64," + image);
      }
      if (thumbs.has(id)) target.replaceChildren(Object.assign(el("img"), { src: thumbs.get(id)!, alt: "" }));
    }).catch(() => {});
  }
});
function one(x: TrayItem) {
  const pic = el("i", "pic", icon(x.kind === "image" ? "photo" : x.kind === "text" ? "all" : "file"));
  if (x.kind === "image") {
    if (thumbs.has(x.id)) pic.replaceChildren(Object.assign(el("img"), { src: thumbs.get(x.id)!, alt: "" }));
    else { pic.dataset.thumb = x.id; near?.observe(pic); }
  }
  const b = button([x.name, about(x)].join(", "), () => view(x), "shelf-item", pic, el("div", "grow", el("b", "", x.name), small("")));
  b.dataset.id = x.id;
  return b;
}
export function shelf() {
  showing = "";
  const d = panel(t("中转站")), sending = el("div", "block"), list = el("div", "block"), foot = small("");
  d.classList.add("shelf");
  d.append(small(t("放进来的东西，连着这台电脑的设备都能取")));
  if (can("files")) d.append(el("div", "tiles", tile("加照片", "photo", () => choose("image/*,video/*", put, true)), tile("加文件", "file", () => choose("", put, true))));
  d.append(...pasteBox(), sending, list, foot);
  const nodes = new Map<string, HTMLElement>();
  let rows = "";
  const paintAll = () => {
    if (!d.isConnected) { if (draw === paintAll) draw = undefined; clearInterval(timer); return; }
    // 传到第几块由 paint 就地改，行有增减、换了状态才重画
    const next = jobs.map(j => jobs.indexOf(j) + j.state + j.file.name).join() + offline();
    if (next !== rows) { rows = next; sending.replaceChildren(...jobs.map(jobRow)); }
    for (const id of nodes.keys()) if (!items.some(x => x.id === id)) nodes.delete(id);
    const want = items.map(x => {
      const n = nodes.get(x.id) ?? one(x);
      nodes.set(x.id, n);
      n.querySelector(".sub")!.textContent = about(x);
      return n;
    });
    if (want.length !== list.childElementCount || want.some((n, i) => list.children[i] !== n)) list.replaceChildren(...want);
    if (!items.length && !jobs.length) list.replaceChildren(el("div", "nothing", icon("tray"), t("还没有东西")));
    foot.textContent = [t("7 天后自动清掉"), t("单个文件不能超过 1 GB")].join(lang === "zh" ? "，" : ". ");
  };
  const timer = window.setInterval(paintAll, 20000);
  draw = paintAll;
  changed();
}
function view(x: TrayItem) {
  const d = panel(x.kind === "text" ? t("文字") : x.name, shelf), main = el("div", "shown"), acts = el("div", "block");
  draw = undefined;
  showing = x.id;
  d.classList.add("shelf");
  const drop = button(t("删掉"), () => run(async () => {
    drop.disabled = true;
    try { showing = ""; await call("tray.drop", { id: x.id }); }
    catch (e) { drop.disabled = false; showing = x.id; throw e; }
    items = items.filter(i => i.id !== x.id);
    if (d.isConnected) shelf(); else changed();
  }), "choice", icon("trash"), t("删掉"));
  d.append(main, small(about(x)), acts);
  whenBack(d, () => view(x));
  if (x.kind === "text") {
    let full = x.text ?? x.name;
    const body = el("p", "clipText", full), copy = button(t("复制文字"), () => run(async () => { await navigator.clipboard.writeText(full); toast(t("已复制")); }), "choice", icon("copy"), t("复制文字"));
    body.dataset.scroll = "";
    main.append(body);
    acts.append(copy, drop);
    if (x.cut) {
      copy.disabled = true;
      run(async () => { full = (await call("tray.text", { id: x.id })).text; body.textContent = full; copy.disabled = false; });
    }
    return;
  }
  // 预览时已经取下来的，存的时候不用再取一遍
  let got: Blob | undefined;
  const take = () => call("tray.take", { id: x.id });
  acts.append(button(t(window.shoalFar ? "存到这台 Mac" : "存到手机"), () => {
    if (got) { save(x.name, got); return; }
    void download(take, x, () => { if (!layer().hidden) shelf(); });
  }, "choice", icon("down"), t(window.shoalFar ? "存到这台 Mac" : "存到手机")), drop);
  const none = () => main.replaceChildren(el("div", "nothing", icon(x.kind === "image" ? "photo" : "file"), t("没有预览，可以存下来看")));
  if (x.kind !== "image" || x.size > PREVIEW) return none();
  const wait = el("progress"), little = thumbs.get(x.id);
  main.append(...(little ? [Object.assign(el("img"), { src: little, alt: x.name })] : []), wait);
  wait.max = x.size || 1;
  wait.setAttribute("aria-label", t("正在取"));
  void new Download(take).run(at => { wait.value = at; return d.isConnected; }).then(({ blob }) => {
    const src = URL.createObjectURL(blob), img = Object.assign(el("img"), { alt: x.name });
    got = blob;
    img.onload = () => { main.replaceChildren(img); };
    // HEIC 这类，浏览器解不开的，留着小图
    img.onerror = () => { if (little) wait.remove(); else none(); };
    img.src = src;
    const free = () => { if (!d.isConnected) { URL.revokeObjectURL(src); document.removeEventListener("cover", free); } };
    document.addEventListener("cover", free);
  }).catch(e => {
    if (e instanceof Dropped || !d.isConnected || offline()) return;
    if (little) wait.remove(); else none();
    problem(e);
  });
}
