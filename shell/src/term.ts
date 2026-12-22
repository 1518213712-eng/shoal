// 把对话里的一条命令放进「终端」运行。走一次性的 .command 文件：不用申请控制别的应用的权限，命令也原样交过去，不经过按键模拟。
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";

/** 看不见的字符、改变文字方向的字符会让显示的和运行的不是一回事，有就不跑。 */
const HIDDEN = /[\0-\x08\x0b-\x1f\x7f-\x9f\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/;
export const fits = (v: unknown): v is string => typeof v === "string" && !!v.trim() && v.length <= 8000 && !HIDDEN.test(v);
const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** 先打出来再运行；用 eval 整段交给 zsh，写错了也只是报错，窗口还留着能接着用。 */
export const script = (cmd: string, cwd: string) => `#!/bin/zsh -il
rm -f -- "$0"
setopt interactive_comments
cd -- ${quote(cwd)} || exit 1
SHOAL_CMD=${quote(cmd)}
print -r -- "$SHOAL_CMD"
print
eval "$SHOAL_CMD"
unset SHOAL_CMD
exec /bin/zsh -il
`;
export function keep(dir: string, cmd: string, cwd: string): string {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  // 没打开成的那几份没人删，顺手清掉
  for (const f of fs.readdirSync(dir)) if (/^shoal-\w+\.command$/.test(f) && Date.now() - fs.statSync(path.join(dir, f)).mtimeMs > 600000) fs.unlinkSync(path.join(dir, f));
  const at = path.join(dir, `shoal-${randomBytes(6).toString("hex")}.command`);
  fs.writeFileSync(at, script(cmd, cwd), { mode: 0o700, flag: "wx" });
  return at;
}
