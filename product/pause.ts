/**
 * 这一轮没有断，在等一样东西恢复：登录、网络、对方服务繁忙，或者那家的命令行没了动静。
 * 恢复以后自己接着说，不用人点「继续」。额度的等待另有 QuotaWait。
 */
export interface Pause extends Waiting {
  more?: Waiting[];
}
export interface Waiting {
  job?: string;
  /** 厂商正在自行重试，仍由原进程负责。 */
  api?: { max: number };
  source?: string;
  why: "login" | "net" | "busy" | "silent" | "checking" | /** 这台电脑起不了新进程 */ "crowded";
  who: string;
  since: number;
  /** 下一次自己试的时间。没有就是不再自己试，等人。 */
  next?: number;
  tries: number;
  /** 查实了是真的掉登录，要人去重新登录。 */
  ask?: true;
}
