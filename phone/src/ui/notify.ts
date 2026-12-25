import type { NotifyCalls, Reminder } from "../../../product/extras";
import { preparePush, pushStatus, subscribePush, unsubscribePush, restorePush } from "../push";
import { isDemoMode } from "../demo";
import { call, client, run, toggle, whenBack } from "./api";
import { TEXT } from "../text";
import { button, close, el, icon, lang, panel, small, t, toast, type Word } from "./base";
const labels: Record<Reminder, Word> = { ask: "等你点头", done: "做完了", cut: "断了", quota: "额度恢复接着做了", battery: "干着活快没电了" };
export function notifications() {
  const d = panel(t("提醒")), demo = isDemoMode(), fixed = !!client.snapshot().home;
  whenBack(d, notifications);
  run(async () => {
    const state = await call("notify.state", {}), status = demo ? new URLSearchParams(location.search).has("tab") ? "home" : "ready" : pushStatus(fixed);
    if (!d.isConnected) return;
    if (status !== "ready") {
      d.append(el("p", "why", t(({ temporary: "先在电脑上开启固定地址", home: "添加到主屏幕后，从主屏幕打开", unsupported: "此浏览器不支持网页推送", denied: "请在系统设置里允许通知" } as const)[status])));
      if (status === "home") d.append(button(TEXT[lang].addHome, () => { close(); document.dispatchEvent(new Event("add-home")); }, "choice", icon("phone"), TEXT[lang].addHome, icon("right")));
      return;
    }
    let on = false, reg: ServiceWorkerRegistration | undefined;
    const save = (a: NotifyCalls["notify.web"][0]) => call("notify.web", a), wait = small(t("正在载入"));
    d.append(wait);
    // 要在点开关之前注册好：系统只认点按当下的那次申请
    try {
      reg = demo ? undefined : await preparePush(true);
      on = reg ? await restorePush(reg, state, save) : state.way === "web";
    }
    catch {
      wait.textContent = t("无法开启提醒，请检查通知权限");
      return;
    }
    wait.remove();
    if (!d.isConnected) return;
    const kinds = el("div", "block kinds"), test = button(t("试一条"), () => run(async () => { await call("notify.test", {}); toast(t("锁上手机，10 秒后会弹一条")); }), "choice", icon("bell"), el("div", "grow", t("试一条"), small(t("锁上手机，10 秒后会弹一条"))));
    const show = () => {
      for (const b of kinds.querySelectorAll("button")) b.disabled = !on;
      test.hidden = !on;
    };
    const main = toggle("有事弹提醒", on, async next => {
      try {
        if (next) await (reg ? subscribePush(reg, state.key, save) : save({ endpoint: "demo", p256dh: "", auth: "" }));
        else {
          const off = () => call("notify.off", {});
          await (reg ? unsubscribePush(reg, off) : off());
        }
      }
      catch { throw Error(t("无法开启提醒，请检查通知权限")); }
      on = next;
      show();
    });
    for (const key of Object.keys(labels) as Reminder[]) {
      const b = button(t(labels[key]), () => run(async () => {
        const list = state.on.includes(key) ? state.on.filter(k => k !== key) : [...state.on, key];
        for (const x of kinds.querySelectorAll("button")) x.disabled = true;
        try {
          await call("notify.set", { on: list });
          state.on = list;
          b.setAttribute("aria-checked", String(list.includes(key)));
        }
        finally { show(); }
      }), "choice", el("i", "box"), t(labels[key]));
      b.setAttribute("role", "checkbox");
      b.setAttribute("aria-checked", String(state.on.includes(key)));
      kinds.append(b);
    }
    show();
    d.append(main, kinds, test);
  });
}
