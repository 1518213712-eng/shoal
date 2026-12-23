import type { PhoneAsk, PhoneDetail, PhoneTalk } from "../../shared/remote";

export function findMatchingAsk<T extends PhoneAsk>(asks: T[], talk: PhoneTalk | PhoneDetail): T | undefined {
  const byTalk = asks.find(a => a.talk === talk.id);
  if (byTalk) return byTalk;
  // 仅兼容全都没有编号的旧版本。多个可能的动作需要回到电脑核对。
  if (asks.some(a => a.talk)) return;
  const jobs = "all" in talk ? talk.all : talk.jobs;
  const names = new Set([talk.boss, ...jobs.filter(j=>j.state==="ask").flatMap(j=>[j.who,j.name])]);
  const candidates=asks.filter(a => names.has(a.who) && a.title.trim() === talk.now?.trim());
  return candidates.length===1 ? candidates[0] : undefined;
}
