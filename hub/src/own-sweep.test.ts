import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { sweep } from "./own";

const inspect = vi.hoisted(()=>vi.fn());
vi.mock("node:child_process", async (load) => ({ ...await load<typeof import("node:child_process")>(), execFileSync:inspect }));
afterEach(()=>{ vi.restoreAllMocks(); inspect.mockReset(); });

it("只处理启动时间相符的记录，跳过错乱数据、已重用的 PID 和无法核对的进程",()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"shoal-sweep-"));
  const list=path.join(dir,"pids.json");
  const time=Date.UTC(2026,10,1,9,30,0);
  const kill=vi.spyOn(process,"kill").mockReturnValue(true);
  const root=process.pid+310000;
  try {
    fs.writeFileSync(list,JSON.stringify([
      null,[0,time],[process.pid,time],[-1,time],[root+1,time-3600000],[root+2,time],
      [root+3,""],[root,time],[root,time],[root+4,time]
    ]));
    inspect.mockImplementation((bin,args,options)=>{
      if (args[0]==="-axo") return [[root+5,root],[root+6,root+5],[root,root+6],[root+7,root]].map(pair=>pair.join(" ")).join("\n");
      if (args[3]===String(root+2)) throw Error("EPERM");
      if (args[3]===String(root+4)) return "unknown";
      if (bin !== "/bin/ps" || options.env?.TZ !== "UTC") return "";
      return "Sun Nov  1 09:30:00 2026\n";
    });
    expect(sweep(list)).toBe(1);
    expect(kill.mock.calls).toEqual([root+5,root+7,root+6,-root,root].map(pid=>[pid,"SIGKILL"]));
    expect(inspect).toHaveBeenCalledTimes(5);
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});

