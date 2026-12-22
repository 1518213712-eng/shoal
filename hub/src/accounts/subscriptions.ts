import { existsSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { codexTier } from "../../../product/speed";
import { CODEX_EFFORTS, EFFORTS, type Harness, type Member, type Model, type Win } from "../../../product/contract";
import { t } from "../../../shared/i18n";
import { workerFlavor } from "./bins";
import { run, text, rpc, type Command } from "./run";
import { zcodeFacts } from "./zcode";
import { agyModels, agyUsage, claudeModels, claudeModelsFrom, claudeUsage, codexUsage, grokUsage, grokUsageCli, model, openCodeUsage } from "./quota";

export const subs: Record<Harness, [string, string]> = {
  claude: ["Claude", "https://claude.ai/download"],
  codex: ["Codex", "https://chatgpt.com/codex"],
  gemini: ["Antigravity", "https://antigravity.google/download"],
  grok: ["Grok", "https://grok.com/build"],
  opencode: ["OpenCode", "https://opencode.ai/download"],
  kimi: ["Kimi", "https://www.kimi.com/code"],
  qwen: ["千问", "https://qwenlm.github.io/qwen-code-docs/"],
  minimax: ["MiniMax", "https://www.minimax.io"],
  workbuddy: ["WorkBuddy", "https://www.codebuddy.cn"],
  zcode: ["ZCode", "https://zcode.z.ai/cn"],
};
export const harnesses = Object.keys(subs) as Harness[];
export function missing(h: Harness) {
  return t("请前往 {url} 安装 {name}", { url: subs[h][1], name: t(subs[h][0]) });
}

const loggedOut = /not authenticated|not logged in|not signed in|authentication required|please (log|sign) in|login required/i;
function facts(ready?: boolean, models?: Model[], wins?: Win[], plan?: string): Partial<Member> {
  return {
    state: ready === true ? "ready" : ready === false ? "login" : "off",
    why: ready === true ? undefined : ready === false ? t("请先登录") : t("暂无法检测登录状态"),
    ...(models?.length ? { models } : {}),
    ...(wins?.length ? { wins } : {}),
    ...(plan ? { plan: plan[0]!.toUpperCase() + plan.slice(1) } : {}),
  };
}

type Reply = Record<string, any>;
function acpModels(result: Reply): Model[] {
  const option = result.configOptions?.find((o: Reply) => o.category === "model" || o.id === "model");
  const list = result.models?.availableModels;
  const strength = result.configOptions?.find((o: Reply) => /^(thought_level|reasoning_effort|effort|thinking|reasoning)$/.test(o.id));
  const efforts = EFFORTS.filter((e) => strength?.options?.some((o: Reply) => o.value === e));
  const items = list?.length ? list : (option?.options?.flatMap((o: Reply) => o.options ?? [o]) ?? []);
  return items.flatMap((m: Reply) => {
    const id = m.modelId ?? m.id ?? m.value;
    if (typeof id !== "string" || !id) return [];
    const item = m.name && m.name !== id && !m.name.startsWith("$runtime") ? { id, name: m.name } : model(id);
    return [efforts.length ? { ...item, efforts } : item];
  });
}

// 模型表只跟着命令行那份文件变：同一份（路径加修改时间）问到过就记住，问不到不记，下次再问。
const claudeSeen = new Map<string, Model[]>();
/** 只发 initialize 握手、不发任何一句话，不花额度；回包里的 models 就是这一版命令行 /model 能选的。 */
async function claudeList(c: Command): Promise<Model[]> {
  let key = c.bin;
  try {
    const real = realpathSync(c.bin);
    key = real + "@" + statSync(real).mtimeMs;
  } catch {}
  const seen = claudeSeen.get(key);
  if (seen) return seen;
  const id = "sharkpool-models";
  let reply: Reply | undefined;
  await run(
    { ...c, env: { ...c.env, DISABLE_AUTOUPDATER: "1" } },
    ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--no-session-persistence", "--strict-mcp-config", "--setting-sources", "project"],
    (line, send, done) => {
      if (line === null) return send({ type: "control_request", request_id: id, request: { subtype: "initialize", hooks: null } });
      try {
        const j = JSON.parse(line);
        if (j?.type === "control_response" && j.response?.request_id === id) {
          reply = j.response;
          done();
        }
      } catch {}
    },
  ).catch(() => {});
  if (reply?.subtype !== "success" || !Array.isArray(reply.response?.models)) return claudeModels;
  const list = claudeModelsFrom(reply.response.models);
  claudeSeen.set(key, list);
  return list;
}

export async function probe(h: Harness, c: Command, now: number): Promise<{ member: Partial<Member>; special?: Map<string, Win>; authType?: string }> {
  if (h === "claude") {
    let auth: Reply = {};
    const listed = claudeList(c);
    try {
      auth = JSON.parse(await text(c, "auth", "status"));
    } catch {}
    if (auth.loggedIn === false) return { member: facts(false, await listed) };
    let usage = "";
    try {
      const raw = await text(
        { ...c, env: { ...c.env, LANG: "en_US.UTF-8", DISABLE_AUTOUPDATER: "1" } },
        "-p",
        "/usage",
        "--output-format",
        "json",
        "--no-session-persistence",
        "--strict-mcp-config",
        "--setting-sources",
        "project",
      );
      usage = JSON.parse(raw).result ?? "";
    } catch {}
    const { wins, special } = claudeUsage(usage, now);
    return { member: facts(auth.loggedIn ?? (wins.length ? true : undefined), await listed, wins, auth.subscriptionType), special };
  }
  if (h === "codex") {
    const [models = {}, limits = {}, account = {}] = await rpc(
      c,
      ["app-server"],
      [
        ["model/list", { limit: 100 }],
        ["account/rateLimits/read", {}],
        ["account/read", { refreshToken: false }],
      ],
    );
    const list: Model[] = (models.result?.data ?? []).flatMap((m: Reply) => {
      const id = m.id ?? m.model;
      if (!id || m.hidden) return [];
      const efforts = CODEX_EFFORTS.filter((e) =>
        m.supportedReasoningEfforts?.some((x: Reply | string) => (typeof x === "string" ? x : x.reasoningEffort) === e),
      );
      const fast = codexTier(m);
      return [{ ...model(id), ...(fast ? { fast } : {}), ...(efforts.length ? { efforts } : {}), ...(m.contextWindow ? { ctx: m.contextWindow } : {}) }];
    });
    const rates = limits.result?.rateLimits;
    const acct = account.result?.account;
    return { member: facts(acct || rates ? true : acct === null ? false : undefined, list, codexUsage(rates), rates?.planType ?? acct?.planType) };
  }
  if (h === "gemini") {
    const [raw, usage] = await Promise.all([text(c, "models"), text(c, "usage").catch(() => "")]);
    const models = agyModels(raw),
      wins = agyUsage(usage);
    return { member: facts(models.length || wins.length ? true : loggedOut.test(raw) ? false : undefined, models, wins) };
  }
  if (h === "grok") {
    const raw = await text(c, "--no-auto-update", "models");
    const models = [...raw.matchAll(/^\s*[*-]\s+([\w.:/-]+)/gm)].map((m) => model(m[1]));
    const member = facts(loggedOut.test(raw) ? false : /logged in|authenticated|XAI_API_KEY/i.test(raw) ? true : undefined, models);
    if (member.state === "ready") {
      // 统一版命令行（2.x）直接给：`grok usage --json`。老版本这条命令用不了，退回它协议里的 _x.ai/billing（2.x 里又没有这个方法了）。
      const fresh = grokUsageCli(await text(c, "--no-auto-update", "usage", "--json").catch(() => ""));
      if (fresh) Object.assign(member, fresh, { quota: { via: "cli", at: now } });
      else {
        const billing = await rpc(c, ["--no-auto-update", "agent", "--no-leader", "stdio"], [
          ["authenticate", { methodId: "cached_token" }],
          ["_x.ai/billing", {}],
        ], true).then(rows => rows[1]?.result).catch(() => undefined);
        if (billing?.config) Object.assign(member, grokUsage(billing), { quota: { via: "cli", at: now } });
      }
    }
    return { member };
  }
  if (h === "opencode") {
    const [raw, wins] = await Promise.all([
      text(c, "models", "--standalone"),
      text(c, "api", "GET", "/api/experimental/usage/limits")
        .then(openCodeUsage)
        .catch(() => []),
    ]);
    const models = raw
      .split(/\r?\n/)
      .filter((id) => /^opencode-go\/[\w.:-]+$/.test(id))
      .map(model);
    return {
      member: facts(wins.length ? true : loggedOut.test(raw) ? false : models.length ? true : undefined, models, wins, wins.length ? "Go" : undefined),
    };
  }
  if (h === "zcode") return { member: zcodeFacts(c.env.HOME) };
  const ask = async (authType?: string) => (await rpc(c, workerFlavor(h, { authType }).args, [["session/new", { cwd: c.cwd, mcpServers: [] }]]))[0];
  const needsLogin = (r: Reply) => r.error?.code === -32000 || loggedOut.test(r.error?.message);
  let reply = await ask(),
    authType;
  // 千问不会把订阅登录方式写进设置，只判断文件在不在。
  if (h === "qwen" && needsLogin(reply) && existsSync(join(c.env.HOME!, ".qwen/subscription_credentials.json"))) {
    authType = "qwen-subscription";
    reply = await ask(authType);
  }
  const models = reply.result ? acpModels(reply.result) : [];
  return { member: facts(reply.result ? h !== "qwen" || models.length > 0 : needsLogin(reply) ? false : undefined, models), authType };
}
