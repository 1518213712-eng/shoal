export type Lang = "zh" | "en";

export interface TextPack {
  appName: string;
  linkDirect: string;
  linkRelay: string;
  disconnect: string;
  addHome: string;
  homePreparing: string;
  homeCopy: string;
  homeCopied: string;
  homeCopyRetry: string;
  homeShare: string;
  homeOpen: string;
  homeValidity: string;
  homeInstall: string;
  homeTitle: string;
  homeHint: string;
  homePaste: string;
  homeConnect: string;
  homeInvalid: string;
  homeExpired: string;
  connectRemembered: string;
  reconnectNow: string;
  retry: string;
  nowTrackpad: string;
  nowDirect: string;
  padHint: string;
  keyboard: string;
  keyNames: string[];
  hideKeyboard: string;
  qualitySharp: string;
  qualitySmooth: string;
  displays: string;
  resetZoom: string;
  askAllowOnce: string;
  askReview: string;
  askReadOn: string;
  askFold: string;
  askNext: string;
  askMore: string;
  askDesktop: string;
  askOnMac: string;
  askDeny: string;
  askLabel: string;
  askQuestionTag: string;
  askChoose: string;
  askPicked: string;
  askPickSome: string;
  askNone: string;
  askBest: string;
  askQuestion: string;
  askOwn: string;
  askAnswerOnMac: string;
  spaceKey: string;
  stateNoSecretTitle: string;
  stateNoSecretDesc: string;
  stateInvalidQrTitle: string;
  stateInvalidQrDesc: string;
  stateConnectingTitle: string;
  stateConnectingDesc: string;
  stateUnsupportedTitle: string;
  stateUnsupportedDesc: string;
  stateWaitTitle: string;
  stateWaitDesc: string;
  stateLoadingVideoTitle: string;
  stateLoadingVideoDesc: string;
  stateDeniedTitle: string;
  stateDeniedDesc: string;
  stateUsedTitle: string;
  stateUsedDesc: string;
  stateExpiredTitle: string;
  stateExpiredDesc: string;
  stateBusyTitle: string;
  stateBusyDesc: string;
  stateClosedTitle: string;
  stateClosedDesc: string;
  stateDisconnectedTitle: string;
  stateDisconnectedDesc: string;
  stateDisconnectedDeviceDesc: string;
  stateReconnectingTitle: string;
  stateReconnectingDesc: string;
  stateAwayTitle: string;
  stateAwayDesc: string;
  stateForgottenTitle: string;
  stateForgottenDesc: string;
  stateBadSecretTitle: string;
  stateBadSecretDesc: string;
  permBothTitle: string;
  permBothDesc: string;
  permScreenTitle: string;
  permScreenDesc: string;
  permInputNotice: string;
  dragActive: string;
  progress: string;
  closeSheet: string;
  summaryWorking: string;
  summaryAsking: string;
  summaryAllDone: string;
  emptyTalks: string;
  thinking: string;
  prefixAsk: string;
  prefixCut: string;
  stateCutFallback: string;
  stateDone: string;
  moreJobs: string;
  timeJustNow: string;
  timeMinutesAgo: string;
  timeHoursAgo: string;
  timeYesterday: string;
  timeDaysAgo: string;
  sectionSteps: string;
  sectionJobs: string;
  sectionLastReply: string;
  goToApprove: string;
  verbRead: string;
  verbEdit: string;
  verbRun: string;
  verbSearch: string;
  verbWeb: string;
  verbThink: string;
  verbTool: string;
  stateStuckDesc: string;
  stepLink: string;
  stepAllow: string;
  stepLive: string;
  rescanHow: string;
  rescan1: string;
  rescan2: string;
  rescan3: string;
  menuOpen: string;
  menuLabel: string;
  more: string;
  quality: string;
  qualityToSmooth: string;
  qualityToSharp: string;
  askList: string;
  askGone: string;
  askPeek: string;
  zoneAsk: string;
  zoneWork: string;
  zoneRest: string;
  detailHead: string;
  backToList: string;
  summaryLost: string;
  emptyTitle: string;
}

export const TEXT: Record<Lang, TextPack> = {
  zh: {
    appName: "群游",
    linkDirect: "直连",
    linkRelay: "中转",
    disconnect: "断开",
    addHome: "放到主屏幕",
    homePreparing: "正在准备",
    homeCopy: "复制配对码",
    homeCopied: "已复制",
    homeCopyRetry: "重新复制配对码",
    homeShare: "点 Safari 的分享按钮，选「添加到主屏幕」",
    homeOpen: "从主屏幕打开群游，把配对码粘贴进去",
    homeValidity: "配对码 10 分钟内有效，只能用一次。",
    homeInstall: "在浏览器菜单里选「添加到主屏幕」或「安装应用」，打开后不用重新配对。",
    homeTitle: "从 Safari 带配对过来",
    homeHint: "在 Safari 里打开群游，点「放到主屏幕」复制配对码",
    homePaste: "粘贴配对码",
    homeConnect: "连接",
    homeInvalid: "配对码不对，回 Safari 重新复制",
    homeExpired: "配对码过期或用过了，回 Safari 重新复制",
    connectRemembered: "连接已记住的电脑",
    reconnectNow: "立即重连",
    retry: "重新连接",
    nowTrackpad: "触控板：在下方滑动和点按",
    nowDirect: "触屏：直接点按画面",
    padHint: "单指移动，轻点单击，双指滚动，捏合缩放，按住再滑是拖拽",
    keyboard: "键盘",
    keyNames: ["退出键", "制表键", "Command", "Option", "Control", "Shift", "复制", "粘贴", "撤销", "Command 加空格", "向左", "向下", "向上", "向右"],
    hideKeyboard: "收起",
    qualitySharp: "清晰",
    qualitySmooth: "流畅",
    displays: "屏幕",
    resetZoom: "还原",
    askAllowOnce: "允许一次",
    askReview: "先核对详情",
    askReadOn: "继续看详情",
    askFold: "收起",
    askNext: "下一条",
    askMore: "详情",
    askDesktop: "请求较长，请在电脑上核对完整内容后决定。",
    askOnMac: "在电脑上确认",
    askDeny: "拒绝",
    askLabel: "待确认",
    askQuestionTag: "等你选",
    askChoose: "看选项",
    askPicked: "确认已选 {n} 项",
    askPickSome: "至少选一项",
    askNone: "都不选",
    askBest: "推荐",
    askQuestion: "这个问题要在电脑上回答，点电脑画面里的输入框就能写。",
    askOwn: "都不合适，就在电脑画面里的输入框自己写。",
    askAnswerOnMac: "在电脑上回答",
    spaceKey: "⌘空格",
    stateNoSecretTitle: "缺少连接口令",
    stateNoSecretDesc: "链接缺少口令，请在电脑上重新扫码。",
    stateInvalidQrTitle: "二维码无效",
    stateInvalidQrDesc: "请重新扫码。",
    stateConnectingTitle: "正在连接电脑",
    stateConnectingDesc: "一般几秒就好。",
    stateUnsupportedTitle: "浏览器不支持",
    stateUnsupportedDesc: "当前浏览器无法建立安全连接，请改用最新版 Safari 或 Chrome 打开此页面。",
    stateWaitTitle: "等电脑上点「允许」",
    stateWaitDesc: "电脑上弹出了一个框，点「允许」就能用。没看到的话，在电脑上打开群游的手机页。",
    stateLoadingVideoTitle: "连上了，画面马上来",
    stateLoadingVideoDesc: "先走直连，不通就自动换成中转。",
    stateDeniedTitle: "电脑上点了拒绝",
    stateDeniedDesc: "要连的话，在电脑上换一个新的二维码再扫。",
    stateUsedTitle: "二维码已被使用",
    stateUsedDesc: "每个二维码仅限一台设备，请在电脑上重新生成。",
    stateExpiredTitle: "二维码过期了",
    stateExpiredDesc: "为了安全，二维码只在一小段时间里有用。换一个新的再扫。",
    stateBusyTitle: "电脑暂不可连接",
    stateBusyDesc: "请稍后点「重新连接」，或在电脑上重新生成二维码。",
    stateClosedTitle: "电脑已关闭连接",
    stateClosedDesc: "如需重连，请在电脑上重新生成二维码并扫描。",
    stateDisconnectedTitle: "已断开连接",
    stateDisconnectedDesc: "本次连接已结束，下次请重新扫码。",
    stateDisconnectedDeviceDesc: "本次连接已结束，可随时重新连接。",
    stateReconnectingTitle: "断了，正在重连",
    stateReconnectingDesc: "网一恢复就自动接上，不用重新扫码。",
    stateAwayTitle: "无法连接电脑",
    stateAwayDesc: "电脑可能已关机或睡眠、群游未运行，或未开启「允许记住的手机随时连接」。正在自动重试。",
    stateForgottenTitle: "电脑不认这部手机了",
    stateForgottenDesc: "电脑上把它移除了，重新扫一次码就行。",
    stateBadSecretTitle: "口令无效或已失效",
    stateBadSecretDesc: "请在电脑上重新生成二维码并扫描。",
    permBothTitle: "电脑未开启屏幕录制与辅助功能权限",
    permBothDesc: "请在电脑「系统设置 → 隐私与安全性」中为群游开启这两项权限。",
    permScreenTitle: "电脑未开启屏幕录制权限",
    permScreenDesc: "请在电脑「系统设置 → 隐私与安全性 → 屏幕录制」中开启群游。",
    permInputNotice: "电脑未开启辅助功能权限，暂无法控制键鼠。请在「系统设置 → 隐私与安全性 → 辅助功能」中开启群游。",
    dragActive: "拖拽中",
    progress: "进度",
    closeSheet: "收起",
    summaryWorking: "{n} 段在做",
    summaryAsking: "{n} 段等你",
    summaryAllDone: "都停下了",
    emptyTalks: "最近 24 小时没有对话。在电脑上跟总控说一句，这里就能看到。",
    thinking: "思考中",
    prefixAsk: "待确认：",
    prefixCut: "中断：",
    stateCutFallback: "已中断",
    stateDone: "已完成",
    moreJobs: "另 {n} 件",
    timeJustNow: "刚刚",
    timeMinutesAgo: "{n} 分钟前",
    timeHoursAgo: "{n} 小时前",
    timeYesterday: "昨天",
    timeDaysAgo: "{n} 天前",
    sectionSteps: "最近几步",
    sectionJobs: "派出去的活",
    sectionLastReply: "最后的回复",
    goToApprove: "去处理",
    verbRead: "读",
    verbEdit: "改",
    verbRun: "运行",
    verbSearch: "搜索",
    verbWeb: "查网页",
    verbThink: "思考",
    verbTool: "调用",
    stateStuckDesc: "一直没连上。看看手机有没有网，电脑醒着没有，群游开着没有。还在继续试。",
    stepLink: "找到电脑",
    stepAllow: "电脑上允许",
    stepLive: "出画面",
    rescanHow: "看怎么重新扫码",
    rescan1: "在电脑上打开群游，进「手机」页",
    rescan2: "点「生成二维码」",
    rescan3: "用手机相机扫它",
    menuOpen: "打开菜单",
    menuLabel: "电脑和画面",
    more: "更多",
    quality: "画质",
    qualityToSmooth: "换成流畅",
    qualityToSharp: "换成清晰",
    askList: "待确认的请求",
    askGone: "这一条电脑上已经处理了",
    askPeek: "{n} 条待确认，点开看",
    zoneAsk: "等你",
    zoneWork: "正在做",
    zoneRest: "停下的",
    detailHead: "这段对话",
    backToList: "回到列表",
    summaryLost: "断开了，停在刚才的样子",
    emptyTitle: "现在没有在做的事",
  },
  en: {
    appName: "Shoal",
    linkDirect: "Direct",
    linkRelay: "Relay",
    disconnect: "Disconnect",
    addHome: "Add to Home Screen",
    homePreparing: "Preparing code…",
    homeCopy: "Copy pairing code",
    homeCopied: "Copied",
    homeCopyRetry: "Try copying again",
    homeShare: "Tap Share in Safari, then choose “Add to Home Screen”.",
    homeOpen: "Open Shoal from your Home Screen and paste the pairing code.",
    homeValidity: "The code expires in 10 minutes and can only be used once.",
    homeInstall: "Choose “Add to Home screen” or “Install app” from your browser menu. You’ll stay paired.",
    homeTitle: "Transfer pairing from Safari",
    homeHint: "Open Shoal in Safari and tap “Add to Home Screen” to copy your pairing code.",
    homePaste: "Paste pairing code",
    homeConnect: "Connect",
    homeInvalid: "Invalid pairing code. Copy it again from Safari.",
    homeExpired: "This code has expired or was already used. Copy a new one from Safari.",
    connectRemembered: "Connect remembered computer",
    reconnectNow: "Reconnect now",
    retry: "Reconnect",
    nowTrackpad: "Trackpad: use the area below",
    nowDirect: "Touch: tap the screen directly",
    padHint: "Slide to move, tap to click, two fingers to scroll, pinch to zoom, hold and slide to drag",
    keyboard: "Keyboard",
    keyNames: ["Escape", "Tab", "Command", "Option", "Control", "Shift", "Copy", "Paste", "Undo", "Command Space", "Left", "Down", "Up", "Right"],
    hideKeyboard: "Hide",
    qualitySharp: "Sharp",
    qualitySmooth: "Smooth",
    displays: "Display",
    resetZoom: "Reset",
    askAllowOnce: "Allow once",
    askReview: "Review first",
    askReadOn: "Read more",
    askFold: "Less",
    askNext: "Next",
    askMore: "Details",
    askDesktop: "This request is too long to show here. Review it on your Mac.",
    askOnMac: "Review on Mac",
    askDeny: "Deny",
    askLabel: "Approval needed",
    askQuestionTag: "Your choice",
    askChoose: "See options",
    askPicked: "Confirm {n} selected",
    askPickSome: "Select at least one",
    askNone: "None of these",
    askBest: "Suggested",
    askQuestion: "Answer this one on your Mac. Tap the message box on its screen to type.",
    askOwn: "None fit? Type your own answer in the message box on your Mac's screen.",
    askAnswerOnMac: "Answer on Mac",
    spaceKey: "⌘Space",
    stateNoSecretTitle: "Missing connection code",
    stateNoSecretDesc: "Link missing code. Rescan QR code on Mac.",
    stateInvalidQrTitle: "Invalid QR code",
    stateInvalidQrDesc: "Scan the QR code again.",
    stateConnectingTitle: "Connecting to Mac",
    stateConnectingDesc: "Usually takes a few seconds.",
    stateUnsupportedTitle: "Browser not supported",
    stateUnsupportedDesc: "This browser cannot make a secure connection. Open this page in the latest Safari or Chrome.",
    stateWaitTitle: "Click Allow on your Mac",
    stateWaitDesc: "This phone found your Mac. Click Allow in the prompt there. No prompt? Open Phone in Shoal on the Mac.",
    stateLoadingVideoTitle: "Connected. Screen on its way",
    stateLoadingVideoDesc: "Trying a direct link, then relay if needed.",
    stateDeniedTitle: "Denied on your Mac",
    stateDeniedDesc: "To connect, create a new QR code on your Mac and scan it.",
    stateUsedTitle: "QR code already used",
    stateUsedDesc: "One device per code. Generate a new QR code on Mac and scan.",
    stateExpiredTitle: "QR code expired",
    stateExpiredDesc: "Codes only work for a short time. Create a new one on your Mac and scan it.",
    stateBusyTitle: "Mac temporarily unavailable",
    stateBusyDesc: "Tap Reconnect shortly, or generate a new QR code on Mac.",
    stateClosedTitle: "Connection closed on Mac",
    stateClosedDesc: "To reconnect, generate a new QR code on Mac and scan.",
    stateDisconnectedTitle: "Disconnected",
    stateDisconnectedDesc: "Session ended. Scan a new QR code to reconnect.",
    stateDisconnectedDeviceDesc: "Session ended. Reconnect anytime.",
    stateReconnectingTitle: "Connection lost, reconnecting",
    stateReconnectingDesc: "It picks up when the network returns. No need to scan again.",
    stateAwayTitle: "Cannot reach Mac",
    stateAwayDesc: "Mac may be off or asleep, Shoal closed, or “Allow remembered phones to connect anytime” disabled. Retrying automatically.",
    stateForgottenTitle: "Your Mac no longer knows this phone",
    stateForgottenDesc: "It was removed on the Mac. Scan a new code to pair again.",
    stateBadSecretTitle: "Invalid or expired code",
    stateBadSecretDesc: "Generate a new QR code on Mac and scan.",
    permBothTitle: "Screen Recording and Accessibility required",
    permBothDesc: "Enable Screen Recording and Accessibility for Shoal in macOS System Settings.",
    permScreenTitle: "Screen Recording permission required",
    permScreenDesc: "Enable Shoal in macOS System Settings → Privacy & Security → Screen Recording.",
    permInputNotice: "Accessibility permission is off; mouse and keyboard control paused. Enable Shoal in System Settings → Privacy & Security → Accessibility.",
    dragActive: "Dragging",
    progress: "Progress",
    closeSheet: "Close",
    summaryWorking: "{n} running",
    summaryAsking: "{n} waiting for you",
    summaryAllDone: "Nothing running",
    emptyTalks: "No conversations in the last 24 hours. Start one on your Mac and it shows up here.",
    thinking: "Thinking",
    prefixAsk: "Approval: ",
    prefixCut: "Stopped: ",
    stateCutFallback: "Interrupted",
    stateDone: "Completed",
    moreJobs: "+{n} more",
    timeJustNow: "Just now",
    timeMinutesAgo: "{n}m ago",
    timeHoursAgo: "{n}h ago",
    timeYesterday: "Yesterday",
    timeDaysAgo: "{n}d ago",
    sectionSteps: "Recent steps",
    sectionJobs: "Delegated tasks",
    sectionLastReply: "Latest reply",
    goToApprove: "Respond",
    verbRead: "Read",
    verbEdit: "Edit",
    verbRun: "Run",
    verbSearch: "Search",
    verbWeb: "Web",
    verbThink: "Think",
    verbTool: "Tool",
    stateStuckDesc: "Still no luck. Check that this phone is online, your Mac is awake and Shoal is open. Still trying.",
    stepLink: "Find Mac",
    stepAllow: "Allow on Mac",
    stepLive: "See screen",
    rescanHow: "How to scan again",
    rescan1: "Open Shoal on your Mac and go to Phone",
    rescan2: "Click Generate QR code",
    rescan3: "Scan it with this phone’s camera",
    menuOpen: "Open menu",
    menuLabel: "Mac and screen",
    more: "More",
    quality: "Quality",
    qualityToSmooth: "Switch to Smooth",
    qualityToSharp: "Switch to Sharp",
    askList: "Requests waiting for you",
    askGone: "Already handled on your Mac",
    askPeek: "{n} waiting. Tap to see",
    zoneAsk: "Waiting for you",
    zoneWork: "Working",
    zoneRest: "Stopped",
    detailHead: "Conversation",
    backToList: "Back to list",
    summaryLost: "Offline, showing the last update",
    emptyTitle: "Nothing running",
  },
};

export function detectPhoneLang(): Lang {
  const nav = (navigator.language || "").toLowerCase();
  return nav.startsWith("zh") ? "zh" : "en";
}
