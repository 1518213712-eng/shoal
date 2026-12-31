import type { DeskTalk } from "../../../product/desk";
import { by, button, close, el, face, icon, menu, option, t, toast, tool } from "./base";
import { model } from "./model";
import { blocks, effortName, EFFORTS, fileName, fitting, hintText, stoppable } from "./facts";
import { call, can, desk, run } from "./api";
import { chooseFile, fileDrop, thumbOf } from "./transfer";
import { editDraft, track, type Draft } from "./send-draft";
import { save } from "./pending";
export type { Draft } from "./send-draft";
export interface Compose {
  /** 正文还没到、上一句还在路上：能写，先不能发。 */ held(): boolean;
  send(): void;
  /** 刚发出去的那一刻。 */ sentAt(): number;
  /** 新开一段；carry 把写好的带过去。 */ fresh(carry?: boolean): void;
  /** 新对话换个项目，挑好的和写好的都带着。 */ move(project: string): void;
  lanes(): void;
  adjusted(): boolean;
  home: boolean;
}
/** 发出后这么久里不接受停止：发送键在原地变成了停止键，手快会连点到。 */
const CALM = 800;
export function composer(s: DeskTalk, draft: Draft, to: Compose) {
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
  const boss=button("",()=>model(s,update,"总控",()=>{close();to.fresh(true);}),"boss");
  // 电脑给了分工表就开面板；老版电脑只有新对话能选，已有的换不了
  const split=button(t("分工模式"),()=>desk.lanes?to.lanes():model(s,update,"分工模式"),"split");
  const project=button(t("项目"),()=>{
    const d=menu(t("项目"));
    for(const p of desk.projects) {
      const b=button(p.name,()=>{close();if(p.id!==s.project) to.move(p.id);},"choice",icon("folder"),el("span","grow",p.name));
      b.setAttribute("aria-pressed",String(p.id===s.project)); d.append(b);
    }
  },"place");
  const thread=button(t("对话"),()=>{
    const d=menu(t("对话")), same=option("继续当前对话","chat",close);
    same.setAttribute("aria-pressed","true");
    d.append(same,option("新对话","plus",()=>{close();to.fresh();}));
  },"thread",t("继续当前对话"),icon("down"));
  const fast=tool("快速","bolt",()=>{
    if(s.fast) delete s.fast; else s.fast=true;
    if(s.id) save(s.id,{fast:!!s.fast});
    update();
  });
  const shield=tool("权限","shield",()=>model(s,update,"权限")), usage=el("i","usage");
  const config = button(t("模型"), () => model(s, update), "config");
  const busy = () => s.state === "work" || s.state === "ask";
  const submit = button("", () => {
    if (!input.value.trim() && !draft.files.length) {
      if (stoppable(s)) {
        if (Date.now() - to.sentAt() > CALM) run(() => call("talk.stop", { talk: s.id }));
      }
      else {
        input.focus();
        toast(t("用键盘上的麦克风说话"));
      }
      return;
    }
    if (to.held() || blocks(s).length)
      return;
    editDraft(draft, input.value);
    to.send();
  }, "tool submit");
  const pair=el("div","pair",...(s.id||to.home?[]:[project]),boss,split,...(s.id?[thread]:[]));
  function update() {
    const filled = !!(input.value.trim() || draft.files.length);
    // 缺项目、缺 AI 时原因写在对话的位置，这里只管不让发
    submit.disabled = filled && to.held() || (filled || !stoppable(s)) && blocks(s).length > 0;
    const hint = hintText(s);
    if (input.getAttribute("aria-label") !== hint) { input.setAttribute("aria-label", hint); fitHint(); }
    grow();
    submit.setAttribute("aria-label", t(filled ? (busy() ? "排队发送" : "发送") : stoppable(s) ? "停止" : "语音输入"));
    submit.replaceChildren(!filled && stoppable(s) ? el("i","stop-mark") : icon(filled ? "send" : "mic"));
    const member=desk.members.find(m=>m.id===s.who), place=desk.projects.find(p=>p.id===s.project);
    pair.hidden=!s.who;
    project.hidden=!place;
    project.replaceChildren(el("span","",place?.name??""),icon("down"));
    project.setAttribute("aria-label",t("项目")+" "+(place?.name??""));
    boss.replaceChildren(face(s.face),s.boss);
    boss.setAttribute("aria-label",t("总控")+" "+s.boss);
    split.disabled=!desk.lanes&&(!!s.id||!member?.lead);
    const division = s.mode === "split" ? t("分工") + (to.adjusted() ? " · " + t("已调整") : "") : t("单独");
    split.replaceChildren(icon("split"), division);
    split.setAttribute("aria-label", t("分工模式") + " " + division);
    const bars=el("span","lv");
    const count=s.effort?EFFORTS.indexOf(s.effort)+1:0;
    for(let k=0;k<5&&count;k++) {
      const bar=el("i");
      bar.style.height=5+k*1.5+"px";bar.style.opacity=k<count?"1":".25"; bars.append(bar);
    }
    const name=member?.models.find(m=>m.id===s.model)?.name??s.model??t("模型");
    config.replaceChildren(el("span","",name),bars,icon("down"));
    config.setAttribute("aria-label",[name,effortName(s.effort)].filter(Boolean).join(" · "));
    fast.setAttribute("aria-pressed",String(!!s.fast));
    usage.hidden=s.used==null || !s.cap;
    if(!usage.hidden) {
      const value=Math.min(100,100*s.used!/s.cap!)+"%";
      usage.style.setProperty("--used",value);
      usage.title=s.used+" / "+s.cap;
      usage.setAttribute("aria-label",usage.title);
    }
    const files=draft.files.join("\n");
    if(attach.dataset.files===files) return;
    attach.dataset.files=files;
    attach.replaceChildren(...draft.files.map((path, i) => {
      const name=fileName(path), small=thumbOf(path);
      const off=button(t("移除")+" "+name, () => { editDraft(draft, draft.text, draft.files.filter((_, j) => i !== j)); update(); }, "off", icon("close"));
      return el("div",small?"shot":"paper",...(small?[Object.assign(el("img"),{src:small,alt:name})]:[icon("file"),el("span","",name)]),off);
    }));
  }
  attach.dataset.scroll = "";
  attach.setAttribute("role","group");
  attach.setAttribute("aria-label",t("附件"));
  // 从动手选的那一刻记住是给哪份草稿的：等的工夫这段对话可能刚建好、搬了地方
  const basket = () => {
    const own = track(draft);
    return { used: () => own().files.length, add(path: string) { const to = own(); editDraft(to, to.text, [...to.files, path]); update(); document.dispatchEvent(new Event("draft")); } };
  };
  fileDrop(by("chat"), basket);
  const add = tool("添加", "plus", () => chooseFile(basket()));
  add.hidden = !can("files");
  input.oninput = () => { editDraft(draft, input.value); update(); };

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
