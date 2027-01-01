import type { InputMsg } from "../../shared/remote";
import { afterEach, expect, it, vi } from "vitest";
import { KeyboardController, splitTextChunks } from "./keyboard";

it("恰好落在边界的文字不多切一段", () => {
  const raw = "a".repeat(1998) + "😀";
  expect(splitTextChunks(raw)).toEqual([raw]);
});

it("连续表情不拆代理对，所有分块拼回原文", () => {
  const raw = "a".repeat(1999) + "😀😀";
  const chunks = splitTextChunks(raw);
  expect(chunks.join("")).toBe(raw);
  for (const chunk of chunks) expect(() => encodeURIComponent(chunk)).not.toThrow();
});

it("短文字保持单段", () => {
  expect(splitTextChunks("你好😀")).toEqual(["你好😀"]);
});

const seat = "\u200b";
const back = { k: "key", key: "Backspace" };
const enter = { k: "key", key: "Enter" };
const text = (s: string) => ({ k: "text", s });

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function keyboard(gameActive = () => false) {
  vi.useFakeTimers();
  const win = Object.assign(new EventTarget(), { innerHeight: 800, innerWidth: 400, setTimeout });
  vi.stubGlobal("window", win);
  const field = Object.assign(new EventTarget(), {
    value: "", focus() { field.dispatchEvent(new Event("focus")); }, blur() { field.dispatchEvent(new Event("blur")); },
    setSelectionRange: vi.fn(),
  });
  vi.stubGlobal("document", { activeElement: field });
  const cmd = Object.assign(new EventTarget(), { dataset: { mod: "cmd" }, setAttribute: vi.fn() });
  const tab = Object.assign(new EventTarget(), { dataset: { key: "Tab" } });
  const bar = { querySelectorAll: () => [cmd, tab] };
  const out: InputMsg[] = [];
  const kb = new KeyboardController(field as unknown as HTMLTextAreaElement, bar as unknown as HTMLElement,
    { style: { setProperty: vi.fn() } } as unknown as HTMLElement, {
      gameActive, onInput: msg => { out.push(msg); }, onVisibilityChange: vi.fn(), onViewportChange: vi.fn(),
    });
  kb.toggleFromClick();
  const fire = (name: string, props = {}) => field.dispatchEvent(Object.assign(new Event(name, { cancelable: true }), props));
  const key = (key: string, keyCode = 0) => fire("keydown", { key, keyCode });
  function edit(value: string, inputType = "insertText", data = value, isComposing = false) {
    const props = { inputType, data, isComposing };
    if (!fire("beforeinput", props)) return;
    field.value = seat + value;
    fire("input", props);
  }
  function compose(value: string) {
    fire("compositionupdate", { data: value });
    edit(value, "insertCompositionText", value, true);
  }
  function replay() {
    let mac = "原文";
    const chars = new Intl.Segmenter();
    for (const m of out) {
      if (m.k === "text") mac += m.s;
      else if (m.k === "key" && m.key === "Backspace") mac = mac.slice(0, [...chars.segment(mac)].at(-1)?.index);
      else if (m.k === "key" && m.key === "Enter") mac += "\n";
    }
    return mac;
  }
  return { kb, out, field, fire, key, edit, compose, replay, cmd: () => cmd.dispatchEvent(new Event("click")),
    tab: () => tab.dispatchEvent(new Event("click")), win };
}

it("Safari 拼音先删除预编辑再插入选词，晚几轮才来的 input 也只提交一次", () => {
  const { fire, compose, edit, out, field } = keyboard();
  fire("compositionstart");
  compose("n");
  compose("ni");
  edit("", "deleteCompositionText");
  edit("你", "insertFromComposition");
  expect(out).toEqual([]);
  fire("compositionend", { data: "你" });
  for (const delay of [0, 1, 5000]) {
    vi.advanceTimersByTime(delay);
    edit("你", "insertText", "你");
  }
  expect(out).toEqual([text("你")]);
  expect(field.value).toBe(seat + "你");
  edit("你你", "insertText", "你");
  expect(out).toEqual([text("你"), text("你")]);
});

it("Safari 英文候选整词替换，连续选相同的词可以追加", () => {
  const { edit, replay, out, field } = keyboard();
  for (const c of "hel") edit(field.value.slice(1) + c, "insertText", c);
  edit("hello", "insertReplacementText");
  expect(out).toEqual(["h", "e", "l", "lo"].map(text));
  edit("hellohello", "insertReplacementText", "hello");
  expect(replay()).toBe("原文hellohello");
});

it("iOS 听写可只有 beforeinput/input，多轮改写和相同终稿与远端一致", () => {
  const { edit, replay, field } = keyboard();
  for (const phrase of ["明", "明天刮风", "明天下雨", "明早有雨。", "明早有雨。"]) {
    edit(phrase);
    expect(replay()).toBe("原文" + phrase);
    expect(field.value).toBe(seat + phrase);
  }
});

it("Android Chrome 英文 Gboard 整词组字、改写和结束后补空格", () => {
  const { fire, key, compose, edit, out, replay } = keyboard();
  key("Process", 229);
  fire("compositionstart");
  compose("h"); compose("he"); compose("helo"); compose("hel");
  expect(out).toEqual([]);
  compose("hello");
  fire("compositionend", { data: "hello" });
  expect(out).toEqual([text("hello")]);
  edit("hello ", "insertText", " ");
  expect(replay()).toBe("原文hello ");
});

it("Android 中文可以直接提交，也可以在最后一次 input 后只结束组字", () => {
  const { fire, compose, edit, out } = keyboard();
  edit("你好");
  fire("compositionstart");
  compose("你好ni"); compose("你好你好");
  fire("compositionend", { data: "你好" });
  expect(out).toEqual([text("你好"), text("你好")]);
});

it("已提交的组合表情、肤色和重音各退一格，绝不多退", () => {
  const { edit, replay, out } = keyboard();
  edit("👨‍👩‍👧‍👦👍🏽e\u0301");
  edit("👨‍👩‍👧‍👧👍🏼é", "insertReplacementText");
  expect(out.slice(1)).toEqual([back, back, back, text("👨‍👩‍👧‍👧👍🏼é")]);
  edit("", "deleteContentBackward");
  expect(replay()).toBe("原文");
});

it("空框支持长按、软键盘只删占位字，重复通知不会多删", () => {
  const { field, fire, key, out, edit } = keyboard();
  edit("a");
  edit("", "deleteContentBackward");
  for (let i = 0; i < 4; ++i) {
    key("Backspace", 229);
    field.value = "";
    fire("input", { inputType: "deleteContentBackward" });
    expect(field.value).toBe(seat);
    fire("input", { inputType: "deleteContentBackward" });
    expect(key("Backspace")).toBe(false);
  }
  expect(out).toEqual([text("a"), ...Array(9).fill(back)]);
});

it("选词回车无论走按键还是软键盘换行都不误发，抬键后能换行", () => {
  const { fire, compose, key, edit, out } = keyboard();
  fire("compositionstart");
  compose("好");
  fire("compositionend", { data: "好" });
  expect(key("Enter")).toBe(false);
  fire("keyup", { key: "Enter" });
  key("Enter");
  for (const type of ["insertLineBreak", "insertParagraph"]) {
    fire("compositionstart");
    compose("好");
    fire("compositionend", { data: "好" });
    edit("好\n", type);
    edit("\n", type);
  }
  expect(out).toEqual([text("好"), enter, text("好"), enter, text("好"), enter]);
});

it("整段粘贴有多种换行，换行前的字不再退", () => {
  const { edit, field, out, replay } = keyboard();
  edit("a\rb\r\nc\n末尾", "insertFromPaste");
  expect(field.value).toBe(seat);
  expect(out).toEqual([text("a"), enter, text("b"), enter, text("c"), enter, text("末尾")]);
  edit("新");
  expect(replay()).toBe("原文a\nb\nc\n末尾新");
});

it.each(["Enter", "Tab", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Escape", "Delete"])(
  "%s 之后不再退之前的字", name => {
    const { key, edit, out, field } = keyboard();
    edit("abc");
    expect(key(name)).toBe(false);
    expect(field.value).toBe(seat);
    edit("d");
    expect(out).toEqual([text("abc"), { k: "key", key: name }, text("d")]);
  },
);

it("自动改正不带也不消耗修饰键，主动删除照旧发快捷键", () => {
  const { edit, cmd, key, out, field, fire } = keyboard();
  edit("cat");
  cmd();
  fire("input", { inputType: "deleteContentBackward" });
  edit("car", "insertReplacementText");
  expect(out).toEqual([text("cat"), back, text("r")]);
  edit("ca", "deleteContentBackward");
  expect(field.value).toBe(seat);
  edit("abc");
  cmd();
  key("Backspace");
  expect(field.value).toBe(seat);
  edit("x");
  expect(out.slice(3)).toEqual([{ ...back, mods: ["cmd"] }, text("abc"), { ...back, mods: ["cmd"] }, text("x")]);
});

it("快捷键条支持一次和锁定，快捷键之后从空框开始", () => {
  const { edit, cmd, tab, field, out } = keyboard();
  edit("abc");
  cmd(); tab();
  expect(field.value).toBe(seat);
  edit("a");
  cmd(); cmd();
  edit("ac");
  expect(field.value).toBe(seat);
  edit("v");
  cmd();
  edit("v");
  expect(out).toEqual([text("abc"), { k: "key", key: "Tab", mods: ["cmd"] }, text("a"),
    { k: "key", key: "c", mods: ["cmd"] }, { k: "key", key: "v", mods: ["cmd"] }, text("v")]);
});

it("远端光标或连接变化时立即断开历史，拼字中则延迟清空，保留选好的字", () => {
  const { kb, edit, field, compose, fire, out, tab } = keyboard();
  edit("abc");
  kb.endSegment();
  expect(field.value).toBe(seat);
  edit("d");
  fire("compositionstart");
  compose("dni");
  kb.endSegment();
  tab();
  expect(field.value).toBe(seat + "dni");
  expect(out).toEqual([text("abc"), text("d"), { k: "key", key: "Tab" }]);
  compose("d你");
  fire("compositionend", { data: "你" });
  expect(field.value).toBe(seat);
  edit("a");
  expect(out.slice(3)).toEqual([text("你"), text("a")]);
});

it("拼字取消不会转发拼音，键盘关闭后延迟来的事件不发", () => {
  const { kb, edit, field, compose, fire, out } = keyboard();
  edit("old");
  fire("compositionstart");
  compose("oldni");
  edit("old", "deleteCompositionText");
  fire("compositionend", { data: "" });
  fire("compositionstart");
  compose("oldni");
  kb.close();
  fire("compositionend", { data: "你" });
  expect(field.value).toBe(seat);
  expect(out).toEqual([text("old")]);
  kb.toggleFromClick();
  edit("新");
  expect(out).toEqual([text("old"), text("新")]);
});

it("安卓键盘高度恢复时收起，清空历史和锁定修饰键", () => {
  const { kb, win, field, edit, cmd, out } = keyboard();
  edit("old");
  cmd(); cmd();
  win.innerHeight = 400;
  win.dispatchEvent(new Event("resize"));
  expect(kb.isOpen()).toBe(true);
  win.innerHeight = 800;
  win.dispatchEvent(new Event("resize"));
  expect(kb.isOpen()).toBe(false);
  expect(field.value).toBe(seat);
  kb.toggleFromClick();
  edit("a");
  expect(out).toEqual([text("old"), text("a")]);
});

it("限制整段回退量，长文本拼字期间不截断，提交后按 UTF-16 分段再清空", () => {
  const { edit, field, compose, fire, out, replay } = keyboard();
  edit("a".repeat(199) + "🧑🏽‍💻");
  edit("b".repeat(2001), "insertReplacementText");
  expect(out.filter(m => m.k === "key")).toEqual(Array(200).fill(back));
  expect(replay()).toBe("原文" + "b".repeat(2001));
  expect(field.value).toBe(seat);
  const long = "c".repeat(1999) + "😀";
  fire("compositionstart");
  compose(long);
  expect(field.value).toBe(seat + long);
  fire("compositionend", { data: long });
  expect(out.slice(203)).toEqual([text("c".repeat(1999)), text("😀")]);
  expect(field.value).toBe(seat);
});

it("换屏时旧词被输入法整段改写，只发新词且不退旧位置的字", () => {
  const { kb, edit, fire, compose, out, field } = keyboard();
  edit("错词");
  fire("compositionstart");
  compose("xin");
  kb.endSegment();
  expect(field.value).toBe(seat + "xin");
  compose("新词");
  fire("compositionend", { data: "新词" });
  expect(out).toEqual([text("错词"), text("新词")]);
  expect(field.value).toBe(seat);
});

it("断开连接时没有收到 compositionend，重新打开键盘仍可输入", () => {
  const { kb, edit, fire, compose, out, field } = keyboard();
  edit("old");
  fire("compositionstart");
  compose("oldni");
  kb.close();
  kb.toggleFromClick();
  expect(field.value).toBe(seat);
  edit("new");
  expect(out).toEqual([text("old"), text("new")]);
});

it("长句听写中途改开头，终稿补标点", () => {
  const { edit, field, replay } = keyboard();
  const part = "语".repeat(119), phrase = "新" + part;
  for (const value of ["旧" + part, phrase, phrase.repeat(2), phrase.repeat(3), phrase.repeat(3) + "。"]) {
    edit(value);
    expect(replay()).toBe("原文" + value);
    expect(field.value).toBe(seat + value);
  }
});

for (const n of [5, 120]) {
  it("语音键盘核对光标前的初稿再替换 " + n, () => {
    const { edit, field, replay } = keyboard();
    const draft = "初".repeat(n), final = draft + "。";
    edit(draft);
    if (field.value.endsWith(draft)) {
      for (let i = n - 1; i >= 0; i--) edit(draft.slice(0, i), "deleteContentBackward");
    }
    edit(field.value.slice(1) + final);
    expect(replay()).toBe("原文" + final);
  });

  it("语音键盘组字到终稿只提交一次 " + n, () => {
    const { compose, fire, replay } = keyboard();
    const draft = "初".repeat(n), final = draft + "。";
    fire("compositionstart");
    compose(draft);
    expect(replay()).toBe("原文");
    compose(final);
    fire("compositionend", { data: final });
    expect(replay()).toBe("原文" + final);
  });
}

it("跳过 201 字改写后只追加，连续删除不越界", () => {
  const { edit, out, replay } = keyboard();
  const old = "旧".repeat(200) + "🇨", next = "新".repeat(220);
  edit(old);
  edit(next);
  expect(out).toEqual([text(old)]);
  edit(next + "。");
  expect(out).toEqual([text(old), text("。")]);
  edit(next);
  edit(next + "🇳");
  expect(replay()).toBe("原文" + old + "🇳");
  for (let n = next.length; n >= 0; n--) edit(next.slice(0, n), "deleteContentBackward");
  expect(replay()).toBe("原文");
});

it("保留恰好 2000 个 UTF-16 单元，超出只发新增再清空", () => {
  const { field, edit, fire, replay } = keyboard();
  const full = "🐟".repeat(1000);
  edit(full);
  expect(field.value).toBe(seat + full);
  edit(full + "。");
  fire("input");
  expect(field.value).toBe(seat);
  expect(replay()).toBe("原文" + full + "。");
});

it("游戏字母逐次送出并清空，关掉后保留输入法上下文", () => {
  let enabled = true;
  const { edit, out, field } = keyboard(() => enabled);
  for (const letter of "wasdw") {
    edit(letter);
    expect(out.at(-1)).toEqual(text(letter));
    expect(field.value).toBe(seat);
  }
  enabled = false;
  edit("a");
  expect(field.value).toBe(seat + "a");
  edit("abc", "insertFromPaste");
  expect(out).toEqual([..."wasdwa", "bc"].map(text));
});
