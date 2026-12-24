import type { NotifyCalls, Reminder } from "../../../product/extras";
import { preparePush, pushStatus, subscribePush, unsubscribePush, restorePush } from "../push";
import { isDemoMode } from "../demo";
import { call, client, run, toggle } from "./api";
import { button, panel, small, t, toast, type Word } from "./base";
const labels: Record<Reminder, Word> = { ask: "等你点头", done: "做完了", cut: "断了", quota: "额度恢复接着做了", battery: "干着活快没电了" };
export function notifications() {
  const d = panel(t("提醒")), demo = isDemoMode(), fixed = !!client.snapshot().home;
  run(async () => {
    const state = await call("notify.state", {});
    if (!d.isConnected)
      return;
    let disable: HTMLButtonElement | undefined;
    const status = demo ? "ready" : pushStatus(fixed);
    if (status !== "ready")
      d.append(small(t(({ temporary: "先在电脑上开启固定地址", home: "添加到主屏幕后，从主屏幕打开", unsupported: "此浏览器不支持网页推送", denied: "请在系统设置里允许通知" } as const)[status])));
    else {
      const setup = button(t("允许通知"), () => { }, "primary");
      setup.disabled = true;
      d.append(setup);
      try {
        const reg = demo ? undefined : await preparePush(true);
        const save = (a: NotifyCalls["notify.web"][0]) => call("notify.web", a);
        const active = reg ? await restorePush(reg, state, save) : state.way === "web";
        const label = t(active ? "关闭通知" : "允许通知");
        setup.textContent = label;
        setup.setAttribute("aria-label", label);
        setup.disabled = false;
        setup.onclick = () => run(async () => {
          setup.disabled = true;
          try {
            if (active) {
              const off = () => call("notify.off", {});
              await (reg ? unsubscribePush(reg, off) : off());
            }
            else if (reg)
              await subscribePush(reg, state.key, save);
            else
              await save({ endpoint: "demo", p256dh: "", auth: "" });
            if (d.isConnected)
              notifications();
          }
          catch {
            toast(t("无法开启提醒，请检查通知权限"));
            setup.disabled = false;
          }
        });
        if (active) {
          disable = setup;
          disable.className = "choice";
          disable.remove();
          d.append(button(t("发一条试试"), () => run(async () => { await call("notify.test", {}); toast(t("试发请求已发送")); }), "primary"));
        }
      }
      catch {
        d.append(small(t("无法开启提醒，请检查通知权限")));
      }
    }
    for (const key of Object.keys(labels) as Reminder[])
      d.append(toggle(labels[key], state.on.includes(key), async (value) => {
        const switches = d.querySelectorAll<HTMLButtonElement>('[role=switch]');
        switches.forEach(b => b.disabled = true);
        const on = value ? [...state.on, key] : state.on.filter(k => k !== key);
        try {
          await call("notify.set", { on });
          state.on = on;
        }
        finally {
          switches.forEach(b => b.disabled = false);
        }
      }));
    if (disable) d.append(disable);
  });
}
