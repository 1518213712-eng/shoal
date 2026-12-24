import * as own from "../../hub/src/own";
import { afterEach, expect, test, vi } from "vitest";
import { Nearby, type Run } from "./near";
import { ephemeral, openHello, sealHello } from "../../shared/secure";

const a = "a".repeat(32), b = "b".repeat(32);
const stamp = "9:02:03.004 ";
const browse = (id: string, op = "Add") => stamp + op + " 2 14 local. _shoal._tcp. " + id;
const resolve = (id: string, port = 51420, host = "desk.local.") =>
  stamp + id + "._shoal._tcp.local. can be reached at " + host + ":" + port + " (interface 14)";
const ip = (addr: string, op = "Add") => stamp + op + " 2 14 desk.local. " + addr + " 120";
function fake() {
  const jobs = new Set<{ args: string[]; line(s: string): void; fail(): void }>();
  const run: Run = (args, line, fail) => {
    const job = { args, line, fail };
    jobs.add(job);
    return () => { jobs.delete(job); };
  };
  const find = (arg: string) => [...jobs].find(j => j.args.includes(arg))!;
  const near = new Nearby(vi.fn(), run);
  return { jobs, near, find };
}
afterEach(() => vi.useRealTimers());
test("没有编号不找，双机独立跟踪端口、地址和移除，退出收掉所有订阅", () => {
  const { jobs, near, find } = fake();
  near.watch([]);
  expect(jobs.size).toBe(0);
  near.watch([a,b]);
  for (const id of [a,b]) {
    find("-B").line(browse(id));
    find(id).line(resolve(id));
    find(id).line("v=1 id=" + id);
    [...jobs].at(-1)!.line(ip(id === a ? "10.1.2.3" : "172.31.2.1"));
  }
  expect(near.get(a)).toBe("http://10.1.2.3:51420");
  expect(near.get(b)).toBe("http://172.31.2.1:51420");
  find("-G").line(ip("10.1.2.3", "Rmv"));
  expect(near.get(a)).toBeUndefined();
  find(a).line(resolve(a, 51000));
  find(a).line("id=" + a);
  [...jobs].at(-1)!.line(ip("192.168.2.3"));
  expect(near.get(a)).toBe("http://192.168.2.3:51000");
  find("-B").line(browse(a,"Rmv"));
  expect(near.get(a)).toBeUndefined();
  expect(near.get(b)).toBeTruthy();
  expect(jobs.size).toBe(3);
  near.close();
  expect(jobs.size).toBe(0);
});
test("丢弃陌生编号、错配和超长 TXT、非法主机和端口、公网和回环", () => {
  const { jobs, near, find } = fake();
  near.watch([a]);
  find("-B").line(browse(b));
  expect(jobs.size).toBe(1);
  find("-B").line(browse(a));
  for (const txt of ["id="+b, "id="+a+" id="+b, "id="+a+" ".repeat(300), "id="+a+" v=2"]) {
    find(a).line(resolve(a)); find(a).line(txt);
  }
  for (const header of [resolve(a,0), resolve(a,65536), resolve(a,51000,"bad.test."), resolve(a,51000,"-i.local.")]) {
    find(a).line(header); find(a).line("id="+a);
  }
  expect(jobs.size).toBe(2);
  find(a).line(resolve(a)); find(a).line("id="+a);
  for (const bad of ["127.0.0.1","8.8.8.8","172.32.0.1","10.2.300.4","169.254.1.2"]) find("-G").line(ip(bad));
  expect(near.get(a)).toBeUndefined();
  near.close();
});
test("启动失败会重试，中途退出清空地址，停止后不再拉起", () => {
  vi.useFakeTimers();
  const run = vi.fn<Run>().mockImplementationOnce(() => { throw Error(); }).mockReturnValue(() => {});
  const scan = new Nearby(vi.fn(), run);
  scan.watch([a]); vi.advanceTimersByTime(3000);
  expect(run).toHaveBeenCalledTimes(2);
  scan.close();
  const { jobs, near, find } = fake();
  near.watch([a]); find("-B").line(browse(a));
  find(a).line(resolve(a)); find(a).line("id="+a);
  find("-G").line(ip("10.2.3.4"));
  find("-B").fail();
  expect(near.get(a)).toBeUndefined();
  expect(jobs.size).toBe(0);
  near.watch([]);
  vi.advanceTimersByTime(6000);
  expect(jobs.size).toBe(0);
});
test("冒名网关用自己的钥匙读不到客户端身份，客户端也拒绝它的应答", () => {
  const key = new Uint8Array(32).fill(1), other = new Uint8Array(32).fill(2);
  const hello = sealHello(key, "phone", ephemeral(), { kind: "mac" });
  expect(openHello(other,"phone",hello)).toBeFalsy();
  expect(openHello(key,"mac",sealHello(other,"mac",ephemeral(),{}))).toBeFalsy();
});

test("替身子进程按真实管道分块读行，退出全部收回", async () => {
  const hire = own.hire;
  const children: ReturnType<typeof hire>[] = [];
  const spy = vi.spyOn(own, "hire").mockImplementation((bin, args) => {
    expect(bin).toBe("/usr/bin/dns-sd");
    expect(args[0]).toMatch(/^-(B|i)$/);
    const child = hire("/bin/cat", [], { stdio: "pipe" });
    children.push(child);
    return child;
  });
  const near = new Nearby(vi.fn());
  try {
    near.watch([a]);
    children[0].stdin.write(browse(a)+"\n");
    await vi.waitFor(() => expect(children.length).toBe(2));
    children[1].stdin.write(resolve(a)+"\n"+"x".repeat(2048));
    children[1].stdin.write("id="+a+"\n"+resolve(a)+"\nid="+a+" v=1\n");
    await vi.waitFor(() => expect(children.length).toBe(3));
    children[2].stdin.write(ip("192.168.0.1")+"\n");
    await vi.waitFor(() => expect(near.get(a)).toBe("http://192.168.0.1:51420"));
  } finally {
    near.close();
    spy.mockRestore();
  }
  await vi.waitFor(() => expect(children.every(c => c.signalCode === "SIGKILL")).toBe(true));
});
