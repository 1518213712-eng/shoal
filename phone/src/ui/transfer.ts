import type { Parcel } from "../../../product/extras";
import { can, client, offline } from "./api";
import { menu, button, close, el, option, panel, row, small, t, toast } from "./base";
import { Download, Dropped, mb, MOST, room, save, Upload } from "./carry";
type Progress = (bytes: number, total: number) => boolean;
let resume: (() => void) | undefined;
export function continueTransfer() { resume?.(); }
/** 一整页的进度：对话里发附件、存文件用。中转站放东西是排队的，在 shelf.ts。 */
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
    if (cancelled || !d.isConnected) return false;
    bar.max = total || 1;
    bar.value = total ? n : 1;
    caption.textContent = mb(n) + " / " + mb(total) + " MB";
    return true;
  }
  function start() {
    resume = undefined;
    if (!d.isConnected || cancelled)
      return;
    retry.hidden = true;
    work(progress).then(cleanup).catch(e => {
      if (cancelled || e instanceof Dropped)
        return;
      if (offline() && client.snapshot().held) {
        caption.textContent = t("等连上接着传");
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
type Picker = (options: { suggestedName: string }) => Promise<FileSystemFileHandle>;
/** size 事先知道时，大文件直接写进用户选的位置。要在点按里叫。 */
export async function download(pick: () => Promise<Parcel>, known?: { name: string; size: number }, done: () => void = close) {
  const choose = (window as { showSaveFilePicker?: Picker }).showSaveFilePicker;
  let sink: FileSystemWritableFileStream | undefined;
  if (known && known.size > 64 * 1048576 && choose) try {
    sink = await (await choose({ suggestedName: known.name })).createWritable();
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") return;
  }
  const got = new Download(pick, sink);
  transfer(async progress => {
    const { name, blob } = await got.run(progress, p => room(p.size, !!sink));
    if (!sink) save(name, blob);
    done();
    toast(t("已核对 SHA-256"));
  }, () => void sink?.abort().catch(() => {}));
}
function attachOne(file: File, attach: (path: string) => void) {
  if (file.size > MOST)
    return toast(t("单个文件不能超过 1 GB"));
  const up = new Upload(file);
  transfer(async progress => {
    const path = await up.run(at => progress(at, file.size));
    attach(path);
    close();
    toast(t("已核对 SHA-256"));
  }, () => up.drop());
}
export function fileDrop(target: HTMLElement, attach: (path: string) => void) {
  target.ondragover = e => {
    if (!e.dataTransfer?.types.includes("Files")) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = can("files") ? "copy" : "none";
    target.classList.add("dropping");
  };
  target.ondragleave = e => { if (!target.contains(e.relatedTarget as Node)) target.classList.remove("dropping"); };
  target.ondrop = e => {
    target.classList.remove("dropping");
    const files = e.dataTransfer?.files;
    if (!files?.length) return;
    e.preventDefault();
    e.stopPropagation();
    if (!can("files")) return;
    if (files.length !== 1) return toast(t("请一次拖入一个文件"));
    attachOne(files[0], attach);
  };
}
/** 从系统里挑文件。accept 是空的就什么都能挑。 */
export function choose(accept: string, got: (files: File[]) => void, more = false, camera = false) {
  const input = el("input");
  input.type = "file";
  input.accept = accept;
  input.multiple = more;
  if (camera)
    input.setAttribute("capture", "environment");
  input.onchange = () => { if (input.files?.length) got([...input.files]); };
  input.click();
}
export function chooseFile(attach: (path: string) => void) {
  const d = menu(t("添加附件")), one = (files: File[]) => attachOne(files[0], attach);
  d.append(option("照片", "photo", () => choose("image/*", one)), option("拍照", "camera", () => choose("image/*", one, false, true)), option("文件", "file", () => choose("", one)));
}
