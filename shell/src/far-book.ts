import { nearId } from "./near";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { isIPv4 } from "node:net";
import type { Far, FarMac, FarStage } from "../../product/far";
import { t } from "../../product/i18n";
import type { Quality } from "../../product/phone";

type Device = NonNullable<Far["device"]>;
type Storage = Pick<Electron.SafeStorage, "isEncryptionAvailable" | "encryptString" | "decryptString">;
interface Entry extends Omit<FarMac, "known"> { locator?: string; bounds?: Electron.Rectangle; device?: Device; sealed?: string }

function baseOf(value: unknown) {
  if (typeof value !== "string" || value.length > 512 || !/^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/i.test(value)) return;
  try {
    const url = new URL(value);
    const raw = value.split("/")[2].split(":")[0].toLowerCase();
    if (url.hostname !== raw || url.port === "0" || raw.split(".").some(x => !/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(x))) return;
    if (url.protocol === "http:" && !(isIPv4(raw) && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(raw))) return;
    return url.origin;
  } catch { return; }
}

export function pairing(link: unknown) {
  // 网关用 16 字节的无填充 base64url 口令。换行可能来自复制时的折行。
  const text = typeof link === "string" ? link.trim().replace(/[\r\n]/g, "") : "";
  // 只有地址的，局域网里要带端口：网关不在 80 上，少了端口多半是没抄全。
  const match = text.match(/^(https?:\/\/[^/#]+)\/#([\w-]{22})$/i) ?? text.match(/^(https:\/\/[^/#]+|http:\/\/[^/#:]+:\d+)\/?$/i);
  const base = match && baseOf(match[1]);
  if (!match || !base) throw new Error(t("请粘贴另一台 Mac 的配对链接，或者填它的地址"));
  return { base, secret: match[2] as string | undefined };
}

export const page = "shoal-far://phone/index.html";
export const socket = (base: string) => base.replace(/^http/, "ws") + "/p";
export function fromFrame(e: Pick<Electron.IpcMainEvent, "sender" | "senderFrame">, contents: Electron.WebContents, url: string) {
  return e.sender === contents && !contents.isDestroyed() && !!e.senderFrame && e.senderFrame === contents.mainFrame && e.senderFrame.url === url;
}
export function stageName(stage: FarStage) {
  return ({
    connecting: t("正在连接"), asking: t("等待确认"), live: t("已连接"),
    away: t("对方暂时离线"), lost: t("需要重新配对"), closed: t("已断开"),
  })[stage];
}
const nameOf = (v: unknown) => typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 80) : "";
function deviceOf(v: unknown): Device | undefined {
  const d = v as Device;
  if (typeof d?.id === "string" && /^[\w-]{8,24}$/.test(d.id) && typeof d.key === "string" && /^[\w-]{43}$/.test(d.key)) return { id: d.id, key: d.key };
}
function netsOf(v: unknown): FarMac["nets"] {
  if (!Array.isArray(v)) return;
  return v.slice(0, 64).flatMap(n => typeof n?.mac === "string" && /^([\da-f]{2}:){5}[\da-f]{2}$/i.test(n.mac) && typeof n.wired === "boolean"
    ? [{ name: nameOf(n.name), mac: n.mac, wired: n.wired }] : []);
}

const qualityOf = (v: unknown): Quality | undefined => v === "auto" || v === "smooth" || v === "sharp" ? v : undefined;

export class FarBook {
  private file: string;
  private view: string;
  /** 所有 Mac 共用一个。 */
  quality: Quality = "auto";
  private entries = new Map<string, Entry>();

  constructor(home: string, private storage: Storage) {
    this.file = path.join(home, "far.json");
    // far.json 是一行一台 Mac 的列表，这个不属于哪一台，另放
    this.view = path.join(home, "far-view.json");
    try { this.quality = qualityOf(JSON.parse(fs.readFileSync(this.view, "utf8"))?.quality) ?? "auto"; } catch { /* 还没选过 */ }
    let rows: unknown;
    try { rows = JSON.parse(fs.readFileSync(this.file, "utf8")); } catch { return; }
    if (!Array.isArray(rows)) return;
    for (const row of rows) {
      const base = baseOf(row?.base), name = nameOf(row?.name);
      if (!base || !name || typeof row.id !== "string" || !/^[0-9a-f-]{36}$/.test(row.id) || this.entries.has(row.id) || this.find(base)) continue;
      const entry: Entry = { id: row.id, name, base, nets: netsOf(row.nets) };
      if (Number.isSafeInteger(row.seen)) entry.seen = row.seen;
      const b = row.bounds;
      if (b && [b.x, b.y, b.width, b.height].every(x => Number.isInteger(x) && Math.abs(x) < 100000) && b.width > 0 && b.height > 0)
        entry.bounds = { x: b.x, y: b.y, width: b.width, height: b.height };
      if (typeof row.sealed === "string" && row.sealed.length <= 16384) {
        entry.sealed = row.sealed;
        try {
          if (storage.isEncryptionAvailable()) {
            const data = JSON.parse(storage.decryptString(Buffer.from(row.sealed, "base64")));
            // 不能把另一行的密文换到别的网关上。
            if (data.base === base) {
              entry.device = deviceOf(data.device);
              if (entry.device && nearId(data.near)) entry.locator = data.near;
            }
          }
        } catch { /* 钥匙串暂时不可用或密文损坏 */ }
      }
      this.entries.set(entry.id, entry);
    }
  }

  private find(base: string) { return [...this.entries.values()].find(m => m.base === base); }
  get(id: string) {
    const entry = this.entries.get(id);
    if (!entry) throw new Error(t("找不到这台 Mac"));
    return entry;
  }
  locators() { return [...this.entries.values()].flatMap(m => m.locator ? [m.locator] : []); }
  list(found?: (id: string) => boolean): FarMac[] {
    return [...this.entries.values()].map(({ id, name, base, device, seen, stage, nets, locator }) => ({ ...(locator && found?.(locator) ? { near: true as const } : {}), id, name, base, known: !!device, seen, stage, nets }));
  }
  add(base: string) {
    const old = this.find(base);
    if (old) return old;
    const entry: Entry = { id: randomUUID(), name: new URL(base).hostname, base };
    this.entries.set(entry.id, entry);
    this.save();
    return entry;
  }
  rename(id: string, value: unknown) {
    const name = nameOf(value);
    if (!name) throw new Error(t("请填写这台 Mac 的名称"));
    this.get(id).name = name;
    this.save();
  }
  forget(id: string) { if (this.entries.delete(id)) this.save(); }
  keep(id: string, value: unknown, near?: unknown) {
    const device = deviceOf(value);
    if (!device) return;
    const entry = this.get(id);
    if (nearId(near)) entry.locator = near;
    else if (device.id !== entry.device?.id) delete entry.locator;
    entry.device = device;
    delete entry.sealed;
    try {
      if (this.storage.isEncryptionAvailable()) entry.sealed = this.storage.encryptString(JSON.stringify({ base: entry.base, device, near: entry.locator })).toString("base64");
    } catch { /* 本次运行仍可使用 */ }
    this.save();
  }
  nets(id: string, value: unknown) {
    const nets = netsOf(value);
    if (nets) { this.get(id).nets = nets; this.save(); }
  }
  stage(id: string, stage: FarStage) {
    if (!["connecting", "asking", "live", "away", "lost", "closed"].includes(stage)) return;
    const entry = this.get(id);
    entry.stage = stage;
    if (stage === "lost") { delete entry.device; delete entry.locator; delete entry.sealed; this.save(); }
    if (stage === "live") { entry.seen = Date.now(); this.save(); }
  }
  keepQuality(value: unknown) {
    const quality = qualityOf(value);
    if (!quality || quality === this.quality) return;
    this.quality = quality;
    this.write(this.view, { quality });
  }
  save() {
    const rows = [...this.entries.values()].map(({ id, name, base, nets, seen, sealed, bounds }) => ({ id, name, base, nets, seen, sealed, bounds }));
    this.write(this.file, rows);
  }
  private write(file: string, data: unknown) {
    const temp = file + "." + randomUUID();
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      fs.writeFileSync(temp, JSON.stringify(data), { mode: 0o600, flag: "wx" });
      fs.renameSync(temp, file);
    } catch {
      try { fs.unlinkSync(temp); } catch {}
      console.warn("shell: cannot save " + path.basename(file));
    }
  }
}
