import type { DeskTalk } from "../../../product/desk";
import { by, button, close, el, face, icon, menu, option, t, toast, tool } from "./base";
import { model } from "./model";
import { blocks, effortName, EFFORTS, fileName, fitting, hintText, stoppable } from "./facts";
import { call, can, desk, run } from "./api";
import { chooseFile, fileDrop } from "./transfer";
export type Draft = {
  text: string;
  files: string[];
  sending?: boolean;
  fast?: boolean;
};
export function composer(s: DeskTalk, draft: Draft, sent: (id: string) => void, fresh: () => void) {
  const input = el("textarea"), box = el("div", "compose"), attach = el("div", "attachments");
  input.rows = 1;
  input.value = draft.text;
  // 字放大或窗口窄的时候，长的那句会被切掉半截，换成短的
  function fitHint() {
    if (!input.clientWidth) return;
    const style = getComputedStyle(input), g = document.createElement("canvas").getContext("2d")!;
    g.font = style.fontSize + " " + style.fontFamily;
    const room = input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    input.placeholder = fitting(hintText(s), text => g.measureText(text).width, room);
    grow();
  }
  // 提示字也算进高度：字号调大以后没打字也要长高，不然字被切掉半截
  function grow() {
    input.style.height = "auto";
    input.style.height = input.scrollHeight + "px";
  }
  input.dataset.scroll = "";
  const boss=button("",()=>model(s,update,"总控"),"boss");
  boss.disabled=!!s.id;
  const split=button(t("分工模式"),()=>model(s,update,"分工模式"),"split");
  const thread=button(t("对话"),()=>{
    const d=menu(t("对话")), same=option("继续当前对话","chat",close);
    same.setAttribute("aria-pressed","true");
    d.append(same,option("新对话","plus",()=>{close();fresh();}));
  },"thread",t(s.id?"继续当前对话":"新对话"),...(s.id?[icon("down")]:[]));
  thread.disabled=!s.id;
  const fast=tool("快速","bolt",()=>run(async()=>{
    const next=!draft.fast;
    if(s.id) await call("talk.plan",{talk:s.id,fast:next});
    draft.fast=next; update();
  }));
  const shield=tool("权限","shield",()=>model(s,update,"权限")), usage=el("i","usage");
  const config = button(t("模型"), () => model(s, update), "config");
  const busy = () => s.state === "work" || s.state === "ask";
  const submit = button("", () => run(async () => {
    const text = input.value.trim(), files = [...draft.files];
    if (!text && !files.length) {
      if (stoppable(s))
        await call("talk.stop", { talk: s.id });
      else {
        input.focus();
        toast(t("用键盘上的麦克风说话"));
      }
      return;
    }
    if (draft.sending || blocks(s).length)
      return;
    const queued = busy();
    draft.sending = true;
    update();
    try {
      const { talk } = await call("talk.send", { project: s.project, to: s.id ? "same" : "new", talk: s.id || undefined, mode: s.mode ?? "solo", boss: s.who, model: s.model ?? "", effort: s.effort ?? "medium", fast:draft.fast, perm: s.perm === "bypass" ? "ask" : s.perm, text, files });
      draft.text = "";
      draft.files = [];
      input.value = "";
      if (queued)
        toast(t("已排队"));
      if (box.isConnected)
        sent(talk);
    }
    finally {
      draft.sending = false;
      update();
      document.dispatchEvent(new Event("draft"));
    }
  }), "tool submit");
  const pair=el("div","pair",boss,split,thread);
  function update() {
    const filled = !!(input.value.trim() || draft.files.length);
    input.readOnly = !!draft.sending;
    // 缺项目、缺 AI 时原因写在对话的位置，这里只管不让发
    submit.disabled = !!draft.sending || (filled || !stoppable(s)) && blocks(s).length > 0;
    const hint = hintText(s);
    if (input.getAttribute("aria-label") !== hint) { input.setAttribute("aria-label", hint); fitHint(); }
    grow();
    submit.setAttribute("aria-label", t(filled ? (busy() ? "排队发送" : "发送") : stoppable(s) ? "停止" : "语音输入"));
    submit.replaceChildren(!filled && stoppable(s) ? el("i","stop-mark") : icon(filled ? "send" : "mic"));
    const member=desk.members.find(m=>m.id===s.who);
    pair.hidden=!s.who;
    boss.replaceChildren(face(s.face),s.boss);
    boss.setAttribute("aria-label",t("总控"));
    split.disabled=!!s.id || !member?.lead;
    split.replaceChildren(icon("split"),t(s.mode==="split"?"分工":"单独做"));
    const bars=el("span","lv");
    const count=s.effort?EFFORTS.indexOf(s.effort)+1:0;
    for(let k=0;k<5&&count;k++) {
      const bar=el("i");
      bar.style.height=5+k*1.5+"px";bar.style.opacity=k<count?"1":".25"; bars.append(bar);
    }
    const name=member?.models.find(m=>m.id===s.model)?.name??s.model??t("模型");
    config.replaceChildren(el("span","",name),bars,icon("down"));
    config.setAttribute("aria-label",[name,effortName(s.effort)].filter(Boolean).join(" · "));
    fast.setAttribute("aria-pressed",String(!!draft.fast));
    usage.hidden=s.used==null || !s.cap;
    if(!usage.hidden) {
      const value=Math.min(100,100*s.used!/s.cap!)+"%";
      usage.style.setProperty("--used",value);
      usage.title=s.used+" / "+s.cap;
      usage.setAttribute("aria-label",usage.title);
    }
    attach.replaceChildren(...draft.files.map((path, i) => button(t("移除"), () => { draft.files.splice(i, 1); update(); }, "choice", fileName(path), icon("close"))));
  }
  attach.dataset.scroll = "";
  const attachFile = (path: string) => { draft.files.push(path); update(); document.dispatchEvent(new Event("draft")); };
  fileDrop(by("chat"), attachFile);
  const add = tool("添加", "plus", () => chooseFile(attachFile));
  add.hidden = !can("files");
  input.oninput = () => { draft.text = input.value; update(); };

  const tools=el("div","editor-tools",config,fast,shield,usage);
  const capsule=el("div","capsule",add,input,tools,submit);
  box.onpointerdown=e=>{if((e.target as Element).closest("button")) e.preventDefault();};
  input.onfocus=()=>{box.classList.add("editing");add.replaceChildren(icon("clip"));};
  box.addEventListener("focusout",e=>{
    if(!box.contains(e.relatedTarget as Node)){
      box.classList.remove("editing");
      add.replaceChildren(icon("plus"));
    }
  });
  box.classList.add("pane");
  box.append(pair,attach,capsule);
  requestAnimationFrame(update);
  const size=new ResizeObserver(fitHint);
  size.observe(input);
  return { box, update, restore() { input.value = draft.text; update(); } };
}
