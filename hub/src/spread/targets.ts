import type { Harness, Member } from "../../../product/contract";

export const targets: Record<Harness, string> = {
  claude: ".claude/CLAUDE.md", // 用户确认的 Claude Code 全局指令
  codex: ".codex/AGENTS.md", // 用户确认的 Codex 全局指令，与百工镇共用
  grok: ".grok/AGENTS.md", // 用户确认 Grok 全局加载自己的偏好
  gemini: ".gemini/GEMINI.md", // agy 内置更新记录提到此路径的全局规则软链接去重
  opencode: ".config/opencode/AGENTS.md", // opencode-cli 全局候选 join(f.config,"AGENTS.md")，默认配置目录 ~/.config/opencode
  qwen: ".qwen/QWEN.md", // Qwen Code 的 global 分支用 Storage.getGlobalQwenDir() 和 DEFAULT_CONTEXT_FILENAME
  workbuddy: ".codebuddy/CODEBUDDY.md", // codebuddy 内置「记忆加载顺序」第一项是此用户级文件
  kimi: ".kimi-code/AGENTS.md", // Kimi Code 的 app.asar 先加载 homeDir 下 .kimi-code/AGENTS.md
  zcode: ".zcode/AGENTS.md", // ZCode 官方仓库 docs/design/agents-user-instructions-merge.md：~/.zcode/AGENTS.md 是用户级默认指令，排在项目 AGENTS.md 前面
  minimax: ".minimax/AGENTS.md", // MiniMax Code 的 GlobalInstructions 读默认 dataDir 下的 AGENTS.md
};

export const installed = (m: Member) => m.kind === "sub" && m.state !== "missing" && m.cli?.has !== false;
