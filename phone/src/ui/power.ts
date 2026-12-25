import type { PowerDo } from "../../../product/desk";
import { call, can, client, problem } from "./api";
import { button, close, el, layer, menu, small, t, toast, type Glyph, type Word } from "./base";

type Pair = "light" | "lock";
/** 按下去到电脑推来新样子之间：按钮先转起来，按没按到一眼看得出。 */
const waiting: Partial<Record<Pair, number>> = {};
const changed = () => document.dispatchEvent(new Event("mac"));
const settle = (which: Pair) => { clearTimeout(waiting[which]); delete waiting[which]; };
/** 电脑推来了新样子。 */
export function macChanged() {
  settle("light");
  settle("lock");
  changed();
}
export async function power(action: PowerDo) {
  const which = action === "off" ? undefined : action === "lock" ? "lock" : "light";
  if (which) {
    clearTimeout(waiting[which]);
    // 电脑没推来也不能一直转
    waiting[which] = window.setTimeout(() => { settle(which); changed(); }, 6000);
    changed();
  }
  try {
    await call("power.do", { do: action });
    if (action !== "off") toast(t(({ light: "已点亮", lock: "已锁屏", dark: "已熄屏" } as const)[action]));
  }
  catch (e) {
    if (which) { settle(which); changed(); }
    problem(e);
  }
}
/** 黑着只给点亮，亮着只给熄屏；锁着只给解锁，没锁只给锁屏。老版本的电脑点不亮、解不开。 */
export function now(): { name: Word; icon: Glyph; busy: boolean; act: () => void }[] {
  if (!can("power")) return [];
  const { dark = false, locked = false } = can("unlock") ? client.snapshot().screen ?? {} : {};
  return [
    locked ? { name: "解锁", icon: "unlock", busy: !!waiting.lock, act: unlock } : { name: "锁屏", icon: "lock", busy: !!waiting.lock, act: () => void power("lock") },
    dark ? { name: "点亮", icon: "light", busy: !!waiting.light, act: () => void power("light") } : { name: "熄屏", icon: "moon", busy: !!waiting.light, act: () => void power("dark") },
  ];
}
/** 跟着电脑的样子换的一组按钮。make 决定长成整块的还是一行的。 */
export function powerRow(cls: string, make: (name: Word, icon: Glyph, act: () => void) => HTMLButtonElement) {
  const box = el("div", cls);
  const draw = () => box.replaceChildren(...now().map(x => {
    const b = make(x.name, x.icon, x.act);
    b.setAttribute("aria-busy", String(x.busy));
    b.disabled = x.busy;
    return b;
  }));
  const again = () => { if (box.isConnected) draw(); else document.removeEventListener("mac", again); };
  document.addEventListener("mac", again);
  draw();
  return box;
}

export function unlock() {
  const mac = client.snapshot().mac, d = menu(t("解锁") + (mac ? " · " + mac : "")), form = el("form", "unlock"), user = el("input", "aside-name"), pass = el("input"), why = el("p", "why");
  // 标准的登录表单，系统的密码填充才认得出来，也按电脑名字分开存；网页自己不留
  user.type = "text"; user.name = "username"; user.autocomplete = "username"; user.value = mac; user.readOnly = true; user.tabIndex = -1;
  user.setAttribute("aria-hidden", "true");
  pass.type = "password"; pass.name = "password"; pass.autocomplete = "current-password"; pass.required = true; pass.placeholder = t("登录密码"); pass.enterKeyHint = "go";
  pass.setAttribute("aria-label", t("输入这台 Mac 的登录密码"));
  why.setAttribute("role", "alert");
  why.hidden = true;
  const go = button(t("解锁"), () => {}, "primary");
  go.type = "submit";
  form.method = "post";
  form.append(user, small(t("输入这台 Mac 的登录密码")), pass, why, go, small(t("密码只用这一次，不会存下来")));
  const done = () => {
    document.removeEventListener("mac", watch);
    if (!form.isConnected) return;
    pass.blur();
    close();
  };
  // 有人在电脑前自己解开了，这个框就没用了
  const watch = () => { if (!form.isConnected || client.snapshot().screen?.locked === false) done(); };
  document.addEventListener("mac", watch);
  form.onsubmit = async e => {
    e.preventDefault();
    if (go.disabled || !pass.value) return;
    const value = pass.value;
    go.disabled = pass.readOnly = true;
    go.textContent = t("正在解锁");
    why.hidden = true;
    try {
      await call("power.unlock", { pass: value });
      done();
      toast(t("已解锁"));
    }
    catch (e) {
      pass.value = "";
      why.textContent = e instanceof Error ? e.message : t("稍后再试");
      why.hidden = false;
      go.disabled = pass.readOnly = false;
      go.textContent = t("解锁");
      if (form.isConnected && !layer().hidden) pass.focus();
    }
  };
  d.append(form);
  // 要在点按里聚焦，手机才会弹键盘
  pass.focus();
}
