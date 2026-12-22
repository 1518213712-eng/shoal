import type { Harness } from "../../../shared/contract";
import type { AppSource } from "./app-install";


const armed = (arch: string): string => (arch === 'x64' ? 'x64' : 'arm64');

/** 版本号比大小：3.15.1 比 3.9.0 新。 */
function newest(list: string[]): string | undefined {
  const key = (s: string): number[] => (/(\d+)\.(\d+)\.(\d+)/.exec(s) ?? []).slice(1).map(Number);
  return [...list].sort((a, b) => {
    const [x, y] = [key(a), key(b)];
    for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (y[i] ?? 0) - (x[i] ?? 0);
    return 0;
  })[0];
}

function must(url: string | undefined): string {
  if (!url) throw new Error();
  return url;
}

interface Vendor {
  bundle: RegExp;
  install?: string;
  hosts: string[];
  teamId?: string;
  source?: AppSource;
  page?: string;
}

export const catalog: Record<Harness, Vendor> = {
  claude: {
    bundle: /^Claude\.app$/,
    install: 'curl -fsSL https://claude.ai/install.sh | bash',
    hosts: ['claude.ai', 'claude.com', 'anthropic.com'],
    teamId: 'Q6L2SF6YDW',
    source: {
      hosts: ['downloads.claude.ai'],
      resolve: async (_arch, get) => {
        const d = JSON.parse(await get('https://downloads.claude.ai/releases/darwin/universal/RELEASES.json')) as { currentRelease?: string; releases?: { version?: string; updateTo?: { url?: string } }[] };
        return must(d.releases?.find((r) => r.version === d.currentRelease)?.updateTo?.url);
      },
    },
  },
  codex: {
    bundle: /^(ChatGPT|Codex)\.app$/,
    install: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh',
    hosts: ['openai.com', 'chatgpt.com'],
    teamId: '2DC432GLL2',
    source: {
      hosts: ['persistent.oaistatic.com'],
      resolve: (arch) => {
        if (arch === 'x64') throw new Error();
        return 'https://persistent.oaistatic.com/codex-app-prod/Codex.dmg';
      },
    },
  },
  gemini: {
    bundle: /^Antigravity\.app$/,
    install: 'curl -fsSL https://antigravity.google/cli/install.sh | bash',
    hosts: ['accounts.google.com', 'antigravity.google'],
    teamId: 'EQHXZ8M8AV',
    source: {
      hosts: ['antigravity.google', 'storage.googleapis.com'],
      resolve: async (arch, get) => {
        const page = await get('https://antigravity.google/download');
        // 这个主机谁都能放东西，所以连目录一起认
        return must(new RegExp(`https://storage\\.googleapis\\.com/antigravity-public/antigravity-hub/[\\w.-]+/darwin-${arch === 'x64' ? 'x64' : 'arm'}/Antigravity\\.dmg`).exec(page)?.[0]);
      },
    },
  },
  opencode: {
    bundle: /^OpenCode\.app$/,
    hosts: ['opencode.ai'],
    teamId: '5NZ4Q7NXJ4',
    source: {
      hosts: ['opencode.ai'],
      resolve: (arch) => (armed(arch) === 'x64' ? 'https://opencode.ai/update/api/latest/desktop/opencode/opencode-desktop-mac-x64.dmg' : 'https://opencode.ai/update/api/latest/desktop/opencode/opencode-desktop-mac-arm64.dmg'),
    },
  },
  grok: {
    bundle: /^(Grok Build|Cursor)\.app$/,
    page: 'https://cursor.com/download',
    // 官方文档（docs.grok.com/build/overview，2026-12-18 查）现在写的是 unified 这个地址
    install: 'curl -fsSL https://x.ai/cli/unified/install.sh | bash',
    hosts: ['x.ai', 'grok.com', 'x.com'],
  },
  kimi: {
    bundle: /^Kimi Code\.app$/,
    install: 'curl -fsSL https://code.kimi.com/kimi-code/install.sh | bash',
    hosts: ['kimi.com', 'moonshot.cn'],
    source: {
      hosts: ['code.kimi.com', 'cdn.kimi.com'],
      resolve: (arch) => (armed(arch) === 'x64' ? 'https://code.kimi.com/kimi-code/desktop/download/KimiCode-mac-x64.dmg' : 'https://code.kimi.com/kimi-code/desktop/download/KimiCode-mac-arm64.dmg'),
    },
  },
  qwen: {
    bundle: /^Qwen.*\.app$/,
    install: 'curl -fsSL https://qwen-code-assets.oss-cn-hangzhou.aliyuncs.com/installation/install-qwen-standalone.sh | bash',
    hosts: ['qwen.ai'],
    source: {
      hosts: ['api.github.com', 'github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com'],
      resolve: async (arch, get) => {
        const list = JSON.parse(await get('https://api.github.com/repos/QwenLM/qwen-code/releases?per_page=50')) as { tag_name?: string; draft?: boolean; prerelease?: boolean }[];
        const tag = must(newest(list.filter((r) => !r.draft && !r.prerelease && /^desktop-v\d+\.\d+\.\d+$/.test(r.tag_name ?? '')).map((r) => r.tag_name!)));
        return `https://github.com/QwenLM/qwen-code/releases/download/${tag}/Qwen-Code-Desktop-${armed(arch)}.dmg`;
      },
    },
  },
  workbuddy: {
    bundle: /^WorkBuddy\.app$/,
    install: 'curl -fsSL https://www.codebuddy.cn/cli/install.sh | bash',
    hosts: ['codebuddy.cn', 'workbuddy.cn', 'tencent.com', 'qq.com'],
    source: {
      // 官网没有查最新版的接口，版本号从 Homebrew 的公开清单里查；安装包只从腾讯自己的地址下
      hosts: ['formulae.brew.sh', 'download.codebuddy.cn'],
      resolve: async (arch, get) => {
        const d = JSON.parse(await get('https://formulae.brew.sh/api/cask/workbuddy-cn.json')) as { url?: string };
        const url = must(d.url && d.url.startsWith('https://download.codebuddy.cn/workbuddy/') ? d.url : undefined);
        return url.replaceAll('darwin-arm64', `darwin-${armed(arch)}`);
      },
    },
  },
  // ZCode：官网只有下载页，没有官方一键脚本或直链；我们不替用户装，点「安装」只打开下载页（tools.ts 里没有 install、source 就走这条路）
  zcode: {
    bundle: /^ZCode\.app$/,
    page: 'https://zcode.z.ai/cn',
    hosts: ['z.ai', 'zcode.z.ai', 'bigmodel.cn', 'zhipuai.cn'],
  },
  minimax: {
    bundle: /^MiniMax.*\.app$/,
    install: 'curl -fsSL https://filecdn.minimax.chat/public/install.sh | bash',
    hosts: ['minimaxi.com', 'minimax.cn', 'minimax.io', 'minimax.chat'],
    source: {
      hosts: ['filecdn.minimax.chat'],
      resolve: async (arch, get) => {
        const base = 'https://filecdn.minimax.chat/public/minimax-agent-prod/release/';
        const version = must(/^version:\s*(\d+\.\d+\.\d+)\s*$/m.exec(await get(`${base}latest-mac.yml`))?.[1]);
        return `${base}MiniMax%20Code-${version}${armed(arch) === 'arm64' ? '-arm64' : ''}.dmg`;
      },
    },
  },
};
