// 中转站：连着这台电脑的设备都能放、都能取的一格。东西在后台，这里只摆出来；剪贴板自动对上的开关也在这一页。
import type { ClipState, TrayFrom, TrayRow } from "../../product/tray";
import type { Opt } from "./pick";
import { t } from "../../product/i18n";
import { ext, kindOf } from "../../shared/files";
import { esc, ic, pageHead, rewrite, toggle } from "./bits";
import { confirmDanger } from "./confirm";
import { demoConnect, demoHas } from "./connect";
import { ago, moment, say } from "./data";
import { A, call, link, shell } from "./live";
import { S } from "./state";
import "./tray.css";

const selected = new Set<string>();
let selecting = false;
const SEEN = "sharkpool.tray.seen";
let host: HTMLElement | null = null, rows: TrayRow[] | undefined, clip: ClipState | undefined, lost = false, putting = 0;
type Update = { t: "tray"; item: TrayRow } | { t: "tray-gone"; id: string };
const pending = new Set<Map<string, Update>>();
let clipRequest = 0;
let seen = (() => { try { return Number(localStorage.getItem(SEEN)) || 0; } catch { return 0; } })();
let side = () => {}, tell = (_: string) => {};
const thumbs = new Map<string, string>(), full = new Map<string, string>(), open = new Set<string>();

const mine = (r: TrayRow) => r.from.id === "mac";
/** 别的设备放的、还没看过的。 */
export const trayNews = () => (rows ?? []).filter((r) => !mine(r) && r.at > seen).length;
function look() {
  // 窗口在后面时不算看过
  if (!host || !document.hasFocus() || !trayNews()) return;
  seen = Math.max(...rows!.map((r) => r.at));
  try { localStorage.setItem(SEEN, String(seen)); } catch { /* 记不下来，下次打开还会出数字 */ }
  side();
}
const sort = () => rows?.sort((a, b) => b.at - a.at);
export async function loadTray() {
  if (demoConnect) rows ??= demoHas("empty") ? [] : demoRows();
  else {
    const changes = new Map<string, Update>();
    pending.add(changes);
    const r = await call("tray.list", {}).catch(() => undefined);
    if (!pending.has(changes)) return;
    if (r) {
      // 只有拿到更新的列表后，才能丢掉先发出的请求。
      for (const older of pending) {
        pending.delete(older);
        if (older === changes) break;
      }
      lost = false;
      rows = r.items;
      for (const change of changes.values()) apply(change);
      const ids = new Set(rows.map(row => row.id));
      for (const cache of [thumbs, full, open, asked]) for (const id of cache.keys()) if (!ids.has(id)) cache.delete(id);
    } else {
      pending.delete(changes);
      lost = !pending.size;
    }
  }
  sort(); side(); redrawTray();
}
/** 后台推来的：放进来一件，或者少了一件。 */
export function trayPush(p: Update) {
  for (const changes of pending) changes.set(p.t === "tray" ? p.item.id : p.id, p);
  if (!rows) return;
  apply(p);
  sort(); side(); redrawTray();
}
function apply(p: Update) {
  if (!rows) return;
  const id = p.t === "tray" ? p.item.id : p.id;
  rows = rows.filter((r) => r.id !== id);
  if (p.t === "tray") rows.push(p.item);
  else { thumbs.delete(id); full.delete(id); open.delete(id); asked.delete(id); }
}
async function readClip() {
  const n = ++clipRequest;
  const result = demoConnect ? clip ?? { on: true, access: demoHas("ask") ? "ask" : demoHas("denied") ? "denied" : "ok" } : await call("clip.state", {}).catch(() => undefined);
  if (n !== clipRequest || (result?.on === clip?.on && result?.access === clip?.access)) return;
  clip = result;
  redrawTray();
}

// ---------- 样子 ----------
const sized = (n: number) => (n < 1024 ? `${n} B` : n < 1 << 20 ? `${Math.round(n / 1024)} KB` : n < 1 << 30 ? `${(n / (1 << 20)).toFixed(1)} MB` : `${(n / (1 << 30)).toFixed(2)} GB`);
const device = (f: TrayFrom) => ic(f.kind === "mac" ? "display" : f.kind === "web" ? "web" : "phone");
const button = (what: string, id: string, label: string) => `<button type="button" data-tray="${what}" data-id="${esc(id)}">${label}</button>`;
const long = (r: TrayRow) => r.kind === "text" && (!!r.cut || (r.text ?? r.name).trim() !== r.name.trim());
function one(r: TrayRow, today: number) {
  const on = open.has(r.id), id = esc(r.id), drag = !!shell?.drag && !!r.path;
  const pic = r.kind === "image" ? `<span class="tr-pic" data-pic="${id}">${ic("file")}</span>` : r.kind === "text" ? `<span class="tr-pic text">${t("文字")}</span>` : `<span class="tr-pic">${esc(ext(r.name).toUpperCase().slice(0, 4)) || ic("file")}</span>`;
  const who = mine(r) ? t("这台电脑") : r.from.name;
  return `<li class="tr-row${on ? " on" : ""}" data-row="${id}"${drag ? ' draggable="true"' : ""}>${pic}
    <div class="tr-main"><b title="${esc(r.name)}">${esc(r.name)}</b><small><span>${sized(r.size)}</span><span class="tr-from">${device(r.from)}<em>${esc(who)}</em></span><time>${today <= r.at ? ago(r.at) : moment(r.at)}</time></small></div>
    <div class="tr-acts">${selecting ? `<button type="button" data-tray="choose" data-id="${id}" aria-pressed="${selected.has(r.id)}" aria-label="${esc(r.name)}">${selected.has(r.id) ? "✓ " + t("已选择") : t("选择")}</button>` : r.kind === "text" ? (long(r) ? button("text", r.id, on ? t("收起") : t("看全文")) : "") : button("open", r.id, t("打开"))}${button("copy", r.id, t("拷贝"))}<button type="button" class="ib" data-pop="tray" data-id="${id}" aria-haspopup="menu" aria-label="${esc(t("「{name}」的更多操作", { name: r.name }))}">${ic("more")}</button></div>
    ${on ? `<pre class="tr-text" tabindex="0">${esc(full.get(r.id) ?? r.text ?? r.name)}</pre>` : ""}</li>`;
}
const startOf = (back: number) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - back); return d.getTime(); };
function list(all: TrayRow[]) {
  const today = startOf(0), before = startOf(1);
  return ([[t("今天"), (r) => r.at >= today], [t("昨天"), (r) => r.at < today && r.at >= before], [t("更早"), (r) => r.at < before]] as [string, (r: TrayRow) => boolean][])
    .map(([name, fits]) => { const l = all.filter(fits); return l.length ? `<section><h3>${name}</h3><ul>${l.map(row => one(row, today)).join("")}</ul></section>` : ""; }).join("");
}
const empty = () => `<div class="tr-empty"><h3>${t("还没有东西")}</h3><ul>
  <li>${ic("tray")}${t("把文件拖进这一页，或者拖到左边栏的「中转站」上")}</li>
  <li>${ic("copy")}${t("按 ⌘V，粘贴文字或图片")}</li>
  <li>${ic("phone")}${t("手机上打开「中转站」，照片和文件放进来，这里就能取")}</li></ul></div>`;
function clipRow() {
  if (!clip) return "";
  const name = t("剪贴板自动对上"), stuck = clip.access === "ask" || clip.access === "denied";
  return `<div class="tr-clip"><div><strong>${name}</strong><span>${t("谁最后复制，两边粘贴的就是谁的")}</span>
    ${clip.on && stuck ? `<span class="amber">${clip.access === "ask" ? t("现在系统每次都会问你") : t("现在系统不让群游读剪贴板")}${t("。")}${t("打开「系统设置 › 隐私与安全性 › 从其他App粘贴」，把群游改成「允许」")}</span>` : ""}</div>
    ${toggle(clip.on, "", 'data-tray="clip"', name)}</div>`;
}
export function redrawTray() {
  if (!host) return;
  look();
  for (const id of selected) if (!find(id)) selected.delete(id);
  if (!rows?.length) selecting = false;
  const actions = rows?.length ? `<button class="btn" type="button" data-tray="select">${selecting ? t("取消选择") : t("多选")}</button>` : "";
  const drop = `<button class="btn" type="button" data-tray="remove"${selected.size ? "" : " disabled"}>${t("删掉所选 {n} 件", { n: selected.size })}</button>`;
  const phone = demoConnect ? (demoHas("alone") ? undefined : "iPhone") : A.remote.stage === "live" ? A.remote.phone?.name : undefined;
  const sub = `${t("放进来的东西，连着这台电脑的设备都能取")}${t("。")}${phone ? t("眼下连着 {name}", { name: phone }) : t("眼下没有设备连着")}`;
  const body = rows?.length ? list(rows) : rows ? empty() : lost && link.on ? `<div class="tr-empty"><h3>${t("读不到中转站里的东西")}</h3><button type="button" class="btn" data-tray="again">${t("再读一次")}</button></div>` : `<p class="tr-wait" aria-busy="${link.on}">${link.on ? t("正在读取…") : t("未连接后台服务，请稍后重试")}</p>`;
  if (rewrite(host, `<div class="sheet">${pageHead(S.side, t("中转站"), sub, actions + (selecting ? drop : `<button type="button" class="btn ink tr-pick" data-tray="pick">${ic("plus")}${t("选文件")}</button>`))}
    ${clipRow()}${putting ? `<p class="tr-wait" aria-busy="${link.on}" role="status">${t("正在放进来…")}</p>` : ""}${body}
    <footer class="tr-foot"><small>${t("7 天后自动清掉")}</small>${rows?.length && !selecting ? `<button type="button" data-tray="clear">${t("全部清掉")}</button>` : ""}</footer></div>
    <div class="tr-veil" aria-hidden="true"><b>${ic("tray")}${t("松手，放进中转站")}</b></div>`)) for (const e of host.querySelectorAll<HTMLElement>("[data-pic]")) thumbs.has(e.dataset.pic!) ? paintThumb(e) : near.observe(e);
}
/** 左边栏那一项。拖着文件到它上面时换一句话，松手就放进来。 */
export function trayEntry() {
  const n = trayNews();
  return `<button type="button" class="chief tray-in${S.page === "tray" ? " on" : ""}" data-act="page" data-id="tray" aria-pressed="${S.page === "tray"}">${ic("tray")}<span class="tray-name">${t("中转站")}</span><span class="tray-drop">${t("松手，放进中转站")}</span>${n ? `<b class="tray-n" aria-label="${esc(t("{n} 件新的", { n }))}">${n}</b>` : ""}</button>`;
}
const paintThumb = (e: HTMLElement) => { const src = thumbs.get(e.dataset.pic!); if (src) e.innerHTML = `<img src="${src}" alt="">`; };
const asked = new Map<string, symbol>();
async function thumb(id: string) {
  if (!host || !find(id) || asked.has(id)) return;
  const request = Symbol();
  asked.set(id, request);
  const image = demoConnect ? demoThumb(id) : await call("tray.thumb", { id }).then((r) => r.image && `data:image/jpeg;base64,${r.image}`, () => { if (asked.get(id) === request) asked.delete(id); return undefined; });
  if (!image || asked.get(id) !== request || !find(id)) return;
  thumbs.set(id, image);
  for (const e of host?.querySelectorAll<HTMLElement>("[data-pic]") ?? []) if (e.dataset.pic === id) paintThumb(e);
}
// 看得到才去要小图：两百件一起要，后台要忙一阵
const near = new IntersectionObserver((entries) => {
  for (const x of entries) if (x.isIntersecting) { near.unobserve(x.target); void thumb((x.target as HTMLElement).dataset.pic!); }
});

// ---------- 放进来 ----------
async function put(what: { paths: string[] } | { text: string }) {
  putting++; redrawTray();
  try {
    if (demoConnect) demoPut(what);
    else await call("tray.put", what);
  } catch (e) { say(e); }
  putting--; redrawTray();
}
async function pick() {
  if (demoConnect) return put({ paths: ["photo.png"] });
  if (!shell) return tell(t("请在桌面应用里打开"));
  const paths = await shell.pickFiles({ title: t("选要放进中转站的文件") });
  if (paths.length) await put({ paths });
}
/** 文件夹先不收；从这一页拖出去又放回来的也不收，免得多出一份。 */
function dropped(d: DataTransfer) {
  const own = new Set((rows ?? []).map((r) => r.path));
  const dirs = new Set([...d.items].filter((i) => i.kind === "file").flatMap((i, n) => (i.webkitGetAsEntry?.()?.isDirectory ? [n] : [])));
  const files = [...d.files].filter((_, n) => !dirs.has(n));
  const paths = files.map((f) => (demoConnect ? f.name : shell?.pathOf(f) ?? "")).filter((p) => p && !own.has(p));
  if (dirs.size) tell(t("文件夹先不收，压缩成一个文件再放进来"));
  if (paths.length) void put({ paths });
}
async function paste(e: ClipboardEvent) {
  if (S.page !== "tray" || document.querySelector("dialog[open]") || (e.target as HTMLElement).closest?.("input, textarea") || !e.clipboardData) return;
  const files = [...e.clipboardData.files], text = e.clipboardData.getData("text/plain");
  e.preventDefault();
  const paths = files.map((f) => shell?.pathOf(f) ?? "").filter(Boolean);
  if (paths.length) return put({ paths });
  // 表格软件复制时图和字都给，要的是字
  if (text.trim()) return put({ text });
  const image = files.find((f) => f.type.startsWith("image/"));
  if (!image) return tell(t("剪贴板里没有文字或图片"));
  try {
    if (demoConnect) return await put({ paths: ["image.png"] });
    if (shell) await put({ paths: [await shell.keepImage(await image.arrayBuffer(), image.type)] });
  } catch (x) { say(x); }
}
/** 拖着文件时，整页和左边栏那一项都能放。要赶在输入框、技能页的拖放之前接住，所以在捕获阶段听。 */
let taking = false;
function wireDrag() {
  const root = document.documentElement, clear = () => root.classList.remove("tray-drag", "tray-over");
  const here = (e: DragEvent) => S.page === "tray" || !!(e.target as HTMLElement).closest?.(".tray-in");
  document.addEventListener("dragover", (e) => {
    if (taking || !e.dataTransfer?.types.includes("Files")) return;
    const on = here(e);
    root.classList.add("tray-drag");
    root.classList.toggle("tray-over", on);
    if (!on) return;
    e.preventDefault(); e.stopPropagation();
    e.dataTransfer.dropEffect = "copy";
    document.querySelector("#dock")?.classList.remove("take");
  }, true);
  document.addEventListener("dragleave", (e) => { if (!e.relatedTarget) clear(); }, true);
  document.addEventListener("drop", (e) => {
    clear();
    if (!e.dataTransfer?.types.includes("Files") || !here(e)) return;
    e.preventDefault(); e.stopPropagation();
    if (!taking) dropped(e.dataTransfer);
  }, true);
  // 往外拖交给系统以后，页面收不到「拖完了」：下一次动鼠标时手里没按着，就是完了
  document.addEventListener("dragstart", (e) => {
    const r = rows?.find((x) => x.id === (e.target as HTMLElement).closest?.<HTMLElement>(".tr-row")?.dataset.row);
    if (!r?.path || !shell?.drag) return;
    e.preventDefault(); taking = true;
    shell.drag(r.path);
  });
  document.addEventListener("pointermove", (e) => { if (taking && !e.buttons) taking = false; });
}

// ---------- 按下去 ----------
const find = (id: string) => rows?.find((r) => r.id === id);
async function words(r: TrayRow) {
  if (!r.cut) return r.text ?? r.name;
  if (!full.has(r.id)) full.set(r.id, (await call("tray.text", { id: r.id })).text);
  return full.get(r.id)!;
}
const local = async (what: "tray.open" | "tray.show" | "tray.copy", id: string) => { if (!demoConnect) await call(what, { id }); };
const ACT: Record<string, (r: TrayRow, b: HTMLElement) => Promise<unknown> | void> = {
  open: (r) => local("tray.open", r.id),
  show: (r) => local("tray.show", r.id),
  copy: (r) => local("tray.copy", r.id).then(() => tell(t("已拷贝，去要用的地方粘贴"))),
  text: async (r) => { if (!open.delete(r.id)) { await words(r); open.add(r.id); } redrawTray(); },
  // 外壳用系统的存储面板复制一份；老外壳和浏览器里没有，一段字由页面自己写成文件，别的就不列出来
  save: async (r) => {
    if (demoConnect) return;
    if (shell?.saveAs && r.path) {
      const did = await shell.saveAs(r.path, r.name);
      if (did === "ok") tell(t("已存好"));
      if (did === "gone") tell(t("这件已经不在中转站里了"));
      if (did === "fail") tell(t("没存下来，换个地方再试"));
      return;
    }
    if (r.kind !== "text") return;
    const a = document.createElement("a"), url = URL.createObjectURL(new Blob([await words(r)], { type: "text/plain" }));
    a.href = url; a.download = `${r.name.replace(/[/:\\]/g, " ").slice(0, 40).trim() || t("文字")}.txt`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  },
  drop: async (r, b) => {
    if (!await confirmDanger({ title: t("删掉「{name}」？", { name: r.name }), body: t("连着的设备也取不到了。原来的文件不受影响。"), action: t("删掉"), trigger: b })) return;
    if (demoConnect) trayPush({ t: "tray-gone", id: r.id });
    else await call("tray.drop", { id: r.id });
  },
};
const run = (what: string, id: string, b: HTMLElement) => { const r = find(id); if (r) void Promise.resolve(ACT[what]?.(r, b)).catch(say); };
export function trayMenu(b: HTMLElement): Opt[] {
  const r = find(b.dataset.id ?? "");
  if (!r) return [];
  const item = (what: string, label: string): Opt => ({ label, do: () => run(what, r.id, b) });
  return [
    ...(r.kind === "text" ? [] : [item("open", t("打开")), item("show", t("在访达中显示"))]),
    item("copy", t("拷贝")),
    ...(r.kind === "text" || (shell?.saveAs && r.path) ? [item("save", t("存到…"))] : []),
    item("drop", t("删掉")),
  ];
}
async function setClip() {
  if (!clip) return;
  const on = !clip.on;
  const result = demoConnect ? { ...clip, on } : await call("clip.auto", { on });
  clipRequest++;
  clip = result;
  redrawTray();
}
const shortName = (name: string) => name.length > 44 ? name.slice(0, 32) + "…" + name.slice(-10) : name;
async function clear(b: HTMLElement, partial = false) {
  const items = rows?.filter(r => !partial || selected.has(r.id)) ?? [];
  const ids = items.map(r => r.id);
  if (!ids.length) return;
  if (!await confirmDanger(partial ? {
    title: t("删掉所选 {n} 件？", { n: ids.length }),
    body: items.slice(0, 3).map(r => shortName(r.name)).join(t("、")) + (items.length > 3 ? "…" : "") + "\n" + t("连着的设备也取不到了。原来的文件不受影响。"),
    action: t("删掉所选 {n} 件", { n: ids.length }), trigger: b,
  } : { title: t("清空中转站里的 {n} 件物品？", { n: ids.length }), body: t("中转站里的 {n} 件都会删掉，连着的设备也取不到了。原来的文件不受影响。", { n: ids.length }), action: t("清空中转站"), trigger: b })) return;
  if (demoConnect) for (const id of ids) apply({ t: "tray-gone", id });
  else await call("tray.clear", { ids });
  await loadTray();
}
function click(e: Event) {
  const b = (e.target as HTMLElement).closest<HTMLElement>("[data-tray]");
  if (!b) return;
  if (b.dataset.tray === "select" || b.dataset.tray === "choose") {
    const id = b.dataset.id;
    if (id) { if (!selected.delete(id)) selected.add(id); }
    else { selecting = !selecting; selected.clear(); }
    redrawTray();
    return;
  }
  const what = b.dataset.tray!, page: Record<string, () => Promise<unknown>> = { pick, clip: setClip, again: loadTray, remove: () => clear(b, true), clear: () => clear(b) };
  if (page[what]) void page[what]().catch(say); else run(what, b.dataset.id ?? "", b);
}
function twice(e: Event) {
  const el = e.target as HTMLElement, r = find(el.closest<HTMLElement>(".tr-row")?.dataset.row ?? "");
  if (!selecting && r && !el.closest("button, pre")) run(r.kind === "text" ? "text" : "open", r.id, el);
}
export function openTray(h: HTMLElement) {
  if (host) closeTray();
  host = h; delete h.dataset.h;
  h.addEventListener("click", click); h.addEventListener("dblclick", twice);
  void loadTray(); void readClip();
  if (!h.dataset.h) redrawTray();
}
export function closeTray() {
  if (!host) return;
  host.removeEventListener("click", click); host.removeEventListener("dblclick", twice);
  near.disconnect();
  delete host.dataset.h; host.innerHTML = ""; host = null; selected.clear(); selecting = false; open.clear(); asked.clear();
}
export function initTray(drawSide: () => void, toast: (text: string) => void) {
  side = drawSide; tell = toast;
  if (demoConnect) void loadTray();
  wireDrag();
  document.addEventListener("paste", (e) => void paste(e));
  // 去系统设置改完回来，开关旁边的话要跟上
  addEventListener("focus", () => { if (host) { look(); void readClip(); } });
}

// ---------- 演示 ----------
function demoRows(): TrayRow[] {
  const min = 60000, day = 24 * 60 * min, now = Date.now(), phone: TrayFrom = { id: "1", name: "iPhone", kind: "phone" }, air: TrayFrom = { id: "2", name: "MacBook Air", kind: "mac" }, here: TrayFrom = { id: "mac", name: "Mac", kind: "mac" };
  const note = t("去机场路上要买的东西");
  return [
    { id: "d1", kind: "image", name: "IMG_2041.jpeg", size: 3_400_000, at: now - 2 * min, from: phone },
    { id: "d2", kind: "text", name: note, text: `${note}\n${t("转换插头、充电线、一瓶水")}\n${t("登机口在二楼，提前四十分钟到")}`, size: 128, at: now - 9 * min, from: phone },
    { id: "d3", kind: "file", name: "forecast-2026.pdf", size: 1_820_000, at: now - 26 * min, from: here },
    { id: "d4", kind: "file", name: "weather-station-components-final-version-for-review.sketch", size: 48_300_000, at: now - day, from: air },
    { id: "d5", kind: "text", name: "https://open-meteo.com/en/docs", text: "https://open-meteo.com/en/docs", size: 30, at: now - day - 40 * min, from: { name: "Safari", kind: "web" } },
    { id: "d6", kind: "file", name: "backup.zip", size: 1_260_000_000, at: now - 4 * day, from: here },
    // 有外壳时每件都有位置，「…」里才有「存到…」
  ].map((r) => (shell?.saveAs ? { ...r, path: `/demo/${r.name}` } : r) as TrayRow);
}
function demoPut(what: { paths: string[] } | { text: string }) {
  const from: TrayFrom = { id: "mac", name: "Mac", kind: "mac" }, at = Date.now();
  if ("text" in what) return trayPush({ t: "tray", item: { id: `p${at}`, kind: "text", name: what.text.trim().split("\n")[0]!.slice(0, 80), text: what.text, size: new Blob([what.text]).size, at, from } });
  what.paths.forEach((name, i) => trayPush({ t: "tray", item: { id: `p${at}-${i}`, kind: kindOf(name) === "image" ? "image" : "file", name, size: 240_000, at: at + i, from } }));
}
const demoThumb = (id: string) => (id === "d1" ? `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="#7fb4d6"/><circle cx="29" cy="12" r="5" fill="#fff3c4"/><path d="M0 30 12 17l8 8 6-5 14 12v8H0z" fill="#3f6f63"/></svg>')}` : undefined);
