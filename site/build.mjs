// 编译官网，只复制页面真正引用的影片、截图和字体。缺失素材由页面占位，不阻断构建。
import { cp, copyFile, mkdir, readFile, stat, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
const here=path.dirname(fileURLToPath(import.meta.url)), root=path.resolve(here,".."), at=(...p)=>path.join(here,...p);
const exists=p=>stat(p).then(()=>true,()=>false);
const opts={entryPoints:[at("src/main.ts")],outdir:at("dist"),entryNames:"main",bundle:true,format:"iife",platform:"browser",target:["chrome130","safari17"],minify:!process.argv.includes("--watch"),legalComments:"none",logLevel:"warning",sourcemap:false,loader:{".png":"file",".svg":"file",".webp":"file",".woff2":"file"},assetNames:"img/[name]",publicPath:""};
async function copyIf(src,dst){if(await exists(src)){await mkdir(path.dirname(dst),{recursive:true});await cp(src,dst,{recursive:true});return true}return false}
// 字幕直接写进网页：双击 index.html 打开时浏览器不许再去读别的文件
async function captions(file){
  if(!(await exists(file)))return [];
  const sec=v=>v.trim().split(/\s/)[0].split(":").reduce((n,x)=>n*60+Number(x),0);
  return (await readFile(file,"utf8")).split(/\n\s*\n/).map(b=>b.trim().split("\n")).filter(l=>l[0].includes("-->")).map(l=>{const [a,b]=l[0].split("-->");return [sec(a),sec(b),l.slice(1).join(" ").trim()]});
}
async function media(){
  const out=at("dist/media"); await mkdir(out,{recursive:true});
  const film={},words={}; await copyIf(at("media/icon.webp"),path.join(out,"icon.webp"));
  for(const cut of ["wide","tall"])for(const l of ["zh","en"]){const base=`${cut}-${l}`;film[base]=await copyIf(at("media/film",`${base}.mp4`),path.join(out,"film",`${base}.mp4`)); await copyIf(at("media/film",`${base}.vtt`),path.join(out,"film",`${base}.vtt`)); await copyIf(at("media/film",`${base}-poster.webp`),path.join(out,"film",`${base}-poster.webp`));}
  for(const shot of ["team","ask","table","quota","phone"])for(const l of ["zh","en"])for(const th of ["black","white"])await copyIf(at("media/shots",`${shot}-${l}-${th}.webp`),path.join(out,"shots",`${shot}-${l}-${th}.webp`));
  for(const k of Object.keys(film))words[k]=await captions(at("media/film",`${k}.vtt`));
  return {film,words};
}
await rm(at("dist"),{recursive:true,force:true}); await mkdir(at("dist"),{recursive:true}); await build(opts); const {film,words}=await media();
const license=await readFile(path.join(root,"app/src/ascii-sharks/LICENSE"),"utf8"); const release=JSON.parse(await readFile(at("release.json"),"utf8")); let html=await readFile(at("index.html"),"utf8"); html=html.replace("/*MEDIA*/",`window.MEDIA=${JSON.stringify({film,words})};window.RELEASE=${JSON.stringify(release)};`); html=html.replace("</head>",`<!-- ascii-sharks license\n${license.replaceAll("--","- -")}\n-->\n</head>`); await writeFile(at("dist/index.html"),html); await copyFile(path.join(root,"app/src/ascii-sharks/LICENSE"),at("dist/LICENSE-ascii-sharks.txt"));
for (const file of ["ShoalSerif-OFL.txt", "JetBrainsMono-OFL.txt"]) {
  await copyFile(path.join(root, "app/fonts", file), at("dist", file));
}
await copyFile(at("fonts/NotoSansSC-OFL.txt"), at("dist/NotoSansSC-OFL.txt"));
console.log(`site 已编到 site/dist（影片 ${Object.values(film).filter(Boolean).length}/4）`);
