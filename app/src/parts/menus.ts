import { computerMenu } from "../connect";
import { lanMenu } from "../pair";
import { trayMenu } from "../tray";
import { toast } from "./notice";
import { say, type Talk, type Project, member, PROJECTS, ai, LEADS } from "../data";
import { forgetConversationDrafts, forgetProjectDrafts } from "./draft";
import { S, pickOf, listed, keep, talk, project } from "../state";
import { go } from "./loop";
import { call, shell, A } from "../live";
import { t as tr } from "../../../product/i18n";
import { rename, renameProject } from "./header";
import { type Opt, workerBase as childBase } from "../pick";
import { $ } from "../bits";
import { still } from "../pop";
import { type Calls } from "../../../product/contract";
import { tableMenus } from "../table";
import { who, setPick, drawBox, MODES } from "./composer";
import { quickTier } from "../../../product/speed";
import { openPop, repanel } from "./panels";
import { target } from "../act";


/** 改一样东西：先说一声，给一个反着来的。 */
const change = (p: Promise<unknown>, text: string, undo?: () => Promise<unknown>, undoLabel?: string) => {
  void p.then(() => toast(text, undo && (() => void undo().catch(say)), undoLabel), say);
};
export const setGone = (t: Talk, how: "archived" | "deleted") => {
  const deleted = how === "deleted";
  const request = call("talk.set", { id: t.id, gone: how });
  void request.then(() => {
    if (deleted) forgetConversationDrafts(t.project, t.id);
    if (S.talk === t.id) {
      S.draft = null;
      S.talk = null;
      S.sub = null;
      go();
    }
    toast(
      deleted ? tr("已删除「{name}」，7 天内可恢复", { name: t.title }) : tr("已归档「{name}」", { name: t.title }),
      () => void call("talk.set", { id: t.id, gone: t.gone ?? null }).catch(say),
      deleted ? tr("撤销删除") : tr("撤销归档"),
    );
  }, () => toast(deleted ? tr("未能删除对话，请重试") : tr("未能归档对话，请重试")));
};
export const retitle = (t: Talk, el: HTMLElement) =>
  rename(el, t.title, (v) =>
    change(call("talk.set", { id: t.id, title: v }), tr("已重命名为「{name}」", { name: v }), () =>
      call("talk.set", { id: t.id, title: t.title }),
    ),
  );
const back = (t: Talk) => change(call("talk.set", { id: t.id, gone: null }), tr("已恢复「{name}」", { name: t.title }));
const talkMenu = (t: Talk, b: HTMLElement): Opt[] =>
  t.gone
    ? [
        { label: tr("恢复"), hint: tr("放回左侧列表"), do: () => back(t) },
        ...(t.gone === "archived"
          ? [{ label: tr("删除"), hint: tr("7 天后永久清除"), do: () => setGone(t, "deleted") }]
          : []),
      ]
    : [
        {
          label: tr("重命名"),
          do: () =>
            retitle(
              t,
              b.matches(".talk,.row-menu,.branch")
                ? $(`#side .talk[data-id="${CSS.escape(t.id)}"]`)
                : (b.closest(".node")?.querySelector<HTMLElement>(".t") ?? $("#name")),
            ),
        },
        {
          label: tr("归档"),
          hint: tr("只在群游里收起，不影响 Claude 等桌面端；同步不会把它带回来"),
          do: () => setGone(t, "archived"),
        },
        { label: tr("删除"), hint: tr("7 天后永久清除"), do: () => setGone(t, "deleted") },
      ];
type ProjSet = Omit<Calls["project.set"][0], "id">;
export const projSet = (p: Project, v: ProjSet, text: string, was: ProjSet, undoLabel?: string) =>
  change(call("project.set", { ...v, id: p.id }), text, () => call("project.set", { ...was, id: p.id }), undoLabel);
export const archiveProject = (p: Project) =>
  projSet(
    p,
    { quiet: !p.quiet },
    p.quiet ? tr("已取消归档") : tr("已归档「{name}」", { name: p.name }),
    { quiet: !!p.quiet },
    p.quiet ? undefined : tr("撤销归档项目"),
  );
export const MENUS: Record<string, (el: HTMLElement) => Opt[]> = {
  computers: computerMenu,
  lan: lanMenu,
  tray: trayMenu,
  ...tableMenus,
  speed: () => {
    const id = who(),
      pick = pickOf(id),
      allowed = !!quickTier(childBase(id), pick.model);
    const choose = (fast: boolean) => () => {
      if (id !== who() || pick.model !== pickOf(id).model || (fast && !quickTier(childBase(id), pick.model))) return;
      setPick({ fast });
      drawBox();
      $("#text").focus({ preventScroll: true });
    };
    return [
      { head: tr("回复速度"), label: tr("标准速度"), hint: tr("按模型常规用量处理"), on: !pick.fast, do: choose(false) },
      {
        label: tr("快速模式"),
        hint: !allowed
          ? tr("该模型没有可用的快速档")
          : id === "claude"
            ? tr("按量另外扣费（usage credits），不走订阅额度")
            : tr("仅本对话，可能消耗更多额度"),
        on: !!pick.fast,
        disabled: !allowed,
        do: choose(true),
      },
    ];
  },
  mode: (el) => {
    const noted = (S.who === "solo" ? [S.solo] : [who(), ...listed()])
      .map((id) => member(id))
      .filter((m, i, l) => m?.note && l.findIndex((x) => x?.harness === m.harness) === i);
    return MODES().map(([k, l, h]) => ({
      label: l,
      hint:
        k === "ask" && noted.length
          ? `${h}${tr("。")}${noted.map((m) => `${m!.name}${tr("：")}${m!.note}`).join(tr("；"))}`
          : h,
      on: S.mode === k,
      do: () => {
        const set = () => {
          S.mode = k;
          keep();
          drawBox();
        };
        if (k !== "bypass" || S.sure) return set();
        openPop(el, [
          {
            head: tr("修改文件、运行命令和删除均不询问，子任务同样适用"),
            label: tr("启用全部自动"),
            do: () => {
              S.sure = true;
              set();
            },
          },
          { label: tr("暂不启用"), do: () => {} },
        ]);
      },
    }));
  },
  to: () =>
    (["same", "new"] as const).map((k) => ({
      label: { same: tr("继续当前对话"), new: S.who === "solo" ? tr("新建单独对话") : tr("新建主对话") }[k],
      hint: { same: tr("在当前对话中继续"), new: tr("与当前对话无关") }[k],
      on: target().kind === (k === "new" && S.who === "solo" ? "solo" : k),
      do: () => {
        const t = talk()!;
        if (k === "same") {
          S.who = t.mode;
          if (t.mode === "solo") S.solo = t.boss;
        }
        if (k === "same" || S.to !== k) S.draft = null;
        S.to = k;
        go();
        $("#text").focus();
      },
    })),
  talk: (el) => talkMenu(talk()!, el),
  row: (el) =>
    talkMenu(
      project().talks.find((t) => t.id === el.dataset.id)!,
      el,
    ),
  proj: (el) => {
    const side = el.matches(".pname"),
      p = side ? PROJECTS.find((x) => x.id === el.dataset.id)! : project();
    const target = () => (side ? $(`#side ${still(el)}`) : $("#name"));
    return [
      ...(p.lost && shell
        ? [
            {
              label: tr("重新指定文件夹"),
              hint: tr("文件夹已移动或重命名"),
              do: () => {
                void shell
                  ?.pickFolder({ title: tr("选择此项目当前所在文件夹") })
                  .then((x) => {
                    if (x) void call("project.set", { id: p.id, path: x.path }).catch(say);
                  })
                  .catch(say);
              },
            },
          ]
        : []),
      {
        label: tr("更换总控"),
        hint: tr("当前为 {name}", { name: ai(p.boss).name }),
        do: () =>
          openPop(
            el,
            LEADS.filter((id) => !member(id)?.tool && !A.settings.hidden?.includes(id)).map((id, i) => ({
              head: i ? undefined : tr("总控"),
              label: ai(id).name,
              icon: id,
              on: p.boss === id,
              do: () => lead(id, p),
            })),
          ),
      },
      {
        label: p.pinned ? tr("取消置顶") : tr("置顶"),
        do: () => projSet(p, { pinned: !p.pinned }, p.pinned ? tr("已取消置顶") : tr("已置顶"), { pinned: p.pinned }),
      },
      { label: tr("重命名"), do: () => renameProject(p, target()) },
      { label: tr("编辑说明"), hint: tr("总控会优先读取"), do: () => describe(p, side ? target() : undefined) },
      {
        label: p.quiet ? tr("取消归档") : tr("归档项目"),
        hint: p.quiet ? "" : tr("只在群游里收起，不动文件夹和各家的记录；同步不会把它带回来"),
        do: () => archiveProject(p),
      },
      ...(p.quiet
        ? [
            {
              label: tr("移除项目"),
              hint: tr("不删除本地文件夹"),
              do: () =>
                openPop(el, [
                  {
                    head: p.talks.length
                      ? tr("将永久删除 {n} 段对话和共同记忆，无法恢复", { n: p.talks.length })
                      : tr("将永久删除此项目的共同记忆，无法恢复"),
                    label: tr("移除「{name}」", { name: p.name }),
                    do: () => {
                      void call("project.drop", { id: p.id }).then(() => {
                        forgetProjectDrafts(p.id);
                        if (S.project === p.id) {
                          S.project = "";
                          S.draft = null;
                          S.talk = null;
                          S.sub = null;
                          go();
                        }
                        toast(tr("已移除「{name}」，本地文件夹保留", { name: p.name }));
                      }, () => toast(tr("未能移除项目，请重试")));
                    },
                  },
                  { label: tr("保留"), do: () => {} },
                ]),
            },
          ]
        : []),
    ];
  },
};
export const describe = (p = project(), row?: HTMLElement) => {
  const el = row ?? $("#talk .desc") ?? $("#name");
  rename(el, p.desc, (v) => projSet(p, { desc: v }, tr("已保存说明"), { desc: p.desc }), true);
};

/** 换总控：以后新开的主对话归它，已经开的不变。 */
function lead(id: string, p = project()) {
  const t = talk(),
    was = p.boss;
  if (project().id !== p.id) {
    if (was !== id)
      projSet(p, { boss: id }, tr("此后新建的主对话由 {name} 担任总控，现有对话不变", { name: ai(id).name }), {
        boss: was,
      });
    return;
  }
  S.draft = null;
  S.who = "split";
  S.to = t?.boss === id && t.mode === "split" ? "same" : "new";
  go();
  repanel();
  if (was !== id)
    change(
      call("project.set", { id: p.id, boss: id }),
      tr("此后新建的主对话由 {name} 担任总控，现有对话不变", { name: ai(id).name }),
      () => {
        S.draft = null;
        S.to = "same";
        return call("project.set", { id: p.id, boss: was });
      },
    );
}
