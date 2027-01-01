import type { RawKey } from "../../product/phone";

const modifier = /^(Meta|Shift|Control|Alt)(Left|Right)$/;

/** 只跟踪外接键盘，绝不代替同键上的手指松开。 */
export function externalKeys(send: (key: RawKey) => void) {
  const held = new Set<string>();
  function up(code: string) {
    if (held.delete(code)) send({ k: "raw", code, down: false });
  }
  function tap(code: string) {
    send({ k: "raw", code, down: true });
    send({ k: "raw", code, down: false });
  }
  function handle(e: KeyboardEvent) {
    const { code, repeat, metaKey } = e;
    const down = e.type === "keydown";
    if (code === "CapsLock") {
      // Mac 打开大写只报按下，关闭只报松开。iPad 桌面模式也会自称 Mac。
      const mac = /^Mac/.test(navigator.platform) && !(navigator.maxTouchPoints > 1);
      if (!repeat && (down || mac)) tap(code);
      return;
    }
    if (!down) {
      // 先按字母再按 ⌘，浏览器也可能吞掉字母的松开。
      if (code === "MetaLeft" || code === "MetaRight") {
        for (const key of held) if (!modifier.test(key)) up(key);
      }
      return up(code);
    }
    if (metaKey && !modifier.test(code)) {
      if (held.has(code)) return up(code);
      if (!repeat) tap(code);
      return;
    }
    if (repeat && !held.has(code)) return;
    held.add(code);
    send({ k: "raw", code, down: true, ...(repeat ? { again: true } : {}) });
  }
  return { handle, release() { for (const code of held) up(code); } };
}
