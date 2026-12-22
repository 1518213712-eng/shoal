import fs from "node:fs";
import path from "node:path";
import type { ApiHarness, ConnectionProtocol } from "./api";
import type { AcpFlavor } from "../engine/acp";
import { workerFlavor } from "./bins";

export interface HarnessSetup {
  /** 起进程用的环境（已经去掉用户自己的登录、地址）。 */
  env: NodeJS.ProcessEnv;
  /** Claude、Codex 追加的参数。 */
  args?: string[];
  flavor?: AcpFlavor;
  /** 经参数传给它的模型；不填就是已经写在环境或配置里了。 */
  model?: string;
}

export interface HarnessInput {
  harness: ApiHarness;
  protocol: ConnectionProtocol;
  model: string;
  url: string;
  token: string;
  dir: string;
  env: NodeJS.ProcessEnv;
}

/** 用户自己的登录、接口地址、各家的配置目录：混进来的话，活就可能跑到别的账号上去。 */
const OWN_LOGIN =
  /^(ANTHROPIC_|CLAUDE_CODE_USE_|CLAUDE_CODE_OAUTH|CLAUDE_CONFIG_DIR$|OPENAI_|CODEX_|GEMINI_|GOOGLE_|QWEN_|OPENCODE_|XDG_(CONFIG|DATA|STATE|CACHE)_HOME$|DASHSCOPE_|DEEPSEEK_|OPENROUTER_|MOONSHOT_|XAI_)/;

const SECRET_FILES = [".env", ".env.*", "*.pem", "*.key", "*.p12", "id_rsa*", "id_ed25519*", "credentials.json", "channels.json"];

function writeConfig(file: string, data: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
}

export function harnessSetup(input: HarnessInput): HarnessSetup {
  const { harness, protocol, model, url, token } = input;
  const home = path.join(input.dir, "harness", harness);
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });

  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(input.env))
    if (!OWN_LOGIN.test(k) && !/KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|^CLAUDE_|^GROK_|^KIMI_|^M(CODE|INIMAX)_|^CODEBUDDY_/i.test(k)) env[k] = v;
  env.HOME = home;
  // 电脑上开着代理也不能把本机的请求绕出去
  for (const k of ["NO_PROXY", "no_proxy"]) env[k] = [env[k], "127.0.0.1", "localhost"].filter(Boolean).join(",");

  // 各家对 cat、ls 这类只读命令默认不问；可这里读到的会发给另一家厂商，所以命令一律先问
  const denyRead = SECRET_FILES.map((f) => `Read(**/${f})`);
  switch (harness) {
    case "claude": {
      writeConfig(path.join(home, "settings.json"), { permissions: { deny: [...denyRead, "WebSearch"], ask: ["Bash"] } });
      return {
        env: {
          ...env,
          CLAUDE_CONFIG_DIR: home,
          ANTHROPIC_BASE_URL: `${url}/anthropic`,
          ANTHROPIC_AUTH_TOKEN: token,
          ...Object.fromEntries(
            [
              "ANTHROPIC_MODEL",
              "ANTHROPIC_DEFAULT_HAIKU_MODEL",
              "ANTHROPIC_DEFAULT_SONNET_MODEL",
              "ANTHROPIC_DEFAULT_OPUS_MODEL",
              "CLAUDE_CODE_SUBAGENT_MODEL",
            ].map((k) => [k, model]),
          ),
          CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
          DISABLE_AUTOUPDATER: "1",
          // 它默认一次要三万多字的回复，不少厂商的上限没这么高，会直接拒绝
          ...(protocol === "openai" ? { CLAUDE_CODE_MAX_OUTPUT_TOKENS: "8192" } : {}),
        },
        // 项目里的 .claude 设置（放行规则、钩子、MCP）是用户给自己的 Claude 定的，不套到别家模型头上
        // 工具只留干活要的：每个工具的说明每次请求都要发一遍，按量计费的渠道不该为用不上的付钱
        args: ["--tools", "Bash,Read,Edit,Write,NotebookEdit,WebFetch,AskUserQuestion", "--setting-sources", "user", "--strict-mcp-config"],
      };
    }
    case "codex":
      return {
        // 变量名不能以 SHARK_ 开头：childEnv 会去掉
        env: { ...env, CODEX_HOME: home, POOL_RELAY: token },
        args: [
          ["model_provider", '"pool"'],
          ["model_providers.pool.name", '"pool"'],
          ["model_providers.pool.base_url", JSON.stringify(`${url}/openai/v1`)],
          ["model_providers.pool.env_key", '"POOL_RELAY"'],
          ["model_providers.pool.wire_api", '"responses"'],
          ["model_context_window", "128000"],
          ["web_search", '"disabled"'],
        ].flatMap(([k, v]) => ["-c", `${k}=${v}`]),
        model,
      };
    case "opencode": {
      const base = workerFlavor("opencode");
      const anthropic = protocol === "anthropic";
      const deny = Object.fromEntries(SECRET_FILES.map((f) => [f, "deny"]));
      const config = {
        // 只留这一家：不然它起标题之类的小事会用用户自己的 OpenCode 额度
        enabled_providers: ["pool"],
        model: `pool/${model}`,
        small_model: `pool/${model}`,
        provider: {
          pool: {
            npm: anthropic ? "@ai-sdk/anthropic" : "@ai-sdk/openai-compatible",
            name: "API",
            options: { baseURL: anthropic ? `${url}/anthropic/v1` : `${url}/openai/v1`, apiKey: token },
            models: { [model]: { name: model } },
          },
        },
        // websearch 会把搜索词发给第三方搜索服务，execute 是另一种跑代码的办法：都不给
        permission: {
          bash: "ask",
          edit: "ask",
          webfetch: "ask",
          external_directory: "ask",
          websearch: "deny",
          execute: "deny",
          read: { "*": "allow", ...deny },
        },
        autoupdate: false,
        share: "disabled",
      };
      return {
        env,
        flavor: {
          ...base,
          env: {
            XDG_DATA_HOME: path.join(home, "data"),
            XDG_CONFIG_HOME: path.join(home, "config"),
            XDG_STATE_HOME: path.join(home, "state"),
            XDG_CACHE_HOME: path.join(home, "cache"),
            OPENCODE_CONFIG_CONTENT: JSON.stringify(config),
          },
        },
      };
    }
    case "qwen": {
      // 关掉它自己的「记忆」：每件活做完它还要再问几次模型来整理，都是要花钱的
      writeConfig(path.join(home, "settings.json"), {
        permissions: { deny: denyRead, ask: ["Bash"] },
        memory: { enableManagedAutoMemory: false, enableManagedAutoDream: false, enableAutoSkill: false },
      });
      const base = workerFlavor("qwen", { authType: "openai" });
      return {
        env,
        flavor: {
          ...base,
          args: [...base.args, "--model", model],
          env: { QWEN_HOME: home, OPENAI_API_KEY: token, OPENAI_BASE_URL: `${url}/openai/v1`, OPENAI_MODEL: model },
        },
      };
    }
    case "gemini":
      // 它只认主目录下固定位置的设置，又没有别的变量能换，只好给它一个单独的主目录
      writeConfig(path.join(home, ".gemini", "antigravity-cli", "settings.json"), { modelProvider: "gemini" });
      return { env: { ...env, HOME: home, GEMINI_API_KEY: token, GOOGLE_GEMINI_BASE_URL: url } };
  }
}
