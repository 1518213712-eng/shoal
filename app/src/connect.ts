import type { Opt } from "./pick";
import type { FarMac, FarShell } from "../../product/far";
import type { PowerState } from "../../product/desk";
import { t } from "../../product/i18n";
import { esc, flip, fold, toggle } from "./bits";
import { moment, say } from "./data";
import { call, link } from "./live";
import { confirmDanger } from "./confirm";

const query = new URLSearchParams(location.search);
export const demoConnect = query.has("demo");
/** 演示页的几种样子：?demo=old,codes 这样写，用来看平时难得碰上的状态。 */
export const demoHas = (what: string) => (query.get("demo") ?? "").split(",").includes(what);
let macs: FarMac[] = [], power: PowerState | undefined;
let refresh = () => {}, revision = 0, busy = false;
const sent = new Set<string>();
const far: FarShell | undefined = demoConnect ? {
  async list() { return macs; },
  async add(url) {
    const at = new URL(/^https?:/i.test(url) ? url : `https://${url}`), base = at.origin;
    const m = { id: base, base, name: at.hostname, known: false, stage: "live" as const };
    macs = [...macs.filter(x => x.id !== base), m];
    return m;
  },
  async open() {}, async wake() { return { sent: 1 }; },
  async rename(id, name) { macs = macs.map(m => m.id === id ? { ...m, name } : m); },
  async forget(id) { macs = macs.filter(m => m.id !== id); },
  onChange() {},
} : window.shark?.far;

export function initComputers(side: () => void, page: () => void) {
  refresh = () => { side(); page(); };
  if (!far) return;
  if (demoConnect) {
    macs = (["live", "away", "lost"] as const).map((stage, i) => ({
      id: stage, stage, near: i === 0 ? true : undefined, name: ["Mac Studio", "MacBook Air", "Mac mini"][i]!, base: "", known: i !== 2,
      seen: Date.now() - i * 3600000, nets: [{ name: "en0", mac: "02:00:00:00:00:01", wired: true }],
    }));
  }
  const update = (list: FarMac[]) => {
    revision++;
    macs = list;
    for (const id of sent) if (!list.some(m => m.id === id && m.stage === "away")) sent.delete(id);
    refresh();
  };
  far.onChange(update);
  void far.list().then(list => { if (!revision) update(list); }, say);
}

export function switchMac() {
  return macs.length ? `<button type="button" id="switch-mac" data-pop="computers" aria-haspopup="menu" aria-label="${t("切换电脑")}">${t("本机")}<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="m4 5 3-3 3 3m-6 4 3 3 3-3" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"/></svg></button>` : "";
}

async function wakeMac(id: string) {
  if (!far) return;
  const result = await far.wake(id);
  if (!result.sent) throw Error(t("未发出唤醒包，请检查局域网连接"));
  sent.add(id);
  refresh();
}

export function computerMenu(): Opt[] {
  return [{ label: t("本机"), on: true, dot: "live", do: () => {} }, ...macs.map((m): Opt => {
    const wake = m.stage === "away" && !!m.nets?.length;
    return {
      label: m.name, dot: m.stage ?? "closed",
      hint: [statusOf(m), m.near && t("在附近")].filter(Boolean).join(" · ") || t("未连接"),
      action: wake ? t("叫醒") : undefined,
      do: () => { if (wake) void wakeMac(m.id).catch(say); else void far?.open(m.id).catch(say); },
    };
  })];
}

const button = (action: string, label: string, primary = false) =>
  `<button type="button" class="btn${primary ? " ink" : ""}" data-connect="${action}">${label}</button>`;
const row = (name: string, sub: string, controls: string) =>
  `<div class="cx-row"><div><strong>${name}</strong><small>${sub}</small></div>${controls}</div>`;

function statusOf(m: FarMac) {
  return m.stage && {
    live: t("连着"), away: sent.has(m.id) ? t("发出去了，还没回应") : t("睡着了"),
    lost: t("连不上"), closed: t("未连接"), connecting: t("正在连接"), asking: t("等待允许"),
  }[m.stage];
}

function computer(m: FarMac) {
  const asleep = m.stage === "away";
  const sub = [statusOf(m), m.near && t("在附近"), m.stage !== "live" && m.seen ? t("上次 {time}", { time: moment(m.seen) }) : "",
    !m.known && t("只连这一次")].filter(Boolean).join(" · ");
  return `<div data-mac="${esc(m.id)}" data-stage="${m.stage ?? ""}">
    ${row(esc(m.name), esc(sub), (asleep ? (m.nets?.length ? button("wake", t("叫醒"), true) : "") : button("open", t("打开"))) +
      `<button class="cx-more" data-connect="edit" aria-expanded="false" aria-label="${esc(t("管理 {name}", { name: m.name }))}">•••</button>`)}
    <div class="cx-form" hidden><input aria-label="${t("电脑名称")}" value="${esc(m.name)}" maxlength="80">
    ${button("rename", t("改名"))}${asleep ? button("open", t("打开")) : ""}${button("forget", t("移除"))}</div>
    ${asleep && !m.nets?.length ? `<small>${t("没有网卡地址，暂时叫不醒")}</small>` : ""}</div>`;
}

export function computers() {
  if (!far) return "";
  return `<section class="cx-section"><h2>${t("我能连谁")}</h2>${macs.map(computer).join("")}
    ${fold("cx-add", t("连接另一台 Mac"), `<small>${t("在另一台 Mac 的「连接」页复制链接。只填地址的话，打开的窗口里会显示 6 位配对码，到那台 Mac 上输进去。")}</small>
    <div class="cx-form"><input id="cx-link" type="text" autocomplete="off" spellcheck="false" aria-label="${t("粘贴连接，或者只填它的地址")}" placeholder="${t("粘贴连接，或者只填它的地址")}">${button("add", t("连接"), true)}</div>
    <small id="cx-error" role="alert"></small>`)}</section>`;
}

let request = 0;
export async function readPower() {
  const n = ++request;
  if (demoConnect) power ??= { awake: true, ac: true, laptop: true, allowed: false, vault: true, up: Date.now(), nets: [], ...(demoHas("old") ? { old: true as const } : {}) };
  else {
    const p = await call("power.state", {}).catch(() => undefined);
    if (n !== request) return;
    power = p;
  }
  refresh();
}

export function powerPanel() {
  const p = power;
  if (!p || (!demoConnect && !link.on)) return "";
  const awake = t("随时连得上");
  return `<section class="cx-section"><h2>${t("电源")}</h2>
    ${row(awake, t("屏幕可以黑，电脑不睡。合上盖子、电量低于 20% 时仍会睡"), toggle(p.awake, "", 'data-connect="awake"', awake))}
    ${row(t("允许手机关机"), p.allowed ? t("已允许。关机以后，要有人到电脑前按开机键") : t("需要在这台电脑上允许一次"), p.allowed ? "" : button("allow", t("允许")))}
    ${p.old ? row(t("上一版的定时助手还在这台电脑上"), t("已经用不到了。清掉时要输一次管理员密码"), button("clean", t("清掉"))) : ""}</section>`;
}

async function changePower(action: string, trigger: HTMLElement) {
  const p = power;
  if (!p || busy) return;
  busy = true;
  try {
    if (action === "allow") {
      if (!await confirmDanger({ title: t("允许手机关机？"), body: t("连着的设备可以让这台 Mac 关机。关机以后，要有人到电脑前按开机键。"), action: t("允许关机"), trigger })) return;
      if (demoConnect) p.allowed = true;
      else if (!(await call("power.allow", {})).ok) throw Error(t("系统没有答应，手机还不能关机"));
    } else if (action === "clean") {
      if (demoConnect) delete p.old;
      else await call("power.clean", {});
    } else if (action === "awake") {
      if (demoConnect) p.awake = !p.awake;
      else await call("power.awake", { on: !p.awake });
    }
    await readPower();
  } finally { busy = false; }
}

async function operate(b: HTMLElement) {
  const action = b.dataset.connect!;
  const box = b.closest<HTMLElement>("[data-mac]");
  const m = macs.find(x => x.id === box?.dataset.mac);
  if (action === "add" && far) {
    const input = document.querySelector<HTMLInputElement>("#cx-link")!;
    const error = document.querySelector<HTMLElement>("#cx-error")!;
    error.textContent = "";
    const value = input.value.trim().replace(/[\r\n]/g, "");
    try {
      // 带 # 的是配对链接，不带的当地址：对方窗口里会自己显示配对码
      const linked = value.includes("#");
      if (!linked && !/^(https?:\/\/)?[^\s/#?@]+\/?$/i.test(value)) throw Error(t("认不出这个地址，照着另一台 Mac 上显示的填"));
      if (linked && !/^https?:\/\/[^/#?@]+\/#[-\w]{22}$/i.test(value)) throw Error(t("配对链接格式不对，请从另一台 Mac 的「连接」页重新复制"));
      await far.add(value);
      input.value = "";
      flip("cx-add", false);
    } catch (e) {
      error.textContent = e instanceof Error ? e.message : String(e);
      return;
    }
  } else if (m && box && far) {
    const input = box.querySelector("input")!;
    switch (action) {
      case "edit": {
        const form = input.parentElement!;
        form.hidden = !form.hidden;
        b.setAttribute("aria-expanded", String(!form.hidden));
        if (!form.hidden) input.select();
        return;
      }
      case "open": return far.open(m.id);
      case "wake": return wakeMac(m.id);
      case "rename":
        if (!input.value.trim()) throw Error(t("请填写电脑名称"));
        await far.rename(m.id, input.value.trim());
        input.parentElement!.hidden = true;
        box.querySelector(".cx-more")!.setAttribute("aria-expanded", "false");
        break;
      case "forget":
        if (!await confirmDanger({ title: t("移除「{name}」？", { name: m.name }), body: t("移除后，需要重新配对才能连接。"), action: t("移除这台电脑"), trigger: b })) return;
        await far.forget(m.id); break;
    }
  } else return changePower(action, b);
  const version = revision;
  const list = await far.list();
  if (version === revision) { revision++; macs = list; refresh(); }
}

export function connectClick(e: Event) {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-connect]");
  if (!b || b.disabled) return;
  b.disabled = true;
  void operate(b).catch(say).finally(() => { b.disabled = false; });
}
