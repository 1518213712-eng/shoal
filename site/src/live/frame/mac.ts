// Mac 那块屏：真界面，加一个给外面用的把手。
import "./shell";
import "../../../../app/src/main";
import { S, saveThemeMode } from "../../../../app/src/state";
import { A, link } from "../../../../app/src/live";
import { PROJECTS } from "../../../../app/src/data";
import { see, selectProject, setPage, leave } from "../../../../app/src/parts/pages";
import { paintTheme } from "../../../../app/src/parts/theme";

const host = (window.frameElement as HTMLIFrameElement).shoal!, $ = <T extends HTMLElement>(q: string) => document.querySelector<T>(q)!;
let turn = 0;
/** 刚打开时后台的那份状态可能还没送到，没认得这一段就过一会儿再翻；中间又换了地方就算了。 */
const when = (ok: () => boolean, f: () => void) => { const mine = ++turn, go = (n: number) => { if (mine !== turn) return; if (ok()) f(); else if (n) setTimeout(() => go(n - 1), 30); }; go(100); };
host.mac?.({
  see: id => when(() => PROJECTS.some(p => p.talks.some(k => k.id === id)), () => see(id)),
  home: id => when(() => PROJECTS.some(p => p.id === id), () => { selectProject(id); leave(); }),
  page: p => { if (S.page === p) return; if (p) when(() => link.on, () => setPage(p as typeof S.page)); else setPage(""); },
  at: () => ({ page: S.page, talk: S.talk, project: S.project }),
  night(on) { saveThemeMode(on ? "dark" : "light"); A.settings.theme = on ? "dark" : "light"; if (S.night !== on) paintTheme(on); },
  type(text) { const el = $<HTMLTextAreaElement>("#text"); if (S.page || el.closest("[hidden]")) return false; el.value = text; el.dispatchEvent(new InputEvent("input", { bubbles: true })); return true; },
  send() { if (S.page) return false; $<HTMLFormElement>("#box").requestSubmit(); return true; },
});
