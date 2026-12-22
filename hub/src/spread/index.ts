import path from "node:path";
import type { AppState, Harness, Lane, Member } from "../../../product/contract";
import { rules } from "../pool/dispatch";
import { update } from "./files";
import { installed, targets } from "./targets";

export function syncRules(home: string, dir: string, enabled: boolean, lanes: Lane[], members: Member[], created: Set<string>) {
  const result: NonNullable<AppState["spread"]> = [];
  const doc = path.join(dir, "dispatch.md").replace(home + "/", "~/");
  for (const who of Object.keys(targets) as Harness[]) {
    const relative = targets[who], file = relative ? "~/" + relative : "";
    const m = members.find(x => x.kind === "sub" && x.id === who);
    const write = enabled && m && installed(m);
    try {
      if (relative) update(path.join(home, relative), write ? rules(who, lanes, members, doc) : "", created);
      if (enabled && m) {
        const why = !write ? "没装命令行" : !relative ? "没查到它读哪个全局规则文件" : undefined;
        result.push({ who, file, ok: !why, why });
      }
    } catch {
      result.push({ who, file, ok: false, why: write ? "无法更新全局规则文件" : "无法删除分工表段落" });
    }
  }
  return result;
}
