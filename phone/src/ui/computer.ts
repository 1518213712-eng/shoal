import { by, close, button, el, icon, option, panel, row, small, t, tile } from "./base";
import { call, can, client, connection, routeHint, desk, run, toggle, whenBack } from "./api";
import { running } from "./facts";
import { power, powerRow } from "./power";

function hold() {
  const b=button(t("关机"),()=>{},"choice",icon("power"),t("按住关机"));
  let timer = 0;
  function end() {
    clearTimeout(timer);
    timer = 0;
    b.classList.remove("holding");
    window.removeEventListener("blur", end);
    document.removeEventListener("visibilitychange", end);
  }
  function begin() {
    if (timer)
      return;
    b.classList.add("holding");
    window.addEventListener("blur", end);
    document.addEventListener("visibilitychange", end);
    timer = window.setTimeout(() => { end(); if (b.isConnected && !document.hidden)
      void power("off"); }, 1000);
  }
  b.onpointerdown = e => { if (e.isPrimary && e.button === 0)
    begin(); };
  b.onpointermove = e => { if (document.elementFromPoint(e.clientX, e.clientY)?.closest("button") !== b)
    end(); };
  b.onpointerup = b.onpointercancel = b.onpointerleave = b.onblur = b.onlostpointercapture = end;
  b.onkeydown = e => { if (!e.repeat && [" ", "Enter"].includes(e.key)) {
    e.preventDefault();
    begin();
  } };
  b.onkeyup = end;
  return b;
}
export function computer() {
  const d=panel(desk?.mac.name || client.snapshot().mac || t("电脑"));
  const canvas=el("canvas"), preview=button(t("电脑屏幕"),()=>{close();document.dispatchEvent(new Event("screen"));},"last-frame",canvas);

  const source=document.querySelector<HTMLCanvasElement|HTMLVideoElement>("#surface canvas[data-wall],#hold-canvas:not([hidden]),#relay-canvas:not([hidden]),#surface video:not([hidden]),.preview canvas");
  if (source && (!(source instanceof HTMLVideoElement)||source.readyState>=2)) {
    canvas.width=source instanceof HTMLVideoElement?source.videoWidth:source.width;
    canvas.height=source instanceof HTMLVideoElement?source.videoHeight:source.height;
    if(canvas.width && canvas.height) canvas.getContext("2d")?.drawImage(source,0,0);
  }
  else preview.replaceChildren(icon("display"));
  const level=row(small(connection())), awake=el("div","block"),danger=el("div","block danger");
  const disconnect=option("断开连接","leave",()=>{close();by("btn-disconnect").click();});
  d.classList.add("computer");
  d.append(preview,level);
  const why = routeHint(client.snapshot());
  if (why) d.append(small(why));
  if (can("power")) {
    d.append(powerRow("power", tile));
    if (can("unlock")) d.append(small(t("锁屏、熄屏以后，随时能在这里点亮和解锁")));
  }
  d.append(awake, danger, disconnect);
  whenBack(d, computer);
  if (!can("power"))
    return;
  run(async () => {
    const p = await call("power.state", {});
    if (!d.isConnected)
      return;
    window.shoalFar?.nets(p.nets);
    const minutes=Math.max(0,Math.floor((Date.now()-p.up)/60000));
    level.prepend(small([p.battery?p.battery.left+"%":"",t(p.ac?"接通电源":"使用电池"),p.battery?.charging?t("充电中"):""].filter(Boolean).join(" · ")),
      small(t("开机")+" "+Math.floor(minutes/60)+"h "+minutes%60+"m"));
    awake.append(toggle("随时连得上", p.awake, on => call("power.awake", { on }), t("屏幕可以黑，电脑不睡。合上盖子、电量低于 20% 时仍会睡。")));
    // 分两行写：一行说按多久，一行说后果
    if (p.allowed === true)
      danger.append(row(hold()), small(t("按住 1 秒，会中断 {n} 件正在做的活。", { n: running(desk.talks) })), small(t("关机以后，要有人到电脑前按开机键")));
    else
      danger.append(small(t("关机") + " · " + t("需要在电脑上点一次")));
  });
}
