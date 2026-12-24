import type { PowerDo } from "../../../product/desk";
import { button, by, close, el, icon, option, panel, row, small, t, tile, toast, type Word } from "./base";
import { call, can, client, connection, desk, run, toggle } from "./api";
import { moment, running } from "./facts";

export async function power(action: PowerDo) {
  await call("power.do", { do: action });
  if (action === "lock" || action === "dark")
    toast(t(action === "lock" ? "已锁屏" : "已熄屏"));
}
function hold(action: "restart" | "off") {
  const b=button(t(action==="restart"?"重启":"关机"),()=>{},"choice",
    icon(action==="restart"?"restart":"power"),t(action==="restart"?"按住重启":"按住关机"));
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
      run(() => power(action)); }, 1000);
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
  const level=row(small(connection())), schedule=el("div","block"),danger=el("div","block danger");
  const disconnect=option("断开连接","leave",()=>{close();by("btn-disconnect").click();});
  d.classList.add("computer");
  d.append(preview,level,disconnect);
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
    disconnect.before(el("div", "power", tile("锁屏", "lock", () => run(() => power("lock"))), tile("熄屏", "mac", () => run(() => power("dark"))), tile("睡眠", "moon", () => run(() => power("sleep")))));
    disconnect.before(schedule, danger);
    const count = running(desk.talks);
    if (p.allowed === true)
      danger.append(row(hold("restart"), hold("off")), small(t("按住 1 秒，会中断 {n} 件正在做的活。").replace("{n}", String(count)) + (p.vault ? " " + t("磁盘已加密，开机后要有人在电脑前输入密码才能重新连接。") : "")), small(t("关机后网络无法叫醒电脑。")));
    else
      danger.append(small(t("重启") + " · " + t("关机") + " — " + t("需要在电脑上点一次")));
    schedule.append(toggle("一直叫得到", p.awake, on => call("power.awake", { on }), t("接电时只熄屏，电脑不睡眠")));
    if (p.timer) {
      const plan = p.plan ? t(p.plan.do === "on" ? "定时开机" : "定时唤醒") + " · " + moment(p.plan.at) : t("没有定时");
      const b = button(t("定时"), () => timer(p.plan?.at), "choice valued", t("定时"), small(plan), icon("right"));
      schedule.append(b);
    }
    else
      schedule.append(small(t("先在电脑上用管理员密码允许定时。")));
    if (can("night")) {
      const state = await call("power.night", {});
      const hint = (v: typeof state) => v.need === "power" ? t("接上电源才能夜里叫醒") : v.need === "timer" ? t("需要在电脑上点一次") : v.at ? moment(v.at) : t("额度恢复后一分钟叫醒，做完且无人使用两分钟后再睡。");
      const b = toggle("夜里叫醒接着做", state.on, async (on) => { const result = await call("power.night", { on }); b.querySelector("small")!.textContent = hint(result); }, hint(state));
      schedule.firstElementChild!.after(b);
    }
  });
}
function timer(at?: number) {
  const d = panel(t("定时"), computer), time = el("input");
  time.type = "text";
  time.placeholder = "YYYY-MM-DD HH:mm";
  time.required = true;
  time.setAttribute("aria-label", t("定时"));
  const date = new Date(at ?? Date.now() + 3600000);
  const stamp=(date:Date)=>new Date(+date-date.getTimezoneOffset()*60000).toISOString().slice(0,16).replace("T"," ");
  time.value=stamp(date);
  const calendar=el("div","calendar");
  function calendarPage() {
    const title=el("time","",stamp(date).slice(0,7));
    const page = (offset:number) => { date.setDate(1);date.setMonth(date.getMonth()+offset);calendarPage(); };
    calendar.replaceChildren(row(button("−",()=>page(-1),"tool",icon("left")),title,button("+",()=>page(1),"tool",icon("right"))));
    const grid=el("div","days");
    const first=new Date(date.getFullYear(),date.getMonth(),1);
    for(let i=0;i<first.getDay();i++) grid.append(el("i"));
    for(let i=1;first.getMonth()===date.getMonth();i++,first.setDate(i)){
      const day=stamp(first).slice(0,10);
      const b=button(day,()=>{time.value=day+time.value.slice(10);calendarPage();},"pick",String(i));
      b.disabled=day<stamp(new Date()).slice(0,10);
      b.setAttribute("aria-pressed",String(day===time.value.slice(0,10)));
      grid.append(b);
    }
    calendar.append(grid);
  }
  calendarPage();
  function save(action: "wake" | "on", at: number | null) {
    if (at !== null && !(at > Date.now()))
      return toast(t("请选择将来的时间"));
    run(async () => { await call("power.plan", { at, do: action }); if (d.isConnected)
      computer(); });
  }
  const choose = (label: Word, action: "wake" | "on") => button(t(label), () => {
    const next=new Date(time.value.trim().replace(" ","T"));
    if (!Number.isFinite(+next) || stamp(next)!==time.value.trim()) return toast(t("请选择将来的时间"));
    save(action,+next);
  },"choice",icon(action==="wake"?"clock":"power"),t(label),icon("right"));
  const adjust = (minutes:number) => {
    const date = new Date(time.value.trim().replace(" ","T"));
    if (!Number.isFinite(+date)) return toast(t("请选择将来的时间"));
    date.setMinutes(date.getMinutes()+minutes);
    time.value=stamp(date);
  };
  d.append(calendar,time,row(...([["−1 小时",-60],["−5 分钟",-5],["+5 分钟",5],["+1 小时",60]] as const).map(([label,m])=>button(t(label),()=>adjust(m)))), choose("定时唤醒", "wake"), choose("定时开机", "on"));
  if (at)
    d.append(button(t("取消定时"), () => save("wake", null)));
}
