import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { it, expect } from "vitest";
import { preview } from "./preview";
it("只读本项目普通 UTF-8 文档，限制大小，软链接和敏感文件也检查实际目标", async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(),"preview-")), root = path.join(folder,"项目");
  fs.mkdirSync(root);
  try {
    const file = (s:string) => path.join(root,s);
    fs.writeFileSync(file("一 份.md"),"标题");
    expect(await preview(root,"一 份.md")).toEqual({path:file("一 份.md"),text:"标题"});
    fs.writeFileSync(file("../外部.md"),"");
    fs.writeFileSync(file("credentials.json"),"");
    fs.symlinkSync(file("../外部.md"),file("跳出.md"));
    fs.symlinkSync(file("credentials.json"),file("普通.md"));
    for (const p of ["跳出.md","普通.md","../外部.md",".secret.md","run.exe","auth/credentials.json"]) expect(await preview(root,p)).toEqual({problem:"outside"});
    expect(await preview(undefined,file("一 份.md"))).toEqual({problem:"outside"});
    fs.writeFileSync(file("data.txt"),Buffer.from([0,1,2]));
    expect(await preview(root,"data.txt")).toEqual({problem:"binary"});
    fs.truncateSync(file("data.txt"),262145);
    expect(await preview(root,"data.txt")).toEqual({problem:"large"});
    expect(await preview(root,"不存在.md")).toEqual({problem:"missing"});
  } finally { fs.rmSync(folder,{recursive:true,force:true}); }
});
