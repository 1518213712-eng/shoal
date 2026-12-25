// 手机那一面不另编：用后台自己的换算代码，打包时把它碰磁盘、起进程的那几样换成内存版（stub.ts）。
export { DeskSession } from "../../../hub/src/remote/desk.ts";
export { mobileReview, origin, accepts } from "../../../hub/src/remote/reviews.ts";
export { phoneBoard, phoneDetail } from "../../../hub/src/pool/board.ts";
