import type { PhoneAsk } from "../shared/remote";

/** 超出手机展示预算的请求能拒绝，允许须回到电脑核对完整内容。 */
export interface MobileReview extends PhoneAsk {
  desktopOnly?: true;
  project?: string;
  why?: string;
  /**
   * 选择题。有 options 就能在手机上选；没有的（要自己写，或者内容太长）回电脑上答。
   * 一律同时标 desktopOnly：手机上还开着的旧网页不认识选项，这样它会显示「在电脑上确认」，不会把题目当成批准。
   */
  question?: true;
  options?: { title: string; why?: string; best?: true }[];
  multi?: true;
}
