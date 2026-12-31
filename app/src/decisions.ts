import type { Reply } from "../../product/contract";

type Decision = { talk:string; title:string; action:Reply["do"]; at:number };
type Entry = Decision & { id:string };
const history = new Map<string,Entry[]>();

// 后台不写审批记录。每段最多保留 300 条，最多保留最近有操作的 100 段。
export const decisions = {
  set(id:string, decision:Decision) {
    const { talk, at } = decision;
    const rows = history.get(talk) ?? [];
    const previous = rows.findIndex(row => row.id === id);
    if (previous >= 0) rows.splice(previous,1);
    const atIndex = rows.findLastIndex(row => row.at <= at) + 1;
    rows.splice(atIndex,0,{ id, ...decision });
    if (rows.length > 300) rows.shift();
    history.delete(talk);
    history.set(talk,rows);
    if (history.size > 100) history.delete(history.keys().next().value!);
  },
  page(talk:string, from:number, until:number) {
    const rows = history.get(talk);
    if (!rows?.length) return [];
    const lower = (time:number) => {
      let left = 0, right = rows.length;
      while (left < right) {
        const mid = (left + right) >>> 1;
        if (rows[mid]!.at < time) left = mid+1;
        else right = mid;
      }
      return left;
    };
    return rows.slice(lower(from),lower(until));
  },
  delete(talk:string) { history.delete(talk); },
  retain(ids:Set<string>) {
    for (const talk of history.keys()) if (!ids.has(talk)) history.delete(talk);
  },
};
