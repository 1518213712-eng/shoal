import type { Opt } from "./pick";
import type { FarMac, FarShell } from "../../product/far";
import type { PowerState } from "../../product/desk";
import type { NightCalls } from "../../product/extras";
import { t, lang } from "../../product/i18n";
import { esc, toggle } from "./bits";
import { moment, say } from "./data";
import { call, link } from "./live";
import { confirmDanger } from "./confirm";

export const demoConnect = new URLSearchParams(location.search).has("demo");
type Night = NightCalls["power.night"][1];
let macs: FarMac[] = [], power: PowerState | undefined, night: Night | undefined;
let refresh = () => {}, revision = 0, busy = false;
const sent = new Set<string>();
const far: FarShell | undefined = demoConnect ? {
  async list() { return macs; },
  async add(url) {
    const base = new URL(url).origin;
    const m = { id: base, base, name: new URL(url).hostname, known: false, stage: "live" as const };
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
    <details id="cx-add"><summary>+ ${t("连接另一台 Mac")}</summary>
    <small>${t("在另一台 Mac 的「连接」页生成二维码，复制链接。对方没记住你时，只连这一次。")}</small>
    <div class="cx-form"><input id="cx-link" type="text" autocomplete="off" spellcheck="false" aria-label="${t("粘贴配对链接")}" placeholder="${t("粘贴配对链接")}">${button("add", t("连接"), true)}</div>
    <small role="alert"></small></details></section>`;
}

let request = 0;
export async function readPower() {
  const n = ++request;
  if (demoConnect) {
    power ??= { awake: true, ac: true, laptop: true, timer: false, allowed: false, vault: true, up: Date.now(), nets: [] };
    night ??= { on: false };
  } else {
    const [p, v] = await Promise.all([call("power.state", {}).catch(() => undefined), call("power.night", {}).catch(() => undefined)]);
    if (n !== request) return;
    power = p; night = v;
  }
  refresh();
}

const when = (at: number) => new Date(at).toLocaleString(lang() === "en" ? "en-US" : "zh-CN", { dateStyle: "medium", timeStyle: "short" });
export function powerPanel() {
  const p = power;
  if (!p || (!demoConnect && !link.on)) return "";
  const sw = (id: string, name: string, on: boolean, why: string) =>
    row(name, why, toggle(on, "", `data-connect="${id}"`, name));
  const timer = p.timer ? t("卸载定时助手") : t("授权定时");
  const plan = p.plan;
  return `<section class="cx-section"><h2>${t("叫醒和定时")}</h2>
    ${sw("awake", t("一直叫得到"), p.awake, t("接电时只熄屏，不睡眠"))}
    ${night ? sw("night", t("夜里叫醒接着做"), night.on, night.need === "power" ? t("请接上电源") : night.need === "timer" ? t("请先授权定时") : night.at ? when(night.at) : t("额度恢复时自动继续")) : ""}
    ${row(t("定时唤醒或开机"), p.timer ? t("已授权") : t("安装定时助手，需输入一次管理员密码。可在这里卸载。"), button("timer", timer))}
    ${plan ? row(plan.do === "on" ? t("开机") : t("唤醒"), when(plan.at), button("cancel", t("取消定时"))) : ""}
    ${p.timer ? `<div class="cx-form"><select id="cx-do" aria-label="${t("定时操作")}"><option value="wake">${t("唤醒")}</option><option value="on">${t("开机")}</option></select><input id="cx-at" type="datetime-local" aria-label="${t("本机时间")}">${button("plan", plan ? t("更改时间") : t("预约"))}</div>` : ""}
    ${row(t("允许远程重启、关机"), p.allowed ? t("已允许") : t("需在本机允许一次"), p.allowed ? "" : button("allow", t("允许")))}
    <details id="cx-help"><summary>${t("哪些情况下叫不醒？")}</summary><small>${t("完全关机后，网络叫不醒。睡眠时需在同一局域网，Wi‑Fi 不保证能叫醒，建议插网线。开着磁盘加密时，重启或开机后要有人输入密码。")}</small></details></section>`;
}

async function changePower(action: string, trigger: HTMLElement) {
  const p = power;
  if (!p || busy) return;
  busy = true;
  try {
    if (action === "timer" || action === "allow") {
      const timer = action === "timer";
      const title = timer ? p.timer ? t("卸载定时助手") : t("授权定时") : t("允许远程重启、关机");
      const body = timer ? p.timer ? t("将移除定时助手和授权规则。") : t("将安装群游定时助手，允许它安排唤醒、开机或取消预约。需输入一次管理员密码，之后可在这里卸载。") : t("已连接的设备可以重启或关闭这台 Mac。完全关机后网络叫不醒，开着磁盘加密时重启后需要有人输入密码。");
      if (!await confirmDanger({ title, body, action: title, trigger })) return;
      if (timer) {
        if (demoConnect) {
          p.timer = !p.timer;
          if (night?.on) night.need = p.timer ? undefined : "timer";
        }
        else await call("power.timer", { on: !p.timer });
      } else if (demoConnect) p.allowed = true;
      else if (!(await call("power.allow", {})).ok) throw Error(t("未允许远程重启、关机"));
    } else if (action === "awake") {
      if (demoConnect) p.awake = !p.awake;
      else await call("power.awake", { on: !p.awake });
    } else if (action === "night" && night) {
      if (demoConnect) night = { on: !night.on, need: !night.on && !p.timer ? "timer" : undefined };
      else await call("power.night", { on: !night.on });
    } else if (action === "plan" || action === "cancel") {
      const at = action === "cancel" ? null : Date.parse(document.querySelector<HTMLInputElement>("#cx-at")!.value);
      if (at !== null && !(at > Date.now())) throw Error(t("请选择未来的时间"));
      const kind = document.querySelector<HTMLSelectElement>("#cx-do")?.value === "on" ? "on" : "wake";
      if (demoConnect) p.plan = at ? { at, do: kind } : undefined;
      else await call("power.plan", { at, do: at === null && p.plan ? p.plan.do : kind });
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
    const error = b.closest("details")!.querySelector("small[role=alert]")!;
    error.textContent = "";
    const value = input.value.trim().replace(/[\r\n]/g, "");
    try {
      if (!/^https?:\/\//i.test(value) || !URL.canParse(value)) throw Error(t("请粘贴完整的 http 或 https 链接"));
      if (!new URL(value).hash.slice(1)) throw Error(t("链接缺少一次性口令，请重新复制完整链接"));
      if (!/^https?:\/\/[^/#?@]+\/#[-\w]{22}$/i.test(value)) throw Error(t("配对链接格式不对，请从另一台 Mac 的「连接」页重新复制"));
      await far.add(value);
      const form = document.querySelector<HTMLDetailsElement>("#cx-add");
      if (form) { form.open = false; form.querySelector("input")!.value = ""; }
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
        if (!await confirmDanger({ title: t("移除「{name}」？", { name: m.name }), body: t("移除后，需要重新配对才能连接。"), action: t("移除"), trigger: b })) return;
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
