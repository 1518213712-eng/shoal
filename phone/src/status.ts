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
  /** 这个口令没用了，只能重新扫：按钮展开怎么扫的三步。 */
  rescan?: boolean;
  /** 主屏幕版还没配对：要填配对码。 */
  pairing?: boolean;
}

/** 返回空就是不用这一屏，画面已经出来了。 */
export function statusOf(snap: ClientSnapshot, picture: boolean, standalone: boolean, t: TextPack): Status | null {
  const stop = (title: string, desc: string, action?: string): Status => ({ title, desc, busy: false, ...(action ? { action } : {}) });
  const again = (title: string, desc: string): Status => ({ title, desc, busy: false, action: t.rescanHow, rescan: true });
  if (standalone && (snap.phase === "no-secret" || snap.phase === "forgotten")) return { title: t.homeTitle, desc: t.homeHint, busy: false, pairing: true };
  switch (snap.phase) {
    case "live":
      if (!snap.perms.screen) return snap.perms.input ? stop(t.permScreenTitle, t.permScreenDesc) : stop(t.permBothTitle, t.permBothDesc);
      return picture ? null : { title: t.stateLoadingVideoTitle, desc: t.stateLoadingVideoDesc, busy: true, step: 3 };
    case "connecting": return { title: t.stateConnectingTitle, desc: t.stateConnectingDesc, busy: true, step: 1 };
    case "wait": return { title: t.stateWaitTitle, desc: t.stateWaitDesc, busy: true, step: 2 };
    case "reconnecting": return { title: t.stateReconnectingTitle, desc: snap.stuck ? t.stateStuckDesc : t.stateReconnectingDesc, busy: true, action: t.reconnectNow };
    case "away": return { title: t.stateAwayTitle, desc: t.stateAwayDesc, busy: true, action: t.reconnectNow };
    case "no-secret": return again(t.stateNoSecretTitle, t.stateNoSecretDesc);
    case "invalid-qr": return snap.usingDevice ? stop(t.stateInvalidQrTitle, t.stateInvalidQrDesc, t.connectRemembered) : again(t.stateInvalidQrTitle, t.stateInvalidQrDesc);
    case "bad-secret": return again(t.stateBadSecretTitle, t.stateBadSecretDesc);
    case "unsupported": return stop(t.stateUnsupportedTitle, t.stateUnsupportedDesc);
    case "forgotten": return again(t.stateForgottenTitle, t.stateForgottenDesc);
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
