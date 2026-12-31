// 本机配对状态由后台推送，外连列表和电源操作见 connect.ts。
import type { Remote } from "../../product/contract";
import { t } from "../../product/i18n";
import { A, call, link } from "./live";
import { hm, moment, say } from "./data";
import { qr } from "./qr";
import { project, S } from "./state";
import { colorOf } from "./water";
import { esc, flip, fold, ic, pageHead, rewrite, seg, toggle } from "./bits";
import type { Opt } from "./pick";
import { confirmDanger } from "./confirm";
import { computers, powerPanel, connectClick, readPower, demoConnect, demoHas } from "./connect";
import "./pair.css";

type Device = Remote["devices"][number] & { kind?: "app" | "mac" };
type RemoteState = Omit<Remote, "devices"> & { devices: Device[]; route?: import("../../product/phone").Route };
// 老后台只在连接时带种类。只沿用这个设备号实报过的值。
const KIND_KEY = "sharkpool.remote.kinds";
function deviceKinds() {
  try {
    const data = JSON.parse(localStorage.getItem(KIND_KEY) ?? "{}");
    return new Map(Object.entries(data).filter(([, kind]) => kind === "app" || kind === "mac"));
  } catch { return new Map<string, unknown>(); }
}
const kinds = deviceKinds();
function rememberKinds(s: RemoteState) {
  if (demoConnect || !link.on) return;
  let changed = false;
  if (s.phone?.device && s.phone.kind && kinds.get(s.phone.device) !== s.phone.kind) {
    kinds.set(s.phone.device, s.phone.kind);
    changed = true;
  }
  for (const id of kinds.keys()) if (!s.devices.some(d => d.id === id)) {
    kinds.delete(id);
    changed = true;
  }
  if (changed) try { localStorage.setItem(KIND_KEY, JSON.stringify(Object.fromEntries(kinds))); } catch { /* 仍保留在内存里 */ }
}
const still = matchMedia("(prefers-reduced-motion: reduce)");
let fixedHost: string | undefined;
const VIA_KEY = "sharkpool.remote.via";
function savedVia(): RemoteState["via"] {
  try { const v = localStorage.getItem(VIA_KEY); if (v === "lan" || v === "tunnel" || v === "fixed") return v; } catch { /* 私密浏览模式可能禁用存储 */ }
  return "lan";
}
let host: HTMLElement | null = null, via: RemoteState["via"] = savedVia(), lastNonFixedVia: "lan" | "tunnel" = via === "tunnel" ? "tunnel" : "lan", joined = false, from = 0, clock = 0, shown = "", drawn = "";
// 像素鲨鱼鳍（5×5 格子画在二维码中央 7×7 静区内，保证留足 1 格白垫且纠错余量充足）
const FIN_BITS = [
  "00110",
  "01110",
  "11110",
  "11111",
  "01111",
];

function isFinder(r: number, c: number, n: number): boolean {
  return (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7);
}

function renderQrSvg(text: string, flipping: boolean): string {
  const mat = qr(text);
  const n = mat.length;
  const quiet = 4;
  const cell = 6;
  const total = (n + quiet * 2) * cell;
  const mid = Math.floor(n / 2); // V3 (29x29) -> mid = 14
  const holeHalf = 3; // 7x7 中央静区 (11..17)

  const parts: string[] = [];
  // 白底，包含 4 格静区
  parts.push(`<rect x="0" y="0" width="${total}" height="${total}" fill="#ffffff"/>`);

  // 三个标准定位角照常（清晰连贯的 7×7 定位环 + 3×3 核心）
  const finderCoords: [number, number][] = [
    [0, 0],
    [0, n - 7],
    [n - 7, 0],
  ];
  for (const [fr, fc] of finderCoords) {
    const x = (fc + quiet) * cell;
    const y = (fr + quiet) * cell;
    parts.push(
      `<path fill="#0d1014" fill-rule="evenodd" d="M${x} ${y}h${7 * cell}v${7 * cell}h-${7 * cell}zM${x + cell} ${y + cell}v${5 * cell}h${5 * cell}v-${5 * cell}z"/>`,
      `<rect x="${x + 2 * cell}" y="${y + 2 * cell}" width="${3 * cell}" height="${3 * cell}" rx="1" fill="#0d1014"/>`,
    );
  }

  // 同一时刻出现的格子共用一条路径，避免给每个像素单独创建动画层。
  const bands = Array.from({ length: flipping ? 16 : 1 }, () => "");
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!mat[r][c]) continue;
      if (isFinder(r, c, n)) continue;
      if (Math.abs(r - mid) <= holeHalf && Math.abs(c - mid) <= holeHalf) continue;
      const x = (c + quiet) * cell;
      const y = (r + quiet) * cell;
      const band = (r + c) % bands.length;
      bands[band] += `M${x + 1.35} ${y + 0.35}h3.3q1 0 1 1v3.3q0 1 -1 1h-3.3q-1 0 -1 -1v-3.3q0 -1 1 -1z`;
    }
  }
  bands.forEach((path, index) => {
    const cls = flipping ? ` class="pair-qr-flip" style="--d:${index * 10}ms"` : "";
    if (path) parts.push(`<path d="${path}" fill="#0d1014"${cls}/>`);
  });

  // 中央 7×7 留白垫底 + 5×5 像素鲨鱼鳍标记
  const padX = (mid - holeHalf + quiet) * cell;
  const padY = (mid - holeHalf + quiet) * cell;
  parts.push(`<rect x="${padX}" y="${padY}" width="${7 * cell}" height="${7 * cell}" rx="2" fill="#ffffff"/>`);

  const finAccent = "#e07a55";
  for (let r = 0; r < 5; r++) {
    for (let c = 0; c < 5; c++) {
      if (FIN_BITS[r][c] !== "1") continue;
      const x = (mid - 2 + c + quiet) * cell;
      const y = (mid - 2 + r + quiet) * cell;
      // 前缘一列用 AI 主题色点缀，主体用深墨色
      const fill = c === 3 && r <= 2 ? finAccent : "#0d1014";
      parts.push(`<rect x="${x + 0.4}" y="${y + 0.4}" width="${cell - 0.8}" height="${cell - 0.8}" rx="1" fill="${fill}"/>`);
    }
  }

  return `<svg class="pair-qr-svg" viewBox="0 0 ${total} ${total}" role="img" aria-label="${t("二维码")}">${parts.join("")}</svg>`;
}

function drawTunnel(now: number) {
  const cv = host?.querySelector<HTMLCanvasElement>(".pair-tunnel-canvas");
  if (!cv) return;
  const rect = cv.getBoundingClientRect();
  const w = Math.max(180, Math.round(rect.width || 320));
  const h = Math.max(44, Math.round(rect.height || 52));
  const dpr = Math.min(2, devicePixelRatio || 1);
  if (cv.width !== w * dpr || cv.height !== h * dpr) {
    cv.width = w * dpr;
    cv.height = h * dpr;
  }
  const g = cv.getContext("2d");
  if (!g) return;
  g.save();
  g.scale(dpr, dpr);
  g.clearRect(0, 0, w, h);

  const step = 7;
  const cell = 4;
  const cols = Math.floor((w - 8) / step);
  const rows = 5;
  const x0 = Math.floor((w - cols * step + (step - cell)) / 2);
  const y0 = Math.floor((h - rows * step + (step - cell)) / 2);
  const ink = S.night ? "#f0f3f6" : "#0d1014";
  const accentA = colorOf(project().boss);
  const accentB = S.night ? "#27b2ff" : "#128fd6";
  const calm = still.matches;

  for (let r = 0; r < rows; r++) {
    const midDist = Math.abs(r - 2); // 中间一行最密
    for (let c = 0; c < cols; c++) {
      const u = cols > 1 ? c / (cols - 1) : 0.5; // 0..1 左到右
      const fromEdge = Math.min(u, 1 - u) * 2; // 0 在两头，1 在正中
      let alpha = midDist === 0 ? 0.14 : midDist === 1 ? 0.08 : 0.035;
      let fill = ink;

      if (!joined) {
        // 光点从两头同时往中间流
        const reach = calm ? 0.65 : Math.min(1, (now - from) / 1.6);
        const leftHead = reach * 0.5;
        const rightHead = 1 - reach * 0.5;
        const inLeft = u <= leftHead;
        const inRight = u >= rightHead;

        if (midDist <= 1 && (inLeft || inRight)) {
          alpha = midDist === 0 ? 0.34 : 0.16;
          if (!calm) {
            const waveL = Math.pow(Math.max(0, Math.sin((u * 10 - now * 6.5) * Math.PI * 0.5)), 6);
            const waveR = Math.pow(Math.max(0, Math.sin(((1 - u) * 10 - now * 6.5) * Math.PI * 0.5)), 6);
            const pulse = inLeft ? waveL : waveR;
            alpha += pulse * (midDist === 0 ? 0.62 : 0.35);
            if (pulse > 0.45) fill = inLeft ? accentA : accentB;
          } else if (midDist === 0) {
            fill = inLeft ? accentA : accentB;
            alpha = 0.72;
          }
        }
        // 汇合点轻微加亮
        if (!calm && Math.abs(u - leftHead) < 0.055 && midDist <= 1) {
          alpha = 0.95;
          fill = accentA;
        }
        if (!calm && Math.abs(u - rightHead) < 0.055 && midDist <= 1) {
          alpha = 0.95;
          fill = accentB;
        }
      } else {
        // 已连上：双向持续流动
        if (midDist === 0) {
          alpha = 0.24;
        } else if (midDist === 1) {
          alpha = 0.12;
        }
        if (!calm) {
          const fwd = Math.pow(Math.max(0, Math.sin(u * 11 - now * 4.4)), 8);
          const bwd = Math.pow(Math.max(0, Math.sin((1 - u) * 11 - now * 3.6 + 1.4)), 8);
          if (r === 1) {
            alpha += fwd * 0.72;
            if (fwd > 0.5) fill = accentA;
          } else if (r === 2) {
            const m = Math.max(fwd, bwd);
            alpha += m * 0.7;
            if (m > 0.6) fill = ink;
          } else if (r === 3) {
            alpha += bwd * 0.72;
            if (bwd > 0.5) fill = accentB;
          } else if ((r === 0 || r === 4) && fromEdge > 0.2) {
            alpha += Math.max(fwd, bwd) * 0.24;
          }
        } else if (midDist === 0) {
          alpha = 0.75;
          fill = c % 2 === 0 ? accentA : accentB;
        }
      }

      g.globalAlpha = Math.min(1, alpha);
      g.fillStyle = fill;
      g.beginPath();
      g.roundRect(x0 + c * step, y0 + r * step, cell, cell, 1);
      g.fill();
    }
  }
  g.restore();
}


const openedPerms = new Set<string>();
const LABEL = (s: RemoteState) => ({ off: t("未连接"), standby: t("等待连接"), starting: t("正在连接"), ready: t("等待配对"), asking: t("等待确认"), live: t("已连接"), error: t("连接失败") })[s.stage];
const WHY = (s: RemoteState) => ({ "no-fixed": t("未设置固定地址，可在下方创建"), "no-tunnel": t("本机未安装 cloudflared，无法从外网访问。可先使用同一 Wi‑Fi，或安装后重试"), "tunnel-failed": t("隧道连接失败，可能是网络受限或 Cloudflare 异常。请稍后重试，或改用同一 Wi‑Fi"), "no-lan": t("本机未连接 Wi‑Fi 或以太网"), port: t("启动失败，请重试"), capture: t("无法采集画面，请检查下方权限") })[s.error ?? "port"];
const left = (s: RemoteState) => { const n = Math.max(0, Math.round(((s.expires ?? 0) - Date.now()) / 1000)); return t("{at} 后失效", { at: `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}` }); };
const ways = (s: RemoteState) => {
  const options: [string, boolean, string][] = [
    [t("同一 Wi‑Fi"), via === "lan", 'data-pair="via" data-id="lan"'],
    [fixedHost !== undefined ? t("临时地址") : t("远程连接"), via === "tunnel", 'data-pair="via" data-id="tunnel"'],
  ];
  if (fixedHost !== undefined) options.push([t("固定地址"), via === "fixed", 'data-pair="via" data-id="fixed"']);
  return seg(options) + (via === "fixed" ? `<small>${esc(t("地址固定为 {host}，记住的设备可直接访问", { host: fixedHost ?? "" }))}</small>` : "");
};
const tunnelBox = (live: boolean, name: string) => `<div class="pair-tunnel-box${live ? " live" : ""}"><div class="pair-endpoint"><i class="pair-ep-px${live ? " live" : ""}"></i><span>${t("本机")}</span></div><canvas class="pair-tunnel-canvas" aria-hidden="true"></canvas><div class="pair-endpoint end"><i class="pair-ep-px${live ? " live" : ""}"></i><span>${esc(name)}</span></div></div>`;
const installBox = (s: RemoteState) => {
  if (s.tunnel) return "";
  const i = A.remoteInstall;
  if (i?.state === "downloading" || i?.state === "verifying") {
    const pct = i.progress === undefined ? "" : ` <span class="pair-install-percent">${Math.round(i.progress * 100)}%</span>`;
    return `<div class="pair-install-progress" role="status"><span>${esc(t(i.text ?? "正在下载 cloudflared"))}${pct}</span><button class="btn" type="button" data-pair="install-cancel">${t("取消下载")}</button></div>`;
  }
  if (i?.state === "error") return `<small class="pair-install-error">${esc(t(i.text ?? "下载失败，请检查网络后重试"))}</small><button class="btn" type="button" data-pair="install">${t("重试下载")}</button>`;
  return `<button class="btn ink" type="button" data-pair="install">${t("下载并启用")}</button>`;
};
const steps = (stage: RemoteState["stage"], items: string[]) => {
  const current = ({ off: 0, starting: 0, ready: 1, asking: 2, live: 3 } as Partial<Record<RemoteState["stage"], number>>)[stage] ?? 0;
  return `<ol class="pair-steps">${items.map((item, i) => `<li class="${i < current ? "pair-step-done" : i === current ? "pair-step-current" : ""}"><span>${i < current ? "✓" : i + 1}</span>${item}</li>`).join("")}</ol>`;
};
const SCAN = () => [t("两台设备连同一个 Wi‑Fi"), t("手机扫码或在 Mac 上粘贴链接"), t("在电脑上点允许")];
const checks = () => fold("pair-check", t("连不上时检查"), `<ul><li>${t("两台设备是否在同一网络")}</li><li>${t("访客网络或公司网络会隔离设备，换成手机热点试试（电脑连手机热点）")}</li><li>${t("关闭 VPN")}</li><li>${t("macOS 弹出「是否接受传入连接」时点允许，已拒绝的话到 系统设置 › 网络 › 防火墙 › 选项 里打开")}</li><li>${t("网络变化后请重新生成二维码")}</li></ul><button class="pair-text-btn" type="button" data-pair="remote">${t("改用远程连接")}</button>`, false, "pair-checks");
const manualUrl = (s: RemoteState) => s.url ? `<div class="pair-manual-url"><input class="pair-url-input pair-mono" type="text" readonly value="${esc(s.url)}" aria-label="${t("完整连接地址")}"><button class="btn" type="button" data-pair="copy-url">${t("复制链接")}</button></div><small class="pair-url-note">${s.expires ? t("只能用一次，{time} 作废。只发给自己。", { time: hm(s.expires) }) : t("完整地址含一次性口令，只发给自己")}</small>` : "";
const lanNow = (s: RemoteState) => (s.url && URL.canParse(s.url) ? new URL(s.url).hostname : s.lan?.[0] ?? "");
const lanChoice = (s: RemoteState) => s.via === "lan" && (s.lan?.length ?? 0) > 1 ? `<div class="pair-lan-choice"><span>${t("局域网地址")}</span><button type="button" class="picklist" id="pair-lan" data-pop="lan" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(`${t("局域网地址")} ${lanNow(s)}`)}"><span>${esc(lanNow(s))}</span>${ic("down")}</button></div>` : "";
/** 这台电脑有几个局域网地址时，二维码用哪一个。 */
export const lanMenu = (): Opt[] => (current().lan ?? []).map((address) => ({
  label: address, on: address === lanNow(current()),
  do: () => {
    via = lastNonFixedVia = "lan";
    if (demoConnect) { sample = { ...current(), url: `http://${address}:51320/#demo-only-000000000000` }; redrawPair(); return; }
    void call("remote.start", { via: "lan", address }).catch(say);
  },
}));
const permissionAction = (s: RemoteState) => !s.perms.screen ? `<button class="btn ink" type="button" data-pair="perm" data-id="screen">${t("开启屏幕录制权限")}</button>` : !s.perms.input ? `<button class="btn ink" type="button" data-pair="perm" data-id="input">${t("开启辅助功能权限")}</button>` : via === "tunnel" && !s.tunnel ? "" : `<button class="btn ink" type="button" data-pair="start">${t("生成二维码")}</button>`;
const permissionGuide = (s: RemoteState) => {
  if (s.perms.screen && s.perms.input) return "";
  const screen = !s.perms.screen;
  return `<div class="pair-permission-guide"><strong>${t(screen ? "先开启屏幕录制权限" : "再开启辅助功能权限")}</strong><ol>${screen
    ? `<li>${t("点击「开启屏幕录制权限」")}</li><li>${t("在系统设置 › 隐私与安全性 › 屏幕录制中打开群游")}</li><li>${t("屏幕录制授权后，通常需要退出并重新打开群游")}</li>`
    : `<li>${t("点击「开启辅助功能权限」")}</li><li>${t("在系统设置 › 隐私与安全性 › 辅助功能中打开群游")}</li><li>${t("回到此窗口，状态会重新检查")}</li>`}</ol>${openedPerms.has(screen ? "screen" : "input") ? `<small role="status">${t("列表里没有群游的话，点列表下面的 +，在「应用程序」里选群游。")}</small>` : ""}</div>`;
};

function routeHint(s: RemoteState) {
  if (s.phone?.idle || !s.phone?.link) return "";
  if (s.phone.link === "direct") return t("画面和操作直接在两台设备之间传送。");
  if (s.route?.link !== "relay") return "";
  if (s.route.same && s.near && !s.near.here && s.phone.kind === "app")
    return t("手机和电脑在同一个网络。在电脑的「连接」页打开「在这个 Wi‑Fi 里随时能连」，下次连接会更快。");
  return s.route.why === "lost" ? t("直连断开了，先走中转，正在自己接回来。")
    : s.route.why === "failed" ? t("两边的网络不让直接连，先走中转，会一直自己再试。") : t("先走中转，正在试着直连。");
}
function action(s: RemoteState): string {
  const hint = routeHint(s);
  const panel = (inner: string) => `<div class="pair-panel${shown === s.stage ? "" : " pair-stage-in"}">${inner}</div>`, title = (q: string, hint: string) => `<h3 class="pair-q">${q}</h3><p class="pair-hint">${hint}</p>`;
  switch (s.stage) {
    case "off": {
      const intro = title(t("手机或另一台 Mac"), t("手机扫码，或在另一台 Mac 的「连接」页粘贴链接"));
      // 权限没开全就只讲权限：这时候出不了二维码，连接方式放到后面再选。
      if (!s.perms.screen || !s.perms.input) return panel(`${intro}${permissionGuide(s)}<div class="pair-actions">${permissionAction(s)}</div>`);
      const note = via === "lan" ? t("网页经局域网明文传送，画面和操作另外加密。请只在信任的 Wi‑Fi 中使用") : !s.tunnel ? t("不在同一网络时使用，不需要域名。需要连接组件 cloudflared，约 20 MB，由 Cloudflare 提供，只安装在群游自己的目录里") : t("不在同一网络时使用，不需要域名。临时网址每次重新生成，断开后立即作废。画面和操作端到端加密");
      return panel(`${intro}<div class="pair-ways">${ways(s)}${via === "fixed" ? "" : `<small>${note}</small>`}${via === "lan" ? steps(s.stage, SCAN()) : ""}</div><div class="pair-actions">${permissionAction(s)}${via === "tunnel" ? installBox(s) : ""}</div>`);
    }
    case "standby": return panel(`${title(t("等待记住的设备连接"), esc(t("在另一台设备打开 {host}，电脑与群游需保持运行", { host: s.fixed?.host ?? "" })))}<div class="pair-actions"><button class="btn ink" type="button" data-pair="more">${t("配对新设备")}</button><button class="btn" type="button" data-pair="pause">${t("停止等待")}</button></div>`);
    case "starting": return panel(`${title(t("正在连接"), s.via !== "lan" ? t("通常需要几秒") : t("即将就绪"))}${tunnelBox(false, t("设备"))}<div class="pair-actions"><button class="btn" type="button" data-pair="stop">${t("取消")}</button></div>`);
    case "ready": return panel(`<div class="pair-scan-grid"><div class="pair-qr-col"><div class="pair-qr-frame">${renderQrSvg(s.url ?? "", drawn !== s.url)}</div>${lanChoice(s)}</div><div class="pair-code-col"><h3 class="pair-q">${t("扫码或复制链接")}</h3>${steps(s.stage, s.via === "lan" ? SCAN() : [t("两台设备能上网即可"), t("手机扫码或在 Mac 上粘贴链接"), t("在电脑上点允许")])}<p class="pair-qr-meta"><span data-countdown>${left(s)}</span><button class="pair-text-btn" type="button" data-pair="start">${t("重新生成")}</button><button class="pair-text-btn" type="button" data-pair="stop">${t("取消")}</button></p>${manualUrl(s)}${s.via === "lan" ? checks() : ""}</div></div>`);
    case "asking": return panel(`${title(esc(t("{name} 请求连接", { name: s.phone?.name ?? t("设备") })), t("允许后，该设备可查看整个屏幕并控制键鼠。非本人设备请拒绝") + (s.phone?.keepable ? `<br>${t("记住后，该设备可随时连接，无需再在电脑上确认")}` : s.via === "lan" && !s.phone?.kind ? `<br>${t("同一网络里的人可能篡改网页，不能在网页里保存长期钥匙。请用 App 或 Mac 连接。")}` : ""))}${tunnelBox(false, s.phone?.name ?? t("设备"))}<div class="pair-actions">${s.phone?.keepable ? `<button class="btn ink" type="button" data-pair="keep">${t("允许并记住")}</button><button class="btn" type="button" data-pair="yes">${t("仅允许此次")}</button>` : `<button class="btn ink" type="button" data-pair="yes">${t("允许")}</button>`}<button class="btn" type="button" data-pair="no">${t("拒绝")}</button></div>`);
    case "live": return panel(`<div class="pair-conn-head">${`<div><h3 class="pair-q">${esc(s.phone?.name ?? t("设备"))}</h3></div>`}<button class="btn" type="button" data-pair="stop">${t("断开")}</button></div>${tunnelBox(true, t("设备"))}<dl class="pair-stats"><div><dt>${t("连接时间")}</dt><dd>${hm(s.phone?.since ?? Date.now())}</dd></div><div><dt>${t("网络")}</dt><dd>${s.via === "fixed" ? t("固定地址") : s.via === "tunnel" ? t("远程连接") : t("同一 Wi‑Fi")}</dd></div><div><dt>${t("传输方式")}</dt><dd>${s.phone?.idle ? t("设备在后台，暂停传画面") : s.phone?.link === "direct" ? t("设备直连") : s.phone?.link === "relay" ? t("加密通道中转") : t("正在连接")}</dd></div></dl>${hint ? `<p class="pair-hint">${hint}</p>` : ""}<p class="pair-hint">${t("有 agent 待确认时，另一台设备同步提示")}</p>`);
    case "error": return panel(`${title(t("连接失败"), WHY(s))}<div class="pair-ways">${ways(s)}</div><div class="pair-actions"><button class="btn ink" type="button" data-pair="start">${t("重试")}</button>${s.error === "no-lan" ? `<button class="btn" type="button" data-pair="remote">${t("改用远程连接")}</button>` : ""}${via === "tunnel" ? installBox(s) : ""}</div>`);
  }
}
const perm = (k: "screen" | "input", on: boolean, name: string, why: string) => `<li class="pair-perm-row"><div class="pair-perm-text"><strong>${name}</strong><span>${why}</span></div>${on ? `<small>${t("已授权")}</small>` : `<button type="button" class="btn" data-pair="perm" data-id="${k}">${t("前往开启")}</button>`}${!on && openedPerms.has(k) ? `<small class="pair-perm-hint" role="status">${t("已打开系统设置。打开「群游」的开关后，回到这里重新检查。")}${t("列表里没有群游的话，点列表下面的 +，在「应用程序」里选群游。")}</small>` : ""}</li>`;
// 上面正讲着怎么开的时候，这里只报状态，不再放第二套按钮。
const permissionRows = (s: RemoteState) => s.stage === "off" && !(s.perms.screen && s.perms.input)
  ? [[t("屏幕录制"), t("用于远程查看屏幕"), s.perms.screen] as const, [t("辅助功能"), t("用于远程控制指针和输入"), s.perms.input] as const].map(([name, why, on]) => `<li class="pair-perm-row"><div class="pair-perm-text"><strong>${name}</strong><span>${why}</span></div><small>${on ? t("已授权") : t("未授权")}</small></li>`).join("")
  : s.perms.screen && s.perms.input
  ? `<li class="pair-perm-row pair-perm-all"><div class="pair-perm-text"><strong>${t("屏幕录制")} / ${t("辅助功能")}</strong><span>${t("已授权")}</span></div></li>`
  : `${perm("screen", s.perms.screen, t("屏幕录制"), t("用于远程查看屏幕"))}${perm("input", s.perms.input, t("辅助功能"), t("用于远程控制指针和输入"))}`;
function address(s: RemoteState): string {
  const f = s.fixed;
  if (f?.state === "making") return `<p class="pair-hint">${esc(t("正在创建 {host}，约需十几秒", { host: f.host }))}</p>`;
  if (f?.state === "ok") return `<div class="pair-address"><span class="pair-mono">https://${esc(f.host)}</span><button class="btn" type="button" data-pair="unfix">${t("删除固定地址")}</button></div>
    <small>${t("删除后，通过固定地址记住的设备会被移除。域名解析记录需在 Cloudflare 中自行删除")}</small>`;
  const hint = `<p class="pair-hint">${f ? esc(f.why ?? "") : t("用自有域名创建固定地址，记住的设备可随时连接。域名需托管在 Cloudflare")}</p>`;
  if (!f && !s.tunnel) return hint + `<small>${t("本机未安装 cloudflared")}</small>`;
  if (!f && !s.login) return hint + `<div class="pair-address"><button class="btn" type="button" data-pair="cf">${t("登录 Cloudflare")}</button><small>${t("将打开浏览器以选择域名")}</small></div>`;
  return hint + `<div class="pair-address"><input id="pair-host" type="text" autocomplete="off" spellcheck="false" aria-label="${t("固定地址")}" placeholder="${t("shark.你的域名.com")}" value="${esc(f?.host ?? "")}"><button class="btn ink" type="button" data-pair="fixed">${t("创建固定地址")}</button></div>`;
}

// ---------- 配对码 ----------
let codeBusy = false, codeNote: { text: string; bad: boolean } | undefined, waitingCodes = 0;
function codeBox(s: RemoteState) {
  const n = s.codes ?? 0;
  if (s.stage === "live" && !n && !codeNote) return "";
  const say = codeBusy ? { text: t("正在连接"), bad: false } : codeNote ?? { text: n ? t("有 {n} 台设备在等配对码", { n }) : t("另一台设备上显示的 6 位数字，输满就连"), bad: false };
  return `<div class="pair-code"><label for="pair-pin">${t("输入配对码")}</label>
    <div class="pin${codeBusy ? " busy" : ""}">${"<i></i>".repeat(6)}<input id="pair-pin" type="text" inputmode="numeric" autocomplete="one-time-code" spellcheck="false" aria-describedby="pair-pin-say"${codeBusy ? " readonly" : ""}></div>
    <small id="pair-pin-say" role="status" class="${say.bad ? "bad" : codeNote ? "done" : n ? "wait" : ""}">${esc(say.text)}</small></div>`;
}
const pin = () => host?.querySelector<HTMLInputElement>("#pair-pin") ?? null;
/** 真正收字的是盖在上面的一个输入框，格子只是把它画出来：粘贴、退格、读屏都照平常的来。 */
function paintPin() {
  const input = pin();
  if (!input) return;
  const at = document.activeElement === input ? Math.min(input.selectionStart ?? input.value.length, 5) : -1;
  input.parentElement!.querySelectorAll("i").forEach((cell, i) => {
    cell.textContent = input.value[i] ?? "";
    cell.classList.toggle("at", i === at);
  });
}
async function submitCode(code: string) {
  if (codeBusy) return;
  codeBusy = true; codeNote = undefined; redrawPair();
  try {
    const r = demoConnect ? await demoPair(code) : await call("remote.pair", { code });
    codeNote = "name" in r ? { text: t("已连上 {name}", { name: r.name }), bad: false }
      : { text: r.no === "none" ? t("没有设备在等这个码。看看那边是不是已经换了一个") : t("这台电脑还没开着门。先生成二维码，再输一次"), bad: true };
  } catch (e) { say(e); }
  codeBusy = false;
  const input = pin();
  if (input) input.value = "";
  redrawPair();
  if (codeNote?.bad) pin()?.focus({ preventScroll: true });
}
const demoPair = async (code: string): Promise<{ name: string } | { no: "none" | "off" }> => {
  await new Promise((r) => setTimeout(r, 300));
  if (code === "000000") return { no: "none" };
  if (code === "111111") return { no: "off" };
  sample = { ...current(), codes: 0 };
  return { name: "iPhone" };
};
const typed = (e: Event) => {
  const input = e.target as HTMLInputElement;
  if (input.id !== "pair-pin" || (e as InputEvent).isComposing) return;
  const code = input.value.normalize("NFKC").replace(/\D/g, "").slice(0, 6);
  if (input.value !== code) input.value = code;
  if (code && codeNote) { codeNote = undefined; redrawPair(); }
  paintPin();
  if (code.length === 6) void submitCode(code);
};
/** 有设备刚开始等码，就把键盘放到格子里。正在别处打字时不抢。 */
function offerPin(n: number) {
  if (n > waitingCodes && !codeBusy) requestAnimationFrame(() => {
    if (!document.activeElement?.matches("input, textarea") && !document.querySelector("dialog[open]")) pin()?.focus({ preventScroll: true });
  });
  waitingCodes = n;
}

function nearby(s: RemoteState) {
  if (!s.near) return "";
  const name = t("在这个 Wi‑Fi 里随时能连");
  return `<div class="pair-perm-row pair-near"><div class="pair-perm-text"><strong>${name}</strong>
    <span>${t("只允许记住的 App 和 Mac 连接，换到未允许的网络会自动关闭。")}</span>
    ${s.near.here && !s.near.open ? `<span>${t("目前还不能连接")}</span>` : ""}
    ${!s.near.here && s.stage === "live" && s.phone?.kind === "app" && s.phone.link === "relay" ? `<span>${t("手机现在走中转。如果它和这台电脑在同一个 Wi‑Fi，打开以后再连会更快。")}</span>` : ""}</div>
    ${toggle(s.near.here, "", 'data-pair="near"', name)}</div>`;
}

function devices(s: RemoteState): string {
  if (!s.devices.length && s.fixed?.state !== "ok") return "";
  return `<div class="pair-perms"><div class="pair-subhead">${t("记住的设备")}</div>
    ${s.devices.length ? `<ul class="pair-perm-list">${s.devices.map((d) => {
      const live = s.stage === "live" && s.phone?.device === d.id;
      const kind = d.kind ?? kinds.get(d.id);
      const type = kind === "mac" ? t("Mac") : kind === "app" || d.home ? t("手机") : "";
      const seen = d.seen === undefined ? t("从未连接") : t("上次连接：{when}", { when: moment(d.seen) });
      return `<li class="pair-perm-row"><div class="pair-perm-text"><strong>${esc(d.name)}${d.home ? ` <span>${t("主屏幕")}</span>` : ""}</strong><span>${type ? type + " · " : ""}${live ? (s.phone?.idle ? t("已连接，在后台") : t("已连接")) : seen}</span></div><button class="btn" type="button" data-pair="forget" data-id="${esc(d.id)}">${t("移除")}</button></li>`;
    }).join("")}</ul>` : `<p class="pair-hint">${t("暂无设备。配对时点「允许并记住」")}</p>`}
    ${s.fixed?.state === "ok" ? `<div class="pair-perm-row"><div class="pair-perm-text"><strong>${t("允许记住的设备随时连接")}</strong><span>${t("开启后电脑不自动睡眠，屏幕照常熄灭")}</span></div>${toggle(s.always, "", 'data-pair="always"', t("允许记住的设备随时连接"))}</div>` : ""}</div>`;
}

let lastRemote: RemoteState | undefined, lastInstall: typeof A.remoteInstall, online = false;
let sample: RemoteState | undefined;
function current() {
  if (!demoConnect) return A.remote;
  const as = (["off", "standby", "starting", "ready", "asking", "live", "error"] as const).find(demoHas) ?? "ready", bare = demoHas("bare");
  return sample ??= { ...A.remote, stage: as, via: "lan", tunnel: true, perms: { screen: !bare, input: !bare }, codes: demoHas("codes") ? 1 : 0,
    lan: ["192.0.2.1", "198.51.100.7"], ...(as === "error" ? { error: "no-lan" as const } : {}),
    ...(as === "asking" || as === "live" ? { phone: { name: "iPhone", kind: "app" as const, since: Date.now() - 600000, link: demoHas("relay") ? "relay" as const : "direct" as const, keepable: true } } : {}),
    ...(demoHas("fixed") ? { fixed: { host: "shoal.example.com", state: "ok" as const } } : {}),
    ...(demoHas("relay") && { route: { link: "relay" as const, why: "lost" as const, same: true as const } }),
    near: { here: !demoHas("relay"), open: !demoHas("relay") },
    devices: ([
      { id: "1", kind: "app", name: "iPhone", added: Date.now(), seen: Date.now() - 900000 },
      { id: "2", kind: "mac", name: "MacBook Air", added: Date.now(), seen: Date.now() - 7200000 },
    ] as Device[]),
    url: "http://192.0.2.1:51320/#demo-only-000000000000", expires: Date.now() + 300000 };
}

export function redrawPair() {
  if (!host) return;
  const s = current();
  rememberKinds(s);
  lastRemote = A.remote; lastInstall = A.remoteInstall; online = link.on;
  if (s.perms.screen) openedPerms.delete("screen");
  if (s.perms.input) openedPerms.delete("input");
  const fixed = s.fixed?.state === "ok" ? s.fixed.host : undefined;
  if (fixed !== fixedHost) {
    if (fixed !== undefined && via !== "fixed") lastNonFixedVia = via;
    fixedHost = fixed;
    via = fixed !== undefined ? "fixed" : lastNonFixedVia;
  }
  if (via === "fixed" && fixed === undefined) via = lastNonFixedVia;
  if (shown !== s.stage) { from = clock; joined = s.stage === "live"; }
  const editing = [...host.querySelectorAll<HTMLElement>("[data-mac]")].flatMap(box => {
    const input = box.querySelector("input");
    return input && !input.parentElement!.hidden ? [{ id: box.dataset.mac, value: input.value, focus: input === document.activeElement }] : [];
  });
  const connected = demoConnect || online;
  const badge = connected ? `<span class="pair-badge" data-stage="${s.stage === "live" ? "connected" : s.stage}" aria-live="polite">${LABEL(s)}</span>` : "";
  if (rewrite(host, `<div class="pair-shell">${pageHead(S.side, t("连接"), t("手机或另一台 Mac"), "")}
    <div class="pair-stage"><div class="pair-left"><h2>${t("谁能连进来")}${badge}</h2>
    ${connected ? `${codeBox(s)}${action(s)}${nearby(s)}<div class="pair-perms pair-local"><div class="pair-subhead">${t("本机所需权限")}</div><ul class="pair-perm-list">${permissionRows(s)}</ul></div>
    ${fold("pair-fixed", t("固定地址和记住的设备"), `${devices(s)}<div class="pair-perms"><div class="pair-subhead">${t("固定地址")}</div>${address(s)}</div>`, s.fixed?.state === "ok" || !!s.devices.length, "pair-advanced")}` : t("未连接后台服务，请稍后重试")}</div>
    <div class="cx-stack">${computers()}${powerPanel()}</div></div></div>`)) {
    for (const edit of editing) {
      const box = [...host.querySelectorAll<HTMLElement>("[data-mac]")].find(el => el.dataset.mac === edit.id);
      if (!box) continue;
      const input = box.querySelector("input")!;
      input.parentElement!.hidden = false;
      input.value = edit.value;
      box.querySelector(".cx-more")!.setAttribute("aria-expanded", "true");
      if (edit.focus) input.focus({ preventScroll: true });
    }
  }
  paintPin();
  offerPin(s.codes ?? 0);
  shown = s.stage; drawn = s.url ?? "";
}
function copyUrl(button: HTMLElement) {
  if (button.dataset.copying) return;
  const value = current().url;
  if (!value) return;
  button.dataset.copying = "true";
  const done = (text: string) => {
    const before = button.textContent;
    button.textContent = text;
    setTimeout(() => { delete button.dataset.copying; if (button.isConnected) button.textContent = before; }, 1400);
  };
  const write = navigator.clipboard?.writeText(value);
  if (!write) return done(t("无法复制"));
  void write.then(() => done("✓ " + t("已复制")), () => done(t("无法复制")));
}
const ACT: Record<string, (id: string, trigger?: HTMLElement) => void> = {
  via: (id) => { if (id === "fixed") { if (via !== "fixed") lastNonFixedVia = via; via = "fixed"; } else { via = id === "lan" ? "lan" : "tunnel"; lastNonFixedVia = via; } try { localStorage.setItem(VIA_KEY, via); } catch { /* ignore */ } redrawPair(); },
  start: () => { if (!A.remote.perms.screen || !A.remote.perms.input) { const what = !A.remote.perms.screen ? "screen" : "input"; void call("remote.perm", { what }).then(() => { openedPerms.add(what); redrawPair(); }, say); return; } void call("remote.start", { via: A.remote.stage === "ready" ? A.remote.via : via }).catch(say); }, install: () => { void call("remote.install", {}).catch(say); }, "install-cancel": () => { void call("remote.install.cancel", {}).catch(say); }, stop: () => { void call("remote.stop", {}).catch(say); },
  more: () => { void call("remote.start", { via: "fixed" }).catch(say); },
  pause: () => { void call("remote.always", { on: false }).catch(say); },
  keep: () => { void call("remote.decide", { ok: true, keep: true }).catch(say); },
  cf: () => { void call("remote.cf", {}).catch(say); },
  fixed: () => {
    const value = host?.querySelector<HTMLInputElement>("#pair-host")?.value.trim().toLowerCase();
    if (value) void call("remote.fixed", { host: value }).catch(say);
  },
  unfix: (_id, trigger) => {
    const address = current().fixed?.host;
    if (!address) return;
    void confirmDanger({
      title: t("删除固定地址「{host}」？", { host: address }),
      body: t("这会删除 Cloudflare 隧道和本机凭据，并移除通过固定地址记住的设备。域名解析记录需在 Cloudflare 中自行删除。"),
      action: t("删除固定地址"), trigger,
    }).then((ok) => { if (!ok || current().fixed?.host !== address) return;
      if (demoConnect) { sample = { ...current(), fixed: undefined }; redrawPair(); return; }
      void call("remote.unfix", {}).catch(say); });
  },
  forget: (id, trigger) => {
    const device = current().devices.find((d) => d.id === id);
    void confirmDanger({
      title: t("移除「{name}」？", { name: device?.name ?? t("这台设备") }),
      body: t("将移除「{name}」的记住状态。它保存的配对密钥将不能再连接，需要重新配对并在电脑上允许。", { name: device?.name ?? t("这台设备") }),
      action: t("移除这台设备"), trigger,
    }).then((ok) => {
      if (!ok) return;
      if (demoConnect) { sample = { ...current(), devices: current().devices.filter((d) => d.id !== id) }; redrawPair(); return; }
      void call("remote.forget", { id }).catch(say);
    });
  },
  near: () => { if (A.remote.near) void call("remote.near", { on: !A.remote.near.here }).catch(say); },
  always: () => { void call("remote.always", { on: !A.remote.always }).catch(say); },
  yes: () => { void call("remote.decide", { ok: true }).catch(say); }, no: () => { void call("remote.decide", { ok: false }).catch(say); },
  perm: (id) => { void call("remote.perm", { what: id === "screen" ? "screen" : "input" }).then(() => { openedPerms.add(id); redrawPair(); }, say); },
  "copy-url": (_id, trigger) => { if (trigger) copyUrl(trigger); },
  remote: () => { via = "tunnel"; lastNonFixedVia = "tunnel"; try { localStorage.setItem(VIA_KEY, via); } catch { /* ignore */ } void call("remote.start", { via: "tunnel" }).catch(say); },
};
const click = (e: Event) => {
  if (demoConnect) {
    const key = (e.target as HTMLElement).closest<HTMLElement>("[data-pair]")?.dataset.pair;
    if (key === "near") {
      const on = !current().near?.here;
      current().near = { here: on, open: on };
    }
    if (key === "stop") sample = { ...current(), stage: "off", url: undefined, expires: undefined };
    if (key === "start") { sample = undefined; current().via = via; }
    if (key && !/^(via|copy-url|forget|unfix)$/.test(key)) { redrawPair(); return; }
  }
  const b = (e.target as HTMLElement).closest<HTMLElement>("[data-pair]");
  if (b) ACT[b.dataset.pair!]?.(b.dataset.id ?? "", b);
};
function pasteCode(e: Event) {
  const input = e.target as HTMLInputElement;
  if (input.id !== "pair-pin" || codeBusy) return;
  const code = (e as ClipboardEvent).clipboardData?.getData("text/plain").normalize("NFKC").replace(/\D/g,"");
  if (code?.length !== 6) return;
  e.preventDefault();
  input.value = code;
  typed(e);
}
const WIRES: [string, (e: Event) => void][] = [["paste",pasteCode],["click", click], ["click", connectClick], ["input", typed], ["focusin", paintPin], ["focusout", () => requestAnimationFrame(paintPin)], ["keyup", paintPin]];
export function openPair(h: HTMLElement) {
  host = h; shown = drawn = ""; fixedHost = undefined; codeNote = undefined; waitingCodes = 0;
  delete h.dataset.h;
  if (A.remote.stage !== "off") via = A.remote.via;
  redrawPair();
  for (const [name, fn] of WIRES) h.addEventListener(name, fn);
  void readPower();
}
export function closePair() {
  if (!host) return;
  for (const [name, fn] of WIRES) host.removeEventListener(name, fn);
  delete host.dataset.h; host.innerHTML = ""; host = null; drawn = "";
}
let renewed = 0;
let second = 0, waiting = "", since = 0, nudged = false;
export function stepPair(dt: number) {
  if (host && (lastRemote !== A.remote || lastInstall !== A.remoteInstall || online !== link.on)) {
    if (!online && link.on) void readPower();
    redrawPair();
  }
  clock += dt; drawTunnel(clock);
  const s = Math.floor(Date.now() / 1000); if (s === second || !host) return;
  second = s; const e = host.querySelector("[data-countdown]"); if (e) {
    const r = current(), deadline = r.expires ?? 0, remaining = deadline - Date.now();
    e.textContent = left(r);
    e.classList.toggle("soon", remaining <= 30000);
    // 后台到点即关门。只在扫码页仍可见、尚无人接入时，在最后一个时钟格续码。
    if (deadline && renewed !== deadline && remaining <= 1000 && r.stage === "ready" && !document.hidden && S.page === "pair") {
      renewed = deadline;
      if (demoConnect) {
        sample = { ...r, expires: Date.now() + 300000, url: r.url?.split("#")[0] + "#demo-only-" + Date.now() };
        redrawPair();
      } else if (r.perms.screen && r.perms.input && r.url && remaining > 0) {
        const address = r.via === "lan" ? r.lan?.find(ip => new URL(r.url!).hostname === ip) : undefined;
        void call("remote.start", { via: r.via, address }).catch(say);
      }
    }
  }
  // 二维码挂了 20 秒还没人连，把排查那几条摊开，每张码只摊一次。
  const remote = current();
  if (remote.stage !== "ready" || !remote.url) { waiting = ""; return; }
  if (waiting !== remote.url) { waiting = remote.url; since = Date.now(); nudged = false; }
  else if (!nudged && Date.now() - since > 20000) { nudged = true; flip("pair-check", true); }
}
