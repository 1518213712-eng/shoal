import { build } from 'esbuild'
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync, createReadStream, rmSync, mkdtempSync } from 'node:fs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { resolve } from 'node:path'

const dir=resolve('dist/douyin'), work=dir+'/work'
mkdirSync(work,{recursive:true})
const {frames,bars,cues}=JSON.parse(readFileSync('site/tools/score/cues.json')).douyin
const cover=process.argv[2]==='cover'
const preview=!cover&&process.argv[2]!=='final'
const bundle=await build({entryPoints:['site/tools/douyin/scene.js'],bundle:true,write:false,
 loader:{'.png':'dataurl','.svg':'dataurl','.webp':'dataurl','.ttf':'dataurl'}})
const server=createServer((req,res)=>{
 const path=req.url
 if(path==='/')return res.end('<!DOCTYPE html><meta charset=utf-8><script src="/app.js"></script>')
 if(path==='/app.js')return res.end(bundle.outputFiles[0].contents)
 if(/^\/(?:tall|phone|quota-tall)-zh\/\d{6}\.jpg$/.test(path)){
   return createReadStream('dist/take'+path).on('error',()=>res.writeHead(404).end()).pipe(res)
 }
 res.writeHead(404).end()
})
server.listen(0,'127.0.0.1')
await once(server,'listening')
const base='http://127.0.0.1:'+server.address().port
const profile=mkdtempSync(work+'/chrome-')
const chrome=spawn(process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
 ['--headless=new',...(process.env.LOCAL_CHROME_NO_SANDBOX==='1'?['--no-sandbox']:[]),'--no-first-run','--no-default-browser-check','--disable-background-networking','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:['ignore','ignore','pipe']})
let ws,encoder
try{
 let err=''
 const host=await new Promise((ok,bad)=>{
  chrome.stderr.on('data',chunk=>{err+=chunk;let m=err.match(/DevTools listening on ws:\/\/([^/]+)/);if(m)ok(m[1])})
  chrome.on('exit',()=>bad(Error(err.slice(-500))))
 })
 const tabs=await (await fetch('http://'+host+'/json/list')).json()
 ws=new WebSocket(tabs.find(t=>t.type==='page').webSocketDebuggerUrl)
 await once(ws,'open')
 let id=0
 const call=(method,params)=>new Promise((ok,bad)=>{
   ws.onclose=()=>bad(Error('closed '+err.slice(-300)));ws.onmessage=e=>{let msg=JSON.parse(e.data);if(msg.method==='Inspector.targetCrashed')bad(Error(err.slice(-500)));if(msg.id===id)msg.error?bad(Error(msg.error.message)):ok(msg.result)}
   ws.send(JSON.stringify({id:++id,method,params}))
 })
 const run=async expression=>{
  const r=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true})
  if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text)
  return r.result.value
 }
 await call('Page.navigate',{url:base})
 for(let tries=0;!await run('!!window.start');tries++){
  if(tries>160)throw Error(err.slice(-600))
  await new Promise(r=>setTimeout(r,60))
 }
 await run('start('+Number(preview?0.5:1)+')')
 const picks=bars.flatMap(({start})=>[start+5,start+36]).concat([0,16,29,45,55,154,245,252,265,490,518,538,686,699,728,812,820,882,996,1080,1100,1119])
 const list=preview?(process.argv[3]?.split(',').map(Number)??picks):Array.from({length:frames},(_,i)=>i)
 const rgba=async i=>Buffer.from(await run('draw('+i+')'),'base64')
 if(!preview)writeFileSync(dir+'/封面.jpg',await rgba(-1))
 if(!preview&&!cover){
   const cuts=[...new Set([...bars.map(b=>b.start),...cues.filter(c=>['shark','choice','handoff','slam','shatter'].includes(c.type)).map(c=>c.frame)])].sort((a,b)=>a-b)
   encoder=spawn('ffmpeg',['-hide_banner','-loglevel','error','-y','-f','image2pipe','-framerate','30','-vcodec','mjpeg','-i','pipe:0',
    '-vf','scale=in_range=pc:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p',
    '-c:v','libx264','-threads','4','-preset','fast','-profile:v','high','-b:v','14M','-minrate','14M','-maxrate','14M','-bufsize','14M','-x264-params','nal-hrd=cbr:scenecut=0',
    '-force_key_frames',cuts.map(f=>(f/30).toFixed(6)).join(','),'-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709',work+'/v.mp4'],{stdio:['pipe','ignore','inherit']})
 }
 for(const i of cover?[]:list){
   const jpg=await rgba(i)
   if(preview||picks.includes(i))writeFileSync(work+'/'+(preview?'p':'f')+i+'.jpg',jpg)
   if(!preview&&!encoder.stdin.write(jpg))await once(encoder.stdin,'drain')
   if(i%112===0)console.log('frame',i)
 }
 if(encoder){
  encoder.stdin.end()
  if((await once(encoder,'exit'))[0])throw Error('encode')
  await import('./mux.mjs')

 }
} finally{
 ws?.close();chrome.kill();if(chrome.exitCode===null&&!chrome.signalCode)await once(chrome,'exit')
 server.closeAllConnections();server.close()
 rmSync(profile,{recursive:true,force:true,maxRetries:4})
}
