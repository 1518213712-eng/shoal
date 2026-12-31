import type { DirectoryCheck } from "../disk";
import { syncRules } from "../spread";
import { type Ask, type Calls, type Lane, type Reply, type Settings, type WorkerLane } from "../../../product/contract";
import { type PoolOpts, PoolState } from "./parts/state";
import { usable } from "./parts/models";
import { defaultLanes, setLanes, exportLanes, applyPlan } from "./parts/lanes";
import { disks } from "../disk";
import { t } from "../../../product/i18n";
import { checkFiles, folder, forget, setSettings, addProject, folders, setProject, dropProject, addMemo, setMemo, dropMemo } from "./parts/projects";
import { where, show, syncs, sync } from "./parts/sync";
import { outside, adopt } from "./parts/adopt";
import { followSessions } from "./parts/follow";
import { send, attached, unsay } from "./parts/messages";
import { stopTalk, stopJob, resumeTalk, setTalk } from "./parts/control";
import { moveJob } from "./parts/quota";
import { answerAsk, dropTrust } from "./parts/approval";
import { pump } from "./parts/jobs";
import { recover, carryOn, goingCount, busyCount, knownThread, shut } from "./parts/recovery";

// 调度：谁在说、派给谁、断了怎么办、什么时候叫醒总控。
//
// 一段对话的状态只由 settle() 推进，别处只改数据然后叫它：
//   总控正在说          → 等它说完
//   等重连（waits）    → 原会话留在原地，补话先排队，恢复或停止只唤醒一次
//   断了（halt）        → 停在这里，等人说话或者点「接着做」。后到的结果先收着，不自己往下跑
//   有没送到的话        → 开一轮，顺带交上已经做完的结果
//   活全做完、没有在等你答的 → 开一轮，把结果交给总控
//   什么都不剩          → 这一回合结束
// 派活不干等：派出去总控就收工，几件活只叫醒它一次。多叫一次，它的整段上下文就要重读一遍。
export { userMcpFor, type Members, type PoolOpts, type RoutingNote } from "./parts/state";
export class Pool {
  private readonly ctx: PoolState;
  private readonly unlisten: () => void;
  constructor(o: PoolOpts) {
    const ctx = (this.ctx = new PoolState(o));
    for (const p of ctx.store.base.projects) delete p.diskProblem;
    this.unlisten = disks.listen(name => {
      for (const p of ctx.store.base.projects) if (disks.group(p.path) === name) {
        const problem = disks.problem(p.path);
        if (problem) p.diskProblem = problem;
        else delete p.diskProblem;
        ctx.o.push({ t: "project", project: p });
      }
      pump(ctx);
    });
    recover(ctx);
    ctx.timer = setInterval(() => void followSessions(ctx), 1000).unref();
  }
  get spread() {
    return this.ctx.spread;
  }
  set spread(v: ReturnType<typeof syncRules>) {
    this.ctx.spread = v;
  }
  get store() {
    return this.ctx.store;
  }
  get asks() {
    return this.ctx.asks;
  }
  set asks(v: Ask[]) {
    this.ctx.asks = v;
  }

  usable = (id: string, model?: string): boolean => usable(this.ctx, id, model);

  lanes(): Lane[] {
    return defaultLanes(this.ctx);
  }

  setLanes(lanes: Lane[] | WorkerLane[]) {
    return setLanes(this.ctx, lanes);
  }

  exportLanes(clean = false) {
    return exportLanes(this.ctx, clean);
  }

  plan(c: Calls["talk.plan"][0]) {
    return applyPlan(this.ctx, c);
  }

  forget(who: string) {
    return forget(this.ctx, who);
  }

  setSettings(v: Partial<Settings>) {
    return setSettings(this.ctx, v);
  }

  addProject(c: Calls["project.add"][0]): { id: string } {
    return addProject(this.ctx, c);
  }

  folders(check?: DirectoryCheck) {
    return folders(this.ctx, check);
  }

  async openProject(c: Calls["project.add"][0]) {
    const path = await folder(this.ctx, c.path);
    await checkFiles(path, (c.memo ?? []).filter(x => /^[~/]/.test(x.trim()) && !x.includes("\n")));
    return this.addProject({ ...c, path });
  }

  async setProject(c: Calls["project.set"][0]) {
    return setProject(this.ctx, c);
  }

  dropProject(id: string) {
    return dropProject(this.ctx, id);
  }

  addMemo(c: Calls["memo.add"][0], from?: string): { id: string } {
    return addMemo(this.ctx, c, from);
  }

  setMemo(c: Calls["memo.set"][0]) {
    return setMemo(this.ctx, c);
  }

  dropMemo(c: Calls["memo.drop"][0]) {
    return dropMemo(this.ctx, c);
  }

  where(id: string): Calls["talk.where"][1] {
    return where(this.ctx, id);
  }

  show(id: string) {
    return show(this.ctx, id);
  }

  syncs() {
    return syncs(this.ctx);
  }

  sync(only?: string, check?: DirectoryCheck) {
    return sync(this.ctx, only, check);
  }

  outside(project: string): Promise<Calls["outside.list"][1]> {
    return outside(this.ctx, project);
  }

  adopt(c: Calls["talk.adopt"][0]) {
    return adopt(this.ctx, c);
  }

  async deliver(c: Calls["talk.send"][0]) {
    if (c.sid && this.store.sent(c.project, c.sid)) return this.send(c);
    const p = this.store.project(c.project);
    if (p) {
      const dir = p.path;
      const info = await disks.info(dir);
      if (!info?.dir) throw Error(t("项目文件夹不存在：{dir}", { dir }));
      await checkFiles(dir, (c.files ?? []).filter(f => typeof f === "string" && f.startsWith("/")));
      if (p.path !== dir || this.ctx.closing) throw Error(t("操作失败，请重试"));
      if (p.lost) { delete p.lost; this.store.saveProject(p); }
    }
    return this.send(c);
  }

  send(c: Calls["talk.send"][0]): { talk: string } {
    return send(this.ctx, c);
  }

  attached(project: string, paths: unknown): string[] {
    return attached(this.ctx, project, paths);
  }

  unsay(talk: string, item: string): Calls["talk.unsay"][1] {
    return unsay(this.ctx, talk, item);
  }

  stop(id: string, waitOnly = false) {
    return stopTalk(this.ctx, id, waitOnly);
  }

  stopJob(talk: string, id: string) {
    return stopJob(this.ctx, talk, id);
  }

  resume(id: string) {
    return resumeTalk(this.ctx, id);
  }

  setTalk(c: Calls["talk.set"][0]) {
    return setTalk(this.ctx, c);
  }

  move(talk: string, id: string) {
    return moveJob(this.ctx, talk, id);
  }

  answer(r: Reply) {
    return answerAsk(this.ctx, r);
  }

  dropTrust(id: string) {
    return dropTrust(this.ctx, id);
  }

  carryOn() {
    return carryOn(this.ctx);
  }

  going = () => goingCount(this.ctx);

  busy = () => busyCount(this.ctx);

  known = (id: string) => knownThread(this.ctx, id);

  shut(quit = true) {
    this.unlisten();
    return shut(this.ctx, quit);
  }
}
