import { createCipheriv, randomBytes } from "node:crypto";
import type { NotifyCalls, Reminder } from "../../../product/extras";
import { t } from "../../../product/i18n";

export interface Notice {
  kind: Reminder;
  /** 同一次事件重放时保持不变。id、talk 只能用不含正文、口令的内部编号。时间均为 Unix 毫秒。 */
  id: string;
  talk?: string;
  title?: string;
  at: number;
  expires: number;
}
export type Bark = NotifyCalls["notify.bark"][0] & { encryptionKey?: string };

function summary(kind?: Reminder) {
  switch (kind) {
    case "ask": return t("有一件事等你点头");
    case "done": return t("已完成");
    case "cut": return t("已中断");
    case "quota": return t("额度已恢复，正在继续");
    case "battery": return t("电脑还在工作，电量快用完了");
    default: return t("这是一条测试提醒");
  }
}

function message(event: Notice | undefined, detailed: boolean) {
  const title = detailed && event?.title ? Array.from(event.title).slice(0, 100).join("") : t("群游");
  const route = event ? { kind: event.kind, id: event.id, ...(event.talk && { talk: event.talk }) } : { kind: "test" };
  return { title, body: summary(event?.kind), route };
}

export function webBody(event?: Notice) {
  return Buffer.from(JSON.stringify(message(event, true)));
}

export function barkBody({ key, encryptionKey }: Bark, id: string, event?: Notice) {
  const { title, body, route } = message(event, !!encryptionKey);
  const url = "shoal://notify?" + new URLSearchParams(route);
  const payload = { title, body, url };
  if (encryptionKey === undefined) return Buffer.from(JSON.stringify({ device_key: key, id, ...payload }));
  // Bark 的 AES-128-CBC 接口用 16 个可打印字符作 IV，密文为标准 Base64。
  const iv = randomBytes(12).toString("base64url");
  const cipher = createCipheriv("aes-128-cbc", encryptionKey, iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(payload)), cipher.final()]).toString("base64");
  return Buffer.from(JSON.stringify({ device_key: key, id, ciphertext, iv }));
}
