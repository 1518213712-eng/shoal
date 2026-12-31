import "./style.css";
import { initComputers } from "./connect";
import { redrawPair } from "./pair";
import { initTray } from "./tray";
import { drawSide } from "./parts/sidebar";
import "./side.css";
import "./polish.css";
import "./composer.css";
import "./effort.css";
import "./shoal.css";
import "./light.css";
import "./fold.css";
import "./tracks.css";
import "./deck.css";
import "./parts/events";
import { watchTheme } from "./parts/theme";
import { layout, listen, resize, paint } from "./water";
import { drawRows } from "./parts/pool";
import { bindGlance } from "./glance";
import { ACT, showPending } from "./parts/actions";
import { t as tr } from "../../product/i18n";
import { $ } from "./bits";
import { errorText, onFail, refresh } from "./data";
import { clearNotice, notice, toast } from "./parts/notice";
import { onPlanWrite } from "./parts/plan-writes";
import { ui } from "./act";
import { fixed, drawAll, loop } from "./parts/loop";
import { follow } from "./pace";
import { S, themeMode, systemNight } from "./state";
import { paintWater } from "./tint";
import { opening } from "./opening";
import { glass } from "./glass";
import { glint } from "./glint";
import { initPop, still } from "./pop";
import { menu, initTable } from "./table";
import { openPop } from "./parts/panels";
import { syncChrome, drawRail } from "./parts/chrome";
import { questionView, drawAsk } from "./parts/questions";
import { onCmd } from "./cmd";
import { onFiles } from "./files";
import { drawBox } from "./parts/composer";
import { drawTalk, chatView } from "./parts/chat";
import { A, link, shell, connect } from "./live";
import { see } from "./parts/pages";

listen(drawRows, (id) => ACT.shark!(id, document.body));

// 不改 app/index.html，这里挂上技能页容器，与其他整页保持同样结构。
if (!document.querySelector("#skills")) {
  const sec = document.createElement("section");
  sec.id = "skills";
  sec.className = "page";
  sec.dataset.ta = "技能";
  sec.setAttribute("aria-label", tr("技能"));
  sec.hidden = true;
  $("#memo").after(sec);
}
onFail(m => {
  notice(m, "error");
  if (S.table) layout();
});
onPlanWrite((id, error) => {
  const key = "plan/" + id;
  if (error) notice(errorText(error), "error", key);
  else clearNotice(key);
  if (!id && S.table) layout();
  const retry = $("#pop [data-act=retryPlan]");
  if (retry?.dataset.talk === id) retry.hidden = !error;
});
ui.speak = (m) => toast(m);
resize();
fixed();
S.night = themeMode() === "auto" ? systemNight() : themeMode() === "dark";
document.documentElement.dataset.theme = S.night ? "black" : "white";
paint.setTheme(S.night ? "dark" : "light");
paintWater();
opening.start();
watchTheme();
for (const [id, o] of Object.entries({
  side: { radius: 24, blur: innerWidth > 800 ? 2 : 14 },
  dock: { radius: 28, depth: 44, bezel: 34, blur: 1.2 },
  pop: { radius: 22, blur: 18, saturate: 1.9 },
  toast: { radius: 20 },
}))
  glass($(`#${id}`), o);
glass($("#find .glass"), { radius: 26, blur: 18, saturate: 1.9 });
glint($("#side"), $("#dock"), $("#pop"), $("#find .glass"));
initPop();
menu.open = (el, o) => openPop(el.isConnected ? el : (document.querySelector<HTMLElement>(still(el)) ?? el), o);
initTable(
  (s) => {
    const b = document.querySelector<HTMLElement>(
      s.zone === "tray"
        ? `.mate[data-who="${s.id}"]`
        : `.slot .md[data-lane="${s.lane}"][data-zone="${s.zone}"][data-who="${s.id}"][data-m="${CSS.escape(s.model)}"]`,
    );
    // 抬手之后浏览器还会补一个 click，落在水面上会被当成点了外面，刚弹出来就收掉；等它过去再弹。
    setTimeout(() => b?.click());
  },
  (t) => toast(t),
);
new ResizeObserver(() => {
  resize();
  syncChrome();
  drawRail();
  questionView.asked = "?";
  drawAsk();
}).observe($("#water"));
onCmd((x) => toast(x));
onFiles(
  () => {
    if (!S.page) drawBox();
    if (S.talk) drawTalk();
  },
  (x) => toast(x),
);
// 输入框（附件、提问、排队让它变高）此刻多高，聊天区就在它上面多少之前淡完、留白；样式见 style.css 的 #chat
// 只设在 #chat 上：设在根上，打字换一行就要把整页的样式重算一遍
new ResizeObserver(() => $("#chat").style.setProperty("--raft-h", `${$("#raft").offsetHeight}px`)).observe(
  $("#raft"),
);
new ResizeObserver(() => {
  if (S.talk && chatView.stick) {
    const c = $("#chat");
    c.scrollTop = c.scrollHeight;
  }
}).observe($("#files"));
// 图和视频读出尺寸后会长高，正看着末尾就跟到末尾
for (const k of ["load", "loadedmetadata"])
  $("#talk").addEventListener(
    k,
    () => {
      if (S.talk && chatView.stick) {
        const c = $("#chat");
        c.scrollTop = c.scrollHeight;
      }
    },
    true,
  );
new ResizeObserver(() => {
  if (S.talk && chatView.stick) {
    const c = $("#chat");
    c.scrollTop = c.scrollHeight;
  }
}).observe($("#chat"));
shell?.onGo((id) => see(id));
drawAll();
initComputers(drawSide, redrawPair);
initTray(drawSide, (x) => toast(x));
const glanceReady = bindGlance(shell, () => link.on, A,
  () => { refresh(); ACT.new!("", document.body); },
  asks => { refresh(); showPending(asks); });
connect(glanceReady);
follow();
requestAnimationFrame(loop);
