import { digest } from "../digest";
import type { Parcel } from "../../../product/extras";
import { call, can, client, run } from "./api";
import { menu, button, close, el, group, option, panel, row, small, t, tile, toast } from "./base";
const limit = 200 * 1024 * 1024;
type Progress = (bytes: number, total: number) => void;
let resume: (() => void) | undefined;
export function continueTransfer() { resume?.(); }
function transfer(work: (progress: Progress) => Promise<void>, cancel?: () => void) {
  const d = panel(t("传输中")), bar = el("progress"), caption = small(""), retry = button(t("继续传输"), start);
  let cancelled = false;
  function cleanup() { document.removeEventListener("cover", dismissed); }
  function dismissed() {
    if (d.isConnected) return;
    cleanup();
    if (client.snapshot().phase === "live") stop();
  }
  function stop() {
    cleanup();
    cancelled = true;
    resume = undefined;
    cancel?.();
  }
  document.addEventListener("cover", dismissed);
  d.append(row(bar, caption), row(button(t("取消"), () => { stop(); close(); }), retry));
  function progress(n: number, total: number) {
    if (cancelled || !d.isConnected)
      throw Error();
    bar.max = total || 1;
    bar.value = total ? n : 1;
    caption.textContent = (n / 1048576).toFixed(1) + " / " + (total / 1048576).toFixed(1) + " MB";
  }
  function start() {
    resume = undefined;
    if (!d.isConnected || cancelled)
      return;
    retry.hidden = true;
    work(progress).then(cleanup).catch(e => {
      if (cancelled)
        return;
      if (client.snapshot().phase !== "live" && ["reconnecting", "away"].includes(client.snapshot().phase)) {
        resume = () => { if (!cancelled)
          transfer(work, cancel); };
        return;
      }
      if (!d.isConnected)
        return;
      caption.textContent = e.message;
      retry.hidden = false;
    });
  }
  start();
}
export function download(pick: () => Promise<Parcel>) {
  let data: Uint8Array<ArrayBuffer> | undefined, from = 0, name = "";
  transfer(async (progress) => {
    const p = await pick();
    if (p.size > limit)
      throw Error(t("单个文件不能超过 200 MB"));
    if (data && (name !== p.name || data.length !== p.size))
      throw Error(t("电脑上的文件已变化"));
    name = p.name;
    data ??= new Uint8Array(p.size);
    progress(from, p.size);
    while (true) {
      const part = await call("file.get", { ref: p.ref, from });
      const bytes = Uint8Array.from(atob(part.data), c => c.charCodeAt(0));
      if (from + bytes.length > p.size || !part.last && !bytes.length)
        throw Error(t("无法读取文件"));
      data.set(bytes, from);
      from += bytes.length;
      progress(from, p.size);
      if (!part.last)
        continue;
      if (from !== p.size || !part.sum || await digest(data.buffer) !== part.sum.toLowerCase()) {
        from = 0;
        throw Error(t("文件校验不一致"));
      }
      progress(from, p.size);
      const a = el("a");
      a.download = name.split("/").pop()!;
      a.href = URL.createObjectURL(new Blob([data]));
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      close();
      toast(t("已核对 SHA-256"));
      return;
    }
  });
}
function upload(file: File, attach?: (path: string) => void, dropped = false) {
  if (file.size > limit)
    return toast(t("单个文件不能超过 200 MB"));
  const id = Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
  let from = 0, started = false, verified = "";
  transfer(async (progress) => {
    if (verified) {
      await deliver(verified);
      return;
    }
    if (started) {
      const { at } = await call("desk.put.at", { id });
      if (!Number.isSafeInteger(at) || at < 0 || at > file.size) throw Error(t("无法读取文件"));
      from = at;
    }
    progress(from, file.size);
    for (;;) {
      const bytes = new Uint8Array(await file.slice(from, from + 96 * 1024).arrayBuffer());
      progress(from, file.size);
      let raw = "";
      for (let i = 0; i < bytes.length; i += 16384)
        raw += String.fromCharCode(...bytes.subarray(i, i + 16384));
      const last = from + bytes.length === file.size;
      started = true;
      const result = await call("desk.put", { id, name: file.name, size: file.size, from, data: btoa(raw), last: last ? true : undefined });
      from += bytes.length;
      progress(from, file.size);
      if (!last)
        continue;
      const path = result.path;
      if (!path)
        throw Error(t("无法读取文件"));
      if (!result.sum || result.sum.toLowerCase() !== await digest(await file.arrayBuffer())) {
        from = 0;
        throw Error(t(result.sum ? "文件校验不一致" : "未取得上传校验值"));
      }
      progress(from, file.size);
      verified = path;
      await deliver(path);
      return;
    }
  }, () => { if (started && !verified) run(() => call("desk.put.drop", { id })); });
  async function deliver(path: string) {
    if (dropped || !can("clip") && attach) {
      if (attach) attach(path);
      else await call("clip.set", { path });
      close();
      toast(t(attach ? "已核对 SHA-256" : "已放进电脑剪贴板"));
      return;
    }
    const d = panel(file.name);
    d.append(small(t("已核对 SHA-256")));
    if (attach) d.append(option("发给它看", "send", () => { attach(path); close(); }));
    d.append(option("放进电脑剪贴板", "copy", () => put({ path })));
  }
}
export function fileDrop(target: HTMLElement, attach?: (path: string) => void) {
  target.ondragover = e => {
    if (!e.dataTransfer?.types.includes("Files")) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = can("files") && (attach || can("clip")) ? "copy" : "none";
    target.classList.add("dropping");
  };
  target.ondragleave = e => { if (!target.contains(e.relatedTarget as Node)) target.classList.remove("dropping"); };
  target.ondrop = e => {
    target.classList.remove("dropping");
    const files = e.dataTransfer?.files;
    if (!files?.length) return;
    e.preventDefault();
    if (!can("files") || !attach && !can("clip")) return;
    if (files.length !== 1) return toast(t("请一次拖入一个文件"));
    upload(files[0], attach, true);
  };
}
function put(value: {
  text: string;
} | {
  path: string;
}) { run(async () => { await call("clip.set", value); close(); toast(t("已放进电脑剪贴板")); }); }
function pick(attach: ((path: string) => void) | undefined, accept: string, camera = false) {
  const input = el("input");
  input.type = "file";
  input.accept = accept;
  if (camera)
    input.setAttribute("capture", "environment");
  input.onchange = () => { if (input.files?.[0])
    upload(input.files[0], attach); };
  input.click();
}
export function chooseFile(attach?: (path: string) => void) {
  const d = menu(t("添加附件"));
  d.append(option("照片", "photo", () => pick(attach, "image/*")), option("拍照", "camera", () => pick(attach, "image/*", true)), option("文件", "file", () => pick(attach, "")));
  if (can("clip"))
    d.append(option("互传", "swap", () => carry(attach)));
}
export function carry(attach?: (path: string) => void) {
  const d = panel(t("互传")), content = el("div"), text = el("textarea", "clipText");
  text.placeholder = t("输入文字");
  text.setAttribute("aria-label", text.placeholder);
  d.append(small(t("第一次读取剪贴板时，电脑可能会询问是否允许。")), tile("查看电脑剪贴板", "copy", () => run(async () => {
    const clip = await call("clip.get", {});
    content.replaceChildren();
    if (clip.text)
      content.append(el("p", "answer", clip.text), button(t("在手机上复制"), () => run(async () => { await navigator.clipboard.writeText(clip.text!); toast(t("已复制")); })));
    for (const p of [...clip.files ?? [], ...clip.image ? [clip.image] : []]) {
      let current: Parcel | undefined = p;
      content.append(button(p.name, () => download(async () => {
        if (current) {
          current = undefined;
          return p;
        }
        const next = await call("clip.get", {}), parcel = next.image ?? next.files?.find(x => x.name === p.name && x.size === p.size);
        if (!parcel)
          throw Error(t("电脑上的文件已变化"));
        return parcel;
      }), "choice", p.name, small(t("存到手机"))));
    }
    if (!content.childElementCount)
      content.append(small(t("剪贴板为空")));
  })), content, el("hr"), text, tile("发到电脑剪贴板", "send", () => text.value ? put({ text: text.value }) : toast(t("请先输入内容"))));
  if (can("files"))
    d.append(el("hr"), group("发到电脑"), el("div", "tiles", tile("文件", "file", () => pick(attach, "")), tile("照片", "photo", () => pick(attach, "image/*"))), small(t("单个文件不能超过 200 MB")));
}
