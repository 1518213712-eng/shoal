// 外壳开的那个「另一台 Mac」窗口的话。
export const shellWords: Record<string, string> = {
  "后台已有 15 秒没有回应": "The background service hasn’t responded for 15 seconds",
  "重开后台": "Restart service",
  "继续等待": "Keep waiting",
  "对方暂时离线": "Temporarily offline",
  "需要重新配对": "Pair again",
  "已断开": "Disconnected",
  "找不到这台 Mac": "This Mac could not be found",
  "请填写这台 Mac 的名称": "Enter a name for this Mac",
};

Object.assign(shellWords, {
  "收放侧栏": "Toggle sidebar",
  "收放池子": "Toggle pool",
  "按顺序打开对话": "Open a conversation by number",
  "上一段或下一段对话": "Previous or next conversation",
  "切换区域": "Cycle focus between regions",
  "键盘快捷键": "Keyboard shortcuts",
  "帮助": "Help",
});
