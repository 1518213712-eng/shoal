import { existsSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { codexTier } from "../../../product/speed";
import { CODEX_EFFORTS, EFFORTS, type Harness, type Member, type Model, type Win } from "../../../product/contract";
import { t } from "../../../shared/i18n";
import { workerFlavor } from "./bins";
import { run, text, rpc, ProbeError, type Command } from "./run";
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
    ...(ready === undefined ? {} : { state: ready ? "ready" as const : "login" as const, why: ready ? undefined : t("请先登录") }),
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

interface Result {
  member: Partial<Member>;
  special?: Map<string, Win>;
  authType?: string;
  error?: ProbeError;
}

export async function probe(h: Harness, c: Command, now: number, full = true): Promise<Result> {
  if (h === "claude") {
    let auth: Reply = {};
    if (full) {
      const raw = await text(c, "auth", "status");
      try { auth = JSON.parse(raw) ?? {}; } catch { if (loggedOut.test(raw)) return { member: facts(false) }; }
      if (auth.loggedIn === false) return { member: facts(false) };
    }
    let usage = "", error: ProbeError | undefined;
    try {
      const raw = await text(
        { ...c, env: { ...c.env, LANG: "en_US.UTF-8", DISABLE_AUTOUPDATER: "1" } },
        "-p", "/usage", "--output-format", "json", "--no-session-persistence", "--strict-mcp-config", "--setting-sources", "project",
      );
      if (loggedOut.test(raw)) return { member: facts(false) };
      const result = JSON.parse(raw)?.result;
      if (typeof result === "string") usage = result;
    } catch (e) { error = e instanceof ProbeError ? e : new ProbeError("reply"); }
    const { wins, special } = claudeUsage(usage, now);
    const listed = full ? await claudeList(c) : undefined;
    return { member: facts(wins.length || auth.loggedIn === true ? true : undefined, listed, wins, auth.subscriptionType), special, error };
  }
  if (h === "codex") {
    const rows = await rpc(c, ["app-server"], full ? [
      ["model/list", { limit: 100 }],
      ["account/rateLimits/read", {}],
      ["account/read", { refreshToken: false }],
    ] : [["account/rateLimits/read", {}]]);
    const [models = {}, limits = {}, account = {}] = full ? rows : [{}, rows[0]];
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
    return { member: facts(acct || rates ? true : acct === null || loggedOut.test(limits.error?.message) ? false : undefined, list, codexUsage(rates), rates?.planType ?? acct?.planType) };
  }
  if (h === "gemini") {
    const raw = full ? await text(c, "models") : "";
    if (loggedOut.test(raw)) return { member: facts(false) };
    const usage = await text(c, "usage");
    const models = agyModels(raw), wins = agyUsage(usage);
    return { member: facts(loggedOut.test(usage) ? false : models.length || wins.length ? true : undefined, models, wins) };
  }
  if (h === "grok") {
    const raw = full ? await text(c, "--no-auto-update", "models") : "";
    const models = [...raw.matchAll(/^\s*[*-]\s+([\w.:/-]+)/gm)].map((m) => model(m[1]));
    if (loggedOut.test(raw)) return { member: facts(false, models) };
    const member = facts(/logged in|authenticated|XAI_API_KEY/i.test(raw) ? true : undefined, models);
    const usage = await text(c, "--no-auto-update", "usage", "--json");
    if (loggedOut.test(usage)) return { member: facts(false, models) };
    const fresh = grokUsageCli(usage);
    if (fresh?.wins?.length) Object.assign(member, fresh, facts(true));
    else {
      // 旧版只有协议查询。免费档的有效回包可能没有百分比。
      try {
        const [auth, result] = await rpc(c, ["--no-auto-update", "agent", "--no-leader", "stdio"], [
          ["authenticate", { methodId: "cached_token" }], ["_x.ai/billing", {}],
        ], true);
        if (loggedOut.test(auth?.error?.message)) return { member: facts(false, models) };
        if (result?.result?.config) Object.assign(member, grokUsage(result.result), facts(true), { quota: { via: "cli", at: now } });
      } catch (e) { return { member, error: e instanceof ProbeError ? e : new ProbeError("reply") }; }
    }
    return { member };
  }
  if (h === "opencode") {
    const raw = full ? await text(c, "models", "--standalone") : "";
    const usage = await text(c, "api", "GET", "/api/experimental/usage/limits");
    const wins = openCodeUsage(usage);
    const models = raw.split(/\r?\n/).filter((id) => /^opencode-go\/[\w.:-]+$/.test(id)).map(model);
    return { member: facts(wins.length ? true : loggedOut.test(raw + " " + usage) ? false : models.length ? true : undefined, models, wins, wins.length ? "Go" : undefined) };
  }
  if (!full) return { member: {} };
  if (h === "zcode") return { member: zcodeFacts(c.env.HOME) };
  const ask = async (authType?: string) => (await rpc(c, workerFlavor(h, { authType }).args, [["session/new", { cwd: c.cwd, mcpServers: [] }]]))[0];
  const needsLogin = (r: Reply) => loggedOut.test(r.error?.message);
  let reply = await ask(),
    authType;
  // 千问不会把订阅登录方式写进设置，只判断文件在不在。
  if (h === "qwen" && needsLogin(reply) && existsSync(join(c.env.HOME!, ".qwen/subscription_credentials.json"))) {
    authType = "qwen-subscription";
    reply = await ask(authType);
  }
  const models = reply.result ? acpModels(reply.result) : [];
  return { member: facts(reply.result ? (h !== "qwen" || models.length ? true : undefined) : needsLogin(reply) ? false : undefined, models), authType };
}
