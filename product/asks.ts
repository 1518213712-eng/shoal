import type { Ask } from "./contract";

// 旧卡只有 job；合并卡的 job 留给旧客户端，不能拿它代表整批。
export const askJobs = (a: Ask): string[] => a.jobs?.length ? a.jobs : a.job ? [a.job] : [];
export function singleJob(a: Ask) {
  const ids = askJobs(a);
  return ids.length === 1 ? ids[0] : undefined;
}
