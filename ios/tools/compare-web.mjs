// 仅在复用的验收模拟器打开已构建的演示页。互传没有独立网址，按页面入口进入。
import { execFileSync } from "node:child_process";
import { readFile, mkdir } from "node:fs/promises";
import { createServer } from "node:http";
import { setTimeout as wait } from "node:timers/promises";
const id = process.env.SHOAL_SIMS;
const folder = "dist/ios/look/three/safari";
const run = (...args) => execFileSync("xcrun", ["simctl", ...args], { encoding:"utf8", timeout:20000 });
if (!id || !run("list","devices").split("\n").some(line=>line.includes("shoal-three") && line.includes(id))) throw Error("设备不匹配");
await mkdir(folder,{recursive:true});
const srv = createServer(async (req,res)=>{
  const url = new URL(req.url, "http://localhost/");
  const file = url.pathname.slice(1) || "index.html";
  const type = {html:"text/html;charset=utf-8",js:"text/javascript",css:"text/css",woff2:"font/woff2",png:"image/png"}[file.split(".").pop()];
  try {
    if (!type || !/^(f\/)?[\w-]+\.\w+$/.test(file)) throw Error();
    let body = await readFile("phone/dist/"+file);
    if(file==="index.html" && url.searchParams.has("carry")) {
      body = body.toString().replace("</body>",'<script>setTimeout(()=>document.querySelector(".side-foot button:nth-child(2)")?.click(),1200)</script></body>');
    }
    res.writeHead(200, {"Content-Type":type}).end(body);
  } catch { res.writeHead(404).end(); }
});
await new Promise(ok=>srv.listen(0,"127.0.0.1",ok));
try {
  const theme = process.argv[2];
  const pages = process.argv.slice(3);
  for(const page of pages.length ? pages : ["chat","sidebar","menu","ask","composer","computer","settings","transfer"]) {
    const state = page==="transfer"?"sidebar&carry=1":page==="ask"?"ask&asks=1":page;
    run("openurl",id,"http://127.0.0.1:"+srv.address().port+"/?demo&lang=zh&water=abyss&theme="+theme+"&page="+state);
    await wait(page==="chat"?7800:4500);
    run("io",id,"screenshot",folder+"/"+page+"-"+theme+".png");
    console.log(theme,page);
  }
} finally { srv.close(); }
