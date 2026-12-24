# 提醒推到手机

独立模块已验收，尚未接入运行中的群游。接线后用户按下列步骤开启。

## 用户操作

**网页**

1. 在电脑上设置固定 HTTPS 地址，用手机打开该地址并添加到主屏幕。iPhone、iPad 需要 iOS 或 iPadOS 16.4 起支持的主屏幕网页应用，见 [WebKit 说明](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)。
2. 从主屏幕打开群游，完成配对，在电脑上选「允许并记住」。浏览器与主屏幕若不共享配对信息，可用现有的主屏幕配对码。
3. 在提醒设置点开启，允许系统通知，选择提醒种类并发送测试提醒。以前拒绝过的先去系统设置重新允许。测试提醒会直接显示，正常提醒会检查手机前台和电脑使用情况。

**Bark**

1. 安装 Bark，允许系统通知，从 Bark 取得设备推送 key。用群游 App 配对固定地址并让电脑记住设备。
2. 在 App 提醒设置选择 Bark，填推送 key。默认发往官方服务器，自建服务填公网 HTTPS 基址，可带端口和路径前缀，不带 `/push`、账号、查询或片段。
3. 默认仅显示通用提醒。希望显示对话名时，待协议接入后在 Bark 的「推送加密」选 AES-128-CBC，在两端填写相同的 16 个可打印 ASCII 字符的独立加密密钥。推送 key 和加密密钥用途不同。
4. 选提醒种类，发送测试提醒。点开通知后由系统打开群游 App。每台设备同时只选一条通道，设备间选择独立。

## 接线位置

1. 在 `hub/src/server.ts` 创建一个 `new Notify({ dir: o.dir, subject, devices, current })`，退出前 `close()`。传真实公开的 VAPID 联系方式（mailto 或 HTTPS，不含凭据）。`devices()` 读 `Fixed.list().map(d => d.id)`，不用读设备钥匙。必须在记住名单加载后创建实例。首次查询状态生成 `notify.pem`，另存 `notify.json`，两者权限 0600。备份需保护这两个文件，换签名密钥要求网页重新订阅。
2. 在 `hub/src/remote/remote.ts` 用已认证的长期设备号调用 `notify.call(deviceId, method, input)`，拒绝临时会话。忘掉设备后调 `forget(id)`，重新配对、记住名单满 8 台淘汰旧设备、停用固定地址后调 `syncDevices()`。断线保留订阅。启动时也会按名单清理。给 `product/desk.ts` 的能力和调用分发并入 `product/extras.ts` 的 notify 能力和六个 NotifyCalls，补网关信封校验、调用频率限制。当前 desk 的 Can 还没有 notify。
3. 在 Pool 事件回调、审批列表变化和电源状态变化处调用 `notify.emit({ kind, id, talk, title, at, expires })`。时刻均为 Unix 毫秒。一次事件配一个稳定编号，重放时保持 kind、talk、id 和过期时间相同。id 和可选 talk 只用内部编号，允许 1 至 160 个字母、数字、下划线、点、冒号或连字符。title 仅传可选对话名。ask 用待审批项编号，done 和 cut 用本轮任务标识，quota 在额度恢复且实际继续时发，battery 在低电量区间首次满足条件时发。外部决定低电量阈值和各类有效期。重启后重放仍有效的源事件，特别是还在等 20 秒的审批。
4. `current(event)` 每次读取实时状态。返回 `{ active, foreground, locked, lastInput, working, lowBattery, plugged }`。已回答或撤销时 active 为 false。foreground 是连着且在前台的设备号数组，可从 live、phone.device 和 idle 得到。lastInput 是电脑最后操作时间。明确没锁屏且不足一分钟有操作时抑制。电池提醒要求正在工作、低电量且明确没接电。锁屏或操作时间未知时不推断人在电脑前。可注入 `now: () => number`。
5. 在 `phone/build.mjs` 把 `phone/src/sw.ts` 另打成浏览器 IIFE，bundle 开启，输出 `phone/dist/sw.js`。在 `hub/src/remote/gateway.ts` 文件表加 `["/sw.js", ["sw.js", "text/javascript"]]`，保持根作用域、no-store 和同源脚本策略。现有网关精确匹配 req.url，不接受带查询的首页。后台脚本只处理 push 和 notificationclick，无抓取和缓存。
6. 在 `phone/src/main.ts` 创建 Client **之前**调 `onPushOpen(route => ...)`，取走 `/#notify=ask&id=...&talk=...`，避免被当作扫码口令。窗口已开时会聚焦并通过同一回调给出目标。页面暂存目标，设备重连后定位审批项、任务、对话或电源页。测试跳到提醒设置。路由仅用于导航，不能授权、答复或执行命令。
7. App 注册 shoal scheme，处理 `shoal://notify?kind=ask&id=<事件号>&talk=<对话号>`。kind 取五种 Reminder，talk 可省，测试用 `shoal://notify?kind=test`。按 URL 查询规则编码。只接受已知字段和编号，连接后核对目标权限。默认 Bark 可见通用文案和跳转链接中的编号，不传对话名、命令、配对口令或密钥到链接。
8. 建议在 `product/extras.ts` 的 notify.bark 入参加 `encryptionKey?: string`，缺省表示仅通用文案。模块已在本地 Bark 类型支持该可选字段，错误密钥格式会拒绝设置。notify.state 不回显两种密钥。如需展示是否已加密，可另加只读布尔字段。现有协议和词典均未改动。

## 网页调用顺序

页面从 `phone/src/push.ts` 导入下列函数。call 表示已配对通道上的 RPC。先看 `pushStatus(fixed)`，temporary 表示需要固定 HTTPS 地址，home 表示需要添加到主屏幕并从那里打开，unsupported 表示系统或浏览器缺能力，denied 表示系统拒绝，ready 表示可继续。

```ts
const state = await call("notify.state", {});
const reg = await preparePush(fixed);
const save = (data: NotifyCalls["notify.web"][0]) => call("notify.web", data);
if (state.way === "web") await restorePush(reg, state, save);
enable.onclick = () => subscribePush(reg, state.key, save);
test.onclick = () => call("notify.test", {});
disable.onclick = () => unsubscribePush(reg, () => call("notify.off", {}));
```

注册和读取公钥放在开启按钮可用之前，用户点按时直接调用订阅。每次重连仅对 web 通道同步已有订阅。restorePush 返回 false 时检查权限，订阅失效或换公钥时先取消旧订阅，再让用户点按重订。取消时即使后台离线也尝试取消浏览器订阅，重连后补发 off。选择种类调 `call("notify.set", { on })`，默认 ask、done、cut，空数组关闭全部种类。页面处理 RPC 失败，不记录请求正文或订阅。

## 服务资料与边界

- [RFC 8291 §5、附录 A](https://www.rfc-editor.org/rfc/rfc8291.html#section-5) 给出加密向量。[RFC 8292 §2.4](https://www.rfc-editor.org/rfc/rfc8292.html#section-2.4) 给出 VAPID 输入、公钥和签名，未给签名私钥。测试比对完整 145 字节、独立 HMAC 派生解密、逐字节比对 JWT 输入及公钥、验证公布签名和新签名。
- 允许 [Apple](https://developer.apple.com/videos/play/wwdc2022/10098/) 的 push.apple.com 子域、[Google](https://web.dev/articles/push-notifications-server-codelab) 的 fcm.googleapis.com、[Mozilla](https://wiki.mozilla.org/QA/Push_Notifications) 的 updates.push.services.mozilla.com、[Microsoft](https://learn.microsoft.com/en-us/windows/apps/develop/notifications/push-notifications/wns-overview) 的 notify.windows.com 及其子域。仅标准 HTTPS 端口。按 [Apple 发送要求](https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers) 按 origin 复用签名令牌一小时。Web Push 的 404、410 会移除对应订阅并保留偏好。
- [Bark 教程](https://bark.day.app/#/tutorial)、[参数](https://bark.day.app/#/params)、[加密](https://bark.day.app/#/encryption)。POST JSON 到 https://api.day.app/push 或自建基址的 /push。device_key 放请求体，url 指定跳转。加密时随机生成 16 字符 iv，将标题、正文、链接组成的 JSON 加密为 Base64 ciphertext。Bark 的 ttl 只控制历史记录，无法保证在推送服务排队时按事件过期。
- 两路均在登记和每次发出前检查所有 DNS 结果，连接固定到已检查地址，不追随重定向。8 秒超时，网络错误、408、429 和服务端错误在有效期内最多重试三次，间隔 1、2、4 秒并尊重 Retry-After。重试使用相同的 [Web Push Topic](https://www.rfc-editor.org/rfc/rfc8030.html#section-5.4) 或 Bark id（Bark 1.5.2、服务端 2.2.5 起支持替换）。超时后远端可能已送达，不能保证外部服务只响一次。
- 摘要在发送前落盘，已处理的事件重启后不会重发。若恰在写盘后发送前崩溃，可能漏一条。最多保留 128 个待确认计时器、32 个并行投递和 4096 条有效去重摘要，超限丢弃新增项，不积压。无订阅不建立队列。未接真实服务、未测真机系统展示、App 跳转或全仓构建。

## 待加英文

| 中文键 | 英文 |
|---|---|
| 有一件事等你点头 | One item needs your approval |
| 额度已恢复，正在继续 | Quota is back. Work has resumed. |
| 电脑还在工作，电量快用完了 | Your Mac is still working and its battery is low. |
| 这是一条测试提醒 | This is a test notification. |

## 验证

运行目录为项目根。仅模块检查，类型检查退出 0。Vitest 输出 5 个文件、44 项通过。测试用临时目录、单工作线程和 127.0.0.1 随机端口。网络测试替换 DNS 和 HTTPS 出口，以本机 HTTP 服务检查请求与响应，未做真实 TLS 握手。页面和后台脚本使用模拟的浏览器接口。

```sh
export SHARK_HOME="$(mktemp -d)"
node_modules/.bin/tsc --noEmit --strict --noUnusedLocals --noFallthroughCasesInSwitch --skipLibCheck --target es2022 --module esnext --moduleResolution bundler --lib es2023,dom,dom.iterable --types node hub/src/notify/*.ts phone/src/{push,sw}.ts phone/src/{push,sw}.test.ts
node_modules/.bin/vitest run --pool=threads --maxWorkers=1 --minWorkers=1 --no-file-parallelism --no-cache hub/src/notify phone/src/push.test.ts phone/src/sw.test.ts
rmdir "$SHARK_HOME"
```

新增后台文件为本目录 index.ts、rules.ts、message.ts、web.ts、network.ts、private.ts、rules.test.ts、network.test.ts、web.test.ts 和本报告。网页文件为 phone/src 下 push.ts、sw.ts 及各自的 .test.ts。
