import type { PowerState } from "../../../product/desk";
import { execute, type Run } from "./actions";
import { macAddress, broadcast, type Network } from "./wake";

type Snapshot = Partial<PowerState> & Pick<PowerState, "awake" | "timer" | "nets">;
type Probe = Pick<PowerState, "locked" | "dark" | "plan"> & { ports?: Record<string, boolean> };

export function battery(text: string): Partial<PowerState> {
  const source = text.match(/Now drawing from '(AC|Battery) Power'/)?.[1];
  const result: Partial<PowerState> = {};
  if (source) result.ac = source === "AC";
  const line = text.split("\n").find(row => /-InternalBattery-\d+/.test(row));
  if (!line) return result;
  result.laptop = true;
  const match = line.match(/(\d+)%;\s*(?:AC attached;\s*)?(charging|charged|discharging|not charging|finishing charge|fully charged)\b/);
  if (match && +match[1] <= 100) result.battery = { left: +match[1], charging: ["charging", "finishing charge"].includes(match[2]) };
  return result;
}

export function interfaces(text: string, ports: Probe["ports"] = {}) {
  const nets: PowerState["nets"] = [], routes: Network[] = [];
  for (const block of text.split(/\n(?=\S)/)) {
    const name = /^(en\d+): flags=\d+<[^>]*\bUP\b[^>]*>/.exec(block)?.[1];
    if (!name || typeof ports[name] !== "boolean" || !/\bstatus: active\b/.test(block)) continue;
    const raw = block.match(/\bether\s+(\S+)/)?.[1];
    // 系统可能隐藏链路地址，不能拿占位符或出厂地址代替当前地址。
    if (raw) {
      try { nets.push({ name, mac: macAddress(raw), wired: ports[name] }); } catch { /* 仍可代发广播 */ }
    }
    const ipv4 = block.match(/\binet (\S+) netmask 0x([\da-f]{8})\b/i);
    if (!ipv4) continue;
    const route = { address: ipv4[1], mask: [...Buffer.from(ipv4[2], "hex")].join(".") };
    try { broadcast(route); routes.push(route); } catch { /* 点对点网络不发广播 */ }
  }
  return { nets, routes };
}

export function powerState(options: {
  helper: string; awake: () => boolean; timer: () => boolean;
  run?: Run; now?: () => number;
}) {
  const run = options.run ?? execute, now = options.now ?? Date.now;
  const read = async (bin: string, ...args: string[]) => {
    try { return await run(bin, args); } catch { return ""; }
  };
  async function collect() {
    // 串行查询，避免短时间起一批子进程。
    const values = battery(await read("/usr/bin/pmset", "-g", "batt"));
    const model = values.laptop ? "" : (await read("/usr/sbin/sysctl", "-n", "hw.model")).trim();
    if (values.laptop === undefined && /^MacBook/.test(model)) values.laptop = true;
    if (values.laptop === undefined && /^(?:Macmini|MacPro|iMac|MacStudio)/.test(model)) values.laptop = false;
    if (values.laptop === undefined && /^Mac\d+,\d+$/.test(model) && values.ac === true) {
      const profile = await read("/usr/bin/pmset", "-g", "custom");
      if (/AC Power:/.test(profile)) values.laptop = /Battery Power:/.test(profile);
    }
    const boot = (await read("/usr/sbin/sysctl", "-n", "kern.boottime")).match(/\bsec = (\d+)/);
    if (boot) values.up = Number(boot[1]) * 1000;
    const status = await read("/usr/bin/fdesetup", "status");
    if (/^FileVault is (On|Off)\./.test(status)) values.vault = status.startsWith("FileVault is On.");
    let probe: Probe = {};
    try { probe = JSON.parse(await read(options.helper, "state")) ?? {}; } catch { /* 未随包安装时仍返回其他读数 */ }
    const { nets, routes } = interfaces(await read("/sbin/ifconfig", "-a"), probe.ports);
    const { ports, ...display } = probe;
    return { values: { ...values, ...display, nets }, routes };
  }
  let cache: ReturnType<typeof collect> | undefined, expires = 0;
  let lockEvent: boolean | undefined;
  function get() {
    if (!cache || expires <= now()) {
      expires = now() + 4000;
      cache = collect();
    }
    return cache;
  }
  async function snapshot(): Promise<Snapshot> {
    const { values } = await get();
    const data = structuredClone(values);
    if (data.locked === undefined && lockEvent !== undefined) data.locked = lockEvent;
    if (data.plan && data.plan.at <= now()) delete data.plan;
    return { ...data, awake: options.awake(), timer: options.timer() };
  }
  return {
    snapshot,
    async state(): Promise<PowerState> {
      const data = await snapshot();
      const missing = (["laptop", "ac", "up", "vault"] as const).filter(key => data[key] === undefined);
      if (missing.length) throw new Error("PowerState: " + missing.join(", "));
      return data as PowerState;
    },
    networks: async () => structuredClone((await get()).routes),
    invalidate() { cache = undefined; },
    lockChanged(locked: boolean) { lockEvent = locked; cache = undefined; }
  };
}
