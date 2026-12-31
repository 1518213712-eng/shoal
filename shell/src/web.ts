// 登录官网读额度的窗口（见 shared/web.ts）。
//
// 每个站点一个单独的会话分区（persist:web-<site>）：登录状态只在本机，站点之间、和主窗口之间都不相通。
// 登录由用户自己在窗口里做，群游不填账号、不碰密码；读数只在顶层页面的主机属于那一家自己的域名时做，
// 读到的只留窗口百分比、金额、套餐名（web-parse.ts），页面返回的别的东西不留、不进日志。
import { app, BrowserWindow, session, type Session, type WebContents } from "electron";
import type { SiteReport } from "../../product/web";
import { t } from "../../shared/i18n";
import { isSite, type Site, type WebReading, type WebReport } from "../../shared/web";
import { clean, Out, parseAnthropicCredits, parseAnthropicOrg, parseGooglePageText, parseStitchText, parseKimi, parseMiniMax, parseZhipu, parseBalanceText, XAI_LABELS, ALIYUN_LABELS, VOLC_LABELS, MINIMAXPAY_LABELS, parseOpenAIGrants, parseOpenAIPageText, parseQwen, parseWorkBuddy } from "./web-parse";
import { clearStore, countCookies, killAllWebKit, openWebKit, storeId, type WebKitHandle, type WebKitOptions } from "./webkit";

interface SiteSpec {
  /** 登录后看额度的那一页。 */
  home: string;
  /** 这一家自己的域名后缀：只有顶层页面在这些域名上时才读数。 */
  hosts: string[];
  /** 读数。web 是那个窗口的 webContents；返回 undefined 是「这会儿读不出」，抛 Out 是「没登录」。 */
  read(web: WebContents): Promise<WebReading | undefined>;
  /** 这个地址是不是那一家的登录页（在 hosts 里的登录页也要认出来）。 */
  signedOut?(u: URL): boolean;
  /** 截取页面自己发的请求的响应：只留地址匹配的那一条。 */
  tap?: { match: RegExp; parse(body: string): WebReading | undefined };
  /** 这个站点改用系统自带的 WebKit 登录（Electron 登不上它的登录页）：窗口和读数都交给 native/web 里的 sp-web。 */
  webkit?: { frames?: string[]; parse(text: string): WebReading | undefined };
  name: () => string;
}

const MAX_BODY = 2_000_000;
const READ_TIMEOUT = 8_000;
class ReadTimeout extends Error {
  constructor() { super("web page read timed out"); }
}
/** executeJavaScript 没有取消接口，超时后只能忽略迟到的回调，不能让它覆盖新一轮读取。 */
export function executeJavaScriptWithTimeout(web: Pick<WebContents, "executeJavaScript">, script: string, timeout = READ_TIMEOUT): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => { settled = true; reject(new ReadTimeout()); }, timeout);
    Promise.resolve().then(() => web.executeJavaScript(script, false)).then((value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    }, (error: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    });
  });
}
const pageText = async (web: Pick<WebContents, "executeJavaScript">) => text(await executeJavaScriptWithTimeout(web, "document.body ? document.body.innerText.slice(0, 200000) : ''"));
const hostOf = (web: WebContents) => { try { return new URL(web.getURL()).hostname; } catch { return ""; } };
const text = (v: unknown) => (typeof v === "string" ? v.slice(0, MAX_BODY) : "");

// ---------- 页面里的同源 fetch ----------
// 脚本是写死的字符串；参数只有我们自己代码里的常量（路径、body），不拼接任何页面返回的内容（组织号先验证过是 uuid 的样子）。
const FETCH = `(async (a) => {
  try {
    const h = Object.assign({ accept: "application/json" }, a.headers || {});
    if (a.kimi) {
      let tok = ""; const m = document.cookie.match(/(?:^|;\\s*)kimi-auth=([^;]+)/);
      if (m) { try { tok = decodeURIComponent(m[1]); } catch (e) { tok = m[1]; } }
      if (!tok) { try { tok = String(localStorage.getItem("access_token") || "").replace(/^"|"$/g, ""); } catch (e) {} }
      if (tok) h.authorization = "Bearer " + tok;
    }
    const r = await fetch(a.path, { method: a.body === undefined ? "GET" : "POST", credentials: "include", headers: h, body: a.body });
    return JSON.stringify({ status: r.status, text: (await r.text()).slice(0, ${MAX_BODY}) });
  } catch (e) { return JSON.stringify({ status: 0, text: "" }); }
})`;
interface Call { path: string; body?: string; headers?: Record<string, string>; kimi?: boolean }
async function get(web: WebContents, call: Call): Promise<{ status: number; text: string }> {
  const raw = await executeJavaScriptWithTimeout(web, `${FETCH}(${JSON.stringify(call)})`);
  try { const r = JSON.parse(text(raw)) as { status?: unknown; text?: unknown }; return { status: typeof r.status === "number" ? r.status : 0, text: text(r.text) }; } catch { return { status: 0, text: "" }; }
}
const gate = (r: { status: number }) => { if (r.status === 401 || r.status === 403) throw new Out(); return r.status === 200; };
const JSON_POST = { "content-type": "application/json" };

// ---------- 截取页面自己的请求（debugger 的 Network 域） ----------
interface Tapped { reading?: WebReading; out?: boolean; since: number; ready: Promise<unknown>; detach(): void }
const taps = new WeakMap<WebContents, Tapped>();
const triedZcode = new WeakSet<WebContents>();
function startTap(web: WebContents, spec: SiteSpec, hosts: string[]) {
  const tap = spec.tap;
  if (!tap) return;
  const d = web.debugger, st: Tapped = { since: performance.now(), ready: Promise.resolve(), detach: () => { try { if (d.isAttached()) d.detach(); } catch { /* 已经断了 */ } } };
  try { d.attach("1.3"); } catch { return; }
  taps.set(web, st);
  const pending = new Map<string, number>();
  d.on("message", (_e, method, p: { requestId?: string; response?: { url?: string; status?: number } }) => {
    if (method === "Network.responseReceived" && p.requestId && p.response?.url) {
      let u: URL; try { u = new URL(p.response.url); } catch { return; }
      if (!hostIn(u.hostname, hosts) || !tap.match.test(u.pathname + u.search)) return;
      pending.set(p.requestId, p.response.status ?? 0);
    } else if (method === "Network.loadingFinished" && p.requestId && pending.has(p.requestId)) {
      const status = pending.get(p.requestId)!; pending.delete(p.requestId);
      if (status === 401 || status === 403) { st.out = true; return; }
      if (status !== 200) return;
      void d.sendCommand("Network.getResponseBody", { requestId: p.requestId }).then((r: { body: string; base64Encoded: boolean }) => {
        const body = r.base64Encoded ? Buffer.from(r.body, "base64").toString("utf8") : r.body;
        if (body.length > MAX_BODY) return;
        try { const got = tap.parse(body); if (got) st.reading = got; } catch (e) { if (e instanceof Out) st.out = true; }
      }, () => {});
    }
  });
  // 页面一加载就发请求：要等 Network 域开好了再去加载，不然头一个请求会漏
  // 新窗口还没有页面时命令可能迟迟不回，最多等 1.5 秒
  const enable = () => Promise.race([d.sendCommand("Network.enable").catch(() => {}), new Promise((r) => setTimeout(r, 1500))]);
  st.ready = enable();
  // 谷歌的登录页会认出挂着调试器的浏览器，报「此浏览器或应用可能不安全」（2026-12-18 用户登 AI Studio 时碰到）。
  // 进登录页前先摘掉，回到要读的站点再挂上；这一回的接口可能漏掉，读不到时照旧读页面文字或下次再读
  web.on("did-start-navigation", (details) => {
    if (!details.isMainFrame) return;
    let host = ""; try { host = new URL(details.url).hostname; } catch { return; }
    if (host === "accounts.google.com") st.detach();
    else if (hostIn(host, hosts) && !d.isAttached()) { try { d.attach("1.3"); st.ready = enable(); } catch { /* 挂不上就不截取 */ } }
  });
}
const tapped = async (web: WebContents) => { const s = taps.get(web); if (s?.out && !s.reading) throw new Out(); return s?.reading; };

// ---------- 站点表 ----------
const SPECS: Record<Site, SiteSpec> = {
  // 照参考应用：先问组织列表，再问那个组织的预付额度（美分）。登录页是 /login，已登录时同一个域名下任何页面都能同源 fetch。
  anthropic: {
    name: () => "Anthropic", home: "https://platform.claude.com/login", hosts: ["platform.claude.com"],
    signedOut: (u) => u.pathname.startsWith("/login"),
    async read(web) {
      const orgs = await get(web, { path: "/api/organizations" });
      if (!gate(orgs)) return undefined;
      const org = parseAnthropicOrg(orgs.text);
      if (!org) return undefined;
      const c = await get(web, { path: `/api/organizations/${org}/prepaid/credits` });
      return gate(c) ? parseAnthropicCredits(c.text) : undefined;
    },
  },
  // 照参考应用：额度页自己请求 credit_grants，截取它的响应（不碰页面的登录令牌）；改版后不再请求时，8 秒后读页面上的文字。
  openai: {
    name: () => "OpenAI", home: "https://platform.openai.com/settings/organization/billing/credit-grants", hosts: ["platform.openai.com"],
    signedOut: (u) => u.pathname.startsWith("/login"),
    tap: { match: /\/dashboard\/billing\/credit_grants/, parse: (b) => parseOpenAIGrants(b) },
    async read(web) {
      const got = await tapped(web);
      if (got || performance.now() - (taps.get(web)?.since ?? performance.now()) < 8000) return got;
      return parseOpenAIPageText(text(await executeJavaScriptWithTimeout(web, "document.body ? document.body.innerText.slice(0, 200000) : ''")));
    },
  },
  // 照参考应用：AI Studio 的 billing 页，读页面上的文字（预付余额 / 赠金）。没登录时会跳到 accounts.google.com。
  google: {
    name: () => "Google", home: "https://aistudio.google.com/billing", hosts: ["aistudio.google.com"],
    webkit: { parse: parseGooglePageText },
    async read(web) {
      return parseGooglePageText(text(await executeJavaScriptWithTimeout(web, "document.body ? document.body.innerText.slice(0, 200000) : ''")));
    },
  },
  // 照用户工作台的读法写，没在真站点验证。只读指定的跨域框，避免把顶层页面的其他百分比当作额度。
  stitch: {
    name: () => "Google Stitch", home: "https://stitch.google.com/settings", hosts: ["stitch.google.com", "stitch.withgoogle.com"],
    webkit: { frames: ["app-companion-430619.appspot.com"], parse: parseStitchText },
    signedOut: (u) => u.hostname === "accounts.google.com",
    read: async (web) => {
      for (const frame of web.mainFrame.framesInSubtree) {
        try {
          if (new URL(frame.url).origin !== "https://app-companion-430619.appspot.com") continue;
          const reading = parseStitchText(await pageText(frame));
          if (reading) return reading;
        } catch { /* 页面跳转时框可能已经销毁 */ }
      }
    },
  },
  // 下面四家（xAI、阿里云百炼、火山引擎、MiniMax 按量）：页面内部接口没有公开资料，只读页面上的文字（parseBalanceText）。
  // 标签和页面地址都是照常见写法猜的，没在真站点上验证过；认不出就是读不出，不会读错。
  xai: {
    name: () => "xAI", home: "https://console.x.ai/team/default/billing", hosts: ["x.ai"],
    signedOut: (u) => u.hostname === "accounts.x.ai" || u.hostname === "auth.x.ai",
    read: async (web) => parseBalanceText(await pageText(web), XAI_LABELS, ["USD"]),
  },
  aliyun: {
    name: () => t("阿里云百炼"), home: "https://billing-cost.console.aliyun.com/home", hosts: ["aliyun.com"],
    signedOut: (u) => ["signin.aliyun.com", "account.aliyun.com", "passport.aliyun.com"].includes(u.hostname),
    read: async (web) => parseBalanceText(await pageText(web), ALIYUN_LABELS, ["CNY", "USD"]),
  },
  volc: {
    name: () => t("火山引擎"), home: "https://console.volcengine.com/finance/account-overview/", hosts: ["volcengine.com"],
    signedOut: (u) => /\/(?:signin|login)/.test(u.pathname),
    read: async (web) => parseBalanceText(await pageText(web), VOLC_LABELS, ["CNY"]),
  },
  minimaxpay: {
    name: () => "MiniMax", home: "https://platform.minimax.cn/console/recharge-records", hosts: ["minimax.cn", "minimaxi.com", "minimax.io"],
    signedOut: (u) => u.pathname.includes("/login"),
    // .io 是国际站，余额按美元；其余按人民币。
    read: async (web) => parseBalanceText(await pageText(web), MINIMAXPAY_LABELS, [/(?:^|\.)minimax\.io$/.test(hostOf(web)) ? "USD" : "CNY"]),
  },
  // 照文档 kimi.md：GetUsages，Bearer 令牌是 kimi-auth cookie 的值（页面脚本自己从 cookie / localStorage 取，不带出页面）。
  kimi: {
    name: () => "Kimi", home: "https://www.kimi.com/code/console", hosts: ["kimi.com", "kimi.ai"],
    async read(web) {
      const r = await get(web, {
        path: "/apiv2/kimi.gateway.billing.v1.BillingService/GetUsages", body: JSON.stringify({ scope: ["FEATURE_CODING"] }), kimi: true,
        headers: { ...JSON_POST, "connect-protocol-version": "1", "x-msh-platform": "web", accept: "*/*" },
      });
      return gate(r) ? parseKimi(r.text) : undefined;
    },
  },
  // 照文档 minimax.md：页面自己请求 remains_percent（在 www.minimax.cn，和控制台页面不同源，所以截取而不是自己 fetch）。
  minimax: {
    name: () => "MiniMax", home: "https://platform.minimax.cn/console/usage", hosts: ["minimax.cn", "minimaxi.com", "minimax.io"],
    tap: { match: /\/token_plan\/remains_percent|\/coding_plan\/remains/, parse: (b) => parseMiniMax(b) },
    read: tapped,
  },
  // 照文档 workbuddy.md：www.workbuddy.cn 的 get-user-resource-summary，带网站 cookie；同一个浏览器标识（见 UA）才认。
  workbuddy: {
    name: () => "WorkBuddy", home: "https://www.workbuddy.cn/profile/plans-usage", hosts: ["workbuddy.cn"],
    async read(web) {
      const r = await get(web, { path: "/billing/meter/get-user-resource-summary", body: "{}", headers: JSON_POST });
      return gate(r) ? parseWorkBuddy(r.text) : undefined;
    },
  },
  // ZCode 账号登录的凭据加密存着，没有 API 密钥时从这里读：用量页自己请求 quota/limit，截取它的响应（照 CodexBar docs/zai.md，没在真站点上验证）。
  zcode: {
    name: () => t("智谱"), home: "https://bigmodel.cn/coding-plan/personal/usage", hosts: ["bigmodel.cn"],
    signedOut: (u) => /login/i.test(u.pathname),
    tap: { match: /\/api\/monitor\/usage\/quota\/limit/, parse: (b) => parseZhipu(b) },
    async read(web) {
      const found = await tapped(web), tap = taps.get(web);
      // 页面从缓存载入时 Network 可能没截到。只在官网同源补问一次，不把接口拒绝当成退出登录。
      if (found || triedZcode.has(web) || hostOf(web) !== "bigmodel.cn" || (tap && performance.now() - tap.since < 8000)) return found;
      triedZcode.add(web);
      const r = await get(web, { path: "/api/monitor/usage/quota/limit" });
      if (r.status === 200) {
        try { return parseZhipu(r.text); } catch { return; }
      }
    },
  },
  // 照文档 alibaba-coding-plan.md：控制台页面自己请求 queryCodingPlanInstanceInfoV2（在 bailian-cs 域名，不同源，截取）。
  qwen: {
    name: () => t("千问"), home: "https://bailian.console.aliyun.com/cn-beijing/?tab=model#/efm/coding_plan", hosts: ["aliyun.com", "alibabacloud.com"],
    signedOut: (u) => /^signin\./.test(u.hostname) || /login/i.test(u.pathname),
    tap: { match: /queryCodingPlanInstanceInfoV2/, parse: (b) => parseQwen(b) },
    read: tapped,
  },
};

// ---------- 开发用的假站点：只在没打包的时候认 SHARK_WEB_FAKE ----------
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);
const fake: Partial<Record<Site, { home: string; hosts: string[] }>> = {};
if (!app.isPackaged && process.env.SHARK_WEB_FAKE) {
  try {
    const o = JSON.parse(process.env.SHARK_WEB_FAKE) as Record<string, { home?: unknown; hosts?: unknown }>;
    for (const [k, v] of Object.entries(o)) {
      if (!isSite(k) || typeof v?.home !== "string" || !Array.isArray(v.hosts)) continue;
      const u = new URL(v.home);
      if (LOOPBACK.has(u.hostname) && u.protocol === "http:") fake[k] = { home: v.home, hosts: v.hosts.filter((h): h is string => typeof h === "string") };
    }
  } catch { /* 写错了就当没有 */ }
}
const homeOf = (s: Site) => fake[s]?.home ?? SPECS[s].home;
const hostsOf = (s: Site) => fake[s]?.hosts ?? SPECS[s].hosts;
const hostIn = (host: string, hosts: string[]) => hosts.some((h) => host === h || host.endsWith(`.${h}`));
/** 导航只认 https；假站点开着的时候，本机的 http 地址也行。 */
const allowed = (raw: string) => {
  try { const u = new URL(raw); return u.protocol === "https:" || (u.protocol === "http:" && Object.keys(fake).length > 0 && LOOPBACK.has(u.hostname)); } catch { return false; }
};

// ---------- 窗口 ----------
const part = (s: Site) => `persist:web-${s}`;
/** 去掉 Electron / 应用名，装成同版本的 Chrome：有的站点（WorkBuddy）把登录绑在浏览器标识上，登录和之后的重读用同一个就行。 */
const UA = `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome.split(".")[0]}.0.0.0 Safari/537.36`;
/** 跟着日子估一个已经发布的 Firefox 版本（约四周一版，2021-08-10 是 91）；写死的老版本谷歌也会嫌。 */
const FIREFOX = `Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:${91 + Math.floor((Date.now() - 1628553600000) / (4.1 * 7 * 864e5))}.0) Gecko/20100101 Firefox/${91 + Math.floor((Date.now() - 1628553600000) / (4.1 * 7 * 864e5))}.0`;
const fenced = new Set<string>();
function fence(ses: Session, name: string) {
  if (fenced.has(name)) return;
  fenced.add(name);
  ses.setUserAgent(UA);
  // 谷歌登录页只认真浏览器：同一个 Chrome 标识配上 Electron 的 Sec-CH-UA 品牌（少了 Google Chrome）对不上，就报「此浏览器或应用可能不安全」。
  // 照 Min 浏览器的做法（main/UASwitcher.js）：只给 accounts.google.com 的请求换成 Firefox 的标识，并去掉 Firefox 本来就不发的 Sec-CH-UA*
  ses.webRequest.onBeforeSendHeaders({ urls: ["https://accounts.google.com/*"] }, (d, done) => {
    const h = { ...d.requestHeaders };
    for (const k of Object.keys(h)) if (/^(user-agent|sec-ch-ua.*)$/i.test(k)) delete h[k];
    h["User-Agent"] = FIREFOX;
    done({ requestHeaders: h });
  });
  ses.setPermissionRequestHandler((_w, _p, done) => done(false));
  ses.setPermissionCheckHandler(() => false);
  ses.setDevicePermissionHandler(() => false);
  ses.on("will-download", (e) => e.preventDefault());
}
/** 窗口和它开出来的子窗口（第三方登录要弹窗）都套上同样的栅栏。 */
function harden(c: WebContents, ses: string) {
  c.on("will-attach-webview", (e) => e.preventDefault());
  c.on("will-navigate", (e, u) => { if (!allowed(u)) e.preventDefault(); });
  c.on("will-redirect", (e, u) => { if (!allowed(u)) e.preventDefault(); });
  c.setWindowOpenHandler(({ url }) => allowed(url)
    ? { action: "allow", overrideBrowserWindowOptions: { width: 520, height: 700, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false, partition: ses } } }
    : { action: "deny" });
  c.on("did-create-window", (child) => harden(child.webContents, ses));
}
function make(site: Site, show: boolean): BrowserWindow {
  const ses = part(site);
  fence(session.fromPartition(ses), ses);
  const w = new BrowserWindow({
    show: false, width: 1000, height: 760, title: t("{name} · 登录后读取额度", { name: SPECS[site].name() }), backgroundColor: "#ffffff",
    // 没有预加载脚本；隐藏的窗口不要被系统降频，不然 60 秒里页面的脚本跑不完
    webPreferences: { partition: ses, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false, backgroundThrottling: false },
  });
  harden(w.webContents, ses);
  w.on("page-title-updated", (e) => e.preventDefault());
  if (show) w.once("ready-to-show", () => (process.env.SHARK_HOME ? w.showInactive() : w.show()));
  startTap(w.webContents, SPECS[site], hostsOf(site));
  return w;
}

// ---------- 读一次 ----------
type Try = { state: "in"; reading: WebReading } | { state: "out" } | { state: "timeout" } | undefined;
async function attempt(site: Site, web: WebContents): Promise<Try> {
  if (web.isDestroyed()) return undefined;
  let u: URL;
  try { u = new URL(web.getURL()); } catch { return undefined; }
  const spec = SPECS[site];
  if (spec.signedOut?.(u) && !(fake[site])) return { state: "out" };
  // 登录途中（各家的身份提供方）不读
  if (!hostIn(u.hostname, hostsOf(site))) return undefined;
  try {
    const r = clean(await spec.read(web));
    return r ? { state: "in", reading: r } : undefined;
  } catch (e) {
    if (e instanceof Out) return { state: "out" };
    if (e instanceof ReadTimeout) return { state: "timeout" };
    return undefined;
  }
}

let out: (m: SiteReport) => void = () => {}, note: (s: string) => void = () => {};
/** 后台没连着就丢掉。 */
export function setupWeb(o: { send: (m: SiteReport) => void; log: (s: string) => void }) { out = o.send; note = o.log; }
// 外壳可能比后台先重启，以系统单调时钟区分两次外壳会话。
const initial = Number(process.hrtime.bigint() / 1000n);
const generations = new Map<Site, number>();
const clearing = new Set<Site>();
const quiet = new Map<Site, AbortController>();
const generation = (site: Site) => generations.get(site) ?? initial;
function advance(site: Site) {
  generations.set(site, generation(site) + 1);
  quiet.get(site)?.abort();
  quiet.delete(site);
}
function reporter(site: Site, request?: string, signal?: AbortSignal) {
  const mine = generation(site);
  return (state: WebReport["state"], reading?: WebReading, reason?: "load" | "timeout" | "helper" | "cookies") => {
    if (signal?.aborted || generation(site) !== mine) return;
    if (state === "out") advance(site);
    out({ t: "web", site, state, request, generation: generation(site), ...(reading ? { reading } : {}), ...(reason ? { reason } : {}), at: Date.now() });
  };
}
type Report = ReturnType<typeof reporter>;

// ---------- 走 WebKit 的站点 ----------
const kitOpen = new Map<Site, WebKitHandle>();
/** 谷歌的登录页主机：静默重读时落在这里就是没登录。 */
const LOGIN = ["accounts.google.com"];
const kitReading = (spec: SiteSpec, text: string) => { try { return clean(spec.webkit!.parse(text)); } catch { return undefined; } };
const kitOpts = (site: Site, spec: SiteSpec, show: boolean, timeout?: number): WebKitOptions => ({
  store: storeId(site), url: homeOf(site), target: hostsOf(site), login: LOGIN, frames: spec.webkit?.frames,
  title: t("{name} · 登录后读取额度", { name: spec.name() }), show, timeout,
});
/** 打开登录窗口：用户自己登录；读到数就报给后台、关窗口；用户关了窗口还没读到，报「没登录」。同一站点已经开着就不再开。 */
function openKit(site: Site, spec: SiteSpec) {
  const have = kitOpen.get(site);
  if (have) return have.front();
  const report = reporter(site);
  const p = openWebKit(kitOpts(site, spec, true));
  kitOpen.set(site, p);
  let done = false;
  const finish = () => {
    if (done) return false;
    done = true;
    if (kitOpen.get(site) === p) kitOpen.delete(site);
    p.stop();
    return true;
  };
  let host = "", ready = false;
  p.on((e) => {
    if (e.t === "ready") ready = true;
    if (e.t === "at") host = e.host;
    if (done || e.t !== "text") return;
    const r = kitReading(spec, e.text);
    if (r) { finish(); report("in", r); }
  });
  // 关窗口或到点时停在这家自己的页面上：登录着，只是没读出来，不能说成没登录
  p.onExit(() => { if (finish()) report(ready && (!host || LOGIN.includes(host)) ? "out" : "fail", undefined, ready ? undefined : "helper"); });
}

const open = new Map<Site, BrowserWindow>();
const kill = (w: BrowserWindow) => { try { taps.get(w.webContents)?.detach(); if (!w.isDestroyed()) w.destroy(); } catch { /* 已经没了 */ } };

/** 打开登录窗口：用户自己登录；每 3 秒试读一次，读到了就报给后台、关窗口。用户自己关了窗口还没读到，报「没登录」。 */
export function openWeb(site: Site) {
  if (clearing.has(site)) return;
  quiet.get(site)?.abort("open");
  const report = reporter(site);
  if (SPECS[site].webkit) return openKit(site, SPECS[site]);
  const have = open.get(site);
  if (have && !have.isDestroyed()) { if (have.isMinimized()) have.restore(); have.show(); have.focus(); return; }
  const w = make(site, true);
  open.set(site, w);
  let done = false, busy = false;
  const timer = setInterval(() => {
    if (busy || done) return;
    busy = true;
    void attempt(site, w.webContents).then((r) => {
      // 窗口里「没登录」是正常的（用户还在登录），只有读到了才收工
      if (r?.state === "in" && !done) { done = true; report("in", r.reading); kill(w); }
    }).finally(() => { busy = false; });
  }, 3000);
  // 登录完常被送到首页而不是额度页：从登录页回到这家自己的域名、停稳 4 秒还不在额度页，就带回去一次
  const home = new URL(homeOf(site)), spec = SPECS[site];
  let at: URL | undefined, strayed = false, back: ReturnType<typeof setTimeout> | undefined;
  const moved = (url: string) => {
    clearTimeout(back);
    try { at = new URL(url); } catch { return; }
    if (!hostIn(at.hostname, hostsOf(site)) || spec.signedOut?.(at)) { strayed = true; return; }
    if (!strayed || spec.signedOut?.(home) || at.pathname === home.pathname) { strayed = false; return; }
    back = setTimeout(() => { strayed = false; if (!done && !w.isDestroyed()) void w.loadURL(home.href).catch(() => {}); }, 4000);
  };
  w.webContents.on("did-navigate", (_e, url) => moved(url));
  w.webContents.on("did-navigate-in-page", (_e, url, main) => { if (main) moved(url); });
  w.on("closed", () => {
    clearInterval(timer);
    clearTimeout(back);
    if (open.get(site) === w) open.delete(site);
    // 关的时候停在这家自己的页面上：登录着，只是没读出来
    const mine = at && hostIn(at.hostname, hostsOf(site)) && !spec.signedOut?.(at);
    if (!done) { done = true; report(mine ? "fail" : "out"); }
  });
  w.webContents.on("render-process-gone", (_e, d) => note(`web ${site}: page gone ${d.reason}`));
  void taps.get(w.webContents)?.ready.then(() => w.loadURL(homeOf(site))).catch(() => {});
  if (!taps.has(w.webContents)) void w.loadURL(homeOf(site)).catch(() => {});
}

// ---------- 静默重读 ----------
// 后台按站点合并并限流，外壳再节流会吞掉用户刚点的刷新。
export function askWeb(sites: unknown, request?: string) {
  if (!Array.isArray(sites)) return;
  for (const site of new Set(sites.filter(isSite))) {
    quiet.get(site)?.abort();
    const job = new AbortController();
    quiet.set(site, job);
    const report = reporter(site, request, job.signal);
    // 登录窗口接管后，旧请求若留到超时，会把登录后读到的数标成失败。
    job.signal.addEventListener("abort", () => {
      if (job.signal.reason === "open") reporter(site, request)("fail");
    }, { once: true });
    void silent(site, report, job).catch(() => report("fail", undefined, "load")).finally(() => {
      if (quiet.get(site) === job) quiet.delete(site);
    });
  }
}
// Cookie 检查不占窗口。真正打开页面时，Electron 和 WebKit 共用一个位置。
let tail = Promise.resolve();
async function silent(site: Site, report: Report, job: AbortController) {
  const { signal } = job;
  if (clearing.has(site) || open.has(site) || kitOpen.has(site)) return report("fail");
  const timeout = () => {
    report("fail", undefined, "timeout");
    job.abort();
  };
  const spec = SPECS[site];
  const timer = setTimeout(timeout, 15000);
  try {
    const count = spec.webkit ? await countCookies(storeId(site)) : (await session.fromPartition(part(site)).cookies.get({})).length;
    if (signal.aborted) return;
    if (count === undefined) return report("fail", undefined, "helper");
    if (!count) return report("fail", undefined, "cookies");
  } finally { clearTimeout(timer); }
  const run = tail.then(async () => {
    if (signal.aborted) return;
    const limit = setTimeout(timeout, 60000);
    const stopped = new Promise<void>(resolve => signal.addEventListener("abort", () => {
      // WebKit 助手收到退出指令后有 300 毫秒自行退出，再由外壳强杀。
      if (spec.webkit) setTimeout(resolve, 350);
      else resolve();
    }, { once: true }));
    try {
      await Promise.race([stopped, spec.webkit ? silentKit(site, spec, report, signal) : silentPage(site, report, signal)]);
    } finally { clearTimeout(limit); }
  });
  tail = run.catch(() => {});
  await run;
}
async function silentPage(site: Site, report: Report, signal: AbortSignal) {
  const w = make(site, false);
  signal.addEventListener("abort", () => kill(w), { once: true });
  try {
    let failed = false;
    w.webContents.on("did-fail-load", (_e, code, _d, _u, main) => { if (main && code !== -3) failed = true; });
    await (taps.get(w.webContents)?.ready ?? Promise.resolve());
    if (signal.aborted) return;
    void w.loadURL(homeOf(site)).catch(() => { failed = true; });
    const end = performance.now() + 60_000;
    // 登录页本身就是入口的（Anthropic）先落在 /login、过一会儿才跳进去：连着 6 秒都在登录页才算没登录
    let outSince: number | undefined;
    while (performance.now() < end && !failed && !w.isDestroyed()) {
      await new Promise((r) => setTimeout(r, 1000));
      const r = await attempt(site, w.webContents);
      if (r?.state === "in") return report("in", r.reading);
      if (r?.state === "timeout") return report("fail", undefined, "timeout");
      if (r?.state !== "out") { outSince = undefined; continue; }
      outSince ??= performance.now();
      if (performance.now() - outSince >= 6000) return report("out");
    }
    report("fail", undefined, failed ? "load" : undefined);
  } finally { kill(w); }
}

/** 静默重读（走 WebKit 的站点）：存储里一条 cookie 都没有就不起进程；60 秒里读到就报 in，落到登录页报 out，到点没读到看最后停在哪。 */
async function silentKit(site: Site, spec: SiteSpec, report: Report, signal: AbortSignal) {
  const p = openWebKit(kitOpts(site, spec, false, 60));
  let state: WebReport["state"] | undefined, host = "", ready = false;
  await new Promise<void>((done) => {
    let stopping = false;
    const stop = () => {
      if (stopping) return;
      stopping = true;
      p.stop();
    };
    signal.addEventListener("abort", stop, { once: true });
    p.on((e) => {
      if (stopping || state) return;
      if (e.t === "ready") ready = true;
      if (e.t === "at") {
        host = e.host;
        if (LOGIN.includes(host)) { state = "out"; report("out"); stop(); }
      } else if (e.t === "text") {
        const r = kitReading(spec, e.text);
        if (r) { state = "in"; report("in", r); stop(); }
      }
    });
    p.onExit(done);
  });
  if (!state) report("fail", undefined, !ready ? "helper" : !host ? "timeout" : undefined);
}

/** 退出登录：清空那个分区的存储。 */
export function forgetWeb(site: Site) {
  if (clearing.has(site)) return;
  clearing.add(site);
  advance(site);
  const report = reporter(site);
  kitOpen.get(site)?.stop();
  kitOpen.delete(site);
  const w = open.get(site);
  if (w) { open.delete(site); kill(w); }
  void Promise.resolve().then(() => SPECS[site].webkit
    ? clearStore(storeId(site))
    : session.fromPartition(part(site)).clearStorageData()
  ).then(() => report("out"), () => report("fail")).finally(() => clearing.delete(site));
}

/** 应用退出时。 */
export function closeWeb() {
  for (const site of new Set([...open.keys(), ...kitOpen.keys(), ...quiet.keys(), ...clearing])) advance(site);
  for (const w of open.values()) kill(w);
  open.clear();
  killAllWebKit(); kitOpen.clear();
}
