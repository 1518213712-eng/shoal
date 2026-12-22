// 开发用的假站点：本机起一个 http 服务，十一个站点各有一页，页面上有「登录」按钮（点了种 cookie），登录后各家接口返回假数据。
// 只用来手动走一遍「打开 → 登录 → 读到 → 窗口自己关」，不连任何真站点。
//
// 用法：
//   node shell/src/web-fake.mjs [端口，默认 4797]
// 它会打印一行 SHARK_WEB_FAKE=...，把这行放进环境变量再起一个**开发版**外壳（装好的应用里这个变量无效）：
//   SHARK_HOME=$(mktemp -d) SHARK_PORT=4796 SHARK_WEB_FAKE='...' npx electron shell/dist/main.cjs
// 然后在设置里点站点的「登录」，或者让后台发 {t:"web?",sites:[...]} 试静默重读。
import http from "node:http";

const port = Number(process.argv[2] || 4797);
const SITES = ["anthropic", "openai", "google", "kimi", "minimax", "workbuddy", "qwen", "xai", "aliyun", "volc", "minimaxpay"];
const logged = (req) => /(?:^|;\s*)fake=1(?:;|$)/.test(req.headers.cookie || "");
const send = (res, code, body, type = "application/json") => { res.writeHead(code, { "content-type": `${type}; charset=utf-8` }); res.end(typeof body === "string" ? body : JSON.stringify(body)); };
const now = Date.now();

// 各家接口的假响应（字段取自各自的参考文档）
const API = {
  "GET /api/organizations": () => [{ uuid: "11111111-2222-3333-4444-555555555555", capabilities: ["chat"] }, { uuid: "66666666-7777-8888-9999-000000000000", capabilities: ["api"] }],
  "GET /api/organizations/66666666-7777-8888-9999-000000000000/prepaid/credits": () => ({ amount: 16918, promo_tranches: [] }),
  "GET /v1/dashboard/billing/credit_grants": () => ({ total_available: 95.94, grants: { data: [{ grant_amount: 96, used_amount: 0.06, effective_at: now / 1000 - 3600, expires_at: now / 1000 + 86400 * 30 }] } }),
  "POST /apiv2/kimi.gateway.billing.v1.BillingService/GetUsages": () => ({ usages: [{ scope: "FEATURE_CODING", detail: { limit: "2048", used: "214", remaining: "1834", resetTime: new Date(now + 86400000 * 3).toISOString() }, limits: [{ window: { duration: 300, timeUnit: "TIME_UNIT_MINUTE" }, detail: { limit: "200", used: "139", remaining: "61", resetTime: new Date(now + 3600000).toISOString() } }] }] }),
  "GET /backend/account/token_plan/remains_percent": () => ({ base_resp: { status_code: 0 }, data: { current_subscribe_title: "Plus", model_remains: [{ model_name: "MiniMax-M2", current_interval_remaining_percent: 72, end_time: now + 3600000, current_weekly_remaining_percent: 41, weekly_end_time: now + 86400000 * 3 }] } }),
  "POST /billing/meter/get-user-resource-summary": () => ({ code: 0, data: { Packages: [{ SubscriptionPackageName: "专业版", CapacityUnit: "credits", CycleTotalCapacity: "500", CycleRemainCapacity: "450" }] } }),
  "POST /data/api.json": () => ({ code: "200", data: { codingPlanInstanceInfos: [{ planName: "Coding Plan Pro", codingPlanQuotaInfo: { per5HourUsedQuota: 90, per5HourTotalQuota: 6000, per5HourQuotaNextRefreshTime: now + 3600000, perWeekUsedQuota: 1000, perWeekTotalQuota: 45000, perWeekQuotaNextRefreshTime: now + 86400000 * 3 } }] } }),
};
// 这几家是页面自己发请求（外壳截取），页面登录后就发一次
const PAGE_CALLS = { openai: "fetch('/v1/dashboard/billing/credit_grants')", minimax: "fetch('/backend/account/token_plan/remains_percent')", qwen: "fetch('/data/api.json?action=x&product=y&api=zeldaEasy.broadscope-bailian.codingPlan.queryCodingPlanInstanceInfoV2', {method:'POST'})" };

// 只读页面文字的几家：登录后页面上有一行余额
const TEXT = { google: "Prepay balance US$12.34", xai: "Available credits $12.34", aliyun: "可用额度 ¥ 56.78", volc: "可用余额 123.45 元", minimaxpay: "账户余额：¥ 9.90" };

const page = (site, yes) => `<!doctype html><meta charset=utf-8><title>假站点 ${site}</title><body style="font:16px sans-serif;padding:32px">
<h2>假站点：${site}</h2>
${yes ? `<p id=state>已登录</p>${TEXT[site] ? `<p>${TEXT[site]}</p>` : ""}<script>${PAGE_CALLS[site] ?? ""}</script>` : `<p id=state>未登录</p><form method=post action="/login?site=${site}"><button id=login>登录</button></form>`}`;

http.createServer((req, res) => {
  const u = new URL(req.url, `http://127.0.0.1:${port}`);
  const m = /^\/s\/([a-z]+)$/.exec(u.pathname);
  if (m && SITES.includes(m[1])) return send(res, 200, page(m[1], logged(req)), "text/html");
  if (req.method === "POST" && u.pathname === "/login") {
    res.writeHead(303, { location: `/s/${u.searchParams.get("site")}`, "set-cookie": "fake=1; Path=/; HttpOnly" });
    return res.end();
  }
  const h = API[`${req.method} ${u.pathname}`];
  if (!h) return send(res, 404, { error: "没有这个接口" });
  req.resume();
  if (!logged(req)) return send(res, 401, { error: "未登录" });
  send(res, 200, h());
}).listen(port, "127.0.0.1", () => {
  const fake = Object.fromEntries(SITES.map((s) => [s, { home: `http://127.0.0.1:${port}/s/${s}`, hosts: ["127.0.0.1"] }]));
  console.log(`假站点已起在 http://127.0.0.1:${port}`);
  console.log(`SHARK_WEB_FAKE='${JSON.stringify(fake)}'`);
});
