import {
  savedWelcomeStep,
  type WelcomeAccount,
  type WelcomeData,
  dismissWelcome,
  saveWelcomeStep,
  type WelcomeLang,
  reopenWelcome,
} from "../welcome";
import { A, shell, call } from "../live";
import { t as tr } from "../../../product/i18n";
import { LEADS, say, member } from "../data";
import { project, S, keep } from "../state";
import { $ } from "../bits";
import { closeWelcomeView, renderWelcome } from "../welcome-view";
import { drawAll } from "./loop";
import { setLang } from "../../../shared/i18n";
import { setupTool, loginTool, setWelcomeOpener } from "../settings";
import { setPage } from "./pages";
import { firstLead } from "./panels";

export let welcomeVisible = false;
let welcomeStep = savedWelcomeStep();
let welcomePath = "";
let welcomeName = "";
let welcomeCreating = false;
let welcomeKey = "";
export const welcomeRoute = { settingsOpenAt: "", welcomeSettingsReturn: false };
export let welcomeApiCount = 0;

function welcomeAccounts(): WelcomeAccount[] {
  return A.members
    .filter((m) => m.kind === "sub" && !m.tool)
    .map((m) => {
      const run = A.setups.find((x) => x.who === m.id && x.form === "cli");
      const busy = run?.state === "run";
      const original =
        m.state === "ready" ? "ready" : m.state === "login" ? "login" : m.state === "checking" ? "checking" : "missing";
      const state = busy ? "checking" : run?.state === "fail" ? "off" : m.state;
      const need =
        (
          {
            claude: tr("使用 Claude 订阅登录"),
            codex: tr("使用 ChatGPT 订阅登录"),
            gemini: tr("使用 Google AI Pro 订阅登录"),
          } as Record<string, string>
        )[m.id] ?? tr("使用 {name} 账号登录", { name: m.name }).replace(/ ([一-鿿]+) /, "$1");
      return {
        id: m.id,
        name: m.name,
        state,
        group: original,
        why: run?.state === "fail" ? run.note : m.why,
        install: !!m.cli && !m.cli.has,
        installed: !!m.cli?.has,
        busy,
        need,
        lead: LEADS.includes(m.harness),
      };
    });
}
export const welcomeApis = (): WelcomeAccount[] =>
  A.members
    .filter((m) => m.kind === "api" && !m.tool)
    .map((m) => ({ id: m.id, name: m.name, state: m.state, why: m.why, lead: LEADS.includes(m.harness) }));
const welcomeBoss = () => {
  const on = A.members.filter((m) => !m.tool && m.kind !== "agent" && m.state === "ready" && LEADS.includes(m.harness));
  return (LEADS.map((id) => on.find((m) => m.id === id)).find(Boolean) ?? on[0])?.id;
};
/** 引导里给人看的默认分工：和真派活一个顺序，每类活取第一个连上的。只连了一家就不列。 */
function welcomeLanes(
  accounts: WelcomeAccount[],
  apis: WelcomeAccount[],
): { lanes: { role: string; who: string }[]; soloName?: string } {
  const on = new Map(
    [...accounts.filter((x) => x.state === "ready"), ...apis.filter((x) => x.state === "ready")].map((x) => [x.id, x.name]),
  );
  const boss = project().id ? project().boss : welcomeBoss(),
    lead = on.get(boss ?? "") ?? [...on.values()][0];
  if (on.size < 2) return { lanes: [], soloName: lead };
  const lanes = A.lanes.flatMap((lane) => {
    const who = [...lane.team, ...lane.spare].find((x) => on.has(x.who));
    return who ? [{ role: tr(lane.name), who: on.get(who.who)! }] : [];
  });
  return { lanes: [{ role: tr("总控"), who: lead! }, ...lanes] };
}
function welcomeSnapshot(): WelcomeData {
  const accounts = welcomeAccounts(),
    apis = welcomeApis();
  const crew = welcomeLanes(accounts, apis);
  return {
    step: welcomeStep,
    accounts,
    apis,
    projectPath: welcomePath,
    projectName: welcomeName,
    hasFolderPicker: !!shell,
    language: A.settings.lang,
    ...crew,
  };
}
function hideWelcome() {
  welcomeVisible = false;
  welcomeKey = "";
  $("#welcome").hidden = true;
  document.body.classList.remove("welcoming");
  closeWelcomeView($("#welcome"));
}
export function showWelcome(reopen = false) {
  if (reopen) {
    welcomeStep = savedWelcomeStep();
    welcomePath = "";
  }
  welcomeVisible = true;
  document.body.classList.add("welcoming");
  $("#welcome").hidden = false;
  welcomeKey = "";
  drawWelcome();
}
function finishWelcome(reason: "later" | "done") {
  dismissWelcome();
  hideWelcome();
  if (reason === "done") saveWelcomeStep(welcomeStep);
  drawAll();
}
export function drawWelcome() {
  if (!welcomeVisible) return;
  const root = $("#welcome"),
    data = welcomeSnapshot();
  const key = JSON.stringify([
    data.step,
    data.language,
    data.projectPath,
    data.projectName,
    data.apis,
    data.accounts?.map((a) => [a.id, a.state, a.why, a.busy]),
    data.lanes,
    data.soloName,
  ]);
  if (key === welcomeKey) return;
  welcomeKey = key;
  renderWelcome(root, data, {
    onLanguage: (lang: WelcomeLang) => {
      setLang(lang);
      A.settings.lang = lang;
      document.documentElement.lang = lang === "en" ? "en" : "zh-CN";
      welcomeKey = "";
      void call("settings.set", { lang }).catch(say);
      drawWelcome();
    },
    onInstall: (id) => setupTool(id, "install"),
    // 装着却用不了，多半是登录状态没查到：重新查一遍，不重装。
    onRetry: (id) => {
      if (member(id)?.cli?.has) void call("member.check", {}).catch(say);
      else setupTool(id, "install");
    },
    onLogin: (id) => loginTool(id),
    onApi: () => {
      welcomeRoute.settingsOpenAt = "api";
      welcomeRoute.welcomeSettingsReturn = true;
      welcomeApiCount = welcomeApis().length;
      hideWelcome();
      setPage("settings");
    },
    onProjectPath: (path) => {
      welcomePath = path.trim();
      welcomeName = welcomePath.split("/").filter(Boolean).at(-1) ?? welcomePath;
    },
    onChooseProject: () => {
      if (shell)
        void shell
          .pickFolder({ title: tr("选择项目文件夹") })
          .then((x) => {
            if (!x) return;
            welcomePath = x.path;
            welcomeName = x.name;
            welcomeKey = "";
            drawWelcome();
          })
          .catch(say);
      else {
        const path = window.prompt(tr("文件夹路径"), welcomePath);
        if (path) {
          welcomePath = path.trim();
          welcomeName = welcomePath.split("/").filter(Boolean).at(-1) ?? welcomePath;
          welcomeKey = "";
          drawWelcome();
        }
      }
    },
    onNext: (step) => {
      if (step !== 2) return true;
      if (!welcomePath || welcomeCreating) return false;
      welcomeCreating = true;
      const boss = welcomeBoss() ?? firstLead();
      void call("project.add", {
        path: welcomePath,
        name: welcomeName || welcomePath.split("/").filter(Boolean).at(-1) || tr("新项目"),
        boss,
      })
        .then(async (r) => {
          for (let i = 0; i < 40 && !A.projects.some((p) => p.id === r.id); i++)
            await new Promise((x) => setTimeout(x, 25));
          welcomeCreating = false;
          S.project = r.id;
          welcomeStep = 3;
          saveWelcomeStep(3);
          welcomeKey = "";
          drawWelcome();
        })
        .catch((e) => {
          welcomeCreating = false;
          say(e);
        });
      return false;
    },
    onStep: (step) => {
      welcomeStep = step;
      welcomeKey = "";
      drawWelcome();
    },
    onExample: (text) => {
      const p = A.projects.find((x) => x.path === welcomePath) ?? A.projects[0];
      if (p) {
        S.project = p.id;
        S.talk = null;
        S.sub = null;
        keep();
      }
      dismissWelcome();
      hideWelcome();
      drawAll();
      const field = $("#text") as HTMLTextAreaElement | null;
      if (field) {
        field.value = text;
        field.dispatchEvent(new Event("input", { bubbles: true }));
        field.focus();
      }
    },
    onClose: finishWelcome,
  });
}

setWelcomeOpener(() => {
  reopenWelcome();
  if (S.page) setPage("");
  showWelcome(true);
});
