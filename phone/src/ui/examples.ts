import { button, panel, t, type Word } from "./base";
export function examples(back: () => void) {
  const d = panel(t("查看演示"), back);
  const views: [
    Word,
    string
  ][] = [
    ["连接状态", "demo&state=flow"], ["待确认", "demo&asks=1&many=1"], ["选择题", "demo=choice"],
    ["多选", "demo=multi"], ["长命令", "demo&asks=long"], ["从电脑查看", "demo&asks=desktop"],
    ["网络错误", "demo&error"], ["重新连接", "demo&state=reconnecting"], ["对话", "demo&count=300"],
  ];
  for (const [key, q] of views)
    d.append(button(t(key), () => {
      const params = new URLSearchParams(q);
      params.set("lang", document.documentElement.lang.startsWith("en") ? "en" : "zh");
      location.assign(location.pathname + "?" + params);
    }, "choice"));
}
