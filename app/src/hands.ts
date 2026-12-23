// 有事等你点头时，输入框要不要让给它。让出去以后，框里写的就是对它的回答，回车甚至等于拒绝；
// 所以你正写着别的时不让：卡片照样弹出来、按钮照样能点，回车发出去的还是你正写的那句。

/** 手停多久算停下来了（毫秒）。 */
export const REST = 1200;

export interface Box {
  /** 弹出来时就在这段对话里。刚切过来的不算被打断，直接让。 */
  here: boolean;
  /** 已经在答这一条了。 */
  mine: boolean;
  /** 有没发出去的字或附件。 */
  draft: boolean;
  /** 上一次敲字的时刻。 */
  typed: number;
  now: number;
}
export const yields = (b: Box) => b.mine || !b.here || (!b.draft && b.now - b.typed >= REST);

/** 刚让出去就又敲进来的：手比眼快，是接着写刚才那句，不是在回答，要还回去。 */
export const slipped = (handed: number, now: number) => now - handed < REST;
