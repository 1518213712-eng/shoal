import { createSocket } from "node:dgram";
import { isIPv4 } from "node:net";
import { t } from "../../../product/i18n";
import { PowerError, requireLive } from "./actions";

export interface Network { address: string; mask: string }
type Send = (packet: Buffer, source: string, target: string, port: number) => Promise<void>;

export function macAddress(input: string) {
  if (typeof input !== "string" || !/^[\da-f]{2}([:-])[\da-f]{2}(?:\1[\da-f]{2}){4}$/i.test(input)) throw new TypeError("mac");
  const mac = input.toLowerCase().replaceAll("-", ":");
  if ((parseInt(mac, 16) & 1) || mac === "00:00:00:00:00:00" || mac === "02:00:00:00:00:00") throw new TypeError("mac");
  return mac;
}

export function magicPacket(mac: string) {
  const bytes = Buffer.from(macAddress(mac).replaceAll(":", ""), "hex");
  return Buffer.concat([Buffer.alloc(6, 255), ...Array<Buffer>(16).fill(bytes)]);
}

export function broadcast({ address, mask }: Network) {
  if (!isIPv4(address) || !isIPv4(mask)) throw new TypeError("IPv4");
  const octets = mask.split(".").map(Number);
  const bits = octets.map(n => n.toString(2).padStart(8, "0")).join("");
  if (!/^1+0{2,}$/.test(bits)) throw new TypeError("netmask");
  return address.split(".").map((v, i) => Number(v) | (255 ^ octets[i])).join(".");
}

const udp: Send = (packet, source, target, port) => {
  requireLive();
  return new Promise((resolve, reject) => {
    const socket = createSocket("udp4");
    function done(error?: Error | null) {
      socket.close();
      if (error) reject(error); else resolve();
    }
    socket.once("error", done);
    socket.bind(0, source, () => {
      try {
        socket.setBroadcast(true);
        socket.send(packet, port, target, done);
      } catch (e) { done(e as Error); }
    });
  });
};

// 常驻同一实例，先给整组地址记账，避免并发请求或调换地址顺序绕过限次。
export function createWake(networks: () => Promise<Network[]>, send: Send = udp, now = Date.now) {
  const attempts = new Map<string, number[]>();
  return async (macs: string[]) => {
    if (!Array.isArray(macs) || !macs.length || macs.length > 16) throw new TypeError("macs");
    const addresses = [...new Set(Array.from(macs, macAddress))];
    if (send === udp) requireLive();
    const time = now();
    for (const [mac, times] of attempts) {
      const recent = times.filter(value => time - value < 60_000);
      if (recent.length) attempts.set(mac, recent); else attempts.delete(mac);
    }
    if (attempts.size + addresses.filter(mac => !attempts.has(mac)).length > 4096 || addresses.some(mac => (attempts.get(mac)?.length ?? 0) >= 3))
      throw new PowerError(t("刚才已多次尝试叫醒，请稍后再试"));
    for (const mac of addresses) attempts.set(mac, [...attempts.get(mac) ?? [], time]);

    const routes = (await networks()).map(net => ({ source: net.address, target: broadcast(net) }));
    let sent = 0;
    for (const mac of addresses) {
      const packet = magicPacket(mac);
      for (const { source, target } of routes) for (let i = 0; i < 3; i++) {
        try { await send(packet, source, target, 9); sent++; }
        catch { /* 断开的网卡不影响其他网卡 */ }
      }
    }
    return { sent };
  };
}
