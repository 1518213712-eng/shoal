// 说一句话，等它做完：按哪家的命令行分给对应的驱动。
import { t } from "../../../product/i18n";
import { isolate } from "./boundary";
import { approveClaude, APPROVE, runClaude } from "./claude";
import { geminiFlavor, grokFlavor, runAcp } from "./acp";
import { runCodex } from "./codex";
import { mcpRejected } from "./strictMcp";
import type { Bridge } from "./bridge";
import type { Plug, Run, RunOpts } from "./types";

export function startRun(o: RunOpts, bridge: Bridge): Run {
  const claude = o.launch.harness === "claude", codex = o.launch.harness === "codex";
  const refuse = (error?: string): Run => {
    o.launch.close();
    return { done: Promise.resolve(mcpRejected(error)), say: () => false, stop() {} };
  };
  const strict = o.strictMcp === true;
  if (strict && !claude && !codex) return refuse(t("这个命令行暂不支持发送前核验 MCP，任务未发送"));
  let run: Run, plug: Plug | undefined;
  let allowed = !strict;
  const verified = () => { allowed = true; };
  try {
    plug = bridge.plug({
      tools: claude ? [APPROVE, ...o.tools] : o.tools,
      call: async (name, args) => {
        if (!allowed) throw Error(t("本轮 MCP 尚未核验，无法调用工具"));
        return claude && name === APPROVE.name ? approveClaude(args, o) : o.on.call(name, args);
      },
    });
    o = isolate(o);
    run = claude ? runClaude(o, plug, verified) : codex ? runCodex(o, plug, verified) : runAcp(o, plug, bridge, o.launch.flavor ?? (o.launch.harness === "grok" ? grokFlavor(o.mode) : geminiFlavor));
  } catch (e) {
    plug?.close();
    if (strict) return refuse();
    o.launch.close();
    throw e;
  }
  return { ...run, done: run.done.finally(() => o.launch.close()) };
}
