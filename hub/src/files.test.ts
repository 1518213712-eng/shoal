import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Files } from "./files";

let dir: string, home: string, other: string, server: http.Server, files: Files, at: string;
beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "shoal-files-"));
  home = fs.mkdtempSync(path.join(os.tmpdir(), "shoal-home-"));
  other = fs.mkdtempSync(path.join(os.tmpdir(), "shoal-other-"));
  files = new Files(home);
  server = http.createServer((q, s) => void files.serve(new URL(q.url!, "http://x").pathname.slice(3), q, s));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r)); at = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterEach(() => {
  server.close();
  for (const d of [dir, home, other]) fs.rmSync(d, { recursive: true, force: true });
});

it("在的文件给出大小和种类，影音才有地址，没有的是 null", async () => {
  fs.writeFileSync(path.join(dir, "a.mp4"), "0123456789"); fs.writeFileSync(path.join(dir, "b.docx"), "x");
  const [a, b, c, d] = await files.look(dir, ["a.mp4", path.join(dir, "b.docx"), "c.zip", 3]);
  expect(a).toMatchObject({ path: path.join(dir, "a.mp4"), size: 10, kind: "video" }); expect(a!.src).toMatch(/^\/f\/[\w-]{32}\?v=/);
  expect(b).toEqual({ path: path.join(dir, "b.docx"), size: 1, kind: "file" }); expect([c, d]).toEqual([null, null]);
});
it("按 Range 分段给，口令不对、文件没了都是 404", async () => {
  fs.writeFileSync(path.join(dir, "a.mp4"), "0123456789");
  const src = (await files.look(dir, ["a.mp4"]))[0]!.src!, get = (range?: string) => fetch(at + src, range ? { headers: { range } } : {});
  const all = await get(); expect([all.status, all.headers.get("accept-ranges"), await all.text()]).toEqual([200, "bytes", "0123456789"]);
  const mid = await get("bytes=2-4"); expect([mid.status, mid.headers.get("content-range"), await mid.text()]).toEqual([206, "bytes 2-4/10", "234"]);
  expect(await (await get("bytes=-3")).text()).toBe("789"); expect(await (await get("bytes=7-")).text()).toBe("789");
  expect((await get("bytes=20-")).status).toBe(416);
  expect((await fetch(`${at}/f/${"x".repeat(32)}`)).status).toBe(404);
  fs.rmSync(path.join(dir, "a.mp4")); expect((await get()).status).toBe(404);
});
it("pasted 目录里的图片放行，非图片、项目外任意路径和指向外面的软链接拒绝", async () => {
  const pasted = path.join(home, "pasted"); fs.mkdirSync(pasted, { recursive: true });
  const shot = path.join(pasted, "shot.png"), clip = path.join(pasted, "clip.mp4");
  const outside = path.join(other, "secret.png"), link = path.join(pasted, "escape.png");
  const linkTxt = path.join(pasted, "text.png"), secretTxt = path.join(other, "note.txt");
  fs.writeFileSync(shot, "PNG"); fs.writeFileSync(clip, "MP4"); fs.writeFileSync(outside, "OUT");
  fs.writeFileSync(secretTxt, "TXT");
  fs.symlinkSync(outside, link); fs.symlinkSync(secretTxt, linkTxt);

  const [a, b, c, d, e] = await files.look(dir, [shot, clip, outside, link, linkTxt]);
  expect(a!.src).toMatch(/^\/f\/[\w-]{32}\?v=/);
  expect(await (await fetch(at + a!.src!)).text()).toBe("PNG");
  expect(b!.src).toBeUndefined();
  expect(c!.src).toBeUndefined();
  expect(d!.src).toBeUndefined();
  expect(e!.src).toBeUndefined();

  // 放在 pasted 外面、名字像前缀的兄弟目录也不能放行
  const twin = `${pasted}-evil`; fs.mkdirSync(twin, { recursive: true });
  const twinImg = path.join(twin, "x.png"); fs.writeFileSync(twinImg, "EVIL");
  try {
    expect((await files.look(dir, [twinImg]))[0]!.src).toBeUndefined();
  } finally {
    fs.rmSync(twin, { recursive: true, force: true });
  }
});
it("作为该项目消息附件的图片放行，其他文件类型不放行", async () => {
  const pic = path.join(other, "drop.png"), vid = path.join(other, "drop.mp4");
  fs.writeFileSync(pic, "DROP"); fs.writeFileSync(vid, "VID");
  const [a, b] = await files.look(dir, [pic, vid], { attached: [pic, vid] });
  expect(a!.src).toMatch(/^\/f\/[\w-]{32}\?v=/);
  expect(await (await fetch(at + a!.src!)).text()).toBe("DROP");
  expect(b!.src).toBeUndefined();
});
it("发过地址的文件后来被换成指向外面的软链接时返回 404", async () => {
  const pasted = path.join(home, "pasted"); fs.mkdirSync(pasted, { recursive: true });
  const shot = path.join(pasted, "shot.png"), outside = path.join(other, "out.png");
  fs.writeFileSync(shot, "PNG"); fs.writeFileSync(outside, "OUT");
  const src = (await files.look(dir, [shot]))[0]!.src!;
  fs.rmSync(shot); fs.symlinkSync(outside, shot);
  expect((await fetch(at + src)).status).toBe(404);
});

it("播放器用 HEAD 问长度时不读视频，打开前防止管道阻塞", async () => {
  fs.writeFileSync(path.join(dir, "a.mp4"), "123");
  const src = (await files.look(dir, ["a.mp4"]))[0]!.src!;
  const original = fs.promises.open, stream = vi.fn();
  const open = vi.spyOn(fs.promises, "open").mockImplementation(async (...args) => {
    const handle = await original(...args);
    vi.spyOn(handle, "createReadStream").mockImplementation(stream);
    return handle;
  });
  try {
    const res = await fetch(at + src, { method: "HEAD" });
    expect(res.headers.get("content-length")).toBe("3");
    expect(Number(open.mock.calls[0]![1]) & fs.constants.O_NONBLOCK).toBe(fs.constants.O_NONBLOCK);
    expect(stream).not.toHaveBeenCalled();
  } finally { open.mockRestore(); }
});
