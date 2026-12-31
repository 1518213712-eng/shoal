// 新手引导的画面：左边一步步操作，右边是池子，连上哪家就游进来哪条鲨鱼。
import { t as tr } from "../../product/i18n";
import { AsciiRenderer } from "./ascii-sharks/renderer";
import type { World } from "./ascii-sharks/world";
import { logo, seg } from "./bits";
import { ai } from "./data";
import { esc } from "./md";
import { calm } from "./pace";
import { Pool } from "./pool";
import { S } from "./state";
import { colorOf, soak } from "./water";
import { canContinue, dismissWelcome, nextWelcomeStep, previousWelcomeStep, savedWelcomeStep, saveWelcomeStep, WELCOME_STEPS, type WelcomeAccount, type WelcomeActions, type WelcomeData, type WelcomeLang } from "./welcome";
import "./welcome.css";

const EXAMPLES = ["介绍这个项目的结构", "找出可能的问题，只列出不修改", "写一份 README 草稿"];
const NAMES = ["开始", "连接 AI", "选择项目", "确认分工", "第一项任务"];
/** 先露出来的三家；装过的、登录过的也露出来，其余收进「更多 AI」。 */
const COMMON = new Set(["claude", "codex", "gemini", "antigravity"]);
let more = false, way: "sub" | "api" = "sub";

const act = (label: string, action: string, cls = "btn", rest = "") => `<button type="button" class="${cls}" data-welcome-action="${action}" ${rest}>${tr(label)}</button>`;
const head = (title: string, lede: string) => `<h1 tabindex="-1">${tr(title)}</h1><p class="welcome-lede">${tr(lede)}</p>`;
const next = (label = "继续", off = false) => act(label, "next", "btn ink", off ? "disabled" : "");

const row = (a: WelcomeAccount) => {
  const id = `data-id="${esc(a.id)}"`;
  const end = a.state === "ready" ? `<small class="welcome-ok">${tr("已连接")}</small>`
    : a.state === "checking" ? `<small class="welcome-wait"><i class="welcome-spinner" aria-hidden="true"></i>${tr(a.busy ? "正在处理" : "正在检查")}</small>`
      : a.state === "login" ? act("登录", "login", "btn ink", id)
        : a.state === "off" ? act("重试", "retry", "btn", id)
          : a.install ? act("安装", "install", "btn", id) : `<small>${tr("无法连接")}</small>`;
  return `<li class="welcome-account" data-state="${a.state}" ${id}>${logo(a.id, 22)}<span class="welcome-account-name"><b>${esc(a.name)}</b>${a.state === "off" && a.why ? `<small class="welcome-account-error">${esc(tr(a.why))}</small>` : `<small>${esc(a.need ?? "")}</small>`}</span>${end}</li>`;
};
const RANK = { ready: 0, login: 1, checking: 2, off: 3, missing: 3 };
function connect(data: WelcomeData) {
  const tabs = seg([[tr("订阅账号"), way === "sub", 'data-welcome-action="way" data-way="sub"'], [tr("API 密钥"), way === "api", 'data-welcome-action="way" data-way="api"']]);
  if (way === "api") {
    const list = (data.apis ?? []).map((a) => `<li class="welcome-account" data-state="${a.state}">${logo(a.id, 22)}<span class="welcome-account-name"><b>${esc(a.name)}</b>${a.state !== "ready" && a.why ? `<small class="welcome-account-error">${esc(a.why)}</small>` : ""}</span>${a.state === "ready" ? `<small class="welcome-ok">${tr("已连接")}</small>` : ""}</li>`).join("");
    return `${tabs}<p class="welcome-hint">${tr("填写接口地址和密钥。支持 OpenAI 和 Anthropic 格式，也可以填写第三方中转地址。")}${tr("任务通过本机的命令行执行：OpenAI 格式需要先安装 Codex，Anthropic 格式需要先安装 Claude，不需要登录。")}</p>${list ? `<ul class="welcome-list">${list}</ul>` : ""}<p>${act("添加 API", "api", list ? "btn" : "btn ink")}</p>`;
  }
  const all = [...(data.accounts ?? [])];
  if (!all.length) return `${tabs}<p class="welcome-hint" role="status">${tr("正在检查可用账号")}</p>`;
  // 正在装的、装失败的留在原来的位置：刚点过的那一行不能自己跑掉。
  const rank = (a: WelcomeAccount) => RANK[a.group && a.state !== "ready" ? a.group : a.state];
  const shown = all.filter((a) => COMMON.has(a.id) || a.installed || a.state !== "missing").sort((a, b) => rank(a) - rank(b));
  const rest = all.filter((a) => !shown.includes(a));
  return `${tabs}<ul class="welcome-list">${shown.map(row).join("")}${more ? rest.map(row).join("") : ""}</ul>${rest.length && !more ? act("更多 AI（{n}）", "more", "welcome-more").replace("{n}", String(rest.length)) : ""}`;
}
function project(data: WelcomeData) {
  const path = data.projectPath ?? "", name = data.projectName || path.split("/").filter(Boolean).at(-1) || path;
  if (data.hasFolderPicker === false) return `<label class="welcome-path-input"><span>${tr("文件夹路径")}</span><input data-welcome-path type="text" value="${esc(path)}" placeholder="/Users/name/project" autocomplete="off" spellcheck="false"></label>`;
  return path ? `<div class="welcome-path"><span><b>${esc(name)}</b><code>${esc(path)}</code></span>${act("换一个文件夹", "project")}</div>` : `<div class="welcome-path"><span>${tr("还没有选择文件夹")}</span>${act("选择文件夹", "project", "btn ink")}</div>`;
}
function lanes(data: WelcomeData) {
  const list = data.lanes ?? [], rows = list.length ? list : [{ role: tr("全部任务"), who: data.soloName ?? tr("未连接 AI") }];
  return `<dl class="welcome-lanes">${rows.map((x) => `<div><dt>${esc(x.role)}</dt><dd>${esc(x.who)}</dd></div>`).join("")}<div><dt>${tr("运行命令")}</dt><dd>${tr("每次先询问你")}</dd></div></dl>${list.length ? "" : `<p class="welcome-hint">${tr("再连接一个 AI，就可以按任务类型分工。")}</p>`}`;
}
function view(step: number, data: WelcomeData): [string, string, string] {
  const back = act("上一步", "back"), later = act("稍后设置", "later", "link-btn");
  if (step === 0) {
    const lang = data.language ?? "zh";
    return [head("让多家 AI 一起完成工作", "你描述目标，总控负责拆分、安排和跟进。") + `<ol class="welcome-points"><li>${tr("连接至少一个 AI 账号")}</li><li>${tr("选择一个项目文件夹")}</li><li>${tr("发送第一项任务")}</li></ol><div class="welcome-language">${seg([["中文", lang === "zh", 'data-welcome-action="language" data-lang="zh"'], ["English", lang === "en", 'data-welcome-action="language" data-lang="en"']])}</div>`, later, next("开始设置")];
  }
  if (step === 1) {
    const ok = canContinue(data), some = [...(data.accounts ?? []), ...(data.apis ?? [])].some((a) => a.state === "ready");
    return [head("连接 AI", "连接一个即可开始，连接多个可以分工。费用由各服务商收取。") + connect(data), later, `${ok ? "" : `<small class="welcome-why">${some ? tr("还需要一个能担任总控的 AI：Claude、Codex、Antigravity 或 Grok") : tr("至少连接一个才能继续")}</small>`}${back}${next("继续", !ok)}`];
  }
  if (step === 2) return [head("选择项目", "群游在这个文件夹里读写文件。") + project(data), later, `${back}${next("继续", !data.projectPath)}`];
  if (step === 3) return [head("确认分工", "以下是默认安排，之后可以在「分工表」里修改。") + lanes(data), later, `${back}${next()}`];
  return [head("发送第一项任务", "选择一个示例填入输入框，由你确认后发送。") + `<div class="welcome-examples">${EXAMPLES.map((x) => act(x, "example", "welcome-example", `data-example="${esc(tr(x))}"`)).join("")}</div>`, later, `${back}${act("进入首页", "done", "btn ink")}`];
}

const rgb = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) as [number, number, number];
/** 池子只建一次：左边怎么重画，鱼都接着游。 */
class Tank {
  private pool = new Pool();
  private paint: AsciiRenderer;
  private W = 0; private H = 0; private dirty = true; private night: boolean | null = null; private want: string[] = [];
  private watch = new ResizeObserver(() => this.size());
  private calm = calm;
  private wake = () => { this.place(); };
  constructor(private canvas: HTMLCanvasElement) {
    this.paint = new AsciiRenderer(canvas); soak(this.paint); this.paint.setFontFamily('"SF Mono", ui-monospace, Menlo, monospace'); this.paint.deep = true;
    this.paint.over = (g) => this.names(g);
    this.watch.observe(canvas);
    this.calm.addEventListener("change", this.wake);
    this.size();
  }
  show(ids: string[]) { if (ids.join() === this.want.join()) return; this.want = ids; this.place(); }
  end() { this.watch.disconnect(); this.calm.removeEventListener("change", this.wake); }
  private size() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight; if (!w || !h || (w === this.W && h === this.H)) return;
    this.W = w; this.H = h; this.paint.resize(w, h, Math.min(2, devicePixelRatio || 1), 5); this.place();
  }
  private place() {
    if (!this.W) return;
    const ids = this.want.length ? this.want : [""], n = ids.length, gap = this.H / (n + 0.6), len = Math.min(this.W * (n === 1 ? 0.7 : 0.56), gap * 1.5);
    ids.forEach((id, i) => {
      const s = this.pool.get(id) ?? this.pool.add(id, id ? ai(id).kind : "classic", len, -20, gap * (i + 0.8));
      // 头停的位置：整条鱼在水里居中，几条之间左右错开。
      s.want = len; s.duty = { do: "hold", x: this.W / 2 + len / 2 + (n === 1 ? 0 : (i % 2 ? 1 : -1) * this.W * 0.09), y: gap * (i + 0.8) }; s.settled = 0;
      if (this.calm.matches) { s.length = len; for (let k = 0; k < s.nodes.length / 2; k++) { s.nodes[k * 2] = s.duty.x - (len * k) / (s.nodes.length / 2 - 1); s.nodes[k * 2 + 1] = s.duty.y; } }
    });
    for (const s of [...this.pool.sharks]) if (!ids.includes(s.key)) { if (this.calm.matches) this.pool.remove(s.key); else { s.duty = { do: "hold", x: this.W + s.length * 2.2, y: s.nodes[1]! }; s.settled = 0; } }
    this.pool.sort();
    this.dirty = true;
  }
  private names(g: CanvasRenderingContext2D) {
    g.font = '12px "SF Mono", ui-monospace, Menlo, monospace'; g.textAlign = "center"; g.fillStyle = S.night ? "#ced5dc" : "#38414b";
    for (const s of this.pool.sharks) if (s.key) g.fillText(ai(s.key).name, s.nodes[0]! - s.length / 2, Math.min(this.H - 12, s.nodes[1]! + s.length * 0.24 + 18));
  }
  tick(dt: number) {
    if (this.calm.matches && !this.dirty && this.night === S.night) return;
    this.dirty = false;
    if (this.night !== S.night) { this.night = S.night; this.paint.setTheme(S.night ? "dark" : "light"); }
    for (const s of this.pool.sharks) {
      const skin = s.key ? rgb(colorOf(s.key)) : S.night ? [150, 156, 164] as [number, number, number] : [92, 100, 110] as [number, number, number];
      this.paint.looks.set(s.id, { alpha: 1, glow: S.night ? skin.map((v) => v + (255 - v) * 0.7) as [number, number, number] : skin, amount: 0.15, pulse: -1, skin });
      if (!this.want.includes(s.key) && (s.key || this.want.length) && s.nodes[0]! - s.length > this.W) this.pool.remove(s.key);
    }
    if (this.W) { if (!this.calm.matches) this.pool.step(dt); this.paint.render(this.pool as unknown as World, dt); }
  }
}
let tank: Tank | null = null, drawn = -1;

export function stepWelcome(dt: number) { tank?.tick(calm.matches ? 0 : Math.min(dt, 0.05)); }

export function closeWelcomeView(root: HTMLElement) { root.onkeydown = null; tank?.end(); tank = null; drawn = -1; root.replaceChildren(); }

export function renderWelcome(root: HTMLElement, data: WelcomeData = {}, actions: WelcomeActions = {}): void {
  const step = Math.max(0, Math.min(WELCOME_STEPS.length - 1, data.step ?? savedWelcomeStep()));
  if (!tank) {
    root.className = "welcome-shell";
    root.innerHTML = `<div class="welcome-side"><ol class="welcome-progress" aria-label="${tr("引导进度")}"></ol><section class="welcome-step"></section><div class="welcome-actions"><span></span><span></span></div></div><div class="welcome-sea" aria-hidden="true"><canvas></canvas></div>`;
    tank = new Tank(root.querySelector("canvas")!);
  }
  const fresh = drawn !== step, body = root.querySelector<HTMLElement>(".welcome-step")!, bar = root.querySelectorAll<HTMLElement>(".welcome-actions > span");
  const was = document.activeElement as HTMLElement | null, held = !fresh && was && root.contains(was) && was.dataset.welcomeAction ? `[data-welcome-action="${was.dataset.welcomeAction}"]${was.dataset.id ? `[data-id="${CSS.escape(was.dataset.id)}"]` : ""}${was.dataset.way ? `[data-way="${was.dataset.way}"]` : ""}${was.dataset.lang ? `[data-lang="${was.dataset.lang}"]` : ""}` : "";
  const at = fresh ? 0 : body.scrollTop, [html, left, right] = view(step, data);
  root.querySelector(".welcome-progress")!.innerHTML = NAMES.map((n, i) => `<li class="${i === step ? "current" : i < step ? "done" : ""}"${i === step ? ' aria-current="step"' : ""}>${tr(n)}</li>`).join("");
  body.dataset.step = WELCOME_STEPS[step]!; body.innerHTML = html; body.scrollTop = at; bar[0]!.innerHTML = left; bar[1]!.innerHTML = right;
  if (held) root.querySelector<HTMLElement>(held)?.focus({ preventScroll: true });
  else if (fresh) body.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
  drawn = step;
  tank.show([...(data.accounts ?? []).filter((a) => a.state === "ready").map((a) => a.id), ...(data.apis ?? []).filter((a) => a.state === "ready").map((a) => a.id)].slice(0, 6));

  const go = (to: number) => { saveWelcomeStep(to); actions.onStep?.(to); };
  root.onkeydown = (e) => {
    if (e.key !== "Enter" || e.isComposing || e.repeat || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
    if ((e.target as HTMLElement).closest("button, textarea, a, [contenteditable]")) return;
    e.preventDefault();
    root.querySelector<HTMLButtonElement>(".welcome-actions .ink:enabled")?.click();
  };
  root.oninput = (e) => {
    const input = (e.target as HTMLElement).closest<HTMLInputElement>("[data-welcome-path]"); if (!input) return;
    actions.onProjectPath?.(input.value);
    const b = root.querySelector<HTMLButtonElement>('[data-welcome-action="next"]'); if (b) b.disabled = !input.value.trim();
  };
  root.onclick = (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-welcome-action]"); if (!b || b.disabled) return;
    const id = b.dataset.id ?? "";
    switch (b.dataset.welcomeAction) {
      case "language": return actions.onLanguage?.(b.dataset.lang as WelcomeLang);
      case "way": way = b.dataset.way === "api" ? "api" : "sub"; return renderWelcome(root, data, actions);
      case "more": more = true; return renderWelcome(root, data, actions);
      case "login": return actions.onLogin?.(id);
      case "install": return actions.onInstall?.(id);
      case "retry": return actions.onRetry?.(id);
      case "api": return actions.onApi?.();
      case "project": return actions.onChooseProject?.();
      case "example": return actions.onExample?.(b.dataset.example ?? "");
      case "later": case "done": dismissWelcome(); return actions.onClose?.(b.dataset.welcomeAction as "later" | "done");
      case "back": return go(previousWelcomeStep(step));
      case "next": if (actions.onNext?.(step, data) !== false) go(nextWelcomeStep(step, data));
    }
  };
}
