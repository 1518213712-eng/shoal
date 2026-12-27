import type { WebReport } from "../shared/web";

// 手动登录和退出没有后台请求编号。代号随站点退出递增，不写进读数缓存。
export type SiteReport = WebReport & { request?: string; generation?: number; reason?: string };
