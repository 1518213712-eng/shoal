import { t } from "../../product/i18n";
import { shell } from "./live";

interface Picture { src:string; path:string }

/** 只沿用已挂载的图片地址，不读目录，也不预取大图。 */
export function gallery(images:Picture[], index:number) {
  if (!images[index] || document.querySelector("dialog.gallery[open]")) return;
  const opener = document.activeElement as HTMLElement | null;
  const selected = images[index]!;
  const thumbs = [...document.querySelectorAll<HTMLElement>("#talk [data-photo],#talk .att-img")];
  const mounted = thumbs.map(b => ({path:b.dataset.photo ?? b.dataset.file ?? "",src:b.querySelector("img")?.src ?? ""})).filter(i => i.src && i.path);
  const pos = mounted.findIndex(i => i.src === selected.src && i.path === selected.path);
  if (pos >= 0 && opener?.closest("#talk")) { images = mounted; index = pos; }
  const dialog=document.createElement("dialog");
  dialog.className="reader gallery";
  dialog.setAttribute("aria-label",t("查看图片"));
  const many=images.length>1;
  const button=(id:string,label:string,content=label)=>
    `<button type="button" data-read="${id}" aria-label="${label}" title="${label}">${content}</button>`;
  dialog.innerHTML=`<header><strong></strong><small aria-live="polite"></small>
    ${many ? button("prev",t("上一张"),"←")+button("next",t("下一张"),"→") : ""}${button("close",t("关闭"))}</header>
    <section class="loupe" tabindex="0"><img draggable="false" alt=""></section>
    <footer><small></small>${button("fit",t("实际大小"))}${button("copy",t("复制路径"))}
      ${shell?.file ? button("show",t("在访达中显示")):""}</footer>`;
  const frame=dialog.querySelector<HTMLElement>(".loupe")!, pic=frame.querySelector("img")!;
  const title=dialog.querySelector("strong")!, count=dialog.querySelector("header small")!, size=dialog.querySelector("footer small")!;
  const control=(id:string)=>dialog.querySelector<HTMLButtonElement>('[data-read="'+id+'"]')!;
  const fit=control("fit"), copy=control("copy");
  let expanded=false, timer:number|undefined;
  const calm = matchMedia("(prefers-reduced-motion:reduce)").matches;
  let closing = false, motion: Animation | undefined;
  function origin() {
    const button = thumbs.find(b => (b.dataset.photo ?? b.dataset.file) === images[index]?.path);
    if (!button || calm) return "none";
    const r = button.getBoundingClientRect(), d = dialog.getBoundingClientRect();
    if (!r.width || r.bottom < 0 || r.top > innerHeight) return "none";
    return `translate(${r.x+r.width/2-d.x-d.width/2}px,${r.y+r.height/2-d.y-d.height/2}px) scale(${Math.min(1,r.width/d.width,r.height/d.height)})`;
  }
  function close() {
    if (closing) return;
    closing = true;
    const current = getComputedStyle(dialog);
    const start = { transform: current.transform, opacity: current.opacity };
    motion?.cancel();
    motion = dialog.animate([start,{opacity:0,transform:origin()}],{duration:120,easing:"ease-in"});
    void motion.finished.then(() => dialog.close(), () => dialog.close());
  }
  dialog.oncancel = e => { e.preventDefault(); close(); };
  function scale(full:boolean,x=.5,y=.5) {
    expanded=full;
    frame.classList.toggle("full",expanded);
    fit.textContent=fit.title=expanded ? t("适应窗口") : t("实际大小");
    fit.setAttribute("aria-label",fit.title);
    if (full) {
      frame.scrollLeft=frame.scrollWidth*x-frame.clientWidth/2;
      frame.scrollTop=frame.scrollHeight*y-frame.clientHeight/2;
    }
  }
  function draw(offset:number) {
    index=(index+offset+images.length)%images.length;
    const f=images[index]!;
    title.textContent=pic.alt=f.path.split("/").at(-1)!;
    title.title=f.path;
    count.textContent=many ? (index+1)+" / "+images.length : "";
    size.textContent="";
    clearTimeout(timer); copy.textContent=t("复制路径");
    scale(false); pic.src=f.src;
  }
  pic.onload=()=>{ size.textContent=pic.naturalWidth+" × "+pic.naturalHeight; };
  pic.onerror=()=>{ size.textContent=t("未找到该文件，可能已移动或删除"); };
  pic.onclick=e=>{
    const r=pic.getBoundingClientRect();
    if(r.width && r.height) scale(!expanded,(e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height);
  };
  dialog.onkeydown=e=>{
    if(e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
    if(e.key==="Escape") close();
    else if(many && (e.key==="ArrowRight" || e.key==="ArrowLeft")) draw(e.key==="ArrowRight" ? 1 : -1);
    else if(e.key===" " && e.target===frame) scale(!expanded);
    else return;
    e.preventDefault(); e.stopPropagation();
  };
  dialog.onclick=e=>{
    if (e.target===frame) return close();
    if(e.target===dialog) {
      const r=dialog.getBoundingClientRect();
      if(e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom) close();
      return;
    }
    const action=(e.target as Element).closest<HTMLElement>("[data-read]")?.dataset.read;
    const f=images[index]!;
    if (action==="prev") draw(-1);
    if (action==="next") draw(1);
    if (action==="close") close();
    if (action==="fit") scale(!expanded);
    if (action==="show") void shell?.file?.(f.path,"show");
    if (action==="copy") {
      const done = (label:string) => {
        if (images[index]!==f || !dialog.open) return;
        clearTimeout(timer); copy.textContent=label;
        timer=window.setTimeout(()=>{copy.textContent=t("复制路径");},1200);
      };
      void navigator.clipboard.writeText(f.path).then(()=>done(t("已复制")),()=>done(t("无法复制")));
    }
  };
  dialog.onclose=()=>{clearTimeout(timer); dialog.remove(); if(opener?.isConnected) opener.focus({preventScroll:true});};
  document.body.append(dialog); dialog.showModal(); draw(0); frame.focus({preventScroll:true});
  motion = dialog.animate([{opacity:0,transform:origin()},{opacity:1,transform:"none"}],
    {duration:180,fill:"backwards",easing:getComputedStyle(dialog).getPropertyValue("--out").trim() || "ease-out"});
}
