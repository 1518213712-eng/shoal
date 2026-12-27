import { syncRules } from "../spread";
import { type Ask, type Calls, type Lane, type Reply, type Settings, type WorkerLane } from "../../../product/contract";
import { type PoolOpts, PoolState } from "./parts/state";
import { usable } from "./parts/models";
import { defaultLanes, setLanes, exportLanes, applyPlan } from "./parts/lanes";
import { forget, setSettings, addProject, folders, setProject, dropProject, addMemo, setMemo, dropMemo } from "./parts/projects";
import { where, show, syncs, sync } from "./parts/sync";
import { outside, adopt } from "./parts/adopt";
import { followSessions } from "./parts/follow";
import { send, attached, unsay } from "./parts/messages";
import { stopTalk, stopJob, resumeTalk, setTalk } from "./parts/control";
import { moveJob } from "./parts/quota";
import { answerAsk, dropTrust } from "./parts/approval";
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
  constructor(o: PoolOpts) {
    const ctx = (this.ctx = new PoolState(o));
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

  folders() {
    return folders(this.ctx);
  }

  setProject(c: Calls["project.set"][0]) {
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

  sync(only?: string) {
    return sync(this.ctx, only);
  }

  outside(project: string): Promise<Calls["outside.list"][1]> {
    return outside(this.ctx, project);
  }

  adopt(c: Calls["talk.adopt"][0]) {
    return adopt(this.ctx, c);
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
    return shut(this.ctx, quit);
  }
}
