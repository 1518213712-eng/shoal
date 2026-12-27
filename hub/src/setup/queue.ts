import type { Calls, Harness, Setup } from "../../../product/contract";
import { t } from "../../../shared/i18n";
import { harnesses } from "../accounts/subscriptions";
import { SetupError } from "./app-install";

type Request = Calls["tool.setup"][0];
export type Progress = (note: string, url?: string, code?: string) => void;
type Action = (a: Request & { who: Harness }, signal: AbortSignal, progress: Progress) => Promise<string>;
interface Job {
  row: Setup;
  controller: AbortController;
  timer?: NodeJS.Timeout;
}

export function identify(who: string) {
  const h = harnesses.find(x => x === who);
  if (!h) throw new Error(t("请选择订阅账号"));
  return h;
}

export class Queue {
  private jobs = new Map<string, Job>();
  private pending = new Set<Job>();
  private tail = Promise.resolve();
  private closed = false;
  constructor(private action: Action, private changed: () => void, private now = Date.now) { }

  list() {
    return Array.from(this.jobs.values(), j => ({ ...j.row }));
  }

  add({ who, form, step }: Request) {
    const h = identify(who);
    if (this.closed || !["app", "cli"].includes(form) || !["install", "update", "login"].includes(step)) throw new Error(t("不支持此操作"));
    if (form === "app" && step === "update") throw new Error(t("桌面应用会自行更新"));
    const key = h + form;
    const controller = new AbortController();
    const { signal } = controller;
    const row: Setup = { who: h, form, step, at: this.now(), state: "run", note: t("排队中") };
    const job: Job = { row, controller };
    this.pending.add(job);
    // 同一家同一形态连续排了几步时，先保留当前步骤的登录链接，轮到下一步再替换。
    const show = () => {
      clearTimeout(this.jobs.get(key)?.timer);
      this.jobs.set(key, job);
      this.changed();
    };
    if (this.jobs.get(key)?.row.state !== "run") show();
    const progress: Progress = (note, url, code) => {
      if (signal.aborted || row.state !== "run") return;
      Object.assign(row, { note, url, code, at: this.now() });
      this.changed();
    };
    const task = this.tail.then(async () => {
      try {
        if (this.jobs.get(key) !== job) show();
        signal.throwIfAborted();
        progress(t("正在处理"));
        row.note = await this.action({ who: h, form, step }, signal, progress);
        signal.throwIfAborted();
        row.state = "ok";
      } catch (e) {
        row.state = "fail";
        row.note = signal.aborted ? t("已停止") : e instanceof SetupError ? e.message : t("操作失败，请重试");
        throw new Error(row.note);
      } finally {
        this.pending.delete(job);
        delete row.url;
        delete row.code;
        row.at = this.now();
        if (!this.closed) job.timer = setTimeout(() => {
          this.jobs.delete(key);
          this.changed();
        }, 600000).unref();
        this.changed();
      }
    });
    this.tail = task.catch(() => { });
    return task;
  }

  stop(who?: string, form?: Setup["form"]) {
    if (who) {
      for (const job of this.pending) {
        if (job.row.who === who && (!form || job.row.form === form)) {
          job.controller.abort();
          break;
        }
      }
      return;
    }
    this.closed = true;
    for (const job of this.pending) job.controller.abort();
    for (const job of this.jobs.values()) clearTimeout(job.timer);
  }
}
