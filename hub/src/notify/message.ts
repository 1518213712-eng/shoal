import type { Reminder } from "../../../product/extras";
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

export function message(event?: Notice) {
  const title = event?.title ? Array.from(event.title).slice(0, 100).join("") : t("群游");
  const route = event ? { kind: event.kind, id: event.id, ...(event.talk && { talk: event.talk }) } : { kind: "test" };
  return { title, body: summary(event?.kind), route };
}

export function webBody(event?: Notice) {
  return Buffer.from(JSON.stringify(message(event)));
}
