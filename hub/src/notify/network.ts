import dns from "node:dns/promises";
import https from "node:https";
import { BlockList, isIP } from "node:net";

export class InvalidTarget extends Error {
  constructor() { super("invalid notification target"); }
}

const reserved = new BlockList();
for (const range of [
  "0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16",
  "172.16.0.0/12", "192.0.0.0/24", "192.0.2.0/24", "192.88.99.0/24", "192.168.0.0/16",
  "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24", "224.0.0.0/3",
  "2001::/23", "2001:db8::/32", "2002::/16", "3fff::/20",
]) {
  const [address, bits] = range.split("/");
  reserved.addSubnet(address, Number(bits), isIP(address) === 6 ? "ipv6" : "ipv4");
}

function isPublic(address: string) {
  if (isIP(address) === 4) return !reserved.check(address);
  // 只接受全球单播地址，排除映射 IPv4、链路本地、NAT64 和隧道。
  return isIP(address) === 6 && /^[23][a-f\d]{3}:/i.test(address) &&
    !address.includes("%") && !reserved.check(address, "ipv6");
}

export function target(raw: string, way: "web" | "bark") {
  if (typeof raw !== "string" || raw.length > 4096 || !/^https:\/\/[^/?#]+/i.test(raw) ||
      /[\s\\#\x00-\x1f\x7f]/.test(raw) || /[@%]/.test(raw.split("/")[2].split("?")[0])) throw new InvalidTarget();
  let url: URL;
  try { url = new URL(raw); } catch { throw new InvalidTarget(); }
  const host = url.hostname, ip = host.replace(/^\[|\]$/g, "");
  if (url.username || url.password || !host || (isIP(ip) ? !isPublic(ip) :
    host.length > 253 || !host.includes(".") || /\.(local|localhost|internal|lan)$/.test(host) ||
    host.split(".").some(s => !/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(s)))) throw new InvalidTarget();
  if (way === "web") {
    if (url.port || (url.pathname === "/" && !url.search) ||
      !(host === "fcm.googleapis.com" || host === "updates.push.services.mozilla.com" ||
        host.endsWith(".push.apple.com") || host === "notify.windows.com" || host.endsWith(".notify.windows.com"))) throw new InvalidTarget();
  } else {
    if (raw.includes("?")) throw new InvalidTarget();
    url.pathname = url.pathname.replace(/\/+$/, "") + "/push";
  }
  return url;
}

export async function resolveTarget(url: URL, signal: AbortSignal) {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host)) {
    if (!isPublic(host)) throw new InvalidTarget();
    return { address: host, family: isIP(host) };
  }
  signal.throwIfAborted();
  let abort: () => void;
  const cancelled = new Promise<never>((_, reject) => {
    abort = () => reject(Error("cancelled"));
    signal.addEventListener("abort", abort, { once: true });
  });
  const addresses = await Promise.race([dns.lookup(host, { all: true }), cancelled])
    .finally(() => signal.removeEventListener("abort", abort));
  if (!addresses.length || addresses.some(a => !isPublic(a.address))) throw new InvalidTarget();
  return addresses[0];
}

export interface Packet { headers: Record<string, string>; body: Buffer }
export interface Reply { status: number; after?: string; code?: number }

export async function post(url: URL, way: "web" | "bark", signal: AbortSignal, prepare: () => Packet): Promise<Reply> {
  const { address, family } = await resolveTarget(url, signal);
  signal.throwIfAborted();
  // 固定刚检查过的地址，保留原始 Host 和 TLS 验证。https.request 不追随重定向。
  const { headers, body } = prepare();
  return new Promise((resolve, reject) => {
    const req = https.request(url, {
      method: "POST", agent: false, family, signal,
      lookup: (_, _options, cb) => cb(null, address, family),
      headers: { ...headers, "Content-Length": body.length },
    }, res => {
      const status = res.statusCode ?? 0, after = res.headers["retry-after"];
      res.on("error", reject);
      if (way === "web" || status < 200 || status >= 300) {
        res.destroy();
        resolve({ status, after });
        return;
      }
      let data = "";
      res.setEncoding("utf8");
      res.on("data", chunk => {
        data += chunk;
        if (data.length > 8192) res.destroy(Error("oversize response"));
      });
      res.on("end", () => {
        try { resolve({ status, after, code: JSON.parse(data).code }); }
        catch { resolve({ status: 502 }); }
      });
    });
    req.on("error", reject);
    req.end(body);
  });
}
