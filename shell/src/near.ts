import { isIPv4 } from "node:net";
import { hire, plainEnv } from "../../hub/src/own";
import { NEAR } from "../../product/phone";

export function nearId(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{32}$/.test(value);
}
export type Run = (args: string[], line: (s: string) => void, failed: () => void) => () => void;
const dns: Run = (args, line, failed) => {
  const child = hire("/usr/bin/dns-sd", args, { stdio: ["ignore", "pipe", "ignore"], env: { ...plainEnv(), LC_ALL: "C" } });
  let active = true, rest = "";
  const stop = () => {
    active = false;
    if (child.pid && child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  };
  const end = () => { if (active) { stop(); failed(); } };
  child.once("error", end).once("close", end);
  // 丢掉超长行的全部内容，不能把截下来的尾巴当成下一条记录。
  let overflow = false;
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    for (const part of chunk.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
      if (!active) break;
      overflow ||= rest.length + part.length > 1024;
      if (!overflow) rest += part;
      if (!part.endsWith("\n")) continue;
      line(overflow ? "" : rest.trim());
      rest = ""; overflow = false;
    }
  });
  return stop;
};

type Service = { id: string; stop: () => void; address?: () => void; base?: string };
const browse = /^\d{1,2}:\d\d:\d\d\.\d+\s+(Add|Rmv)\s+[\dA-F]+\s+([1-9]\d{0,8})\s+local\.\s+_shoal\._tcp\.?\s+([a-f0-9]{32})$/i;
const resolve = /^\d{1,2}:\d\d:\d\d\.\d+\s+([a-f0-9]{32})\._shoal\._tcp\.local\. can be reached at ([a-z\d][a-z\d-]{0,62}\.local\.):(\d{1,5}) \(interface (\d+)\)(?: Flags: [\da-f]+)?$/i;
const address = /^\d{1,2}:\d\d:\d\d\.\d+\s+(Add|Rmv)\s+[\dA-F]+\s+(\d+)\s+([\w.-]+)\s+([\d.]+)\s+\d+$/i;

export class Nearby {
  private ids = new Set<string>();
  private services = new Map<string, Service>();
  private stop?: () => void;
  private retry?: NodeJS.Timeout;
  constructor(private change: () => void, private run: Run = dns) {}

  watch(ids: string[]) {
    const wanted = new Set(ids.filter(nearId));
    if (wanted.size === this.ids.size && ids.every(id => this.ids.has(id))) return;
    this.close();
    this.ids = wanted;
    if (this.ids.size) this.start();
  }
  get(id?: string) {
    if (id) for (const service of this.services.values()) if (service.id === id && service.base) return service.base;
  }
  private remove(key: string) {
    const service = this.services.get(key);
    this.services.delete(key);
    service?.stop();
    service?.address?.();
  }
  private clear() {
    this.stop?.();
    this.stop = undefined;
    for (const key of this.services.keys()) this.remove(key);
  }
  close() {
    clearTimeout(this.retry);
    this.ids.clear();
    this.clear();
  }
  // 任一订阅意外退出，重扫以免沿用已过时的地址。
  private failed = () => {
    this.clear();
    clearTimeout(this.retry);
    this.retry = setTimeout(() => this.start(), 3000);
    this.change();
  };
  private listen(args: string[], line: (s: string) => void) {
    try { return this.run(args, line, this.failed); }
    catch { this.failed(); return () => {}; }
  }
  private start() {
    this.stop = this.listen(["-B", NEAR.type, "local."], line => {
      const match = browse.exec(line);
      if (!match) return;
      const [, op, nic, id] = match;
      if (!this.ids.has(id)) return;
      const key = nic + "/" + id;
      if (op === "Rmv") { this.remove(key); this.change(); return; }
      if (this.services.has(key) || this.services.size >= 32) return;
      const service: Service = { id, stop: () => {} };
      this.services.set(key, service);
      let pending: RegExpExecArray | null = null;
      service.stop = this.listen(["-i", nic, "-L", id, NEAR.type, "local."], s => {
        const record = pending;
        pending = resolve.exec(s);
        if (pending || s.includes("can be reached at")) {
          service.address?.();
          service.address = undefined;
          delete service.base;
          this.change();
          return;
        }
        if (!record || record[1] !== id || record[4] !== nic || s.length > 256) return;
        const [, , host, port] = record;
        const txt = s.split(/\s+/);
        if (!txt.includes("id=" + id) || new Set(txt).size !== txt.length ||
          !txt.every(x => x === "id=" + id || x === "v=" + NEAR.v)) return;
        if (+port < 1024 || +port > 65535 || [4790, 4791].includes(+port)) return;
        service.address = this.listen(["-i", nic, "-G", "v4", host], row => {
          const a = address.exec(row);
          if (!a || a[2] !== nic || a[3].toLowerCase() !== host.toLowerCase()) return;
          const ip = a[4];
          if (!isIPv4(ip) || !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip)) return;
          const base = "http://" + ip + ":" + Number(port);
          if (a[1] === "Add") service.base = base;
          else if (service.base === base) delete service.base;
          this.change();
        });
      });
    });
  }
}
