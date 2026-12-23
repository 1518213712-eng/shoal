// 命令行正常退出只代表交回了结果。保留靠后的验收结论，不能把“未验证”说成通过。
const failed = /未通过|没通过|失败|未完成|没有完成|未解决|尚未完成|\b(?:fail(?:ure|ed|s)?|not passed|not done|blocked)\b/i;
const unverified = /未验|未测|未跑|未执行|没有验证|没跑|无法验证|\b(?:unverified|untested|not (?:run|tested|verified))\b/i;
const checkedText = (text:string) => text.replace(/\b0\s+(?:failed|failures?)\b|(?:没有|无|(?<!\d)0\s*个?)失败|\b(?:failed|failures?)\s*[:：]\s*0\b/gi, part => " ".repeat(part.length));
export function verification(text: string) {
  const clean = checkedText(text);
  if (failed.test(clean)) return "FAIL";
  if (unverified.test(clean)) return "UNVERIFIED";
  return /^(?:PASS\b|验收通过|测试通过)/im.test(text) ? "PASS" : "UNVERIFIED";
}
export function summarize(text: string, limit: number): string {
  // 合规报告的首段已经是结论。详情留给 report，但不能漏掉后文的失败或未验项。
  const split = text.search(/\r?\n[ \t]*\r?\n/);
  if (split > 0 && split <= limit) {
    const summary = text.slice(0, split);
    if (/^PASS\b[\s:：-]*[\p{L}\p{N}]/iu.test(summary) && verification(text) === "PASS") return summary;
  }
  if (text.length <= limit) return text;
  const clean = checkedText(text);
  const reason = failed.exec(clean) ?? unverified.exec(clean);
  // 失败在开头时，前后拼接会重复同一段，还会挤掉后面的信息。
  if (reason && reason.index + 116 <= limit) return text.slice(0, limit).replace(/[\uD800-\uDBFF]$/, "");
  const tail = reason ? text.slice(Math.max(0, reason.index - 40), reason.index + 116) : text.slice(-90);
  const result = limit <= tail.length + 2 ? tail.slice(0,limit) : text.slice(0, limit - tail.length - 2).replace(/[\uD800-\uDBFF]$/, "") + "…\n" + tail;
  return result.replace(/[\uD800-\uDBFF]$/, "");
}
