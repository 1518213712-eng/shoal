/** 外壳退出和重启前的纯判断，单独放出来让断开、超时和进程复用都能测。 */
export type BusyReply = { t?: string; n?: unknown };
export type BusyStatus = { known: boolean; count?: number };

export function busyStatus(reply: BusyReply | undefined): BusyStatus {
  const n = reply?.t === "busy" ? reply.n : undefined;
  return typeof n === "number" && Number.isInteger(n) && n >= 0 ? { known: true, count: n } : { known: false };
}

export function shouldPromptForBusy(status: BusyStatus): boolean {
  return !status.known || (status.count ?? 0) > 0;
}

export function restartAllowed(leaving: boolean): boolean {
  return !leaving;
}

export function forceKillAllowed(alive: boolean, isOurHub: boolean): boolean {
  return alive && isOurHub;
}

export type SendIpc = (message: object, callback: (error?: Error | null) => void) => void;

export function safeSend(send: SendIpc, message: object, onError: (error: Error) => void): boolean {
  try {
    send(message, (error) => { if (error) onError(error); });
    return true;
  } catch (error) {
    onError(error instanceof Error ? error : new Error(String(error)));
    return false;
  }
}
