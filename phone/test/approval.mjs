// 在真实排版里验证待确认卡。用临时配置的空白页，不连接网关。
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {build} from "esbuild";
import {CdpClient,evalIn,launchChrome} from "./chrome.mjs";

const root=path.resolve(process.argv[2] ?? ".","phone/src");
const bundle=await build({
  stdin:{contents:`
    import {AskDeck} from "./asks";
    import {TEXT} from "./text";
    const el=s=>document.querySelector(s);
    let state, gone=0;
    const sent=[];
    const deck=new AskDeck(el("#ask-bar"),el("#ask-track"),TEXT.zh,{
      onExpand(){},onGone(){gone++},answerState(){return state},answer(id){sent.push(id);return false}
    });
    const area="天气小站（工作/天气）", prefix="echo hello\\n".repeat(18);
    function show(id,title,extra={}) {
      deck.update([{id,title,area,task:"打包",talk:"one",who:"Codex",...extra}],true,TEXT.zh);
    }
    function count(total) {
      const title=el(".ask-title"), body=el(".ask-body");
      const height=parseFloat(getComputedStyle(title).lineHeight);
      const visible=Math.floor((body.getBoundingClientRect().bottom-title.getBoundingClientRect().top+0.5)/height);
      const label=el(".ask-more").textContent;
      return Number(label.match(/\\d+/)?.[0] ?? 0)===total-visible;
    }
    window.check=async()=>{
      const checks={};
      for(const n of [12,42,102]){
        show(String(n),Array(n).fill("x").join("\\n"),{detail:"y"});
        checks["mixed."+n]=count(n+1);
      }
      show("a",prefix+"1");
      show("b",prefix+"2");
      checks.prefix=el(".ask-title").textContent===prefix+"2" && count(19);
      const long="same ".repeat(160);
      show("c",long+"1");
      show("d",long+"2");
      const title=el(".ask-title");
      checks.soft=title.textContent===long+"2" && count(Math.round(title.getBoundingClientRect().height/parseFloat(getComputedStyle(title).lineHeight)));
      const target="天气小站".repeat(32)+"（工作/天气）";
      show("e","build",{area:target});
      await new Promise(resolve=>setTimeout(resolve,430));
      const button=el(".ask-head .ask-target");
      checks.heading=button?.textContent===target && button.clientWidth>30 && button.scrollWidth<=button.clientWidth+1;
      let full;
      window.alert=name=>full=name;
      button?.click();
      checks.full=full===target;
      for(const scope of ["talk","always"]){
        el(".ask-keep").click();
        el('[data-scope="'+scope+'"]')?.click();
        checks[scope]=!!el(".ask-confirm") && el(".ask-menu").textContent.includes("工作/天气");
        el(".ask-cancel")?.click();
      }
      const status=()=>el(".ask-status").textContent;
      const visible=()=>el(".ask-allow").getClientRects().length>0;
      const card=()=>deck.cards[0];
      const detail="npm test -- forecast ".repeat(45);
      show("save","核对七天预报",{detail});
      const n=card().serial;
      el(".ask-more").click();
      show("save","核对七天预报",{detail,busy:true});
      checks.processing=status()==="正在处理" && !visible() && card().open && card().serial===n;
      el(".ask-more").click();
      checks.read=!card().open;
      state={saving:"failed"};
      show("save","核对七天预报",{detail});
      checks.retry=status()==="没存上，请再选一次" && visible() && card().serial===n;
      const more=el(".ask-more");
      checks.retryMore=more.getClientRects().length>0 && !card().open;
      more.click();
      checks.retryOpen=card().open && visible();
      state={ok:true,until:Date.now()-1};
      show("save","核对七天预报",{detail});
      checks.timeout=status()==="还没收到结果，可以再点一次" && visible();
      state={ok:true,until:0};
      show("save","核对七天预报",{detail});
      checks.lost=status()==="没送到，请再点一次" && visible();
      state=undefined;
      show("save","核对七天预报",{detail,busy:true});
      Object.defineProperty(document,"hidden",{value:true,configurable:true});
      deck.reconcile(new Set());
      deck.update([],true,TEXT.zh);
      delete document.hidden;
      show("save","核对七天预报",{detail,busy:true});
      checks.resume=card().serial===n && status()==="正在处理";
      gone=0;
      deck.update([],true,TEXT.zh);
      checks.removed=gone===0;
      const a={id:"one",talk:"t",who:"Codex",title:"build"}, b={...a,id:"two"};
      const busy={...a,busy:true};
      const list=(...rows)=>deck.update(rows,true,TEXT.zh);
      list(a,b);
      await new Promise(resolve=>setTimeout(resolve,500));
      const allow=card().parts.allow;
      const down=()=>allow.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,isPrimary:true}));
      const up=()=>allow.dispatchEvent(new MouseEvent("click",{bubbles:true,detail:1}));
      down(); list(busy,b); list(a,b); up();
      checks.sameBusy=sent.length===0;
      down(); list(a,{...b,busy:true}); up();
      checks.otherBusy=sent.join()==="one";
      checks.mixed=deck.count([busy,b])==="1 条等你确认" &&
        deck.count([busy,{...b,question:true}])==="1 条等你回答";
      checks.allBusy=deck.count([busy,{...b,busy:true}])==="2 条正在处理";
      return checks;
    };
  `,resolveDir:root},
  bundle:true,write:false,loader:{".png":"dataurl",".svg":"dataurl"}
});
const css=["style.css","look/look.css"].map(f=>fs.readFileSync(path.join(root,f),"utf8")).join("\n");
const dir=fs.mkdtempSync(path.join(os.tmpdir(),"shoal-approval-"));
let chrome,cdp;
try{
  chrome=await launchChrome(dir,["--disable-background-networking"]);
  cdp=new CdpClient(chrome.wsUrl);await cdp.connect();
  const {targetId}=await cdp.send("Target.createTarget",{url:"about:blank"});
  const {sessionId:sid}=await cdp.send("Target.attachToTarget",{targetId,flatten:true});
  await cdp.send("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:"reduce"}]},sid);
  for(const width of [320,390]){
    await cdp.send("Emulation.setDeviceMetricsOverride",{mobile:true,width,height:800,deviceScaleFactor:2},sid);
    const checks=await evalIn(cdp,sid,`
      document.head.innerHTML='<meta name="viewport" content="width=device-width,initial-scale=1"><style></style>';
      document.querySelector("style").textContent=${JSON.stringify(css)};
      document.body.innerHTML='<div id="app" data-page="0"><section id="ask-bar" class="ask-bar"><div id="ask-track" class="ask-track" style="white-space:pre-line"></div></section></div>';
      ${bundle.outputFiles[0].text}
      check();
    `);
    console.log(width,checks);
    assert.ok(Object.values(checks).every(Boolean));
  }
}finally{
  cdp?.close();
  if(chrome && chrome.proc.exitCode===null)await new Promise(resolve=>{chrome.proc.once("exit",resolve);chrome.proc.kill()});
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:5});
}
