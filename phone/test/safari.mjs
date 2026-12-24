// 只服务手机构建产物，端口由内核分配。模拟器操作全部限定到本次新建的设备。
import http from "node:http";
import {mkdirSync} from "node:fs";
import {readFile} from "node:fs/promises";
import {execFileSync} from "node:child_process";
import {setTimeout as wait} from "node:timers/promises";
const run=(...args)=>execFileSync("xcrun",["simctl",...args],{encoding:"utf8",timeout:120000}).trim();
const server=http.createServer(async(req,res)=>{
  const name=new URL(req.url,"http://localhost").pathname;
  const file=name==="/"?"index.html":name.slice(1);
  const type={"js":"application/javascript","css":"text/css","html":"text/html; charset=utf-8","woff2":"font/woff2","png":"image/png","webmanifest":"application/manifest+json"}[file.split(".").pop()];
  if(!type||! /^(f\/)?[\w-]+\.\w+$/.test(file))return res.writeHead(404).end();
  try {
    const data=await readFile(new URL("../dist/"+file,import.meta.url));
    if(file==="phone.js")arrive?.();
    res.writeHead(200,{"Content-Type":type,"Cache-Control":"public,max-age=300"}).end(data);
  }catch{res.writeHead(404).end();}
});
await new Promise(ok=>server.listen(0,"127.0.0.1",ok));
const out="dist/pocket/three/";
mkdirSync(out,{recursive:true});
const address=(theme,page)=>"http://127.0.0.1:"+server.address().port+"/?demo&lang=zh&water=abyss&theme="+theme+"&page="+page+(page==="ask"?"&asks=1":"");
let device,arrive;
const opened=new Promise(ok=>arrive=ok);
try {
  device=run("create","shoal-web-"+process.pid,"com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro","com.apple.CoreSimulator.SimRuntime.iOS-27-2");
  run("boot",device);
  run("bootstatus",device);
  const pages=["chat","menu","sidebar","ask","composer","computer","settings","transfer"];
  // 新模拟器头一次开 Safari 很慢，等它真来取脚本再计时
  run("openurl",device,address("dark","chat"));
  await opened;
  await wait(9000);
  for(const theme of ["dark","light"]) for(const page of pages){
    run("openurl",device,address(theme,page));
    await wait(5200);
    run("io",device,"screenshot",out+"safari-"+(theme==="light"?"day-":"")+page+".png");
  }
} finally {
  server.close();
  if(device){
    try{run("shutdown",device);}finally{run("delete",device);}
    console.log("sim deleted",!run("list","devices").includes(device));
  }
}
