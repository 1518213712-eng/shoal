import type { PhoneAsk } from "../shared/remote";

/** 超出手机展示预算的请求能拒绝，允许须回到电脑核对完整内容。 */
export interface MobileReview extends PhoneAsk {
  desktopOnly?: true;
  project?: string;
  why?: string;
}
