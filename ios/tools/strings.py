"""文案只在这一份里写，左中文右英文，生成两份 Localizable.strings。用法：python3 ios/tools/strings.py"""
import json
from pathlib import Path

T = """
home.title | 连上你的 Mac | Connect to your Mac
home.scan | 扫码连接 | Scan to connect
home.paste | 粘贴网址 | Paste a link
home.remembered | 记住的电脑 | Remembered Macs
home.hint | 在电脑上打开群游的「手机」页，屏幕上会出现一个二维码。 | Open Phone in Shoal on your Mac. A QR code will appear there.
home.seen | 上次连接：{name} | Last connected: {name}
home.never | 还没连过 | Not connected yet
home.connectTo | 连接 {name} | Connect to {name}
home.forget | 从手机上移除 | Remove from this phone
home.forgetTitle | 移除 {name}？ | Remove {name}?
home.forgetDesc | 以后要连这台电脑得重新扫码。电脑那边的记录要在电脑上删。 | You will need to scan again to connect. To clear it on the Mac too, remove this phone there.
settings.title | 设置 | Settings
settings.open | 打开设置 | Open settings
settings.lock | 打开时要面容解锁 | Require Face ID to open
settings.lockDesc | 离开群游再回来也要重新认一次。认不出来可以用手机密码。 | You unlock again each time you return to Shoal. Your passcode works as a fallback.
settings.lockNone | 这部手机没设锁屏密码，设好以后才能用。 | Set a passcode on this phone first.
settings.haptics | 触感 | Haptics
settings.hapticsDesc | 点按、按住和待确认出现时轻震一下。 | A light tap for clicks, holds and new approval requests.
settings.macs | 记住的电脑 | Remembered Macs
settings.noMacs | 还没有。电脑用固定地址，点「允许并记住」以后会出现在这里。 | None yet. Use a fixed address on your Mac and choose Allow and Remember.
settings.about | 关于 | About
settings.version | 版本 | Version
settings.privacy | 群游不统计、不上报。钥匙只存在这部手机里，画面和操作全程加密。 | Shoal collects nothing. Keys stay on this phone, and the screen and your input are encrypted end to end.
settings.licenses | 开源许可 | Open-source licenses
scan.title | 对准电脑上的二维码 | Point at the QR code on your Mac
scan.hint | 在电脑上打开群游，进「手机」页就能看到 | It is in Shoal on your Mac, on the Phone page
scan.torch | 手电筒 | Flashlight
scan.torchOn | 打开手电筒 | Turn on flashlight
scan.torchOff | 关掉手电筒 | Turn off flashlight
scan.denied | 相机没有打开 | Camera access is off
scan.deniedDesc | 在系统设置里允许群游用相机，或者直接粘贴网址。 | Allow the camera for Shoal in Settings, or paste the link instead.
scan.none | 这台设备没有相机 | No camera on this device
scan.noneDesc | 把电脑上显示的网址粘贴进来也能连。 | You can paste the link shown on your Mac instead.
scan.openSettings | 打开系统设置 | Open Settings
paste.title | 粘贴网址 | Paste a link
paste.placeholder | https://… | https://…
paste.desc | 电脑上二维码旁边的那串网址，要带着 # 后面的部分。 | Use the full link next to the QR code, including the part after #.
paste.connect | 连接 | Connect
link.notShoal | 这不是群游的二维码。在电脑上打开群游的「手机」页再扫。 | That is not a Shoal code. Open Phone in Shoal on your Mac and scan the code there.
link.noSecret | 网址里少了 # 后面的口令，回电脑上复制完整的。 | The part after # is missing. Copy the full link from your Mac.
link.badSecret | 这个二维码的口令不完整，在电脑上换一个新的再扫。 | The code is incomplete. Create a new one on your Mac and scan it.
link.notLocal | 没有加密的网址只能用在同一个 Wi‑Fi 里，这个地址不是。 | Unencrypted links only work on your own Wi‑Fi. This address is somewhere else.
common.cancel | 取消 | Cancel
common.close | 关闭 | Close
common.done | 完成 | Done
common.back | 返回 | Back
common.remove | 移除 | Remove
common.stop | 不连了 | Stop
common.home | 回到首页 | Back to start
state.connecting.title | 正在找你的电脑 | Looking for your Mac
state.connecting.desc | 一般几秒就好。 | This usually takes a few seconds.
state.wait.title | 去电脑上点「允许」 | Click Allow on your Mac
state.wait.desc | 电脑上弹出了一个框。没看到的话，打开群游的「手机」页。 | A prompt just appeared there. If you do not see it, open Phone in Shoal.
state.loading.title | 连上了，画面马上来 | Connected. Your screen is coming
state.loading.desc | 先试直连，不通就自动走中转。 | Trying a direct link first, then relay if needed.
state.reconnecting.title | 断了，正在接回来 | Connection lost. Reconnecting
state.reconnecting.desc | 网一恢复就自动接上，不用重新扫码。 | It picks up as soon as the network returns. No need to scan again.
state.stuck.desc | 一直没连上。看看手机有没有网，电脑醒着没有，群游开着没有。还在继续试。 | Still no luck. Check that this phone is online, your Mac is awake and Shoal is open. Still trying.
state.away.title | 找不到你的电脑 | Cannot reach your Mac
state.away.desc | 电脑可能关着或睡着了，群游没开，或者关掉了「记住的手机随时能连」。还在自动重试。 | It may be off or asleep, Shoal may be closed, or remembered phones may be turned off there. Still retrying.
state.forgotten.title | 电脑不认这部手机了 | Your Mac no longer knows this phone
state.forgotten.desc | 它在电脑上被移除了，重新扫一次码就行。 | It was removed on the Mac. Scan a new code to pair again.
state.badSecret.title | 这个二维码没用了 | This code no longer works
state.badSecret.desc | 在电脑上换一个新的二维码再扫。 | Create a new QR code on your Mac and scan it.
state.denied.title | 电脑上点了不允许 | Denied on your Mac
state.denied.desc | 还要连的话，在电脑上换一个新的二维码再扫。 | To connect, create a new QR code on your Mac and scan it.
state.used.title | 二维码已经用过了 | This code was already used
state.used.desc | 一个二维码只给一部手机用一次。在电脑上换一个新的。 | Each code works once, for one phone. Create a new one on your Mac.
state.expired.title | 二维码过期了 | This code has expired
state.expired.desc | 为了安全，二维码只在一小段时间里有用。换一个新的再扫。 | Codes only work for a short time. Create a new one on your Mac and scan it.
state.busy.title | 电脑这会儿腾不开 | Your Mac is busy
state.busy.desc | 它正连着别的手机，或者正在配对。过一会儿再试。 | Another phone is connected or being paired. Try again shortly.
state.closed.title | 电脑关掉了这次连接 | Your Mac closed the connection
state.closed.desc | 要再连，在电脑上换一个新的二维码再扫。 | To reconnect, create a new QR code on your Mac and scan it.
state.closedDevice.desc | 这次结束了，随时可以再连。 | This session is over. You can reconnect anytime.
state.permScreen.title | 电脑没给屏幕录制权限 | Screen Recording is off on your Mac
state.permScreen.desc | 在电脑的「系统设置 → 隐私与安全性 → 屏幕录制」里打开群游，画面就会出来。 | On the Mac, turn on Shoal in System Settings → Privacy & Security → Screen Recording.
state.permBoth.title | 电脑还差两项权限 | Your Mac needs two permissions
state.permBoth.desc | 在电脑的「系统设置 → 隐私与安全性」里，给群游打开屏幕录制和辅助功能。 | On the Mac, open System Settings → Privacy & Security and turn on Screen Recording and Accessibility for Shoal.
action.retry | 现在就重试 | Retry now
action.restart | 重新连接 | Reconnect
action.rescan | 重新扫码 | Scan again
step.find | 找到电脑 | Find Mac
step.allow | 电脑上允许 | Allow on Mac
step.live | 出画面 | See screen
step.done | 已完成 | Done
step.now | 正在进行 | In progress
live.direct | 直连 | Direct
live.relay | 中转 | Relay
live.linking | 正在接画面 | Opening screen
live.keyboard | 键盘 | Keyboard
live.mode | 模式 | Mode
live.trackpad | 触控板 | Trackpad
live.touch | 触屏 | Touch
live.toTouch | 换成触屏 | Switch to touch
live.toTrackpad | 换成触控板 | Switch to trackpad
live.display | 切屏 | Display
live.displays | 屏幕 | Displays
live.progress | 进度 | Progress
live.more | 更多 | More
live.quality | 画质 | Quality
live.sharp | 清晰，看字用 | Sharp, best for text
live.smooth | 流畅，看动画用 | Smooth, best for motion
live.resetZoom | 还原到整屏 | Fit whole screen
live.gestures | 手势怎么用 | Gesture guide
live.disconnect | 断开 | Disconnect
live.padHint | 滑动移动鼠标，轻点单击，双指滚动 | Slide to move, tap to click, two fingers to scroll
live.nowTrackpad | 触控板：手指移动鼠标 | Trackpad: your finger moves the pointer
live.nowTouch | 触屏：点哪儿就是哪儿 | Touch: tap the screen itself
live.dragging | 拖拽中 | Dragging
live.permInput | 电脑没给辅助功能权限，现在只能看。在「系统设置 → 隐私与安全性 → 辅助功能」里打开群游。 | View only. On the Mac, turn on Shoal in System Settings → Privacy & Security → Accessibility.
live.unsaved | 钥匙没能存进手机，下次要重新扫码。 | The key could not be saved on this phone. You will need to scan again next time.
live.screen | 电脑画面 | Mac screen
live.pad | 触控板 | Trackpad
live.ms | {n} 毫秒 | {n} ms
guide.trackpad | 触控板 | Trackpad
guide.touch | 触屏 | Touch
guide.move | 滑动 | Slide
guide.moveDesc | 移动鼠标 | Move the pointer
guide.tap | 轻点 | Tap
guide.tapDesc | 单击，连点两下是双击 | Click. Tap twice to double-click
guide.tapThere | 点哪儿就单击哪儿 | Click right where you tap
guide.two | 双指轻点 | Two-finger tap
guide.twoDesc | 右键 | Right-click
guide.scroll | 双指滑动 | Two-finger slide
guide.scrollDesc | 滚动 | Scroll
guide.oneScroll | 单指滑动 | Slide
guide.oneScrollDesc | 滚动手指下的窗口 | Scroll the window under your finger
guide.pinch | 双指捏合 | Pinch
guide.pinchDesc | 放大画面，放大后双指平移 | Zoom in, then slide two fingers to pan
guide.hold | 按住再滑 | Hold, then slide
guide.holdDesc | 拖拽。原地松手是右键 | Drag. Let go in place to right-click
keys.esc | 退出键 | Escape
keys.tab | 制表键 | Tab
keys.copy | 复制 | Copy
keys.paste | 粘贴 | Paste
keys.undo | 撤销 | Undo
keys.space | Command 加空格 | Command Space
keys.spaceShort | ⌘空格 | ⌘Space
keys.left | 向左 | Left
keys.right | 向右 | Right
keys.up | 向上 | Up
keys.down | 向下 | Down
keys.hide | 收起键盘 | Hide keyboard
keys.off | 没按下 | Off
keys.once | 用一次 | On for one key
keys.locked | 锁定 | Locked
keys.field | 打到电脑上 | Type to your Mac
ask.tag | 等你点头 | Needs your OK
ask.choiceTag | 等你选 | Your choice
ask.allow | 允许一次 | Allow once
ask.deny | 拒绝 | Deny
ask.review | 先看完整内容 | Review first
ask.readOn | 继续往下看 | Keep reading
ask.fold | 收起 | Less
ask.more | 详情 | Details
ask.onMac | 去电脑上确认 | Review on Mac
ask.answerOnMac | 去电脑上回答 | Answer on Mac
ask.choose | 看选项 | See options
ask.picked | 确认选好的 {n} 项 | Confirm {n} selected
ask.pickSome | 至少选一项 | Select at least one
ask.none | 都不选 | None of these
ask.best | 推荐 | Suggested
ask.own | 都不合适，就在电脑画面的输入框里自己写。 | None fit? Type your own answer in the message box on your Mac.
ask.long | 内容太长，手机上放不全。在电脑上看完再决定。 | This request is too long to show in full. Review it on your Mac.
ask.question | 这个问题要在电脑上回答，点电脑画面里的输入框就能写。 | Answer this one on your Mac. Tap the message box on its screen to type.
ask.gone | 这一条电脑上已经处理了 | Already handled on your Mac
ask.peek | {n} 条等你点头 | {n} waiting for you
ask.position | 第 {n} 条 | Request {n}
ask.selected | 已选 | Selected
progress.title | 进度 | Progress
progress.ask | 等你 | Waiting for you
progress.work | 正在做 | Working
progress.rest | 停下的 | Stopped
progress.asking | {n} 段等你 | {n} waiting for you
progress.working | {n} 段在做 | {n} working
progress.allDone | 都停下了 | Nothing running
progress.lost | 断开了，停在刚才的样子 | Offline. Showing the last update
progress.emptyTitle | 现在没有在做的事 | Nothing running
progress.emptyDesc | 在电脑上跟总控说一句，这里就能看到。 | Start something on your Mac and it shows up here.
progress.thinking | 思考中 | Thinking
progress.cutPrefix | 停在：{x} | Stopped: {x}
progress.cut | 中断了 | Interrupted
progress.done | 做完了 | Done
progress.moreJobs | 另外 {n} 件 | {n} more
progress.steps | 最近几步 | Recent steps
progress.jobs | 派出去的活 | Delegated tasks
progress.last | 最后的回复 | Latest reply
progress.go | 去处理 | Respond
state.work | 正在做 | Working
state.ask | 等你 | Waiting for you
state.cut | 中断 | Stopped
state.done | 做完 | Done
time.now | 刚刚 | Just now
time.minutes | {n} 分钟前 | {n}m ago
time.hours | {n} 小时前 | {n}h ago
time.yesterday | 昨天 | Yesterday
time.days | {n} 天前 | {n}d ago
verb.read | 读 | Read
verb.edit | 改 | Edit
verb.run | 运行 | Run
verb.search | 搜索 | Search
verb.web | 查网页 | Web
verb.think | 思考 | Think
verb.tool | 调用 | Tool
live.frozen | 画面停住了，已暂停操作 | Screen frozen. Controls paused.
live.relayWait | 正在通过中转获取新画面。 | Waiting for a new frame over the relay.
lock.passcode | 请先在系统设置中设置锁屏密码，再回来解锁。 | Set a passcode in Settings, then come back to unlock Shoal.
lock.erase | 移除所有电脑并关闭锁 | Remove all Macs and turn off lock
lock.confirm | 移除后，需要重新扫码才能连接。 | You’ll need to scan a new code to reconnect.
lock.eraseFailed | 没能移除钥匙，请重试 | Couldn’t remove the keys. Try again.
lock.title | 群游锁着 | Shoal is locked
lock.unlock | 解锁 | Unlock
lock.reason | 解锁后才能看和操作你的电脑 | Unlock to view and control your Mac
"""
here = Path(__file__).resolve().parent.parent / "Shoal/Resources"
rows = [[c.strip() for c in line.split(" | ")] for line in T.strip().splitlines()]
# 系统快捷指令在应用还没启动时就需要标题，沿用界面词典。
app = here.parents[1]
words = json.loads((app.parent / "product/mobile/words.json").read_text())["ui"]
words.update(json.loads((app / "words.json").read_text()))
rows.extend([key, key, words[key]] for key in ("锁屏", "熄屏", "叫醒电脑", "新对话", "打开电脑屏幕"))
seen = set()
for r in rows:
    assert len(r) == 3 and all(r), r
    assert r[0] not in seen, r[0]
    assert not set("!！") & set("".join(r[1:])), r
    seen.add(r[0])
rows = [[k, z.replace("{x}", ""), e.replace("{x}", "")] for k, z, e in rows]
for i, lang in ((1, "zh-Hans"), (2, "en")):
    text = "/* 由 ios/tools/strings.py 生成，不要直接改 */\n" + "".join('"%s" = "%s";\n' % (r[0], r[i].replace('"', '\\"')) for r in rows)
    (here / f"{lang}.lproj/Localizable.strings").write_text(text, encoding="utf-8")
print(len(rows), "条")
