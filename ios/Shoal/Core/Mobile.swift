// 由 tools/mobile.mjs 生成，请改 product/mobile 和 shared/waters.ts。
enum Mobile {
  enum tokens {
    static let `title` = [28,34]
    static let `body` = [17,27]
    static let `caption` = [13,18]
    static let `touch` = 44
    static let `edge` = 24
    static let `drawer` = 340
    static let `fraction` = 0.86
    enum spring {
      static let `response` = 0.35
      static let `damping` = 0.86
    }
    static let `fade` = 160
    static let `preview` = [56,36]
  }
  enum pool {
    static let `pitch` = 5
    static let `idleMs` = 20000
    static let `capacity` = 9
    static let `shy` = 22
    enum pad {
      static let `top` = 0.3
      static let `low` = 0.1
      static let `glow` = 1
    }
    enum opening {
      static let `top` = 0.36
      static let `low` = 0.06
      static let `glow` = 1.15
    }
    static let `partMs` = 760
    static let `seenMs` = 700
    static let `beat` = 5.2
    static let `pace` = 0.62
    static let `start` = 0.2
    static let `length` = 0.46
    static let `min` = 28
    static let `max` = 44
    static let `wide` = 0.34
    static let `high` = 0.13
    static let `landscape` = 0.17
    static let `center` = 0.27
  }
  enum look {
    static let `cell` = [4,6]
    static let `surface` = 30
    enum wave {
      static let `lift` = 8
      static let `base` = 6
      static let `snap` = 2
      static let `wide` = 2
      static let `crest` = 3
      static let `high` = [3,2]
      static let `long` = [0.018,0.043]
      static let `fast` = [1.1,-0.8]
    }
    enum glint {
      static let `long` = 0.006
      static let `fast` = 0.45
      static let `sharp` = 10
      static let `base` = 0.66
      static let `more` = 0.34
    }
    enum wash {
      static let `at` = [-6,3,24,46]
      static let `far` = [0.34,0.76,1]
      static let `least` = 60
    }
    enum ring {
      static let `speed` = 520
      static let `reach` = 420
      static let `wide` = 40
      static let `push` = 26
      static let `most` = 6
    }
    enum refract {
      static let `bezel` = 22
      static let `depth` = 26
      static let `cell` = 3
      static let `blur` = 3
      static let `saturate` = 1.5
      static let `ior` = 1.5
      static let `slope` = 2.6
      static let `fringe` = 1.2
      static let `fringeIn` = 8
      static let `thin` = 0.6
    }
    enum hush {
      static let `menu` = 0.25
      static let `side` = 0.3
      static let `blur` = 2.5
    }
    enum segment {
      static let `tall` = 36
      static let `pick` = 30
    }
    enum edge {
      static let `angle` = 155
      static let `wide` = 1
      static let `night` = [0,0.26,0.48,0.7,1]
      static let `day` = [0,0.3,0.55,1]
    }
    enum grain {
      static let `pitch` = 5
      static let `dot` = 0.8
      static let `wide` = 150
      static let `high` = 90
    }
    enum touch {
      static let `reach` = 190
      static let `far` = 0.46
      static let `fade` = 600
      static let `tilt` = 12
    }
    enum radius {
      static let `panel` = 24
      static let `menu` = 20
      static let `well` = 17
      static let `row` = 11
      static let `button` = 12
      static let `icon` = 10
      static let `bubble` = 20
      static let `tail` = 6
    }
    static let `inset` = 8
    enum track {
      static let `pitch` = 5
      static let `cell` = 3
      static let `tall` = 4
      static let `cap` = 6
      static let `head` = 8
      static let `beat` = 1200
      static let `ripple` = 520
    }
    enum work {
      static let `wide` = 14
      static let `high` = 6
      static let `beat` = 1400
    }
    enum kin {
      static let `size` = 7
      static let `radius` = 2
      static let `gap` = 5
    }
    enum rail {
      static let `wide` = 3
      static let `pitch` = 6
    }
    enum effort {
      static let `wide` = 3
      static let `high` = 10
      static let `gap` = 1.5
    }
    enum read {
      static let `size` = 17
      static let `line` = 29
    }
    enum prose {
      static let `gap` = 11
      static let `head` = [20,18,17]
      static let `above` = 22
      static let `rule` = 20
      static let `indent` = 24
      static let `item` = 5
      static let `dot` = 5
      static let `num` = 14
      static let `tick` = 16
      static let `code` = 14
      static let `codeLine` = 22
      static let `padX` = 16
      static let `padY` = 12
      static let `radius` = 17
      static let `inline` = 0.88
      static let `inlineX` = 5
      static let `inlineY` = 2
      static let `inlineRadius` = 6
      static let `table` = 15
      static let `th` = 13
      static let `cellX` = 14
      static let `cellY` = 8
      static let `columns` = 3
      static let `quote` = 15
      static let `host` = 12
    }
  }
  enum remote {
    enum zh {
      static let `appName` = "群游"
      static let `linkDirect` = "直连"
      static let `linkRelay` = "中转"
      static let `disconnect` = "断开"
      static let `addHome` = "放到主屏幕"
      static let `homeShare` = "点 Safari 的分享按钮，选「添加到主屏幕」"
      static let `homeInstall` = "在浏览器菜单里选「添加到主屏幕」或「安装应用」，打开后不用重新配对。"
      static let `connectRemembered` = "连接已记住的电脑"
      static let `reconnectNow` = "立即重连"
      static let `retry` = "重新连接"
      static let `nowTrackpad` = "触控板：在下方滑动和点按"
      static let `nowDirect` = "触屏：直接点按画面"
      static let `padHint` = "单指移动，轻点单击，双指滚动"
      static let `keyboard` = "键盘"
      static let `keyNames` = ["退出键","制表键","Command","Option","Control","Shift","复制","粘贴","撤销","Command 加空格","向左","向下","向上","向右"]
      static let `hideKeyboard` = "收起"
      static let `qualitySharp` = "清晰"
      static let `qualitySmooth` = "流畅"
      static let `displays` = "屏幕"
      static let `resetZoom` = "还原"
      static let `askAllowOnce` = "允许一次"
      static let `askReview` = "先核对详情"
      static let `askReadOn` = "继续看详情"
      static let `askFold` = "收起"
      static let `askNext` = "下一条"
      static let `askMore` = "详情"
      static let `askDesktop` = "请求较长，请在电脑上核对完整内容后决定。"
      static let `askOnMac` = "在电脑上确认"
      static let `askDeny` = "拒绝"
      static let `askLabel` = "待确认"
      static let `askQuestionTag` = "等你选"
      static let `askChoose` = "看选项"
      static let `askPicked` = "确认已选 {n} 项"
      static let `askPickSome` = "至少选一项"
      static let `askNone` = "都不选"
      static let `askBest` = "推荐"
      static let `askQuestion` = "这个问题要在电脑上回答，点电脑画面里的输入框就能写。"
      static let `askOwn` = "都不合适，就在电脑画面里的输入框自己写。"
      static let `askAnswerOnMac` = "在电脑上回答"
      static let `spaceKey` = "⌘空格"
      static let `stateNoSecretTitle` = "缺少连接口令"
      static let `stateNoSecretDesc` = "链接缺少口令，请在电脑上重新扫码。"
      static let `stateInvalidQrTitle` = "二维码无效"
      static let `stateInvalidQrDesc` = "请重新扫码。"
      static let `stateConnectingTitle` = "正在连接电脑"
      static let `stateConnectingDesc` = "一般几秒就好。"
      static let `stateUnsupportedTitle` = "浏览器不支持"
      static let `stateUnsupportedDesc` = "当前浏览器无法建立安全连接，请改用最新版 Safari 或 Chrome 打开此页面。"
      static let `stateWaitTitle` = "等电脑上点「允许」"
      static let `stateWaitDesc` = "电脑上弹出了一个框，点「允许」就能用。没看到的话，在电脑上打开群游的手机页。"
      static let `stateLoadingVideoTitle` = "连上了，画面马上来"
      static let `stateLoadingVideoDesc` = "先走直连，不通就自动换成中转。"
      static let `stateDeniedTitle` = "电脑上点了拒绝"
      static let `stateDeniedDesc` = "要连的话，在电脑上换一个新的二维码再扫。"
      static let `stateUsedTitle` = "二维码已被使用"
      static let `stateUsedDesc` = "每个二维码仅限一台设备，请在电脑上重新生成。"
      static let `stateExpiredTitle` = "二维码过期了"
      static let `stateExpiredDesc` = "为了安全，二维码只在一小段时间里有用。换一个新的再扫。"
      static let `stateBusyTitle` = "电脑暂不可连接"
      static let `stateBusyDesc` = "请稍后点「重新连接」，或在电脑上重新生成二维码。"
      static let `stateClosedTitle` = "电脑已关闭连接"
      static let `stateClosedDesc` = "如需重连，请在电脑上重新生成二维码并扫描。"
      static let `stateDisconnectedTitle` = "已断开连接"
      static let `stateDisconnectedDesc` = "本次连接已结束，下次请重新扫码。"
      static let `stateDisconnectedDeviceDesc` = "本次连接已结束，可随时重新连接。"
      static let `stateReconnectingTitle` = "断了，正在重连"
      static let `stateReconnectingDesc` = "网一恢复就自动接上，不用重新扫码。"
      static let `stateAwayTitle` = "无法连接电脑"
      static let `stateAwayDesc` = "电脑可能已关机或睡眠、群游未运行，或未开启「允许记住的手机随时连接」。正在自动重试。"
      static let `stateForgottenTitle` = "电脑不认这部手机了"
      static let `stateForgottenDesc` = "电脑上把它移除了，重新扫一次码就行。"
      static let `stateBadSecretTitle` = "口令无效或已失效"
      static let `stateBadSecretDesc` = "请在电脑上重新生成二维码并扫描。"
      static let `permBothTitle` = "电脑未开启屏幕录制与辅助功能权限"
      static let `permBothDesc` = "请在电脑「系统设置 → 隐私与安全性」中为群游开启这两项权限。"
      static let `permScreenTitle` = "电脑未开启屏幕录制权限"
      static let `permScreenDesc` = "请在电脑「系统设置 → 隐私与安全性 → 屏幕录制」中开启群游。"
      static let `permInputNotice` = "电脑未开启辅助功能权限，暂无法控制键鼠。请在「系统设置 → 隐私与安全性 → 辅助功能」中开启群游。"
      static let `dragActive` = "拖拽中"
      static let `progress` = "进度"
      static let `closeSheet` = "收起"
      static let `summaryWorking` = "{n} 段在做"
      static let `summaryAsking` = "{n} 段等你"
      static let `summaryAllDone` = "都停下了"
      static let `emptyTalks` = "最近 24 小时没有对话。在电脑上跟总控说一句，这里就能看到。"
      static let `thinking` = "思考中"
      static let `prefixAsk` = "待确认："
      static let `prefixCut` = "中断："
      static let `stateCutFallback` = "已中断"
      static let `stateDone` = "已完成"
      static let `moreJobs` = "另 {n} 件"
      static let `timeJustNow` = "刚刚"
      static let `timeMinutesAgo` = "{n} 分钟前"
      static let `timeHoursAgo` = "{n} 小时前"
      static let `timeYesterday` = "昨天"
      static let `timeDaysAgo` = "{n} 天前"
      static let `sectionSteps` = "最近几步"
      static let `sectionJobs` = "派出去的活"
      static let `sectionLastReply` = "最后的回复"
      static let `goToApprove` = "去处理"
      static let `verbRead` = "读"
      static let `verbEdit` = "改"
      static let `verbRun` = "运行"
      static let `verbSearch` = "搜索"
      static let `verbWeb` = "查网页"
      static let `verbThink` = "思考"
      static let `verbTool` = "调用"
      static let `stateStuckDesc` = "一直没连上。看看手机有没有网，电脑醒着没有，群游开着没有。还在继续试。"
      static let `stepLink` = "找到电脑"
      static let `stepAllow` = "电脑上允许"
      static let `stepLive` = "出画面"
      static let `rescanHow` = "看怎么重新扫码"
      static let `rescan1` = "在电脑上打开群游，进「手机」页"
      static let `rescan2` = "点「生成二维码」"
      static let `rescan3` = "用手机相机扫它"
      static let `menuOpen` = "打开菜单"
      static let `menuLabel` = "电脑和画面"
      static let `more` = "更多"
      static let `quality` = "画质"
      static let `qualityToSmooth` = "换成流畅"
      static let `qualityToSharp` = "换成清晰"
      static let `askList` = "待确认的请求"
      static let `askGone` = "这一条电脑上已经处理了"
      static let `askPeek` = "{n} 条待确认，点开看"
      static let `zoneAsk` = "等你"
      static let `zoneWork` = "正在做"
      static let `zoneRest` = "停下的"
      static let `detailHead` = "这段对话"
      static let `backToList` = "回到列表"
      static let `summaryLost` = "断开了，停在刚才的样子"
      static let `emptyTitle` = "现在没有在做的事"
      static let `reply` = "换好了：预报改用 **Open-Meteo**，请求失败就退回上一次的数据。\n\n### 改了三处\n- `src/api/forecast.ts` 一次取满七天\n- 超过 `4 秒` 就放弃，再试一次\n- 结果缓存 **30 分钟**\n\n| | 之前 | 现在 |\n|---|---|---|\n| 平均耗时 | 2.4 秒 | 0.3 秒 |\n| 超时 | 每天十几次 | 没有了 |\n\n```ts\nconst days = await forecast(city, { days: 7 });\n```\n\n还有两件事：\n\n1. 夜里的图标还是旧的\n2. 断网时的提示文字要你定\n\n> 接口说明见 [Open-Meteo](https://open-meteo.com/en/docs)"
    }
    enum en {
      static let `appName` = "Shoal"
      static let `linkDirect` = "Direct"
      static let `linkRelay` = "Relay"
      static let `disconnect` = "Disconnect"
      static let `addHome` = "Add to Home Screen"
      static let `homeShare` = "Tap Share in Safari, then choose “Add to Home Screen”."
      static let `homeInstall` = "Choose “Add to Home screen” or “Install app” from your browser menu. You’ll stay paired."
      static let `connectRemembered` = "Connect remembered computer"
      static let `reconnectNow` = "Reconnect now"
      static let `retry` = "Reconnect"
      static let `nowTrackpad` = "Trackpad: use the area below"
      static let `nowDirect` = "Touch: tap the screen directly"
      static let `padHint` = "Move · Tap to click · Two fingers to scroll"
      static let `keyboard` = "Keyboard"
      static let `keyNames` = ["Escape","Tab","Command","Option","Control","Shift","Copy","Paste","Undo","Command Space","Left","Down","Up","Right"]
      static let `hideKeyboard` = "Hide"
      static let `qualitySharp` = "Sharp"
      static let `qualitySmooth` = "Smooth"
      static let `displays` = "Display"
      static let `resetZoom` = "Reset"
      static let `askAllowOnce` = "Allow once"
      static let `askReview` = "Review first"
      static let `askReadOn` = "Read more"
      static let `askFold` = "Less"
      static let `askNext` = "Next"
      static let `askMore` = "Details"
      static let `askDesktop` = "This request is too long to show here. Review it on your Mac."
      static let `askOnMac` = "Review on Mac"
      static let `askDeny` = "Deny"
      static let `askLabel` = "Approval needed"
      static let `askQuestionTag` = "Your choice"
      static let `askChoose` = "See options"
      static let `askPicked` = "Confirm {n} selected"
      static let `askPickSome` = "Select at least one"
      static let `askNone` = "None of these"
      static let `askBest` = "Suggested"
      static let `askQuestion` = "Answer this one on your Mac. Tap the message box on its screen to type."
      static let `askOwn` = "None fit? Type your own answer in the message box on your Mac's screen."
      static let `askAnswerOnMac` = "Answer on Mac"
      static let `spaceKey` = "⌘Space"
      static let `stateNoSecretTitle` = "Missing connection code"
      static let `stateNoSecretDesc` = "Link missing code. Rescan QR code on Mac."
      static let `stateInvalidQrTitle` = "Invalid QR code"
      static let `stateInvalidQrDesc` = "Scan the QR code again."
      static let `stateConnectingTitle` = "Connecting to Mac"
      static let `stateConnectingDesc` = "Usually takes a few seconds."
      static let `stateUnsupportedTitle` = "Browser not supported"
      static let `stateUnsupportedDesc` = "This browser cannot make a secure connection. Open this page in the latest Safari or Chrome."
      static let `stateWaitTitle` = "Click Allow on your Mac"
      static let `stateWaitDesc` = "This phone found your Mac. Click Allow in the prompt there. No prompt? Open Phone in Shoal on the Mac."
      static let `stateLoadingVideoTitle` = "Connected. Screen on its way"
      static let `stateLoadingVideoDesc` = "Trying a direct link, then relay if needed."
      static let `stateDeniedTitle` = "Denied on your Mac"
      static let `stateDeniedDesc` = "To connect, create a new QR code on your Mac and scan it."
      static let `stateUsedTitle` = "QR code already used"
      static let `stateUsedDesc` = "One device per code. Generate a new QR code on Mac and scan."
      static let `stateExpiredTitle` = "QR code expired"
      static let `stateExpiredDesc` = "Codes only work for a short time. Create a new one on your Mac and scan it."
      static let `stateBusyTitle` = "Mac temporarily unavailable"
      static let `stateBusyDesc` = "Tap Reconnect shortly, or generate a new QR code on Mac."
      static let `stateClosedTitle` = "Connection closed on Mac"
      static let `stateClosedDesc` = "To reconnect, generate a new QR code on Mac and scan."
      static let `stateDisconnectedTitle` = "Disconnected"
      static let `stateDisconnectedDesc` = "Session ended. Scan a new QR code to reconnect."
      static let `stateDisconnectedDeviceDesc` = "Session ended. Reconnect anytime."
      static let `stateReconnectingTitle` = "Connection lost, reconnecting"
      static let `stateReconnectingDesc` = "It picks up when the network returns. No need to scan again."
      static let `stateAwayTitle` = "Cannot reach Mac"
      static let `stateAwayDesc` = "Mac may be off or asleep, Shoal closed, or “Allow remembered phones to connect anytime” disabled. Retrying automatically."
      static let `stateForgottenTitle` = "Your Mac no longer knows this phone"
      static let `stateForgottenDesc` = "It was removed on the Mac. Scan a new code to pair again."
      static let `stateBadSecretTitle` = "Invalid or expired code"
      static let `stateBadSecretDesc` = "Generate a new QR code on Mac and scan."
      static let `permBothTitle` = "Screen Recording and Accessibility required"
      static let `permBothDesc` = "Enable Screen Recording and Accessibility for Shoal in macOS System Settings."
      static let `permScreenTitle` = "Screen Recording permission required"
      static let `permScreenDesc` = "Enable Shoal in macOS System Settings → Privacy & Security → Screen Recording."
      static let `permInputNotice` = "Accessibility permission is off; mouse and keyboard control paused. Enable Shoal in System Settings → Privacy & Security → Accessibility."
      static let `dragActive` = "Dragging"
      static let `progress` = "Progress"
      static let `closeSheet` = "Close"
      static let `summaryWorking` = "{n} running"
      static let `summaryAsking` = "{n} waiting for you"
      static let `summaryAllDone` = "Nothing running"
      static let `emptyTalks` = "No conversations in the last 24 hours. Start one on your Mac and it shows up here."
      static let `thinking` = "Thinking"
      static let `prefixAsk` = "Approval: "
      static let `prefixCut` = "Stopped: "
      static let `stateCutFallback` = "Interrupted"
      static let `stateDone` = "Completed"
      static let `moreJobs` = "+{n} more"
      static let `timeJustNow` = "Just now"
      static let `timeMinutesAgo` = "{n}m ago"
      static let `timeHoursAgo` = "{n}h ago"
      static let `timeYesterday` = "Yesterday"
      static let `timeDaysAgo` = "{n}d ago"
      static let `sectionSteps` = "Recent steps"
      static let `sectionJobs` = "Delegated tasks"
      static let `sectionLastReply` = "Latest reply"
      static let `goToApprove` = "Respond"
      static let `verbRead` = "Read"
      static let `verbEdit` = "Edit"
      static let `verbRun` = "Run"
      static let `verbSearch` = "Search"
      static let `verbWeb` = "Web"
      static let `verbThink` = "Think"
      static let `verbTool` = "Tool"
      static let `stateStuckDesc` = "Still no luck. Check that this phone is online, your Mac is awake and Shoal is open. Still trying."
      static let `stepLink` = "Find Mac"
      static let `stepAllow` = "Allow on Mac"
      static let `stepLive` = "See screen"
      static let `rescanHow` = "How to scan again"
      static let `rescan1` = "Open Shoal on your Mac and go to Phone"
      static let `rescan2` = "Click Generate QR code"
      static let `rescan3` = "Scan it with this phone’s camera"
      static let `menuOpen` = "Open menu"
      static let `menuLabel` = "Mac and screen"
      static let `more` = "More"
      static let `quality` = "Quality"
      static let `qualityToSmooth` = "Switch to Smooth"
      static let `qualityToSharp` = "Switch to Sharp"
      static let `askList` = "Requests waiting for you"
      static let `askGone` = "Already handled on your Mac"
      static let `askPeek` = "{n} waiting. Tap to see"
      static let `zoneAsk` = "Waiting for you"
      static let `zoneWork` = "Working"
      static let `zoneRest` = "Stopped"
      static let `detailHead` = "Conversation"
      static let `backToList` = "Back to list"
      static let `summaryLost` = "Offline, showing the last update"
      static let `emptyTitle` = "Nothing running"
      static let `reply` = "Done. Forecasts now come from **Open-Meteo**, and the last good result is used if a request fails.\n\n### Three changes\n- `src/api/forecast.ts` fetches all seven days at once\n- Requests give up after `4 s`, then retry once\n- Results are cached for **30 minutes**\n\n| | Before | Now |\n|---|---|---|\n| Average time | 2.4 s | 0.3 s |\n| Timeouts | A dozen a day | None |\n\n```ts\nconst days = await forecast(city, { days: 7 });\n```\n\nTwo things left:\n\n1. The night icons are still the old ones\n2. You need to choose the offline message\n\n> API notes: [Open-Meteo](https://open-meteo.com/en/docs)"
    }
  }
  static let paint: [String: [String: [String: String]]] = ["dawn": ["night": ["top": "#422585",
"ink": "#f3f5f8",
"soft": "#ced5dc",
"faint": "#aeb6c0",
"amber": "#ffd23f",
"line": "#9050ff75",
"hover": "#9050ff33",
"on": "#9050ff57",
"rail": "#9050ffd1",
"sunk": "#0e092575",
"glass": "#23183e9e",
"thick": "#301f55e6",
"grain": "#ffcec53d",
"rimTop": "#ffcec542",
"rimLine": "#9050ff4d",
"rimLow": "#9050ff66",
"drop": "#06040f",
"glint": "#ffcec5f5",
"glintFar": "#ffcec54d",
"pick": "#9050ff4d",
"pickLine": "#ffb3c9b8",
"gap": "#2414556b",
"light": "#ffcec5",
"bubble": "#412874",
"bubbleLine": "#9050ff66"],
"day": ["top": "#d9c4fd",
"ink": "#0d1014",
"soft": "#38414b",
"faint": "#49525d",
"amber": "#6f4000",
"line": "#9953ee70",
"hover": "#9953ee24",
"on": "#9953ee3d",
"rail": "#9953eebd",
"sunk": "#fffaff6b",
"glass": "#fffaff94",
"thick": "#fffaffe6",
"grain": "#9953ee57",
"rimTop": "#ffffff",
"rimLine": "#ffffff99",
"rimLow": "#9953ee4d",
"drop": "#7843bccc",
"glint": "#81219cb8",
"glintFar": "#9953ee3d",
"pick": "#9953ee3d",
"pickLine": "#81219c99",
"gap": "#e3d6ff66",
"light": "#ff8064",
"bubble": "#efdffc",
"bubbleLine": "#9953ee66"]],
"reef": ["night": ["top": "#054049",
"ink": "#f3f5f8",
"soft": "#ced5dc",
"faint": "#aeb6c0",
"amber": "#ffd23f",
"line": "#0fa3a675",
"hover": "#0fa3a633",
"on": "#0fa3a642",
"rail": "#0fa3a6d1",
"sunk": "#03151a75",
"glass": "#0b262c9e",
"thick": "#0b353be6",
"grain": "#e8ffbf3d",
"rimTop": "#e8ffbf42",
"rimLine": "#0fa3a64d",
"rimLow": "#0fa3a666",
"drop": "#01080a",
"glint": "#e8ffbff5",
"glintFar": "#e8ffbf4d",
"pick": "#0fa3a62b",
"pickLine": "#76ebd3b8",
"gap": "#04333c6b",
"light": "#e8ffbf",
"bubble": "#0c494e",
"bubbleLine": "#0fa3a666"],
"day": ["top": "#8bdad6",
"ink": "#0d1014",
"soft": "#38414b",
"faint": "#49525d",
"amber": "#6f4000",
"line": "#18b0af70",
"hover": "#18b0af24",
"on": "#18b0af3d",
"rail": "#18b0afbd",
"sunk": "#fdfffe6b",
"glass": "#fdfffe94",
"thick": "#fdfffee6",
"grain": "#18b0af57",
"rimTop": "#ffffff",
"rimLine": "#ffffff99",
"rimLow": "#18b0af4d",
"drop": "#17898dcc",
"glint": "#00666ab8",
"glintFar": "#18b0af3d",
"pick": "#18b0af3d",
"pickLine": "#00666a99",
"gap": "#bcece766",
"light": "#f3c93b",
"bubble": "#d8f2f1",
"bubbleLine": "#18b0af66"]],
"ember": ["night": ["top": "#641e4a",
"ink": "#f3f5f8",
"soft": "#ced5dc",
"faint": "#aeb6c0",
"amber": "#ffd23f",
"line": "#c23a7275",
"hover": "#c23a7233",
"on": "#c23a7257",
"rail": "#c23a72d1",
"sunk": "#140a1775",
"glass": "#2614299e",
"thick": "#391932e6",
"grain": "#ff9a623d",
"rimTop": "#ff9a6242",
"rimLine": "#c23a724d",
"rimLow": "#c23a7266",
"drop": "#080409",
"glint": "#ff9a62f5",
"glintFar": "#ff9a624d",
"pick": "#c23a724d",
"pickLine": "#ff9d86b8",
"gap": "#3310366b",
"light": "#ff9a62",
"bubble": "#511e3d",
"bubbleLine": "#c23a7266"],
"day": ["top": "#f2c0d0",
"ink": "#0d1014",
"soft": "#38414b",
"faint": "#49525d",
"amber": "#6f4000",
"line": "#e0608c70",
"hover": "#e0608c24",
"on": "#e0608c3d",
"rail": "#e0608cbd",
"sunk": "#fffdfc6b",
"glass": "#fffdfc94",
"thick": "#fffdfce6",
"grain": "#e0608c57",
"rimTop": "#ffffff",
"rimLine": "#ffffff99",
"rimLow": "#e0608c4d",
"drop": "#ad4d73cc",
"glint": "#a82450b8",
"glintFar": "#e0608c3d",
"pick": "#e0608c3d",
"pickLine": "#a8245099",
"gap": "#f6d2dd66",
"light": "#ff8a3c",
"bubble": "#fae4ea",
"bubbleLine": "#e0608c66"]],
"abyss": ["night": ["top": "#192f8f",
"ink": "#f3f5f8",
"soft": "#ced5dc",
"faint": "#aeb6c0",
"amber": "#ffd23f",
"line": "#3a5bff75",
"hover": "#3a5bff33",
"on": "#3a5bff57",
"rail": "#3a5bffd1",
"sunk": "#05091875",
"glass": "#0f17339e",
"thick": "#141f4be6",
"grain": "#8cf5e63d",
"rimTop": "#8cf5e642",
"rimLine": "#3a5bff4d",
"rimLow": "#3a5bff66",
"drop": "#02040a",
"glint": "#8cf5e6f5",
"glintFar": "#8cf5e64d",
"pick": "#3a5bff4d",
"pickLine": "#9ab8ffb8",
"gap": "#0a1a5a6b",
"light": "#8cf5e6",
"bubble": "#1b2a6c",
"bubbleLine": "#3a5bff66"],
"day": ["top": "#becafe",
"ink": "#0d1014",
"soft": "#38414b",
"faint": "#49525d",
"amber": "#6f4000",
"line": "#4c66f770",
"hover": "#4c66f724",
"on": "#4c66f73d",
"rail": "#4c66f7bd",
"sunk": "#fdfdff6b",
"glass": "#fdfdff94",
"thick": "#fdfdffe6",
"grain": "#4c66f757",
"rimTop": "#ffffff",
"rimLine": "#ffffff99",
"rimLow": "#4c66f74d",
"drop": "#3e51c3cc",
"glint": "#2a3dbeb8",
"glintFar": "#4c66f73d",
"pick": "#4c66f73d",
"pickLine": "#2a3dbe99",
"gap": "#cbd5ff66",
"light": "#12b39f",
"bubble": "#e1e5fe",
"bubbleLine": "#4c66f766"]],
"ink": ["night": ["top": "#2f3b3f",
"ink": "#f3f5f8",
"soft": "#ced5dc",
"faint": "#aeb6c0",
"amber": "#ffd23f",
"line": "#f0f3f61f",
"hover": "#f0f3f614",
"on": "#f0f3f624",
"rail": "#f0f3f647",
"sunk": "#00000042",
"glass": "#161a206b",
"thick": "#161b22d1",
"grain": "#dfe8ea3d",
"rimTop": "#dfe8ea42",
"rimLine": "#52666c4d",
"rimLow": "#52666c66",
"drop": "#030404",
"glint": "#dfe8eaf5",
"glintFar": "#dfe8ea4d",
"pick": "#f0f3f621",
"pickLine": "#f0f3f638",
"gap": "#08090b9e",
"light": "#8fc7d6",
"bubble": "#252f33",
"bubbleLine": "#ffffff1c"],
"day": ["top": "#c4ced6",
"ink": "#0d1014",
"soft": "#38414b",
"faint": "#49525d",
"amber": "#6f4000",
"line": "#0d10141f",
"hover": "#0d10140d",
"on": "#0d101417",
"rail": "#0d101442",
"sunk": "#18304c0b",
"glass": "#ffffff6b",
"thick": "#ffffffdb",
"grain": "#8496a257",
"rimTop": "#ffffff",
"rimLine": "#ffffff99",
"rimLow": "#8496a24d",
"drop": "#687684cc",
"glint": "#0d1014b8",
"glintFar": "#8496a23d",
"pick": "#0d101414",
"pickLine": "#0d101429",
"gap": "#f8fafcb8",
"light": "#336b85",
"bubble": "#ebedec",
"bubbleLine": "#3a35271c"]]]
  static let edge: [String: [String: [String]]] = ["dawn": ["night": ["#ffcec5b3","#ffcec51f","#ffcec500","#9050ff4d","#ffcec56b"],
"day": ["#ffffff","#ffffff66","#9953ee5c","#ffffff"]],
"reef": ["night": ["#e8ffbfb3","#e8ffbf1f","#e8ffbf00","#0fa3a64d","#e8ffbf6b"],
"day": ["#ffffff","#ffffff66","#18b0af5c","#ffffff"]],
"ember": ["night": ["#ff9a62b3","#ff9a621f","#ff9a6200","#c23a724d","#ff9a626b"],
"day": ["#ffffff","#ffffff66","#e0608c5c","#ffffff"]],
"abyss": ["night": ["#8cf5e6b3","#8cf5e61f","#8cf5e600","#3a5bff4d","#8cf5e66b"],
"day": ["#ffffff","#ffffff66","#4c66f75c","#ffffff"]],
"ink": ["night": ["#dfe8eab3","#dfe8ea1f","#dfe8ea00","#52666c4d","#dfe8ea6b"],
"day": ["#ffffff","#ffffff66","#8496a25c","#ffffff"]]]
  static let sky: [String: [String: [String]]] = ["dawn": ["night": ["#0e0925","#351e6d","#ca92e1"],
"day": ["#fffaff","#ffe6e6","#ffa28f"]],
"reef": ["night": ["#03151a","#05353d","#32b2aa"],
"day": ["#fdfffe","#fbf6df","#f6d872"]],
"ember": ["night": ["#140a17","#50193d","#cc496f"],
"day": ["#fffdfc","#ffebdd","#ffaa72"]],
"abyss": ["night": ["#050918","#142671","#4774fb"],
"day": ["#fdfdff","#d7f1f0","#54c8ba"]],
"ink": ["night": ["#0d1014","#0d1014","#0d1014"],
"day": ["#ffffff","#ffffff","#ffffff"]]]
  static let wash: [String: [String: [String]]] = ["dawn": ["night": ["#b176ee","#9050ff","#5831a7","#422585","#3c227b","#241455","#1a0f3f"],
"day": ["#ad5cd2","#9953ee","#c7a4f9","#d9c4fd","#dbc8fd","#e3d6ff","#dcc9fd"]],
"reef": ["night": ["#50bfae","#0fa3a6","#085c63","#054049","#053d46","#04333c","#04262d"],
"day": ["#44b598","#18b0af","#6bcecb","#8bdad6","#95ded9","#bcece7","#ace6e1"]],
"ember": ["night": ["#d4576d","#c23a72","#7e2655","#641e4a","#5a1b46","#331036","#250d28"],
"day": ["#e6687c","#e0608c","#eda5bd","#f2c0d0","#f3c4d3","#f6d2dd","#f4c7d5"]],
"abyss": ["night": ["#5389f8","#3a5bff","#223bae","#192f8f","#162b84","#0a1a5a","#08123c"],
"day": ["#4075e5","#4c66f7","#9eaefc","#becafe","#c1ccfe","#cbd5ff","#becafe"]],
"ink": ["night": ["#12161b","#12161b","#12161b","#12161b","#0e1114","#080a0c","#050607"],
"day": ["#ffffff","#ffffff","#ffffff","#ffffff","#f8f9fb","#eef2f6","#e9eef3"]]]
  static let ui = ["手机和电脑在同一个网络。在电脑的「连接」页打开「在这个 Wi‑Fi 里随时能连」，下次连接会更快。": "Your phone and Mac are on the same network. On the Mac, open Connect and turn on “Allow anytime on this Wi-Fi” for a faster connection next time.",
"两边的网络不让直接连，先走中转，会一直自己再试。": "These networks block a direct connection, so a relay is in use. Shoal keeps retrying.",
"直连断开了，先走中转，正在自己接回来。": "The direct connection dropped. Using a relay while Shoal reconnects.",
"画面和操作直接在两台设备之间传送。": "Screen and input travel directly between the two devices.",
"先走中转，正在试着直连。": "Using a relay while Shoal tries a direct connection.",
"演示数据": "Demo data",
"左边栏": "Sidebar",
"电脑屏幕": "Mac screen",
"对话": "Chat",
"电脑": "Computers",
"关闭": "Close",
"返回": "Back",
"新对话": "New chat",
"搜索": "Search",
"搜索说过的话": "Search messages",
"没有找到对话": "No conversations found",
"换个词试试": "Try another word",
"正在做": "Working",
"等你的": "Waiting for you",
"停止": "Stop",
"归档": "Archive",
"设置": "Settings",
"额度": "Quota",
"已交回": "Returned",
"在做": "Working",
"未做完": "Unfinished",
"派给 3 位": "Assigned to 3",
"2 已交回 · 1 在做": "2 returned · 1 working",
"读 4 个文件，跑 2 条命令": "Read 4 files, ran 2 commands",
"读": "Read",
"运行": "Run",
"改过的文件": "Changed files",
"到最新": "Jump to latest",
"今天": "Today",
"过程": "Activity",
"文件改动": "Changes",
"复制": "Copy",
"已复制": "Copied",
"请选中代码复制": "Select the code to copy",
"放大字号": "Larger text",
"缩小字号": "Smaller text",
"断点": "Interrupted",
"等额度": "Waiting for quota",
"预计 10:47 恢复，届时自动接着做": "Expected at 10:47. Work will resume automatically.",
"现在接着做": "Resume now",
"接着做": "Resume",
"不等了": "Stop waiting",
"已停止": "Stopped",
"正在核对预报": "Checking the forecast",
"已允许一次": "Allowed once",
"已拒绝": "Denied",
"下一步想做什么？": "What would you like to do?",
"添加": "Add",
"照片": "Photos",
"拍照": "Camera",
"文件": "Files",
"移除": "Remove",
"说点什么": "Message",
"补充要求，或调整方向…": "Add a detail or change direction…",
"还有 {n} 段": "{n} more",
"发送": "Send",
"排队发送": "Queue message",
"已排队": "Queued",
"语音输入": "Dictate",
"用键盘上的麦克风说话": "Tap the microphone on your keyboard",
"总控": "Lead",
"模型与强度": "Model and effort",
"模型": "Model",
"强度": "Effort",
"权限": "Permissions",
"每次询问": "Always ask",
"只做计划": "Plan only",
"低": "Low",
"中": "Medium",
"高": "High",
"快捷动作": "Shortcuts",
"聚焦搜索": "Spotlight",
"调度中心": "Mission Control",
"切换应用": "Switch apps",
"截图": "Screenshot",
"锁屏": "Lock screen",
"音量": "Volume",
"播放或暂停": "Play or pause",
"屏幕": "Displays",
"电脑面板": "Mac controls",
"直连 14 毫秒": "Direct · 14 ms",
"已接电源 · 开机 3 小时": "Plugged in · Up for 3 hours",
"熄屏": "Turn display off",
"关机": "Shut down",
"按住一秒": "Hold for one second",
"有 1 段活会停。磁盘已加密，开机后要在电脑上输入密码才能重新连接。": "One task will stop. The disk is encrypted. Enter your password on the Mac after startup to reconnect.",
"一直叫得到": "Keep awake on power",
"睡着了": "Asleep",
"连不上，上次 2 小时前": "Offline · Last seen 2 hours ago",
"叫醒": "Wake",
"发出去了，还没回应": "Sent, waiting for a response",
"重试": "Retry",
"请检查电脑的网络连接": "Check your Mac’s connection",
"已熄屏": "Display off",
"已锁屏": "Locked",
"语言": "Language",
"跟随电脑": "Match Mac",
"中文": "Chinese",
"水色": "Water",
"跟随时间": "Time of day",
"破晓": "Dawn",
"珊瑚礁": "Reef",
"落日": "Sunset",
"深海": "Abyss",
"墨": "Ink",
"明暗": "Appearance",
"跟随系统": "System",
"浅": "Light",
"深": "Dark",
"指针速度": "Pointer speed",
"滚动方向": "Scroll direction",
"自然": "Natural",
"反向": "Reverse",
"触感": "Haptics",
"应用锁": "App lock",
"请使用系统屏幕锁保护网页。": "Use your device screen lock to protect the web app.",
"记住的电脑": "Remembered Macs",
"关于": "About",
"群游": "Shoal",
"演示操作不会改变电脑。": "Demo actions won’t affect your Mac.",
"对话暂时打不开": "Can’t open this chat",
"检查连接后再试。": "Check the connection and try again.",
"继续": "Continue",
"收起": "Collapse",
"等待电脑": "Waiting for your Mac",
"在电脑上解锁": "Unlock on your Mac",
"已关机": "Powered off",
"重新连接": "Reconnect",
"已开启": "On",
"已关闭": "Off",
"换屏": "Switch display",
"更多": "More",
"键盘": "Keyboard",
"预报卡片": "Forecast card",
"低电量模式": "Low Power Mode",
"天气应用": "Weather",
"选择城市": "Select a city",
"选择题": "Single choice",
"多选": "Multiple choice",
"长命令": "Long command",
"待确认": "Approval",
"查看演示": "Explore demo",
"连接状态": "Connection",
"打开": "Open",
"添加附件": "Add attachment",
"收起键盘": "Hide keyboard",
"确定": "Done",
"已保存": "Saved",
"已归档": "Archived",
"已选": "Selected",
"已播放": "Playing",
"已暂停": "Paused",
"清除": "Clear",
"从电脑查看": "Review on Mac",
"已读": "Read",
"当前": "Current",
"聚焦": "Focus",
"轻点刷新": "Tap to refresh",
"恢复": "Resume",
"等待回复": "Waiting for reply",
"默认": "Default",
"键入代码": "Type code",
"项目": "Project",
"更多操作": "More actions",
"允许一次": "Allow once",
"网络错误": "Network error",
"连接中断": "Connection lost",
"请求超时": "Request timed out",
"请更新电脑上的群游以查看完整对话": "Update Shoal on the Mac to view full chats",
"已在另一台设备上打开": "Opened on another device",
"它睡着了": "Your Mac is asleep",
"正在重启": "Restarting",
"请在同一网络的另一台电脑上叫醒它": "Wake it from another Mac on the same network",
"自动": "Auto",
"直连": "Direct",
"中转": "Relay",
"画质": "Quality",
"流畅": "Smooth",
"清晰": "Sharp",
"清晰度": "Picture quality",
"动起来先求顺，停下来补成原画": "Smooth in motion, full detail at rest",
"省流量，字会糊一点": "Less data, softer text",
"一直传电脑原来的像素，更费流量": "Always the Mac's own pixels, more data",
"正在传 {size}": "Receiving {size}",
"正在看": "Viewing",
"需要在电脑上点一次": "Allow this once on your Mac",
"已接电源": "Plugged in",
"使用电池": "On battery",
"充电中": "Charging",
"开机 {h} 小时 {m} 分钟": "Uptime {h}h {m}m",
"有 {n} 段活会停。": "This will stop {n} active chats.",
"磁盘已加密，开机后要有人在电脑前输入密码才能重新连接。": "Disk encryption is on. Someone must enter the password at the Mac after startup before you can reconnect.",
"提醒": "Notifications",
"等你点头": "Approval needed",
"做完了": "Work finished",
"断了": "Work interrupted",
"额度恢复接着做了": "Resumed after quota reset",
"干着活快没电了": "Low battery while working",
"先在电脑上开启固定地址": "Set up a fixed address on the Mac first",
"添加到主屏幕后，从主屏幕打开": "Add to Home Screen and open it there",
"请在系统设置里允许通知": "Allow notifications in system settings",
"此浏览器不支持网页推送": "Web Push is unavailable in this browser",
"允许通知": "Allow notifications",
"关闭通知": "Turn off notifications",
"无法开启提醒，请检查通知权限": "Check notification permission and try again",
"互传": "Transfer",
"输入文字": "Enter text",
"存到手机": "Save file",
"发给它看": "Attach to chat",
"取消": "Cancel",
"继续传输": "Resume transfer",
"文件校验不一致": "File verification failed",
"单个文件不能超过 200 MB": "Files must be 200 MB or smaller",
"传输中": "Transferring",
"电脑未提供上传校验值": "No upload checksum returned by Mac",
"已核对 SHA-256": "SHA-256 verified",
"电脑上的文件已变化": "The file on the Mac has changed",
"撤回": "Withdraw",
"已截短，请到电脑上查看全文": "Truncated. View the full content on the Mac.",
"已完成": "Finished",
"稍后再试": "Try again later",
"读取更早的内容": "Load earlier messages",
"自动改文件": "Allow edits",
"极高": "Extra high",
"最高": "Maximum",
"持久": "Persistent",
"编辑": "Edit",
"联网": "Web",
"思考": "Think",
"工具": "Tool",
"{n} 个步骤": "{n} steps",
"派给 {n} 位": "Delegated to {n}",
"预计 {time} 恢复，届时自动接着做": "Expected to resume automatically at {time}",
"上下文已整理": "Context compacted",
"已自动接上": "Reconnected",
"更早的记录未载入": "Earlier history omitted",
"已带入上下文": "Context included",
"没有可用的成员": "No available members",
"新建项目请到电脑上操作": "Create a project on the Mac first",
"查看原文": "View file",
"请先输入内容": "Enter a message first",
"已发送": "Sent",
"正在连接": "Connecting",
"可在手机网页上开启提醒": "Enable notifications in the mobile web app",
"返回对话": "Back to chat",
"无法读取文件": "Unable to read file",
"正在载入": "Loading",
"正在等待额度恢复": "Waiting for quota to reset",
"派活": "Delegate",
"单独做": "Work solo",
"分工模式": "Work mode",
"新消息": "New messages",
"未取得上传校验值": "Upload checksum unavailable",
"放大": "Expand",
"退出全屏": "Exit full screen",
"收起屏幕": "Hide screen",
"键盘在本机": "Keyboard here",
"取回键盘": "Release keyboard",
"按两下 ⌃ 取回键盘": "Press Control twice to release the keyboard",
"减小音量": "Volume down",
"增大音量": "Volume up",
"静音": "Mute",
"上一首": "Previous track",
"下一首": "Next track",
"派出去的活": "Delegated tasks",
"仅显示最近改过的 500 个文件": "Showing the 500 most recently changed files",
"已删除": "Deleted",
"反向滚动": "Reverse scrolling",
"请一次拖入一个文件": "Drop one file at a time",
"全部": "All",
"还有 {n} 个": "{n} more",
"还有 {n} 件": "{n} more",
"主题": "Theme",
"深色": "Dark",
"浅色": "Light",
"字体": "Font",
"衬线正文": "Serif reading",
"无衬线": "Sans-serif",
"系统": "System",
"操控": "Control",
"安全": "Security",
"自然滚动": "Natural scrolling",
"打开时要面容解锁": "Require Face ID to open",
"断开连接": "Disconnect",
"全部的活": "All tasks",
"改名": "Rename",
"选字": "Select text",
"引用到输入框": "Quote in reply",
"下次仍会询问": "Ask again next time",
"拒绝": "Deny",
"将尝试其他方式继续": "Will try another approach",
"{name} 派发给": "{name} assigned to",
"等 {who} 交回": "Waiting for {who}",
"{n} 已交回": "{n} returned",
"{n} 在做": "{n} working",
"{n} 等你确认": "{n} need you",
"{n} 等额度": "{n} waiting for quota",
"接通电源": "Plugged in",
"按住关机": "Hold to shut down",
"按住 1 秒，会中断 {n} 件正在做的活。": "Hold for 1 second. This interrupts {n} running tasks.",
"按住 1 秒。": "Hold for 1 second.",
"继续当前对话": "Continue this chat",
"附近的电脑": "Nearby Macs",
"还没有对话": "No chats yet",
"扫码连接": "Scan to connect",
"粘贴网址": "Paste a link",
"连上你的 Mac": "Connect your Mac",
"上次 {t}": "Last used {t}",
"连不上": "Unreachable",
"衬线示例：阅读长段回复": "Serif example: reading a long reply",
"切换深浅": "Switch light or dark",
"这一刻 {n} 件在动": "{n} active at this moment",
"开机 {t}": "Up {t}",
"暂无任务": "No tasks",
"没有改过的文件": "No changed files",
"保存": "Save",
"请输入名称": "Enter a name",
"、": ", ",
"等 {names} 交回": "Waiting for {names}",
"{n} 段": "{n} chats",
"把首页改成能看七天的天气卡片": "Show a seven-day forecast on the home page",
"English": "English",
"开机": "Uptime",
"天气小站": "Weather",
"写七天天气卡片": "Build the weekly card",
"修改 src/WeekCard.tsx": "Editing src/WeekCard.tsx",
"查接口一次最多给几天": "Connect the weather API",
"能拿到七天的逐日预报。": "Seven days are available.",
"把「明日」改成「明天」": "Use “tomorrow” for day two",
"已换成「明天」。": "Updated the label.",
"挑一挑七天卡片的设计": "Check the layout",
"正在输出": "Writing",
"检查预报数据": "Review the forecast",
"检查温度单位": "Checking the units",
"等 Codex、Grok 交回": "Waiting for Codex and Grok",
"分好了，几件同时做，交回来我再看。": "I’ve split up the work. I’ll check the results as they come in.",
"排查首页首屏加载慢": "Slow first launch",
"有时候打开是空白，查一下。": "Sometimes it opens blank. Please investigate.",
"七天预报先上哪几样？": "Which parts of the week view should ship first?",
"七天的卡片放在哪儿？": "Where should the seven-day card go?",
"最高最低温": "Highs and lows",
"下雨概率": "Chance of rain",
"接口里已经有了": "The API already returns it",
"风力": "Wind",
"首页最上面": "Top of the home page",
"一打开就看到，当天的往下挪": "Visible right away. Today moves down",
"当天天气下面": "Below today",
"不动现在的布局": "Keeps the current layout",
"单独一页": "Its own page",
"首页放一个入口": "The home page links to it",
"请求运行此命令": "Request to run a command",
"计算星期几要用，项目里还没有日期库": "Calculate weekdays. The project has no date library yet.",
"GEO 内容": "GEO content",
"读书笔记": "Reading notes",
"分析首屏打包体积与代码拆分": "Analyze the initial bundle and code splitting",
"排查预报接口首屏瀑布流耗时": "Trace the forecast request waterfall on first load",
"重写七天预报组件与单元测试": "Rewrite the seven-day forecast component and unit tests",
"核对多天预报接口字段与限流": "Check multi-day forecast fields and rate limits",
"审查窄屏排布与断网兜底": "Review the narrow layout and offline fallback",
"首屏打开有点慢，帮我同时查一下包体积和接口耗时。": "The first screen is slow. Check bundle size and API timing in parallel.",
"已经拆成两路并行排查，等两边结果交回后我合在一起给你优化方案。": "I split the investigation into two parallel tracks. I will combine both results into an optimization plan.",
"把首页的七天预报卡片和接口一起重构一下，顺便检查断网和窄屏表现。": "Refactor the seven-day forecast card and API, then check offline and narrow-screen behavior.",
"好，我把三件事拆开并行推进。": "I split the three parts into parallel work.",
"这周写什么": "What should we write this week",
"三个选题都列好了，放在 docs/topics.md。": "The three topics are ready in docs/topics.md.",
"图标换成线条的": "Use outline icons",
"换好了，一共 14 个，都是 24 的画布。": "Done. All 14 icons use a 24px canvas.",
"晴天和多云两个图标高低不一样": "The sunny and cloudy icons sit at different heights",
"两个图标的基线统一了，都按 24 的画布居中。": "The two icon baselines now match. Both are centered on a 24px canvas.",
"预报表总是超时，能不能换一家接口": "The forecast table keeps timing out. Can we try another API",
"换好了：接口改成另一家，失败时退回原来的数据，缓存加上了。": "Done. The API now uses another provider, falls back to the old data on failure and caches the result.",
"为什么没用 grid 的 auto-fit": "Why not use grid auto-fit",
"auto-fit 在 700 到 900 之间会掉成两列半，当天那块就不居中了。": "Between 700 and 900 px, auto-fit leaves half a column and today’s card is no longer centered.",
"首页太挤了，重新排一下，先看重点": "The home page is crowded. Reorder it so the key information comes first",
"重排好了：当天的温度放最大，其余收成一行。": "Rearranged. Today's temperature is largest and the rest fits on one line.",
"还有 {n} 项": "{n} more pending",
"{n} 没做完": "{n} unfinished",
"已手动停止": "Stopped manually",
"由总控停止": "Stopped by the lead",
"额度已用尽": "Out of quota",
"网络中断": "Network disconnected",
"应用已退出": "App quit",
"需要重新登录": "Sign-in required",
"发生错误": "Error",
"当前套餐不支持": "Not included in current plan",
"等待额度恢复": "Waiting for quota",
"等待额度恢复，预计 {at}": "Waiting for quota, expected {at}",
"预计 {at} 恢复，届时自动接着做": "Expected to reset at {at}. Work will resume automatically",
"恢复时间未知，每半小时重试一次": "Recovery time unknown; retries every half hour",
"上下文已满，已带上前文结论新开对话": "Context full. Started a new chat with prior conclusions",
"上下文已自动压缩": "Context compacted automatically",
"应用曾中途退出，已自动继续": "The app closed midway. Work has resumed",
"更早的 {n} 条没有读进来": "{n} earlier entries were not loaded",
"{a} {why}，已由 {b} 接替": "{a}: {why}. {b} takes over",
"{name} · {model}，推理强度{e}": "{name} · {model}, reasoning effort {e}",
"总控由 {a} 更换为 {to}": "Lead changed from {a} to {to}",
"总控调整为 {to}": "Lead now runs {to}",
"已开启 ultracode": "Ultracode on",
"已关闭 ultracode": "Ultracode off",
"已开启快速模式": "Fast mode on",
"已改回标准速度": "Back to standard speed",
"已载入共同记忆：{list}": "Loaded shared memory: {list}",
"承接「{title}」的结论": "Continuing from conclusions of “{title}”",
"{name} 询问": "{name} asked",
"你的回复": "Your reply",
"已记入共同记忆：": "Saved to shared memory: ",
"未记入共同记忆": "Not saved to shared memory",
"很高": "Higher",
"未收到交回的结果": "No result was recorded",
"全部交回，共 {t}": "All returned in {t}",
"{boss} 派给 {n} 位": "{boss} assigned {n}",
"{m} 月 {d} 日": "{m}/{d}",
"思考中": "Thinking",
"执行中插入": "Added while it was working",
"未登录": "Not signed in",
"未安装": "Not installed",
"{n} 个并行处理": "{n} in parallel",
"耗时 {t}": "Duration {t}",
"派发 {n} 项任务": "assigned {n:task|tasks}",
"修改 {n} 个文件": "modified {n:file|files}",
"{n} 秒": "{n} s",
"{m} 分 {s} 秒": "{m} min {s} s",
"{h} 小时 {m} 分": "{h} h {m} min",
"{n} 条": "{n:note|notes}",
"{n} 个文件": "{n:file|files}",
"，": ", ",
"停止「{title}」": "Stop “{title}”",
"{name} · {model}": "{name} · {model}",
"任务要求": "Task",
"先在电脑上建一个项目": "Create a project on your Mac first",
"打开「{mac}」上的群游，点左边栏「项目」旁的加号": "Open Shoal on {mac} and click the plus next to Projects",
"电脑上还没有能用的 AI": "No AI is ready on your Mac",
"打开「{mac}」上的群游，在「设置」里安装或登录": "Open Shoal on {mac}, then install one or sign in from Settings",
"{name} 要在电脑上重新登录": "Sign in to {name} on your Mac",
"文件已经不在了": "This file is no longer there.",
"这种文件手机上看不了，可以存到手机": "This file can’t be previewed here. You can save it instead.",
"读 {n} 个文件": "Read {n:file|files}",
"改 {n} 个文件": "Edited {n:file|files}",
"运行 {n} 条命令": "Ran {n:command|commands}",
"搜索 {n} 次": "Searched {n:time|times}",
"查网页 {n} 次": "Browsed {n:page|pages}",
"调用 {n} 个工具": "Used {n:tool|tools}",
"{n} 步失败": "{n:step|steps} failed",
"此步骤失败": "This step failed",
"从此处继续": "Continue from here",
"沿用当前对话，已派发新任务": "Continuing this chat with a new task",
"不等了，改派给其他成员": "Stop waiting and hand over",
"前面还有 {n} 步": "{n:earlier step|earlier steps}",
"读取": "Read",
"修改": "Edit",
"查询": "Query",
"调用": "Call",
"已中断": "Interrupted",
"没翻到那一条，可能太靠前了": "Couldn’t find that message. It may be too far back",
"步骤": "Steps",
"展开全文": "Show all",
"正在读 {name}": "Reading {name}",
"正在改 {name}": "Editing {name}",
"正在运行 {name}": "Running {name}",
"正在搜索": "Searching",
"正在查网页": "Browsing the web",
"正在思考": "Thinking",
"停止这项任务": "Stop this job",
"{a} 到 {b}，用时 {t}": "{a} to {b}, took {t}",
"接着说…": "Write a reply…",
"向 {name} 描述你的任务": "Describe your task for {name}",
"点亮": "Turn display on",
"解锁": "Unlock",
"屏幕熄着": "Display is off",
"输入这台 Mac 的登录密码": "Enter this Mac’s login password",
"用面容记住": "Remember with Face ID",
"密码只存在这台手机里，电脑不留": "Stored only on this phone. Your Mac keeps no copy.",
"密码只用这一次，不会存下来": "Used once and never stored",
"正在解锁": "Unlocking",
"已解锁": "Unlocked",
"画面断了，正在接": "Picture lost. Reconnecting",
"锁屏、熄屏以后，随时能在这里点亮和解锁": "You can turn the display on and unlock from here at any time",
"随时连得上": "Always reachable",
"屏幕可以黑，电脑不睡。合上盖子、电量低于 20% 时仍会睡。": "The display can go dark but the Mac stays awake. It still sleeps when the lid closes or the battery drops below 20%.",
"关机以后，要有人到电脑前按开机键": "After shutting down, someone has to press the power button",
"电脑合上了盖子，或者没电了": "The lid is closed or the battery ran out",
"在电脑上输入这个码": "Enter this code on your Mac",
"打开电脑上的群游，在「连接」里输入这 6 位数字": "Open Shoal on your Mac and enter these 6 digits in Connect",
"5 分钟内有效，到时候会自己换一个": "Valid for 5 minutes, then a new one appears",
"换一个码": "New code",
"正在取配对码": "Getting a code",
"电脑上还没打开连接": "Connections are off on your Mac",
"填电脑的地址": "Enter your Mac’s address",
"用配对码连接": "Connect with a code",
"中转站": "Shelf",
"放进中转站": "Add to Shelf",
"放进来的东西，连着这台电脑的设备都能取": "Anything here is available to every device connected to this Mac",
"还没有东西": "Nothing here yet",
"7 天后自动清掉": "Removed automatically after 7 days",
"粘贴到这里，电脑上就能看到": "Paste here to see it on your Mac",
"来自 {name}": "From {name}",
"这台电脑": "This Mac",
"单个文件不能超过 1 GB": "Files must be 1 GB or smaller",
"删掉": "Delete",
"已放进中转站": "Added to Shelf",
"剪贴板自动对上": "Sync clipboards",
"谁最后复制，两边粘贴的就是谁的": "Whichever device copied last is what you paste on both",
"打开群游时对一次": "Syncs when you open Shoal",
"要每次都不问：在系统设置的群游里，把「从其他 App 粘贴」改成「允许」": "To stop iPhone asking every time, open Settings › Shoal and set Paste from Other Apps to Allow",
"有事弹提醒": "Notify me",
"App 放到后台也连着，会多用一点电": "Stays connected in the background and uses a little more battery",
"划掉 App 或重启手机后收不到，再打开一次就好": "Stops if you swipe Shoal away or restart the phone. Open it once to resume.",
"试一条": "Send a test",
"锁上手机，10 秒后会弹一条": "Lock your phone. A notification arrives in 10 seconds.",
"通知没有打开": "Notifications are off",
"去打开": "Open Settings",
"正在接上": "Reconnecting",
"电脑可能不认这次连接了": "Your Mac may no longer recognize this connection",
"配对码对上了，正在连接": "Code accepted. Connecting",
"电脑不认这台设备了，重新配对一次就好": "This device was removed on your Mac. Pair again to reconnect",
"在电脑上打开群游，到「连接」里打开。打开以后，数字会自己出来": "Open Shoal on your Mac and turn on connections in Connect. The code will then appear here",
"等着配对的设备太多了": "Too many devices are waiting to pair",
"过几秒会自己再试": "Trying again in a few seconds",
"连不上电脑": "Can’t reach your Mac",
"看看网络通不通，电脑和群游开着没有。会自己再试": "Check your network, and that your Mac and Shoal are running. Retrying automatically",
"打开以后会显示 6 位配对码，在电脑的「连接」里输进去就连上": "It shows a 6-digit pairing code. Enter it in Connect on your Mac",
"加照片": "Add photos",
"加文件": "Add files",
"复制文字": "Copy text",
"松手，放进中转站": "Drop to add to Shelf",
"等连上接着传": "Resumes once connected",
"正在取": "Fetching",
"没传完": "Not finished",
"存到这台 Mac": "Save to this Mac",
"接着传": "Resume",
"这个浏览器一次最多存 {n} MB，更大的请在电脑上取": "This browser can save up to {n} MB at a time. Get larger files on your Mac",
"没有预览，可以存下来看": "No preview available. You can save it instead",
"{n} 件新的": "{n} new",
"登录密码": "Login password",
"已点亮": "Display is on",
"文字": "Text",
"密码不对": "Wrong password",
"已用完": "Used up",
"估算": "Estimated",
"还剩 {value}": "{value} left",
"请在电脑上重新登录": "Sign in again on your Mac",
"正在刷新": "Refreshing",
"暂时用不了": "Currently unavailable",
"不提供余额": "Balance not provided",
"未开通套餐": "No active plan",
"未读到余额": "Balance unavailable",
"未读到额度": "Quota unavailable",
"暂无可用的订阅读数": "No subscription readings available",
"订阅额度都充足": "All subscriptions have room",
"余量最少": "Lowest remaining",
"刷新": "Refresh",
"订阅": "Subscriptions",
"API": "API",
"最近 7 天用量": "Last 7 days",
"今天 {n} token": "Today · {n} tokens",
"{at} 读取": "Read at {at}",
"{at} 恢复": "Resets {at}",
"刷新失败，请检查电脑连接": "Refresh failed. Check your Mac connection",
"各家额度都够用": "All providers have plenty left",
"{name} {period}的额度用完了": "{name} has used up its {period} quota",
"{name} {period}只剩 {value}": "{name} has just {value} of its {period} quota left",
"{name} {period}还剩 {value}": "{name} has {value} of its {period} quota left",
"预计 {at}": "Est. {at}",
"预计 {at} 恢复": "Expected to reset {at}",
"明天 {at}": "tomorrow at {at}",
"今天的额度": "daily",
"本周的额度": "weekly",
"本月的额度": "monthly",
"2 小时内": "2-hour",
"5 小时内": "5-hour",
"{n} 万": "{n} × 10,000",
"{n} 亿": "{n} × 100,000,000",
"手机 App": "iPhone app",
"电脑版": "Desktop",
"网页版": "Web",
"请安装同版本的 App": "Install the matching version of the iPhone app.",
"请刷新网页": "Refresh this page.",
"请更新电脑版": "Update the desktop app.",
"第 {n} 项": "Item {n}",
"已展开": "Expanded",
"已收起": "Collapsed",
"已勾选": "Checked",
"未勾选": "Unchecked",
"复制地址": "Copy address",
"上下文用量": "Context usage",
"完成": "Done",
"不再询问": "Never ask",
"允许编辑": "Allow edits",
"分工": "Team",
"动手前问我": "Ask first",
"快速": "Fast",
"推理强度": "Reasoning effort",
"更早的消息": "Earlier messages",
"没有上传附件": "Couldn’t upload attachment",
"电脑没有完成操作": "The Mac couldn’t complete this action",
"外观与语言": "Appearance & language",
"30 秒内没有回应，请检查电脑的电源和网络。": "No response after 30 seconds. Check power and network on the Mac.",
"发出去了，等它回应": "Sent. Waiting for a response.",
"可直连": "Available nearby",
"可能叫得醒": "May wake",
"正在直连上次的地址": "Trying the last local address",
"正在请电脑代发": "Requesting wake via",
"没叫醒": "Could not wake Mac",
"等电脑回应": "Waiting for Mac",
"缺少网卡地址。请在电脑醒着时先连一次。": "Missing network adapter address. Connect once while the Mac is awake.",
"请在「设置 → 隐私与安全性 → 本地网络」中允许群游。": "Allow Shoal in Settings → Privacy & Security → Local Network.",
"配对时请在电脑上选「允许并记住」。": "Choose Allow and Remember when pairing on your Mac.",
"需要同一网络中另一台已记住、在线且能代发的电脑。": "Another remembered Mac on the same network must be online and support wake requests.",
"叫醒电脑": "Wake Mac",
"打开电脑屏幕": "Open Mac screen",
"存到照片": "Save to Photos",
"已存到照片": "Saved to Photos",
"分享": "Share",
"无法保存，请检查照片权限。": "Could not save. Check Photos access.",
"派发给": "assigned to",
"阅读长段回复": "Read longer replies",
"重构七天预报卡片与接口": "Refactor the weekly card and API",
"本周三篇选题": "Three topics for this week",
"给图标换一套线条的": "Switch to outline icons",
"接口偶尔超时": "Intermittent API timeouts",
"天气图标对不齐": "Align the weather icons",
"预报接口换一家": "Switch forecast providers",
"为什么不用网格自动排": "Why not use auto-fit?",
"首页布局重排": "Rearrange the home page",
"点亮并解锁": "Light up and unlock",
"正在打开画面": "Opening screen",
"打开系统设置": "Open Settings",
"已连接": "Connected",
"预览": "Preview",
"存到文件": "Save to Files",
"等你": "Waiting",
"在做 {a}，等你 {b}": "{a} working, {b} waiting",
"打开 App 连上电脑": "Open the app to connect your Mac",
"点开查看": "Tap to open",
"总览": "Overview",
"{n} 段对话": "{n:chat|chats}",
"{n} 段在做": "{n} working",
"{n} 段等你": "{n} waiting for you",
"等你点头的": "Waiting for approval",
"正在做的": "In progress",
"最近的对话": "Recent chats",
"更早的 {n} 段": "{n:earlier chat|earlier chats}",
"在下面写下要做的事，就会在这个项目里开始第一段。": "Write what you need below to start the first chat in this project.",
"有新结果": "New result",
"剩 {n}%": "{n}% left",
"2 小时": "2 hours",
"5 小时": "5 hours",
"每天": "Daily",
"每周": "Weekly",
"每月": "Monthly",
"回到「{name}」的总览": "Back to {name} overview",
"新开一段": "Start a new chat",
"现在这一轮照旧，下一句话开始用新的。": "This turn keeps its model. Your next message uses the new one.",
"已调整": "Adjusted",
"恢复默认": "Restore defaults",
"应用": "Apply",
"由总控决定": "Lead decides",
"模型和强度由总控决定": "Lead decides model and effort",
"模型由总控决定": "Lead decides model",
"强度由总控决定": "Lead decides effort",
"换成员": "Change member",
"添加成员": "Add member",
"移出这一类": "Remove from this lane",
"没有别的成员可换": "No other member available",
"现在用不了": "Unavailable now",
"只影响这一段对话，不改分工表。": "Only affects this chat. The delegation table stays the same.",
"总控自己做完，不派给别人。": "The lead does everything itself.",
"运行 npm run build": "Run npm run build",
"简单改动": "Small edits",
"改一两处，看得见对错": "One or two edits, easy to verify",
"实现功能": "Build features",
"新功能，要自己跑通": "New features, tested end to end",
"调研搜索": "Research",
"查资料、比方案": "Find sources and compare options",
"审查找茬": "Review",
"换触控板": "Use pad",
"换触屏": "Use touch",
"单独": "Solo",
"正在读取": "Loading",
"改动": "Changes",
"原文": "File",
"不在同一个 Wi‑Fi，点按连接": "Not on the same Wi‑Fi. Tap to connect",
"点按连接": "Tap to connect",
"正在换到 {name}": "Switching to {name}",
"还没连上 {name}": "Can’t reach {name} yet",
"回到 {name}": "Back to {name}",
"换一台电脑": "Switch computer",
"没有留下改动内容，可以看原文": "No changes were recorded. View the file instead",
"新增": "Added",
"删去": "Removed",
"没有活在跑时手机会休息。这时在电脑上新开的活做完，要打开 App 才知道": "The phone rests when nothing is running. If work starts on the Mac after that, open the app to see when it’s done",
"切到单独后不再派新活，已派的照常交回，切到分工从下一轮开始。": "Solo stops new assignments. Existing jobs still report back. Team starts next turn.",
"没存上，再点一次": "Not saved. Tap again.",
"{name} 当不了总控，只能单独做。": "{name} can’t lead a team, so this chat stays Solo.",
"没应用的调整还留着，切回分工再应用。": "Your changes aren’t applied yet. Switch back to Team to apply them.",
"正在打开": "Opening",
"没打开": "Couldn’t open",
"没打开，接上后自动打开": "Couldn’t open. It opens once connected.",
"在「{name}」里新开": "New chat in {name}",
"正在发送": "Sending",
"没发出": "Not sent",
"重发": "Resend",
"放回输入框": "Move to input",
"离开时也提醒我": "Notify me when I’m away",
"打开提醒": "Turn on",
"不用": "No thanks",
"一次最多 20 个附件": "Up to 20 attachments at a time",
"总控定下来就不换了。新开一段可以换，写好的字会带过去。": "The lead is fixed once a chat starts. Start a new chat to change it. Your draft moves with you.",
"撤销归档": "Unarchive",
"附件": "Attachments",
"换到 {name}？": "Switch to {name}?",
"换过去": "Switch",
"{name} 没有记住，换走以后要重新配对才能回来。": "{name} isn’t remembered. After you switch, you’ll need to pair again to come back.",
"调成员要先更新电脑上的群游": "Update Shoal on the Mac to change the team",
"换分工和单独要先更新电脑上的群游": "Update Shoal on the Mac to switch between Team and Solo",
"还没连上 {name}，回 {back} 要重新配对": "Not connected to {name} yet. Pair again to go back to {back}",
"回 {name} 要重新配对": "Pair again to go back to {name}",
"重新配对": "Pair again",
"要重新配对": "Pair again"]
  static let waters = ["dawn": ["night": ["bg": "#0e0925",
"panel": "#23183e",
"deep": "#241455",
"mid": "#9050ff",
"lit": "#ffcec5",
"accent": "#ffb3c9",
"on": "#370b29"],
"day": ["bg": "#fbf6ff",
"panel": "#fffaff",
"deep": "#e3d6ff",
"mid": "#9953ee",
"lit": "#ff8064",
"accent": "#81219c",
"on": "#ffffff"]],
"reef": ["night": ["bg": "#03151a",
"panel": "#0b262c",
"deep": "#04333c",
"mid": "#0fa3a6",
"lit": "#e8ffbf",
"accent": "#76ebd3",
"on": "#00231e"],
"day": ["bg": "#effbfa",
"panel": "#fdfffe",
"deep": "#bcece7",
"mid": "#18b0af",
"lit": "#f3c93b",
"accent": "#00666a",
"on": "#ffffff"]],
"ember": ["night": ["bg": "#140a17",
"panel": "#261429",
"deep": "#331036",
"mid": "#c23a72",
"lit": "#ff9a62",
"accent": "#ff9d86",
"on": "#2e0a08"],
"day": ["bg": "#fdf6f7",
"panel": "#fffdfc",
"deep": "#f6d2dd",
"mid": "#e0608c",
"lit": "#ff8a3c",
"accent": "#a82450",
"on": "#ffffff"]],
"abyss": ["night": ["bg": "#050918",
"panel": "#0f1733",
"deep": "#0a1a5a",
"mid": "#3a5bff",
"lit": "#8cf5e6",
"accent": "#9ab8ff",
"on": "#07102f"],
"day": ["bg": "#f3f5ff",
"panel": "#fdfdff",
"deep": "#cbd5ff",
"mid": "#4c66f7",
"lit": "#12b39f",
"accent": "#2a3dbe",
"on": "#ffffff"]],
"ink": ["night": ["bg": "#08090b",
"panel": "#1a2226",
"deep": "#0e1416",
"mid": "#52666c",
"lit": "#dfe8ea",
"accent": "#f0f3f6",
"on": "#0d1014"],
"day": ["bg": "#f8fafc",
"panel": "#fffefa",
"deep": "#e2e9ee",
"mid": "#8496a2",
"lit": "#47606c",
"accent": "#0d1014",
"on": "#ffffff"]]]
}
