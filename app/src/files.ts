// 对话里提到的文件：影音和图片就地放出来，文档和压缩包一行一个，双击打开。有没有这个文件由后台去看，没有的不显示。
import { ext, kindOf, plain, runs, type FileInfo } from "../../shared/files";
import { t } from "../../product/i18n";
import { bareLocal, replyPaths } from "./references";
import { esc, ic } from "./bits";
import { say } from "./data";
import { workPath } from "./flow/metrics";
import { A, call, shell } from "./live";
import { project, sub, S } from "./state";
import "./files.css";
import { gallery } from "./gallery";
import { bindReader, reader } from "./reader";
import { documentKind } from "../../hub/src/documents";
function fileScope(path = "") {
  const dir = sub()?.job.dir || project().raw?.path;
  const absolute = workPath(path, dir);
  const owner = A.projects.filter(p => p.path && (absolute ? absolute.startsWith(p.path + "/") : p.path === dir))
    .sort((a,b) => b.path.length - a.path.length)[0];
  return { id: owner?.id ?? project().id, root: owner?.path ?? dir, path: absolute };
}
bindReader(fileScope);

const FIRST = 6;
/** 查过的：没有的过 15 秒再看一次（可能刚写出来），有的一分钟看一次（可能改过）。 */
const seen = new Map<string, { at: number; v: FileInfo | null }>(), asking = new Set<string>(), broken = new Set<string>();
/** 还没发出去的本地图片（比如从项目外拖进来的）先用页面里的临时地址显示，移除或发完后释放。 */
const localUrls = new Map<string, string>();
let queue: { project: string; path: string }[] = [], hear = () => {}, warn = (_: string) => {};
export const onFiles = (redraw: () => void, toast: (s: string) => void) => { hear = redraw; warn = toast; };
export const rememberLocalImage = (path: string, file: File) => {
  if (!path || !file.type.startsWith("image/") || localUrls.has(path)) return;
  localUrls.set(path, URL.createObjectURL(file));
};
export const forgetLocalImage = (path: string) => {
  const url = localUrls.get(path);
  if (!url) return;
  URL.revokeObjectURL(url); localUrls.delete(path); broken.delete(url);
};
const keyOf = (p: string, f: string) => `${p}\0${f}`;
function look(p: string, f: string): FileInfo | null {
  const k = keyOf(p, f), had = seen.get(k);
  if ((!had || Date.now() - had.at > (had.v ? 60000 : 15000)) && !asking.has(k)) {
    asking.add(k); queue.push({ project: p, path: f });
    if (queue.length === 1) queueMicrotask(() => void flush());
  }
  return had?.v ?? null;
}
let generation = 0;
async function flush() {
  const current = generation;
  const l = queue; queue = []; let changed = false;
  for (const p of new Set(l.map((x) => x.project))) {
    const mine = l.filter((x) => x.project === p);
    for (let i = 0; i < mine.length; i += 100) {
      const part = mine.slice(i, i + 100), r = await call("file.look", { project: p, paths: part.map((x) => x.path) }).catch(() => undefined);
      if (generation !== current) return;
      part.forEach((x, n) => {
        const k = keyOf(p, x.path), v = r?.list[n] ?? null; asking.delete(k);
        if (JSON.stringify(seen.get(k)?.v ?? null) !== JSON.stringify(v)) changed = true;
        seen.delete(k); seen.set(k, { at: Date.now(), v });
        if (seen.size > 2048) seen.delete(seen.keys().next().value!);
      });
    }
  }
  if (changed) hear();
}

const sized = (n: number) => (n < 1024 ? `${n} B` : n < 1 << 20 ? `${Math.round(n / 1024)} KB` : n < 1 << 30 ? `${(n / (1 << 20)).toFixed(1)} MB` : `${(n / (1 << 30)).toFixed(2)} GB`);
const name = (p: string) => p.split("/").at(-1)!;
/** 文本阅读器覆盖已知文档和未登记扩展名。媒体与 PDF 仍交给各自的系统/内嵌预览。 */
const readerPath = (p: string) => !!documentKind(p) || ext(p) === "svg" || !kindOf(p);
function one(f: FileInfo): string {
  const play = !!f.src && !broken.has(f.src), src = esc(f.src ?? ""), at = esc(f.path), can = !runs(f.path);
  const view = !play ? "" : f.kind === "video" ? `<video controls playsinline preload="none" src="${src}"></video>` : f.kind === "audio" ? `<audio controls preload="none" src="${src}"></audio>` : `<button type="button" class="picture" data-photo="${at}" aria-label="${t("查看图片")} · ${esc(name(f.path))}"><img src="${src}" loading="lazy" decoding="async" alt="${esc(name(f.path))}"></button>`;
  const act = (how: string, label: string) => `<button type="button" data-file="${at}" data-how="${how}">${label}</button>`;
  const doc = f.kind === "file" || !!documentKind(f.path);
  const does = shell?.file ? `<span>${can ? act("open", t("打开")) : ""}${play && f.kind !== "image" ? "" : act("look", t("预览"))}${act("show", t("在访达中显示"))}</span>` : (doc || !play) ? `<span>${act("look",t("预览"))}</span>` : "";
  const badge = doc ? `<span class="paper" aria-hidden="true">${ext(f.path).toUpperCase().slice(0,4)}</span>` : ic("file");
  return `<div class="file${doc ? " document" : ""}" data-kind="${play ? f.kind : "file"}">${view}<div class="fl" tabindex="0" data-twice="${at}" title="${at}${shell?.file && can ? `\n${t("双击打开")}` : ""}">${badge}<b>${esc(name(f.path))}</b><small>${[doc ? "" : ext(f.path).toUpperCase(), f.size ? sized(f.size) : ""].filter(Boolean).join(t("，"))}</small>${does}</div></div>`;
}
/** 这段话里提到、也确实在的文件。 */
const replies = new WeakMap<object,{text:string; files:string[]}>();
const earlier = new Set<string>();
export function revealEarlier(id:string) {
  earlier.delete(id); earlier.add(id);
  if (earlier.size>12) earlier.delete(earlier.values().next().value!);
}
export function filesOf(item:{id:string;text:string}, eager=true): string {
  const p = project().id; if (!p) return "";
  const {id,text}=item;
  let result=replies.get(item);
  if (!result || result.text!==text) {
    const extra = [...text.matchAll(bareLocal)].map((m) => plain(m[2]!)).filter((p) => !p.includes("\0"));
    result={text,files:[...new Set([...replyPaths(text), ...extra])]};
    replies.set(item,result);
  }
  // 很长的历史里保留原链接。每条最多四十个路径，自动和手动的预览合计不挤穿查询缓存。
  if (result.files.length && !eager && !earlier.has(id)) {
    return `<button type="button" class="earlier-files" data-act="earlierFiles" data-id="${esc(id)}">${ic("file")}${esc(t("查看这条消息的文件"))}</button>`;
  }
  const had = new Set<string>(), l = result.files.map(f => { const scope = fileScope(f); return look(scope.id,scope.path); }).filter((f): f is FileInfo => !!f && !had.has(f.path) && !!had.add(f.path));
  if (!l.length) return "";
  const k = `${id}f`, all = S.open.has(k) || l.length <= FIRST + 1;
  const group: string[] = [];
  let type = "", block: string[] = [];
  const flush = () => { if (block.length) group.push(`<div class="${type}${type === "artwork" && block.length > 1 ? " multiple" : ""}">${block.join("")}</div>`); block=[]; };
  for (const f of all ? l : l.slice(0,FIRST)) {
    const kind=f.src && !broken.has(f.src) && (f.kind==="image" || f.kind==="video") ? "artwork" : (f.kind === "file" || documentKind(f.path)) ? "paperwork" : "tracks";
    if (kind!==type) { flush(); type=kind; }
    block.push(one(f));
  }
  flush();
  return `<div class="got">${group.join("")}${all ? "" : `<button type="button" data-act="open" data-id="${k}">${t("显示其余 {n} 个文件", { n: l.length - FIRST })}</button>`}</div>`;
}
/** 附件、改过的文件：只有名字，点一下打开。 */
export const fileLink = (path: string, label: string, icon = "") => `<button type="button" data-file="${esc(path)}" data-how="${readerPath(path) ? "look" : "open"}" title="${esc(path)}">${icon}${esc(label)}</button>`;
const imageSrc = (p: string, f: string, allowLocal: boolean): string => {
  if (kindOf(f) !== "image") return "";
  const local = allowLocal ? localUrls.get(f) : undefined;
  if (local && !broken.has(local)) return local;
  const info = p ? look(p, f) : null;
  return info?.src && !broken.has(info.src) ? info.src : "";
};
/** 输入框附件行：能显示的图片画成缩略图，其余（或读不到的图）照旧显示文件名。 */
export function draftFileHtml(f: string): string {
  const label = name(f), at = esc(f), src = imageSrc(project().id, f, true);
  const rm = `<button type="button"${src ? ' class="thumb-x"' : ""} data-act="unfile" data-id="${at}" aria-label="${esc(t("移除 {name}", { name: label }))}">${ic("close")}</button>`;
  if (!src) return `<span title="${at}">${ic("file")}${esc(label)}${rm}</span>`;
  return `<span class="fthumb" title="${at}"><button type="button" class="thumb-open" data-file="${at}" data-how="look" aria-label="${esc(t("预览"))} ${esc(label)}"><img src="${esc(src)}" alt="${esc(label)}"></button>${rm}</span>`;
}
/** 已发出 / 排队中 / 中途插入的消息附件：图片直接摆在文字上面，其余保持文件名链接。 */
export function sentFilesHtml(l: string[]): string {
  const p = project().id, imgs: { path: string; src: string }[] = [], rest: string[] = [];
  for (const f of l) {
    const src = imageSrc(p, f, false);
    if (src) imgs.push({ path: f, src }); else rest.push(f);
  }
  const pic = imgs.length ? `<div class="att-imgs">${imgs.map(({ path, src }) => `<button type="button" class="att-img" data-file="${esc(path)}" data-how="look" title="${esc(path)}" aria-label="${esc(t("预览"))} ${esc(name(path))}"><img src="${esc(src)}" alt="${esc(name(path))}"></button>`).join("")}</div>` : "";
  const txt = rest.length ? `<p class="att">${rest.map((f) => fileLink(f, name(f), ic("file"))).join("")}</p>` : "";
  return pic + txt;
}

// 只让接近视口的音视频读取时长、封面。保留已有元素，避免滚动打断播放。
const media = new IntersectionObserver(entries => {
  for (const e of entries) if (e.isIntersecting) {
    const item = e.target as HTMLMediaElement;
    media.unobserve(item);
    if (item.isConnected && item.preload === "none") item.preload = "metadata";
  }
}, {root:document.querySelector("#chat"),rootMargin:"350px 0px"});
const observed = new Set<Element>();
/** keep：各段对话没发出去的附件，切回去还要看得到缩略图。 */
export function releaseFiles(box: HTMLElement, keep: ReadonlySet<string>) {
  generation++;
  queue = [];
  seen.clear();
  asking.clear();
  broken.clear();
  earlier.clear();
  media.disconnect();
  observed.clear();
  for (const player of box.querySelectorAll<HTMLMediaElement>("video, audio")) {
    player.pause();
    player.removeAttribute("src");
    player.load();
  }
  for (const img of box.querySelectorAll("img")) img.removeAttribute("src");
  for (const path of localUrls.keys()) if (!keep.has(path)) forgetLocalImage(path);
}
export function watchPlayers(box:HTMLElement) {
  for (const el of observed) if (!el.isConnected) {media.unobserve(el); observed.delete(el);}
  for (const el of box.querySelectorAll(".got :is(video,audio)[preload=none]")) {
    if (!observed.has(el)) { observed.add(el); media.observe(el); }
  }
}
async function act(path: string, how: "open" | "look" | "show") {
  // 网页版没有系统快速查看器，所有“预览”动作都走同一套受限阅读器。
  // 桌面版也用它处理文本和不可内嵌的文件，避免浏览器默认白底页面混进应用。
  const scope = fileScope(path);
  if (how === "look" && readerPath(path)) return reader(scope.id,scope.path,undefined,scope.root);
  if (!shell?.file) { warn(t("请在桌面应用里打开")); return; }
  try {
    const f = (await call("file.look", { project: scope.id, paths: [scope.path] })).list[0], r = f ? await shell.file(f.path, how) : "gone";
    if (r === "gone") warn(t("未找到该文件，可能已移动或删除")); else if (r === "shown" && how !== "show") warn(t("没有能打开它的应用，已在访达中显示"));
    else if (r === "held") warn(t("这是可执行文件，已在访达中显示，由你决定是否运行"));
  } catch (e) { say(e); }
}
function viewGallery(button:HTMLElement) {
  const parent=button.closest(".got,.att-imgs,#files");
  const sources=parent ? [...parent.querySelectorAll<HTMLElement>("[data-photo],.att-img,.thumb-open")] : [button];
  const images=sources.map(el=>({path:el.dataset.photo ?? el.dataset.file ?? "",src:el.querySelector("img")?.src ?? ""})).filter(x=>x.src && x.path);
  const at=images.findIndex(x=>x.path===(button.dataset.photo ?? button.dataset.file));
  if (at===-1) return false;
  gallery(images,at); return true;
}
async function follow(button:HTMLElement) {
  if (button.matches("[data-photo],.att-img,.thumb-open") && viewGallery(button)) return;
  const path=button.tagName==="A" ? plain(button.dataset.file!) : button.dataset.file!;
  if (!path) return;
  const kind=kindOf(path), how=button.dataset.how as "look"|"open"|"show"|undefined;
  if (kind && kind!=="file" && !how) {
    const scope = fileScope(path), id = scope.id;
    let f=seen.get(keyOf(id,scope.path))?.v;
    if (!f) f=(await call("file.look",{project:id,paths:[scope.path]}).catch(()=>undefined))?.list[0];
    if (id!==fileScope(path).id || !button.isConnected) return;
    if (f?.src && !broken.has(f.src)) {
      const next=button.closest("#talk > [data-k]")?.nextElementSibling;
      const local=next?.matches(".got") ? next : button.closest(".got");
      const card=local && [...local.querySelectorAll<HTMLElement>("[data-twice]")].find(el=>el.dataset.twice===f.path)?.closest(".file");
      if (kind==="image") {
        const image=card?.querySelector<HTMLElement>("[data-photo]");
        if (image && viewGallery(image)) return;
        gallery([{src:f.src,path:f.path}],0); return;
      }
      const player=card?.querySelector<HTMLMediaElement>("audio,video");
      if (player) {player.scrollIntoView({block:"center"});player.focus({preventScroll:true});return;}
    }
  }
  await act(path, how ?? "open");
}
addEventListener("click", e => {
  const b=(e.target as Element).closest?.<HTMLElement>("[data-photo],[data-file]");
  if (b) void follow(b);
});
addEventListener("dblclick", (e) => { const el = e.target as HTMLElement, b = el.closest?.<HTMLElement>("[data-twice]"); if (b && !el.closest("button")) void act(b.dataset.twice!, "open"); });
addEventListener("keydown", (e) => {
  const el = e.target as HTMLElement; if (e.isComposing) return;
  if (e.key === "Enter" && el.dataset?.twice) void act(el.dataset.twice, "open");
  else if (e.key === "Enter" && el.matches?.("a[data-file]")) void follow(el);
  // 和访达一样，空格是快速查看
  else if (e.key === " " && el.dataset?.twice) { e.preventDefault(); void act(el.dataset.twice, "look"); }
});
// 编码放不了的（比如某些 mov）或读不到的图片，退回成一行文件
addEventListener("error", (e) => { const m = e.target as HTMLMediaElement; if (m instanceof Element && m.matches(".got :is(video, audio, img), .att-imgs img, #files img")) { broken.add(m.getAttribute("src")!); if (broken.size > 512) broken.delete(broken.values().next().value!); hear(); } }, true);
