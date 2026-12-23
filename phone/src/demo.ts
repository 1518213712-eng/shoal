import type {
  InputMsg,
  PhoneDetail,
  PhoneJob,
  PhoneStep,
  PhoneTalk,
} from "../../shared/remote";
import type { MobileReview } from "../../product/phone";
import { isWater } from "../../shared/waters";
import type { ClientSnapshot } from "./client";
import type { Lang } from "./text";

export interface ClientLike {
  start(): void;
  snapshot(): ClientSnapshot;
  sendInput(e: InputMsg): void;
  selectDisplay(displayId: string): void;
  setQuality(quality: "smooth" | "sharp"): void;
  answerAsk(id: string, ok: boolean, picks?: string[]): void;
  watchTalk(talkId: string | null): void;
  reconnectNow(): void;
  restart(): void;
  disconnect(): void;
}

const TALK1_ROTATION: readonly { now: string; step: { verb: string; what: string } }[] = [
  { now: "运行 vitest remote.test.ts", step: { verb: "run", what: "vitest run hub/src/remote/remote.test.ts" } },
  { now: "改 hub/src/remote/fixed.ts", step: { verb: "edit", what: "hub/src/remote/fixed.ts" } },
  { now: "搜索 device 握手校验分支", step: { verb: "search", what: "sealHello deviceId in hub/src/remote" } },
  { now: "读 shared/remote.ts", step: { verb: "read", what: "shared/remote.ts" } },
  { now: "核对重连退避与隧道清理时机", step: { verb: "think", what: "核对重连退避与隧道清理时机" } },
  { now: "运行 tsc --noEmit", step: { verb: "run", what: "tsc --noEmit -p ." } },
];

const TALK2_ROTATION: readonly { now: string; step: { verb: string; what: string } }[] = [
  { now: "读 src/storage/compactor.ts", step: { verb: "read", what: "src/storage/compactor.ts" } },
  { now: "改 src/storage/compactor.ts", step: { verb: "edit", what: "src/storage/compactor.ts" } },
  { now: "运行 cargo test compactor", step: { verb: "run", what: "cargo test storage::compactor" } },
  { now: "查网页 LSM 分层合并写入放大", step: { verb: "web", what: "tiered compaction write amplification" } },
  { now: "调用 bench.compare", step: { verb: "tool", what: "bench.compare --profile 4k-rand" } },
];

export function isDemoMode(): boolean {
  try {
    return new URLSearchParams(location.search).has("demo");
  } catch {
    return false;
  }
}

const demoQuestion = (multi: boolean, en: boolean): MobileReview => ({
  id: "demo-ask-3", talk: "demo-talk-1", who: "Claude", project: en ? "Weather" : "天气小站", question: true, desktopOnly: true, ...(multi ? { multi: true } : {}),
  title: multi ? (en ? "Which parts of the week view should ship first?" : "七天预报先上哪几样？") : en ? "Where should the seven-day card go?" : "七天的卡片放在哪儿？",
  options: multi
    ? [{ title: en ? "Highs and lows" : "最高最低温" }, { title: en ? "Chance of rain" : "下雨概率", why: en ? "The API already returns it" : "接口里已经有了" }, { title: en ? "Wind" : "风力" }]
    : [{ title: en ? "Top of the home page" : "首页最上面", why: en ? "Visible right away. Today moves down" : "一打开就看到，当天的往下挪", best: true }, { title: en ? "Below today" : "当天天气下面", why: en ? "Keeps the current layout" : "不动现在的布局" }, { title: en ? "Its own page" : "单独一页", why: en ? "The home page links to it" : "首页放一个入口" }],
});

export class DemoClient implements ClientLike {
  private readonly onState: (snap: ClientSnapshot) => void;
  private watchingId: string | null = null;
  private tickTimer: number | null = null;
  private tickIndex = 0;

  private talks: PhoneTalk[];
  private stepsMap: Map<string, PhoneStep[]>;
  private allJobsMap: Map<string, (PhoneJob & { result?: string })[]>;
  private lastReplyMap: Map<string, string>;
  private snap: ClientSnapshot;
  private flow = false;

  constructor(onState: (snap: ClientSnapshot) => void) {
    this.onState = onState;
    const now = Date.now();
    let demoLang: Lang = "zh";
    try {
      const q = new URLSearchParams(location.search).get("lang");
      if (q === "en") demoLang = "en";
    } catch {}

    const talk1Jobs: (PhoneJob & { result?: string })[] = [
      {
        who: "codex",
        face: "codex",
        name: "Codex",
        title: "补齐隧道断线重连与口令限流测试",
        state: "work",
      },
      {
        who: "grok",
        face: "grok",
        name: "Grok",
        title: demoLang === "en" ? "Install a date library for the seven-day card" : "给七天天气卡片装一个日期库",
        state: "ask",
      },
      {
        who: "antigravity",
        face: "antigravity",
        name: "Antigravity",
        title: "核对协议帧长度与输入白名单边界",
        state: "done",
        result: "已核对 validate.ts 全部客户端消息：单帧上限 256 KB，坐标限制在 0–1 有限浮点数，未见越界分支。",
      },
    ];

    const talk2Jobs: (PhoneJob & { result?: string })[] = [
      {
        who: "deepseek",
        face: "deepseek",
        name: "DeepSeek",
        title: "压测 4KB 随机写吞吐与 P99 尾延迟",
        state: "work",
      },
      {
        who: "kimi",
        face: "kimi",
        name: "Kimi",
        title: "整理段文件 CRC 校验格式说明",
        state: "done",
        result: "已更新 docs/segment-format.md，补充帧头 16 字节布局与损坏回滚策略。",
      },
      {
        who: "minimax",
        face: "minimax",
        name: "MiniMax",
        title: "构造崩溃恢复断电回放样本",
        state: "done",
        result: "已生成 8 组跨段截断样本并接入回归套件。",
      },
    ];

    const talk3Jobs: (PhoneJob & { result?: string })[] = [
      {
        who: "qwen",
        face: "qwen",
        name: "千问",
        title: "扫描旧版快照元数据校验和",
        state: "done",
        result: "142 个历史快照分片 SHA-256 全部一致，无孤儿块。",
      },
    ];

    const talk4Jobs: (PhoneJob & { result?: string })[] = [
      {
        who: "opencode",
        face: "opencode",
        name: "OpenCode",
        title: "验证中英文混合与代理对边界用例",
        state: "done",
        result: "覆盖 20 单元切分边界上的 Emoji 组合字符，无半个代理对落单。",
      },
    ];

    const talk5Jobs: (PhoneJob & { result?: string })[] = [
      {
        who: "zhipu",
        face: "zhipu",
        name: "智谱",
        title: "流式拉取账单游标与背压控制",
        state: "cut",
      },
    ];

    // 三个项目、六段对话：2 段 work（一段带 3 件活含 1 件 ask）、1 段 ask、1 段 cut、2 段 done
    this.talks = [
      {
        id: "demo-talk-1",
        project: "shark-pool",
        title: "网关固定地址与重连校验",
        face: "claude",
        boss: "Claude",
        model: "Opus 5.5",
        state: "work",
        now: TALK1_ROTATION[0]!.now,
        since: now - 162_000,
        jobs: talk1Jobs.map(({ result: _r, ...j }) => j),
      },
      {
        id: "demo-talk-2",
        project: "edge-kv",
        title: "写入日志压缩与冷热分层索引",
        face: "antigravity",
        boss: "Antigravity",
        model: "Gemini 4 Carbon",
        state: "work",
        now: TALK2_ROTATION[0]!.now,
        since: now - 54_000,
        jobs: talk2Jobs.slice(0, 2).map(({ result: _r, ...j }) => j),
        more: 1,
      },
      {
        id: "demo-talk-3",
        project: "edge-kv",
        title: "迁移线上快照目录并重建清单",
        face: "claude",
        boss: "Claude",
        model: "Sonnet 5.5",
        state: "ask",
        now: "执行 ./scripts/migrate-snapshots.sh --apply",
        since: now - 3 * 60_000,
        jobs: talk3Jobs.map(({ result: _r, ...j }) => j),
      },
      {
        id: "demo-talk-5",
        project: "billing-web",
        title: "对账单导出 CSV 流式分页",
        face: "kimi",
        boss: "Kimi",
        model: "K3",
        state: "cut",
        now: "网络中断",
        since: now - 38 * 60_000,
        jobs: [],
      },
      {
        id: "demo-talk-4",
        project: "shark-pool",
        title: "输入助手 Unicode 代理对分段",
        face: "codex",
        boss: "Codex",
        model: "GPT-6.3 Astra",
        state: "done",
        since: now - 2 * 3600_000,
        jobs: [],
        end: "已按 UTF-16 每 20 个单元切分且不拆开高低代理对，中英文与 Emoji 连续输入均已验证。",
      },
      {
        id: "demo-talk-6",
        project: "billing-web",
        title: "移除废弃的月度汇总定时任务",
        face: "gemini",
        boss: "Gemini",
        model: "Gemini 4 Neon",
        state: "done",
        since: now - 26 * 3600_000,
        jobs: [],
        end: "已清理旧 cron 入口与两处未引用的聚合查询，构建检查通过。",
      },
    ];

    this.stepsMap = new Map<string, PhoneStep[]>([
      [
        "demo-talk-1",
        [
          { verb: "read", what: "hub/src/remote/gateway.ts", ok: true },
          { verb: "edit", what: "hub/src/remote/remote.ts", ok: true },
          { verb: "search", what: "sp_remote_device in phone/src", ok: true },
          { verb: TALK1_ROTATION[0]!.step.verb, what: TALK1_ROTATION[0]!.step.what },
        ],
      ],
      [
        "demo-talk-2",
        [
          { verb: "read", what: "src/storage/manifest.ts", ok: true },
          { verb: "think", what: "评估冷段合并触发水位", ok: true },
          { verb: TALK2_ROTATION[0]!.step.verb, what: TALK2_ROTATION[0]!.step.what },
        ],
      ],
      [
        "demo-talk-3",
        [
          { verb: "read", what: "scripts/migrate-snapshots.sh", ok: true },
          { verb: "run", what: "./scripts/migrate-snapshots.sh --dry-run", ok: true },
          { verb: "read", what: "data/snapshots/manifest.json", ok: true },
          { verb: "run", what: "./scripts/migrate-snapshots.sh --apply" },
        ],
      ],
      [
        "demo-talk-4",
        [
          { verb: "read", what: "native/input/main.swift", ok: true },
          { verb: "edit", what: "native/input/main.swift", ok: true },
          { verb: "run", what: "bash native/input/build.sh", ok: true },
        ],
      ],
      [
        "demo-talk-5",
        [
          { verb: "read", what: "src/export/csv-stream.ts", ok: true },
          { verb: "edit", what: "src/export/csv-stream.ts", ok: true },
          { verb: "run", what: "pnpm --filter billing-web test", ok: false },
        ],
      ],
      [
        "demo-talk-6",
        [
          { verb: "search", what: "monthlyDigestCron in src/", ok: true },
          { verb: "edit", what: "src/jobs/index.ts", ok: true },
          { verb: "run", what: "pnpm --filter billing-web typecheck", ok: true },
        ],
      ],
    ]);

    this.allJobsMap = new Map([
      ["demo-talk-1", talk1Jobs],
      ["demo-talk-2", talk2Jobs],
      ["demo-talk-3", talk3Jobs],
      ["demo-talk-4", talk4Jobs],
      ["demo-talk-5", talk5Jobs],
      ["demo-talk-6", []],
    ]);

    this.lastReplyMap = new Map([
      [
        "demo-talk-1",
        "已梳理完固定地址握手的重放防护逻辑：手机收到 Hello 回包后需先发一帧密文才计入活跃连接。目前正在等 Codex 跑完断线重连测试，另有一件在等你同意装日期库。",
      ],
      [
        "demo-talk-2",
        "正在将冷数据段的合并阈值调整为按写入世代分层触发，待 DeepSeek 4KB 随机写压测结果返回后对比尾延迟。",
      ],
      [
        "demo-talk-3",
        "旧版 142 个快照分片的校验和全部匹配，Dry-run 未见路径冲突。批准执行正式迁移脚本后将原子替换 manifest.json。",
      ],
      [
        "demo-talk-4",
        "已按 UTF-16 每 20 个单元切分且不拆开高低代理对，中英文与 Emoji 连续输入均已验证。",
      ],
      [
        "demo-talk-5",
        "拉取远端测试账单库时连接中断，已保留本地流式分页改动，网络恢复后可继续验证。",
      ],
      [
        "demo-talk-6",
        "已清理旧 cron 入口与两处未引用的聚合查询，构建与类型检查均已通过。",
      ],
    ]);

    const asks: MobileReview[] = [
      {
        id: "demo-ask-1", talk:"demo-talk-1",
        who: "Codex",
        title: demoLang === "en" ? "Install a date library for the seven-day card" : "给七天天气卡片装一个日期库",
        detail: "npm install date-fns --save",
      },
      {
        id: "demo-ask-2", talk:"demo-talk-3",
        who: "Claude",
        title: demoLang === "en" ? "Update the saved forecast samples" : "更新存下来的天气样本",
        detail: "npm run samples -- --update",
      },
    ];

    // ?demo=choice：看选择题的样子。不放进默认的演示，官网的录像按那两条走
    const kind = new URLSearchParams(location.search).get("demo");
    if (kind === "choice" || kind === "multi") asks.unshift(demoQuestion(kind === "multi", demoLang === "en"));
    // 看各种样子用的：&water=ember &state=wait &asks=0|long &talks=0 &screens=3；&state=flow 从头走一遍连接
    const q = new URLSearchParams(location.search), water = q.get("water"), state = q.get("state");
    if (q.get("asks") === "0") asks.length = 0;
    if (q.get("asks") === "long") Object.assign(asks[0]!, {
      why: demoLang === "en" ? "The preview needs a fresh build, and the old files get in the way." : "预览要用新的构建，旧文件会挡着。",
      detail: "rm -rf dist .cache/preview && \\\n  npm run build -- --mode preview --out dist/preview && \\\n  rsync -az --delete --exclude node_modules dist/preview/ weather@staging.example.com:/srv/www/weather/preview/ && \\\n  ssh weather@staging.example.com 'cd /srv/www/weather && ./bin/reload --only preview && tail -n 40 logs/preview.log' && \\\n  curl -fsS https://staging.example.com/preview/health | jq .status",
    });
    if (q.get("talks") === "0") this.talks = [];
    this.flow = state === "flow";

    this.snap = {
      phase: this.flow ? "connecting" : ((state ?? "live") as ClientSnapshot["phase"]),
      usingDevice: !state || state === "flow",
      ...(isWater(water) ? { water } : {}),
      mac: "MacBook Pro",
      lang: demoLang,
      displays: [
        { id: "1", name: "内建视网膜显示器", w: 1440, h: 900 },
        { id: "2", name: "Studio Display", w: 2560, h: 1440 },
        ...(q.get("screens") === "3" ? [{ id: "3", name: "Sidecar", w: 1366, h: 1024 }] : []),
      ],
      display: "1",
      screenW: 1440,
      screenH: 900,
      link: "direct",
      rttMs: 14,
      perms: { screen: true, input: true },
      asks,
      talks: this.cloneTalks(),
      detail: null,
      quality: "sharp",
    };
  }

  start(): void {
    this.emit();
    if (this.flow) {
      this.flow = false;
      window.setTimeout(() => { this.snap = { ...this.snap, phase: "wait" }; this.emit(); }, 1400);
      window.setTimeout(() => { this.snap = { ...this.snap, phase: "live" }; this.emit(); }, 3000);
    }
    if (this.tickTimer !== null) window.clearInterval(this.tickTimer);
    this.tickTimer = window.setInterval(() => this.tick(), 1500);
  }

  snapshot(): ClientSnapshot {
    return this.snap;
  }

  sendInput(_e: InputMsg): void {}

  selectDisplay(displayId: string): void {
    const found = this.snap.displays.find((d) => d.id === displayId);
    if (!found) return;
    this.snap = {
      ...this.snap,
      display: found.id,
      screenW: found.w,
      screenH: found.h,
    };
    this.emit();
  }

  setQuality(quality: "smooth" | "sharp"): void {
    if (this.snap.quality === quality) return;
    this.snap = { ...this.snap, quality };
    this.emit();
  }

  answerAsk(id: string, ok: boolean): void {
    const remaining = this.snap.asks.filter((a) => a.id !== id);
    if (id === "demo-ask-1") {
      const t1 = this.talks.find((t) => t.id === "demo-talk-1");
      const nextState = ok ? "done" : "cut";
      if (t1) {
        t1.jobs = t1.jobs.map((j) => (j.who === "grok" ? { ...j, state: nextState } : j));
      }
      const all1 = this.allJobsMap.get("demo-talk-1");
      if (all1) {
        this.allJobsMap.set(
          "demo-talk-1",
          all1.map((j) =>
            j.who === "grok"
              ? { ...j, state: nextState, ...(ok ? { result: "日期库装好了。" } : {}) }
              : j,
          ),
        );
      }
    } else if (id === "demo-ask-2") {
      const t3 = this.talks.find((t) => t.id === "demo-talk-3");
      if (t3) {
        if (ok) {
          t3.state = "work";
          t3.now = "运行 ./scripts/migrate-snapshots.sh --apply";
          t3.since = Date.now();
        } else {
          t3.state = "cut";
          t3.now = "已手动停止";
          t3.since = Date.now();
        }
      }
      const s3 = this.stepsMap.get("demo-talk-3");
      if (s3 && s3.length > 0 && !ok) {
        s3[s3.length - 1] = { ...s3[s3.length - 1]!, ok: false };
      }
    }

    this.snap = {
      ...this.snap,
      asks: remaining,
      talks: this.cloneTalks(),
      detail: this.watchingId ? this.buildDetail(this.watchingId) : null,
    };
    this.emit();
  }

  watchTalk(talkId: string | null): void {
    const next = talkId && talkId.length > 0 ? talkId : null;
    this.watchingId = next;
    this.snap = {
      ...this.snap,
      detail: next ? this.buildDetail(next) : null,
    };
    this.emit();
  }

  reconnectNow(): void {}

  restart(): void {
    this.snap = { ...this.snap, phase: "live", link: "direct", rttMs: 14 };
    this.start();
  }

  disconnect(): void {
    if (this.tickTimer !== null) {
      window.clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    this.watchingId = null;
    this.snap = {
      ...this.snap,
      phase: "disconnected",
      link: null,
      rttMs: null,
      detail: null,
    };
    this.emit();
  }

  private tick(): void {
    this.tickIndex++;
    this.advanceTalk("demo-talk-1", TALK1_ROTATION);
    this.advanceTalk("demo-talk-2", TALK2_ROTATION);

    this.snap = {
      ...this.snap,
      talks: this.cloneTalks(),
      detail: this.watchingId ? this.buildDetail(this.watchingId) : null,
    };
    this.emit();
  }

  private advanceTalk(
    id: string,
    rotation: readonly { now: string; step: { verb: string; what: string } }[],
  ): void {
    const talk = this.talks.find((t) => t.id === id);
    if (!talk || talk.state !== "work") return;
    const item = rotation[this.tickIndex % rotation.length]!;
    talk.now = item.now;

    const steps = this.stepsMap.get(id) ?? [];
    if (steps.length > 0) {
      const prev = steps[steps.length - 1]!;
      if (prev.ok === undefined) {
        steps[steps.length - 1] = { ...prev, ok: true };
      }
    }
    steps.push({ verb: item.step.verb, what: item.step.what });
    if (steps.length > 6) {
      steps.splice(0, steps.length - 6);
    }
    this.stepsMap.set(id, steps);
  }

  private buildDetail(id: string): PhoneDetail | null {
    const talk = this.talks.find((t) => t.id === id);
    if (!talk) return null;
    return {
      ...talk,
      jobs: talk.jobs.map((j) => ({ ...j })),
      steps: (this.stepsMap.get(id) ?? []).map((s) => ({ ...s })),
      all: (this.allJobsMap.get(id) ?? []).map((j) => ({ ...j })),
      last: this.lastReplyMap.get(id),
    };
  }

  private cloneTalks(): PhoneTalk[] {
    return this.talks.map((t) => ({
      ...t,
      jobs: t.jobs.map((j) => ({ ...j })),
    }));
  }

  private emit(): void {
    this.onState(this.snap);
  }
}

/** 演示页面的静态桌面，真机永远由电脑画面覆盖。 */
export function drawDemoDesktop(surface:HTMLElement) {
  const c = document.createElement("canvas");
  c.width = 1280; c.height = 800; c.setAttribute("aria-hidden","true");
  const g = c.getContext("2d");
  if (!g) return;
  const sea = g.createLinearGradient(0,0,960,800);
  sea.addColorStop(0,"#202b37"); sea.addColorStop(.46,"#0b252a"); sea.addColorStop(1,"#061319");
  g.fillStyle = sea; g.fillRect(0,0,1280,800);
  for (let i=0;i<158;i++) {
    const a=i/157;
    const tone = g.createLinearGradient(0,0,1280,0);
    tone.addColorStop(0,"#b1f4f666");
    tone.addColorStop(.5,"#538a9636");
    tone.addColorStop(.77,"#cfedcdba");
    tone.addColorStop(1,"#5dc2c5a4");
    g.strokeStyle=tone;
    g.lineWidth=1.45;
    g.beginPath();
    g.moveTo(-16,320+235*a);
    g.bezierCurveTo(390,270+790*a,590+210*a,850-760*a,885,360-170*Math.sin(a*Math.PI));
    g.bezierCurveTo(1010,440-460*a,1180,502-215*a,1310,445-390*a);
    g.stroke();
  }
  g.beginPath();g.arc(960,160,48,0,Math.PI*2);g.fillStyle="#efbc8c";g.fill();
  g.fillStyle = "#ecf7f4";g.font="500 70px system-ui";g.fillText("Shoal",72,134);
  g.font="26px ui-monospace, monospace";g.fillStyle="#a1c8c9";
  g.fillText("D E M O    /    0 1",76,184);
  surface.append(c);
}
