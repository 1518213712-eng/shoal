import { afterEach, expect, it, vi } from "vitest";
import { initPop } from "../pop";

afterEach(() => vi.unstubAllGlobals());

function slider(start = 0) {
  const changes: number[] = [],
    attrs = new Map<string, string>();
  const lights = [false, false];
  const node = Object.assign(new EventTarget(), {
    dataset: { planLane: "1", planIndex: "0", names: "由总控决定|低|Persistent", persistent: "false" },
    style: {
      getPropertyValue: () => String(start),
      setProperty: (_: string, v: string) => {
        start = Number(v);
      },
    },
    setAttribute: (k: string, v: string) => attrs.set(k, v),
    getBoundingClientRect: () => ({ left: 0, width: 122 }),
    classList: { add() {}, remove() {} },
    querySelectorAll: (q: string) =>
      q === "b"
        ? lights.map((_, i) => ({
            classList: {
              toggle: (_: string, on: boolean) => {
                lights[i] = on;
              },
            },
          }))
        : [],
    setPointerCapture() {},
    focus() {},
    matches: () => false,
    closest: () => node,
  });
  vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => "11px" }));
  vi.stubGlobal("document", {
    querySelector: () => node,
    activeElement: node,
    dispatchEvent: (ev: CustomEvent) => changes.push(ev.detail.value),
  });
  initPop();
  const pointer = (type: string, clientX: number) =>
    node.dispatchEvent(
      Object.assign(new Event(type), {
        pointerId: 3,
        button: 0,
        isPrimary: true,
        clientX,
      }),
    );
  const key = (key: string) => node.dispatchEvent(Object.assign(new Event("keydown"), { key }));
  return {
    changes,
    lights,
    pointer,
    key,
    text: () => attrs.get("aria-valuetext"),
    value: () => attrs.get("aria-valuenow"),
  };
}

it.each(["pointercancel", "lostpointercapture"])("%s 取消预览且迟到的松手不再写档位", (type) => {
  const s = slider();
  s.pointer("pointerdown", 11);
  s.pointer("pointermove", 111);
  expect(s.text()).toBe("Persistent");
  s.pointer(type, 111);
  s.pointer("pointerup", 111);
  expect(s.changes).toEqual([]);
  expect(s.lights).toEqual([false, false]);
  expect(s.text()).toBe("由总控决定");
});
it("单击、微动、同档松手都不写，拖到最右再回到最左各写一次", () => {
  const s = slider();
  for (const end of [11, 13, 21, 111]) {
    s.pointer("pointerdown", 11);
    s.pointer("pointerup", end);
  }
  expect(s.changes).toEqual([2]);
  expect(s.lights).toEqual([true, true]);
  s.pointer("pointerdown", 111);
  s.pointer("pointerup", 11);
  expect(s.changes).toEqual([2, 0]);
  expect(s.value()).toBe("0");
  expect(s.text()).toBe("由总控决定");
});
it("键盘按实际档位变化提交，Home 回到最左，读屏和圆钮一致", () => {
  const s = slider();
  s.key("ArrowLeft");
  s.key("ArrowRight");
  expect(s.value()).toBe("1");
  expect(s.text()).toBe("低");
  s.key("Home");
  s.key("Home");
  expect(s.text()).toBe("由总控决定");
  expect(s.changes).toEqual([1, 0]);
});
