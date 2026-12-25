// 没在用的时候那一屏说什么：每种情况一句现在怎么了、一句接下来怎么办、一个按钮。
import type { ClientSnapshot } from "./client";
import type { TextPack } from "./text";

export interface Status {
  title: string;
  desc: string;
  /** 还在连，鲨鱼游着。 */
  busy: boolean;
  /** 走到第几步了：1 正在连，2 等电脑点允许，3 连上了。不在这条路上就没有。 */
  step?: 1 | 2 | 3;
  action?: string;
  /** 这个口令没用了：按钮换成用配对码连。 */
  pair?: boolean;
}

/** 断着也不换页的几种：连上过，或者有存着的内容，就停在原来那一页自己接。 */
const QUIET: ClientSnapshot["phase"][] = ["connecting", "wait", "reconnecting", "away", "busy", "moved"];
export const staying = (snap: ClientSnapshot): boolean => snap.phase === "live" || !!snap.held && QUIET.includes(snap.phase);

/** 返回空就是不用这一屏，画面已经出来了。 */
export function statusOf(snap: ClientSnapshot, picture: boolean, t: TextPack, code: string): Status | null {
  const stop = (title: string, desc: string, action?: string): Status => ({ title, desc, busy: false, ...(action ? { action } : {}) });
  const again = (title: string, desc: string): Status => ({ title, desc, busy: false, action: code, pair: true });
  if (snap.phase !== "live" && staying(snap)) return null;
  switch (snap.phase) {
    case "live":
      if (!snap.perms.screen) return snap.perms.input ? stop(t.permScreenTitle, t.permScreenDesc) : stop(t.permBothTitle, t.permBothDesc);
      return picture ? null : { title: t.stateLoadingVideoTitle, desc: t.stateLoadingVideoDesc, busy: true, step: 3 };
    case "connecting": return { title: t.stateConnectingTitle, desc: t.stateConnectingDesc, busy: true, step: 1 };
    case "wait": return { title: t.stateWaitTitle, desc: t.stateWaitDesc, busy: true, step: 2 };
    case "reconnecting": return { title: t.stateReconnectingTitle, desc: snap.stuck ? t.stateStuckDesc : t.stateReconnectingDesc, busy: true, action: t.reconnectNow };
    case "away": return { title: t.stateAwayTitle, desc: t.stateAwayDesc, busy: true, action: t.reconnectNow };
    // 自己有一页，见 screen.ts
    case "pair": return null;
    case "invalid-qr": return snap.usingDevice ? stop(t.stateInvalidQrTitle, t.stateInvalidQrDesc, t.connectRemembered) : again(t.stateInvalidQrTitle, t.stateInvalidQrDesc);
    case "bad-secret": return again(t.stateBadSecretTitle, t.stateBadSecretDesc);
    case "unsupported": return stop(t.stateUnsupportedTitle, t.stateUnsupportedDesc);
    case "denied": return again(t.stateDeniedTitle, t.stateDeniedDesc);
    case "used": return again(t.stateUsedTitle, t.stateUsedDesc);
    case "expired": return again(t.stateExpiredTitle, t.stateExpiredDesc);
    case "busy": return stop(t.stateBusyTitle, t.stateBusyDesc, t.retry);
    // 记住的手机：只是结束了这一次，随时能再连
    case "moved":
    case "closed": return snap.usingDevice ? stop(t.stateClosedTitle, t.stateDisconnectedDeviceDesc, t.retry) : again(t.stateClosedTitle, t.stateClosedDesc);
    case "disconnected": return snap.usingDevice ? stop(t.stateDisconnectedTitle, t.stateDisconnectedDeviceDesc, t.retry) : again(t.stateDisconnectedTitle, t.stateDisconnectedDesc);
  }
}
