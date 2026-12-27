import { hire, plainEnv } from "../own";
import type { ClipState } from "../../../product/tray";

/** general 是人真的在用的那一块，只有装好的应用才许碰；测试、演示一律用随机编号的私有剪贴板。 */
export type Board = { bin: string } & ({ general: true } | { privateName: string; /** 测试用：多少毫秒看一次。 */ every?: number });
export type Policy = "default" | "ask" | "alwaysAllow" | "alwaysDeny" | "unknown";
export type Request =
  | { op: "status" | "release" }
  /** 0 系统会弹窗就不读，回 ask 或 unasked；1 从没问过的可以让它问这一次；2 每次都问也读。 */
  | { op: "get"; output: string; prompt: 0 | 1 | 2; text: number; image: number; /** 手里那份的编号，没变就回 same。 */ known?: number }
  | { op: "text"; text: string }
  | { op: "image"; path?: string }
  | { op: "files"; files: string[] }
  | { op: "marker"; type: string };
export type Fault = "denied" | "protected" | "changed" | "large" | "unsupported" | "invalid" | "failed" | "ask" | "unasked" | "empty" | "same";
export interface Reply { status?: Policy; kind?: "image" | "text"; /** 剪贴板的编号。写入时是写完的那个编号。 */ count?: number; /** 内容的 SHA-256。 */ sum?: string; image?: string; error?: Fault }

const where = (board: Board) => "privateName" in board ? ["--private", board.privateName] : board.general === true ? ["--general"] : [];

function run(bin: string, args: string[], input: string, options: { signal?: AbortSignal; fd?: number; timeout: number }) {
  return new Promise<Reply>((resolve, reject) => {
    const child = hire(bin, args, {
      stdio: ["pipe", "pipe", "ignore", options.fd ?? "ignore"], env: plainEnv(), signal: options.signal, timeout: options.timeout,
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
      if (code !== 0 || failed) return reject(new Error("clip"));
      try { resolve(JSON.parse(Buffer.concat(parts).toString())); }
      catch { reject(new Error("clip")); }
    });
    child.stdin.end(input);
  });
}

// stdin/stdout 只走本机管道。不要把正文、文件路径放进进程参数或错误。
export const invoke = (board: Board, request: Request, signal?: AbortSignal, fd?: number) =>
  run(board.bin, where(board), JSON.stringify(request), { signal, fd, timeout: request.op === "get" || request.op === "status" ? 3800 : 60_000 });

/** 图片的小图，JPEG 的 base64。坏图、解不开的都没有。 */
export const thumbnail = async (bin: string, fd: number) => {
  const reply = await run(bin, ["--thumb"], "", { fd, timeout: 10_000 }).catch(() => undefined);
  return typeof reply?.image === "string" && reply.image ? reply.image : undefined;
};

/** 把打开的文件克隆到 dest，不真的抄内容。Node 自己的 COPYFILE_FICLONE 在 macOS 上是真抄。克隆不了就回 false。 */
export const cloned = async (bin: string, fd: number, dest: string) => {
  const reply = await run(bin, ["--clone"], dest, { fd, timeout: 30_000 }).catch(() => undefined);
  return !!reply && !reply.error;
};

/** 一直盯着剪贴板的编号。助手自己退了就隔一会儿再起。 */
export type Watcher = (() => void) & { ask?: (request: Request) => Promise<Reply> };
export function watch(board: Board, told: (count: number, boot?: string) => void): Watcher {
  const stop: Watcher = () => {
    over = true;
    clearTimeout(timer);
    finish?.();
    child?.stdin.end();
    child?.kill();
  };
  // Link 已串行化请求。旧版助手没有 queries，照旧起一次性进程。
  let finish: ((answer?: Reply) => void) | undefined;
  let child: ReturnType<typeof hire> | undefined, timer: NodeJS.Timeout | undefined, over = false, falls = 0;
  const start = () => {
    const c = child = hire(board.bin, [...where(board), "--watch", ..."privateName" in board && board.every ? [String(board.every)] : []],
      { stdio: ["pipe", "pipe", "ignore"], env: plainEnv() });
    let rest = "";
    c.stdin.on("error", () => {});
    c.stdout.on("error", () => {});
    c.stdout.setEncoding("utf8").on("data", (text: string) => {
      const lines = (rest + text).split("\n");
      rest = lines.pop()!.slice(-1024);
      for (const line of lines) {
        try {
          if (over || c !== child) return;
          const { count, boot, reply, queries } = JSON.parse(line) as { count?: unknown; boot?: unknown; reply?: Reply; queries?: boolean };
          if (reply) { finish?.(reply); continue; }
          if (queries) stop.ask = request => new Promise<Reply>((resolve, reject) => {
            const deadline = setTimeout(() => { finish?.(); c.kill("SIGKILL"); delete stop.ask; }, 3800);
            finish = answer => {
              clearTimeout(deadline);
              finish = undefined;
              if (answer) resolve(answer); else reject(new Error("clip"));
            };
            c.stdin.write(JSON.stringify(request) + "\n");
          });
          if (!Number.isSafeInteger(count) || over) continue;
          falls = 0;
          told(count as number, typeof boot === "string" ? boot : undefined);
        } catch { /* 半行，不认 */ }
      }
    });
    let done = false;
    const gone = () => {
      if (done) return;
      done = true;
      delete stop.ask;
      finish?.();
      if (!over) timer = setTimeout(start, Math.min(60_000, 1000 * 2 ** falls++)).unref();
    };
    c.once("error", gone).once("close", gone);
  };
  start();
  return stop;
}

/** probe 是替用户读过一次以后知道的：系统没拦是 ok，拦了是 no。 */
export function access(policy: Policy, probe?: "ok" | "no"): ClipState["access"] {
  switch (policy) {
    case "alwaysAllow": return "ok";
    case "alwaysDeny": return "denied";
    case "ask": return "ask";
    // 还没问过。读过一次仍是这个状态，说明这一版系统不管这件事。
    case "default": return probe === "ok" ? "ok" : probe === "no" ? "ask" : "unknown";
    // 15.4 以前的系统不管应用读剪贴板。
    default: return "ok";
  }
}
