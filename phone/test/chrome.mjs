// 真开一个 Chrome 来试手机页：run.mjs、feel.mjs、memory.mjs 共用。
import { spawn } from "node:child_process";
import { WebSocket } from "ws";

const CHROME_BIN = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function waitFor(label, fn, timeoutMs = 15000, intervalMs = 100) {
  const deadline = Date.now() + timeoutMs;
  let lastErr;
  while (Date.now() < deadline) {
    try {
      const val = await fn();
      if (val) return val;
    } catch (err) {
      lastErr = err;
    }
    await sleep(intervalMs);
  }
  throw new Error(`等待超时: ${label}${lastErr ? ` (${lastErr.message})` : ""}`);
}

/** 极简 CDP 客户端：复用仓库已有的 ws，不引入额外依赖。 */
export class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    this.ws = null;
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.once("open", resolve);
      this.ws.once("error", reject);
    });
    this.ws.on("close", () => {
      for (const request of this.pending.values()) request.reject(new Error("Chrome 调试连接已断开"));
      this.pending.clear();
    });
    this.ws.on("message", (buf) => {
      const msg = JSON.parse(buf.toString());
      if (msg.id) {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(`CDP ${msg.error.message}`));
        else p.resolve(msg.result);
      } else if (msg.method) {
        const key = `${msg.sessionId || ""}:${msg.method}`;
        const list = this.listeners.get(key) || [];
        for (const fn of list) fn(msg.params);
      }
    });
  }

  send(method, params = {}, sessionId) {
    const id = this.nextId++;
    const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
    this.ws.send(JSON.stringify(payload));
    return new Promise((resolve, reject) => {
      // Chrome 偶尔吞掉触摸回执，不能让测试连同随机端口一直挂着。
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("Chrome 未回复 " + method));
      }, 30000);
      this.pending.set(id, {
        resolve(value) { clearTimeout(timeout); resolve(value); },
        reject(error) { clearTimeout(timeout); reject(error); },
      });
    });
  }

  on(sessionId, method, fn) {
    const key = `${sessionId || ""}:${method}`;
    const list = this.listeners.get(key) || [];
    list.push(fn);
    this.listeners.set(key, list);
  }

  close() {
    try {
      this.ws?.close();
    } catch {}
  }
}

export async function launchChrome(userDataDir, flags = []) {
  const proc = spawn(
    CHROME_BIN,
    [
      "--headless=new",
      ...flags,
      // 和 tools/try/shot.mjs 一样：在别的沙箱里跑时 Chrome 自己的沙箱套不上，会一直崩；这里只开本机的页面
      "--no-sandbox",
      // 无人值守时系统钥匙串的弹窗会一直挡住首个本地请求。
      "--use-mock-keychain",
      "--remote-debugging-port=0",
      `--user-data-dir=${userDataDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-features=WebRtcHideLocalIpsWithMdns",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "--autoplay-policy=no-user-gesture-required",
      "--mute-audio",
      "about:blank",
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );

  const wsUrl = await new Promise((resolve, reject) => {
    let buf = "";
    const timer = setTimeout(() => reject(new Error("Chrome 启动超时")), 15000);
    const onData = (chunk) => {
      buf += chunk.toString();
      const m = buf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    };
    proc.stderr.on("data", onData);
    proc.stdout.on("data", onData);
    proc.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome 提前退出 (${code}): ${buf}`));
    });
  });

  return { proc, wsUrl };
}

export async function evalIn(cdp, sid, expression) {
  const res = await cdp.send(
    "Runtime.evaluate",
    { expression, returnByValue: true, awaitPromise: true },
    sid,
  );
  if (res.exceptionDetails) {
    throw new Error(`页面脚本报错: ${res.exceptionDetails.text}`);
  }
  return res.result?.value;
}

export async function dispatchTouch(cdp, sid, type, points) {
  await cdp.send(
    "Input.dispatchTouchEvent",
    {
      type,
      touchPoints: points.map((p) => ({
        id: p.id ?? 1,
        x: Math.round(p.x),
        y: Math.round(p.y),
        radiusX: 12,
        radiusY: 12,
        force: 1,
      })),
    },
    sid,
  );
}
