// 手机那块屏：真的手机网页，加一个给外面用的把手。
import { start } from "../../../../phone/src/ui/screen";
import { close } from "../../../../phone/src/ui/base";
import { computer } from "../../../../phone/src/ui/computer";
import { shelf } from "../../../../phone/src/ui/shelf";
import { desk } from "../../../../phone/src/ui/api";
import { prefs } from "../../../../phone/src/ui/settings";

const host = (window.frameElement as HTMLIFrameElement).shoal!, press = (q: string) => { const b = document.querySelector<HTMLElement>(q); b?.click(); return !!b; };
// 手机网页的深浅跟着系统走，这里替成来访者在官网上选的
prefs.scheme = host.first.night ? "dark" : "light";
let turn = 0;
start();
// 官网上不收来访者的密码：解锁那一格先填好占位，也不是密码框，浏览器不会来问要不要存，直接点「解锁」就行
new MutationObserver(() => {
  const pass = document.querySelector<HTMLInputElement>("form.unlock input[type=password]"); if (!pass) return;
  pass.type = "text"; pass.name = ""; pass.autocomplete = "off"; pass.readOnly = true; pass.value = "········";
  const user = document.querySelector<HTMLInputElement>("form.unlock .aside-name"); if (user) { user.autocomplete = "off"; user.name = ""; }
}).observe(document.body, { childList: true, subtree: true });
const surface = document.getElementById("surface")!;
host.surface?.(surface);
host.phone?.({
  relang(id) {
    // 手机网页把换语言当成「断了又接上」，画好的那几行不重画，会留着上一种语言。等它重新取过一遍，把这段对话再开一次
    const mine = turn; document.addEventListener("desk-loaded", () => setTimeout(() => { if (mine === turn && document.getElementById("app")!.dataset.page === "0" && document.getElementById("pocket-layer")!.hidden) this.open(id); }, 0), { once: true });
  },
  look(v) { prefs.lang = prefs.water = ""; prefs.scheme = v.night ? "dark" : "light"; },
  latest() {
    // 最后面跟着一长串改过的文件，停在总控最后那段话上，不停在文件单上
    const el = document.querySelector("#chat .messages"), said = [...document.querySelectorAll("#chat .answer")].at(-1); if (!el || !said) return;
    el.scrollTo({ top: Math.min(el.scrollHeight, el.scrollTop + said.getBoundingClientRect().top - el.getBoundingClientRect().top - 190), behavior: "smooth" });
  },
  pad() { turn++; close(); document.dispatchEvent(new Event("screen")); },
  list() {
    turn++; close(); const mine = turn, go = (n: number) => { if (mine !== turn) return; const b = [...document.querySelectorAll<HTMLElement>("#chat .tool.pane")][0]; if (!b) { if (n) setTimeout(() => go(n - 1), 60); return; } press("[data-name=back]"); b.click(); };
    go(60);
  },
  open(id) {
    close(); const mine = ++turn;
    // 新的那段要等电脑推过来才认得，没到就过一会儿再翻
    const go = (n: number) => { if (mine !== turn) return; if (n && !desk?.talks.some(k => k.id === id)) return void setTimeout(() => go(n - 1), 60); navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { type: "shoal.notify", route: { kind: "done", id: "open", talk: id } } })); };
    go(60);
  },
  computer() {
    close(); const mine = turn;
    // 电源页顶上是电脑屏幕的最后一帧，从对话页右上角那张小图来；小图还没画上就先等等，不然只剩一条空底
    const go = (n: number) => { if (mine !== turn) return; const c = document.querySelector<HTMLCanvasElement>(".preview canvas"); if (n && !c?.getContext("2d")?.getImageData(84, 54, 1, 1).data[3]) return void setTimeout(() => go(n - 1), 60); computer(); };
    go(40);
  },
  transfer() { close(); shelf(); },
});
