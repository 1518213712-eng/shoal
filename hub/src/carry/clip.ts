import { hire, plainEnv } from "../own";
import { Refusal, large } from "./files";
import { t } from "../../../product/i18n";

export type Board = { bin: string; privateName: string } | { bin: string; general: true };
export type Policy = "default" | "ask" | "alwaysAllow" | "alwaysDeny" | "unknown";
export type Request =
  | { op: "status" | "release" }
  | { op: "get"; output: string }
  | { op: "text"; text: string }
  | { op: "image"; path?: string }
  | { op: "files"; files: string[] }
  | { op: "marker"; type: string };
type Reply = { status?: Policy; kind?: "image" | "text"; files?: string[]; error?: string };

export function failure(code?: string) {
  switch (code) {
    case "denied": return new Refusal(t("Mac 已禁止读取剪贴板，请在系统设置里允许后再试"));
    case "protected": return new Refusal(t("这份剪贴板内容标为保密或临时，不能发送"));
    case "changed": return new Refusal(t("剪贴板内容已变化，请重新复制"));
    case "large": return large();
    case "unsupported": return new Refusal(t("没读到可传的内容，请确认 Mac 允许读取并复制文字、图片或文件"));
    default: return new Refusal(t("无法使用电脑剪贴板，请稍后再试"));
  }
}

// stdin/stdout 只走本机管道。不要把正文、文件路径放进进程参数或错误。
export function invoke(board: Board, request: Request, signal?: AbortSignal, fd?: number) {
  return new Promise<Reply>((resolve, reject) => {
    const args = "privateName" in board ? ["--private", board.privateName] :
      board.general === true ? ["--general"] : [];
    const child = hire(board.bin, args, {
      stdio: ["pipe", "pipe", "ignore", fd ?? "ignore"], env: plainEnv(), signal, timeout: 60_000,
    });
    const parts: Buffer[] = [];
    let size = 0, failed = false;
    child.stdout.on("data", (p: Buffer) => {
      if ((size += p.length) <= 1024 * 1024) parts.push(p);
      else { failed = true; child.kill(); }
    });
    child.on("error", () => { failed = true; });
    child.stdout.on("error", () => { failed = true; });
    child.stdin.on("error", () => { failed = true; });
    child.once("close", code => {
      if (code !== 0 || failed) return reject(failure());
      try {
        const data: Reply = JSON.parse(Buffer.concat(parts).toString());
        if (data.error) reject(failure(data.error));
        else resolve(data);
      } catch { reject(failure()); }
    });
    child.stdin.end(JSON.stringify(request));
  });
}
