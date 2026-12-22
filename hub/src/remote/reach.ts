// 临时网址给出来的时候，域名常常还没登记好；Cloudflare 那边不顺的时候干脆登记不上。
// 真能打开了才算数：不然手机扫开是一张「找不到服务器」，还以为是自己弄错了。
//
// 直接问 trycloudflare.com 自己的域名服务器，不问普通的 DNS：
// 没登记好时问一次，「没有这个名字」会被记住一分钟，手机用的要是同一个 DNS，跟着也打不开。
import { Resolver } from "node:dns/promises";
import { request } from "node:https";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function home() {
  const r = new Resolver({ timeout: 2500, tries: 2 }), out = new Resolver({ timeout: 2000, tries: 1 });
  const ips = (await Promise.all((await r.resolveNs("trycloudflare.com")).slice(0, 2).map((n) => r.resolve4(n).catch(() => [])))).flat();
  if (ips.length) out.setServers(ips);
  return out;
}
/** 从外面绕一圈回来，拿到的得是我们自己的网页。 */
const opens = (host: string, ip: string) => new Promise<boolean>((done) => {
  const q = request({ host: ip, servername: host, path: "/", headers: { host }, timeout: 6000 }, (s) => {
    let t = ""; s.setEncoding("utf8"); s.on("data", (d: string) => { t += d; if (t.length > 65536) q.destroy(); }).on("end", () => done(s.statusCode === 200 && t.includes("phone.js")));
  });
  q.on("timeout", () => q.destroy()).on("error", () => done(false)).on("close", () => done(false)).end();
});
export async function reach(url: string, still: () => boolean, ms = 22000): Promise<boolean> {
  const host = new URL(url).host, until = Date.now() + ms, dns = await home().catch(() => undefined);
  while (still() && Date.now() < until) {
    const ip = (await dns?.resolve4(host).catch(() => undefined))?.[0];
    if (ip && (await opens(host, ip))) return still();
    await sleep(1200);
  }
  return false;
}
