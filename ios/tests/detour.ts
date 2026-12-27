// 只接受本机模拟器的候选地址。断线时旧的端口一直不通，新协商出来的可以通。
import { createSocket } from "node:dgram";
import { networkInterfaces } from "node:os";

export function detour() {
  const local = new Set(Object.values(networkInterfaces()).flatMap(rows => rows?.map(r => r.address) ?? []));
  const pipes = new Set<ReturnType<typeof createSocket>>();
  let generation = 0, packets = 0, blockedUntil = 0, dropped = 0;
  return {
    async map(ip: string, port: number) {
      if (!local.has(ip) || !Number.isInteger(port) || port < 1024 || port > 65535 || [4790, 4791].includes(port)) return;
      const turn = generation, pipe = createSocket("udp4");
      pipes.add(pipe);
      await new Promise<void>((resolve, reject) => {
        pipe.on("error", reject);
        pipe.bind(0, ip, resolve);
      });
      let chrome = 0;
      pipe.on("message", (data, from) => {
        if (turn !== generation || !local.has(from.address)) return;
        if (performance.now() < blockedUntil) { dropped++; return; }
        if (from.port === port && from.address === ip) {
          if (chrome) { packets++; pipe.send(data, chrome, browser); }
        } else {
          browser = from.address; chrome = from.port;
          pipe.send(data, port, ip);
        }
      });
      let browser = ip;
      return pipe.address().port;
    },
    breakLink(short: boolean) {
      dropped = 0;
      if (short) blockedUntil = performance.now() + 1000;
      else generation++;
      const count = packets;
      packets = 0;
      return { at: Date.now(), packets: count };
    },
    dropped: () => dropped,
    close() { for (const p of pipes) p.close(); },
  };
}
