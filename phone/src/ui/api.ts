import type { Can, Desk } from "../../../product/desk";
import type { ClientLike } from "../demo";
import { t, toast, button, el, row, small, type Word } from "./base";
export let client: ClientLike;
export let desk: Desk;
export function bind(c: ClientLike) { client = c; }
export function replace(d: Desk) { desk = d; }
export const can = (k: Can) => client?.snapshot().can?.includes(k);
export const call: ClientLike["call"] = (op, arg) => client.call(op, arg);
/** 断线造成的失败：连上以后接着来，不用人管。 */
export const offline = () => client.snapshot().phase !== "live";
/** 接回来以后把还开着的那一页重新画一遍。页面走了就不再叫。 */
export function whenBack(page: HTMLElement, draw: () => void) {
  const back = () => { if (page.isConnected) draw(); document.removeEventListener("desk-loaded", back); };
  document.addEventListener("desk-loaded", back);
}
/** 取东西的那一格：慢了写「正在读取」，没取到就在原位给「重试」。取到了自己走开。 */
export function fetching(get: () => Promise<unknown>, extra: () => HTMLElement[] = () => []) {
  const box = el("div", "fetching");
  box.setAttribute("role", "status");
  function go() {
    box.replaceChildren();
    const timer = window.setTimeout(() => box.replaceChildren(small(t("正在读取"))), 300);
    get().then(() => box.remove(), e => {
      if (!box.isConnected) return;
      box.replaceChildren(el("p", "unread", e instanceof Error && e.message || t("稍后再试")));
      box.append(row(button(t("重试"), go), ...extra()));
      if (offline()) whenBack(box, go);
    }).finally(() => clearTimeout(timer));
  }
  go();
  return box;
}
export const problem = (e: unknown) => toast(e instanceof Error ? e.message : t("稍后再试"));
export function run(fn: () => Promise<unknown>) { void fn().catch(problem); }
/** 新版电脑才报的几样，有一样就是新版。旧版不说一条记忆还在不在，不能当成撤掉了。 */
export const modern = () => desk.projects.some(p => p.at !== undefined) || desk.talks.some(s => s.count || s.from !== undefined);
/** 回复里提到的文件在不在，一条回复一次问完。问不到就都当不在：老版电脑有一个路径看不得，整批都不回。 */
export function present(project: string) {
  const known = new Set<string>();
  return async (paths: string[]) => {
    const ask = paths.filter(p => !known.has(p)).slice(0, 100);
    if (ask.length && can("files")) try {
      const { list } = await call("file.look", { project, paths: ask });
      list?.forEach((x, i) => { if (x) known.add(ask[i]!); });
    } catch { /* 只认改过的那份名单 */ }
    return paths.filter(p => known.has(p));
  };
}
export function routeHint({ link, route }: ReturnType<ClientLike["snapshot"]>) {
  if (link === "direct") return t("画面和操作直接在两台设备之间传送。");
  if (link !== "relay" || route?.link !== "relay") return "";
  if (route.near) return t("手机和电脑在同一个网络。在电脑的「连接」页打开「在这个 Wi‑Fi 里随时能连」，下次连接会更快。");
  return t(route.why === "failed" ? "两边的网络不让直接连，先走中转，会一直自己再试。"
    : route.why === "lost" ? "直连断开了，先走中转，正在自己接回来。" : "先走中转，正在试着直连。");
}
export function connection() {
  const { link, rttMs } = client.snapshot();
  return [link ? t(link === "direct" ? "直连" : "中转") : "", rttMs === null ? "" : rttMs + " ms"].filter(Boolean).join(" · ");
}
export function toggle(label: Word, on: boolean, change: (next: boolean) => Promise<unknown>, hint = "") {
  const b = button(t(label), () => run(async () => {
    b.disabled = true;
    try {
      await change(!on);
      on = !on;
      b.setAttribute("aria-checked", String(on));
    }
    finally {
      b.disabled = false;
    }
  }), "choice", el("div", "grow", t(label), ...(hint ? [small(hint)] : [])), el("i", "toggle"));
  b.setAttribute("role", "switch");
  b.setAttribute("aria-checked", String(on));
  return b;
}
