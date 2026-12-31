// 正在改的一份分工。只算数，不碰界面；点了「应用」才交给电脑。和 App 的 LanePlan 一样。
import type { DeskLane, DeskMember, DeskSlot, LanePick } from "../../../product/desk";
export interface Plan {
  /** 分工表，也就是默认值。 */ table: DeskLane[];
  /** 这段对话眼下用着的。 */ base: DeskLane[];
  lanes: DeskLane[];
  /** 这段对话有自己的一份。和分工表看着一样也可能有：电脑上改的快慢、备用这里不显示。 */ own: boolean;
  stock?: boolean;
  restored?: boolean;
}
/** 一类最多几位，和电脑上的 TALK_MOST 一样。 */
export const MOST = 6;
const slot = ({ who, model, effort }: DeskSlot): DeskSlot => ({ who, ...(model ? { model } : {}), ...(effort ? { effort } : {}) });
const key = (team: DeskSlot[] = []) => JSON.stringify(team.map(slot));
const teamOf = (lanes: DeskLane[], id: string) => lanes.find(l => l.id === id)?.team;
const alike = (a: DeskLane[], b: DeskLane[]) => a.length === b.length && a.every((l, i) => l.id === b[i]!.id && key(l.team) === key(b[i]!.team));

export const planOf = (table: DeskLane[], mine?: DeskLane[], stock?: boolean): Plan => ({ table, base: mine ?? table, lanes: mine ?? table, stock, own: !!mine });
export const changed = (p: Plan) => p.restored ? p.own : !alike(p.lanes, p.base);
export const adjusted = (p: Plan) => !p.restored && (changed(p) || (p.own && !p.stock)) && !alike(p.lanes, p.table);
export const moved = (p: Plan, lane: DeskLane) => adjusted(p) && key(teamOf(p.table, lane.id)) !== key(lane.team);
export const canReset = (p: Plan) => !p.restored && (!alike(p.lanes, p.table) || (p.own && !p.stock));
export const put = (p: Plan, lane: string, team: DeskSlot[]): Plan =>
  team.length < 1 || team.length > MOST ? p : { ...p, restored: false, lanes: p.lanes.map(l => l.id === lane ? { ...l, team } : l) };
export const reset = (p: Plan): Plan => ({ ...p, lanes: p.table, restored: p.own });
/** 没改过是 undefined，不用交；恢复默认是 null；改过的只交变了的那几类。 */
export function wire(p: Plan): LanePick[] | null | undefined {
  if (!changed(p)) return undefined;
  if (p.restored) return null;
  return p.lanes.filter(l => key(teamOf(p.base, l.id)) !== key(l.team)).map(l => ({ id: l.id, team: l.team.map(slot) }));
}
/** 改到一半电脑上也变了：这边动过的几类留着，其余跟着走。 */
export function follow(p: Plan, table: DeskLane[], mine?: DeskLane[], stock?: boolean): Plan {
  const base = mine ?? table;
  const lanes = p.restored ? table : base.map(l => {
    const now = teamOf(p.lanes, l.id);
    return now && key(now) !== key(teamOf(p.base, l.id)) ? { ...l, team: now } : l;
  });
  return { table, base, lanes, stock, own: !!mine, restored: !!mine && p.restored };
}
/** 同一位用同一个模型在一类里只能排一次。没写模型的干活时用它第一个模型，和写明了那个的是同一格。 */
export function free(team: DeskSlot[], who: Pick<DeskMember, "id" | "models">, model?: string, except = -1) {
  const real = (m?: string) => m ?? who.models[0]?.id;
  return !team.some((s, i) => i !== except && s.who === who.id && real(s.model) === real(model));
}
