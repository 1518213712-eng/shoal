import type { LocalInput } from "../pointer";
import { close, el, panel, t, tile, type Glyph, type Word } from "./base";
import { can, client } from "./api";
import { powerRow } from "./power";
export function shortcuts() {
  const d = panel(t("快捷动作")), grid = el("div", "shortcuts");
  const actions: [
    Word,
    Glyph,
    LocalInput
  ][] = [
    ["聚焦搜索", "search", { k: "key", key: "Space", mods: ["cmd"] }],
    ["调度中心", "windows", { k: "key", key: "ArrowUp", mods: ["ctrl"] }],
    ["切换应用", "side", { k: "key", key: "Tab", mods: ["cmd"] }],
    ["截图", "camera", { k: "key", key: "3", mods: ["cmd", "shift"] }]
  ];
  if (can("desk")) actions.push(
    ["减小音量", "quiet", { k: "media", key: "quieter" }],
    ["增大音量", "loud", { k: "media", key: "louder" }],
    ["静音", "mute", { k: "media", key: "mute" }],
    ["播放或暂停", "play", { k: "media", key: "play" }],
    ["上一首", "prev", { k: "media", key: "prev" }],
    ["下一首", "next", { k: "media", key: "next" }]
  );
  for (const [label, key, msg] of actions)
    grid.append(tile(label, key, () => { close(); client.sendInput(msg); }));
  d.append(grid);
  if (can("power")) d.append(el("hr"), powerRow("shortcuts", tile));
}
