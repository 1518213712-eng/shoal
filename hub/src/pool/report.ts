// 命令行正常退出只代表交回了结果。保留靠后的验收结论，不能把“未验证”说成通过。
const failed = /未通过|没通过|失败|未完成|没有完成|未解决|尚未完成|\b(?:fail(?:ure|ed|s)?|not passed|not done|blocked)\b/i;
const unverified = /未验|未测|未跑|未执行|没有验证|没跑|无法验证|\b(?:unverified|untested|not (?:run|tested|verified))\b/i;
/** 报告开头自己写的结论。 */
const claim = (text: string) => /^\s*(PASS|FAIL|UNVERIFIED)\b/i.exec(text)?.[1]!.toUpperCase();
// 开头写着通过，后文却明说还有没过的，仍然不算过。
const contradicted = /未通过|没通过|未完成|没有完成|未解决|尚未完成|[1-9]\d*\s*[个条项处份]?\s*(?:测试|检查|用例)?\s*失败|\b[1-9]\d*\s+(?:(?:tests?|checks?)\s+)?(?:failed|failures?)\b|\b(?:failed|failures?)\s*[:：]\s*[1-9]|^\s*FAIL\b|\b(?:not passed|not done|blocked)\b/im;
// 「无未完成项」「改前失败、改后通过」「写失败时还原」说的都不是这次的结果。
const aside = [
  /\b0\s+(?:failed|failures?)\b|\b(?:failed|failures?)\s*[:：]\s*0\b/gi,
  /(?:没有|无|(?<!\d)0\s*[个条项处]?)\s*(?:失败|未完成|未通过|没通过|未解决|未验|未测|未跑)/g,
  /(?:改|修|修复)前[^，。；\n]{0,16}失败|旧(?:实现|代码|版本?)[^，。；\n]{0,16}失败/g,
  /(?:写入?|读取?|保存|重试|启动|清理|删除|同步|连接|登录|请求|发送|查询|复制|刷新|下载|上传|加载|更新)失败(?=时|后|或|也|都|仍|会|的|不|再|就|、)/g,
  // 「失败照常发送」「失败时还原」说的是出错了怎么办。
  /(?<=^|[，。；、｜|：:（(\s])失败(?=时|后|则|就|会|照|自动|直接|不(?:影响|重试|报错|阻塞|中断))/gm,
  /\b(?:after|on|when|if|for|handles?|retry|retries)\s+(?:(?:a|an|the|any)\s+)?(?:\w+\s+)?fail(?:ed|ures?|s)\b|\bfail(?:ed|s|ing)\s+(?:before|without|prior)\b/gi,
];
const checkedText = (text: string) => aside.reduce((left, rx) => left.replace(rx, part => " ".repeat(part.length)), text);
/** 说明没过的那一处。结论那一行从严，正文里要有明确的说法才改判。 */
function trouble(text: string, clean: string) {
  const first = failed.exec(clean), line = text.trimStart().split("\n", 1)[0]!.length + text.length - text.trimStart().length;
  return claim(text) !== "PASS" || (first && first.index < line) ? first : contradicted.exec(clean);
}
export function verification(text: string) {
  const clean = checkedText(text), said = claim(text);
  if (said === "FAIL" || trouble(text, clean)) return "FAIL";
  if (said === "UNVERIFIED" || unverified.test(clean)) return "UNVERIFIED";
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
  const reason = trouble(text, clean) ?? unverified.exec(clean);
  // 失败在开头时，前后拼接会重复同一段，还会挤掉后面的信息。
  if (reason && reason.index + 116 <= limit) return text.slice(0, limit).replace(/[\uD800-\uDBFF]$/, "");
  const tail = reason ? text.slice(Math.max(0, reason.index - 40), reason.index + 116) : text.slice(-90);
  const result = limit <= tail.length + 2 ? tail.slice(0,limit) : text.slice(0, limit - tail.length - 2).replace(/[\uD800-\uDBFF]$/, "") + "…\n" + tail;
  return result.replace(/[\uD800-\uDBFF]$/, "");
}
