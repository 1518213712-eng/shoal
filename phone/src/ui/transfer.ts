import type { Parcel } from "../../../product/extras";
import { can, client, offline } from "./api";
import { menu, button, close, el, option, panel, row, small, t, toast } from "./base";
import { Download, Dropped, mb, MOST, room, save, Upload } from "./carry";
type Progress = (bytes: number, total: number) => boolean;
let resume: (() => void) | undefined;
export function continueTransfer() { resume?.(); }
/** 换了一台电脑：给上一台没传完的不能接着往这台传。有这样的回 true。 */
export function dropTransfer() { const had = !!resume; resume = undefined; return had; }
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
/** 一句话最多带几件，电脑也只收这么多。 */
const FULL = 20;
/** 照片的小图。传完手里就没有原图了，所以传之前先做好；只在内存里，重开以后写名字。 */
const thumbs = new Map<string, string>();
export const thumbOf = (path: string) => thumbs.get(path);
async function thumb(file: File) {
  if (!file.type.startsWith("image/")) return;
  try {
    const pic = await createImageBitmap(file), c = document.createElement("canvas"), side = Math.min(pic.width, pic.height);
    c.width = c.height = 144;
    c.getContext("2d")!.drawImage(pic, (pic.width - side) / 2, (pic.height - side) / 2, side, side, 0, 0, 144, 144);
    pic.close();
    return c.toDataURL("image/jpeg", .8);
  } catch { /* 这个浏览器认不出的格式，照文件的样子写名字 */ }
}
/** 一次选的几件放到哪：那份草稿已经有几件，怎么添一件。 */
export interface Basket { used(): number; add(path: string): void }
/** 一件一件传，传到一半断了从那一件接着来。 */
function attachAll(picked: File[], to: Basket) {
  const files = picked.filter(f => f.size <= MOST).slice(0, Math.max(0, FULL - to.used()));
  if (picked.some(f => f.size > MOST)) toast(t("单个文件不能超过 1 GB"));
  else if (files.length < picked.length) toast(t("一次最多 20 个附件"));
  if (!files.length) return;
  const total = files.reduce((n, f) => n + f.size, 0);
  let i = 0, before = 0, up = new Upload(files[0]!);
  transfer(async progress => {
    while (i < files.length) {
      const file = files[i]!, small = await thumb(file), path = await up.run(at => progress(before + at, total));
      if (small) thumbs.set(path, small);
      to.add(path);
      before += file.size;
      if (++i < files.length) up = new Upload(files[i]!);
    }
    close();
    if (files.length === picked.length) toast(t("已核对 SHA-256"));
  }, () => up.drop());
}
export function fileDrop(target: HTMLElement, basket: () => Basket) {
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
    attachAll([...files], basket());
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
export function chooseFile(to: Basket) {
  if (to.used() >= FULL) return toast(t("一次最多 20 个附件"));
  const d = menu(t("添加附件")), got = (files: File[]) => attachAll(files, to);
  d.append(option("照片", "photo", () => choose("image/*", got, true)), option("拍照", "camera", () => choose("image/*", got, false, true)), option("文件", "file", () => choose("", got, true)));
}
