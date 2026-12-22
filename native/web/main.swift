import AppKit
import WebKit

// 谷歌的两个站点（AI Studio、Stitch）只认 Safari 内核：登录页会认出 Electron / Chromium，报「此浏览器或应用可能不安全」。
// 这个小程序用系统自带的 WKWebView 开窗口、收页面文字，标准输出每行一个 JSON，标准输入收到 quit 或关掉就退出。
// 任何时候都不把页面文字、cookie、地址里的路径和参数写到标准错误或别处。

let userAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15"
let sinkName = "spFrameText"
let maxText = 200_000

func emit(_ obj: [String: Any]) {
  guard let data = try? JSONSerialization.data(withJSONObject: obj, options: [.withoutEscapingSlashes]),
        let line = String(data: data, encoding: .utf8) else { return }
  print(line)
  fflush(stdout)
}

func hostIn(_ host: String, _ hosts: [String]) -> Bool {
  hosts.contains { host == $0 || host.hasSuffix("." + $0) }
}

func hosts(_ raw: String?) -> [String] {
  (raw ?? "").split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
}

@MainActor
final class Agent: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler, NSWindowDelegate {
  private let command: String
  private let storeID: UUID
  private let url: URL?
  private let target: [String]
  private let frames: [String]
  private let title: String
  private let show: Bool
  private let timeout: Double
  private var web: WKWebView?
  private var window: NSWindow?
  private var loaded = false
  private var mainText = ""
  private var frameText: [String: String] = [:]

  init(command: String, storeID: UUID, url: URL?, target: [String], frames: [String], title: String, show: Bool, timeout: Double) {
    self.command = command
    self.storeID = storeID
    self.url = url
    self.target = target
    self.frames = frames
    self.title = title
    self.show = show
    self.timeout = timeout
  }

  private func store() -> WKWebsiteDataStore {
    if #available(macOS 14.0, *) { return WKWebsiteDataStore(forIdentifier: storeID) }
    return .default()
  }

  func applicationDidFinishLaunching(_ notification: Notification) {
    switch command {
    case "count":
      Task { @MainActor in
        // 存储没挂到任何网页视图上时，网络进程不起来，getAllCookies 总是给空的（2026-12-19 实测：登录着也数出 0）
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = self.store()
        let holder = WKWebView(frame: .zero, configuration: configuration)
        let all = await withCheckedContinuation { (done: CheckedContinuation<[HTTPCookie], Never>) in
          configuration.websiteDataStore.httpCookieStore.getAllCookies { done.resume(returning: $0) }
        }
        _ = holder
        print(all.count)
        fflush(stdout)
        exit(0)
      }
    case "clear":
      Task { @MainActor in
        let s = self.store()
        await s.removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast)
        if #available(macOS 14.0, *) { try? await WKWebsiteDataStore.remove(forIdentifier: self.storeID) }
        print("ok")
        fflush(stdout)
        exit(0)
      }
    default:
      startOpen()
    }
  }

  private func startOpen() {
    guard let url else { exit(2) }
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = store()
    if !frames.isEmpty { installSink(configuration) }
    let web = WKWebView(frame: NSRect(x: 0, y: 0, width: 1000, height: 760), configuration: configuration)
    web.customUserAgent = userAgent
    web.navigationDelegate = self
    web.uiDelegate = self
    self.web = web

    // 不带 --show 也放进一个窗口里：没有窗口的网页视图会被系统降频，页面脚本跑不完
    let window = NSWindow(contentRect: web.frame, styleMask: [.titled, .closable, .resizable], backing: .buffered, defer: false)
    window.title = title
    window.isReleasedWhenClosed = false
    window.delegate = self
    window.contentView = web
    self.window = window
    if show {
      window.center()
      NSApp.activate(ignoringOtherApps: true)
      window.makeKeyAndOrderFront(nil)
    } else {
      window.orderOut(nil)
    }

    emit(["t": "ready"])
    web.load(URLRequest(url: url))
    Timer.scheduledTimer(withTimeInterval: 1.5, repeats: true) { [weak self] _ in
      MainActor.assumeIsolated { self?.readMain() }
    }
    DispatchQueue.global().async {
      while let line = readLine() {
        let cmd = line.trimmingCharacters(in: .whitespacesAndNewlines)
        if cmd == "quit" {
          DispatchQueue.main.async { exit(0) }
          return
        }
        // 用户又点了一次「登录」：窗口可能被别的盖住了
        if cmd == "front" {
          DispatchQueue.main.async {
            MainActor.assumeIsolated {
              guard self.show, let w = self.window else { return }
              NSApp.activate(ignoringOtherApps: true)
              w.makeKeyAndOrderFront(nil)
            }
          }
        }
      }
      // 标准输入关了：调用方不打算再要了
      DispatchQueue.main.async { exit(0) }
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + timeout) { exit(0) }
  }

  /// 注入到所有框的脚本：只在主机属于 --frames 的框里把可见文字交给 messageHandler。
  private func installSink(_ configuration: WKWebViewConfiguration) {
    guard let data = try? JSONSerialization.data(withJSONObject: frames),
          let list = String(data: data, encoding: .utf8) else { return }
    let source = """
    (() => {
      if (window === window.top || !\(list).includes(location.hostname)) return;
      const send = () => { try { window.webkit.messageHandlers.\(sinkName).postMessage(document.body ? document.body.innerText : ''); } catch (e) {} };
      send(); setInterval(send, 1000);
    })();
    """
    let controller = configuration.userContentController
    controller.addUserScript(WKUserScript(source: source, injectionTime: .atDocumentEnd, forMainFrameOnly: false, in: .defaultClient))
    controller.add(self, contentWorld: .defaultClient, name: sinkName)
  }

  /// 主框架的文字：只在主机属于 --target 时发；带 --frames 时只读框，主框架不读。
  private func readMain() {
    guard frames.isEmpty, loaded, let web, !web.isLoading else { return }
    web.evaluateJavaScript("JSON.stringify({host: location.hostname, text: document.body ? document.body.innerText.slice(0,\(maxText)) : ''})") { [weak self] raw, _ in
      MainActor.assumeIsolated { self?.gotMain(raw) }
    }
  }

  private func gotMain(_ raw: Any?) {
    guard let s = raw as? String, let data = s.data(using: .utf8),
          let o = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let host = o["host"] as? String, let text = o["text"] as? String,
          hostIn(host, target), text != mainText else { return }
    mainText = text
    emit(["t": "text", "host": host, "text": text])
  }

  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    guard !message.frameInfo.isMainFrame, let body = message.body as? String else { return }
    let host = message.frameInfo.securityOrigin.host
    guard hostIn(host, frames) else { return }
    let text = String(body.prefix(maxText))
    guard frameText[host] != text else { return }
    frameText[host] = text
    emit(["t": "text", "host": host, "text": text])
  }

  // ---------- 只许 https，不下载 ----------
  func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    guard let u = navigationAction.request.url, u.scheme?.lowercased() == "https" else { return decisionHandler(.cancel) }
    decisionHandler(.allow)
  }

  func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
    decisionHandler(navigationResponse.canShowMIMEType ? .allow : .cancel)
  }

  func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) { loaded = false }

  func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
    guard let host = webView.url?.host else { return }
    // 换了一页：上一次的文字不算数，这一页加载完要再发一次
    mainText = ""
    frameText.removeAll()
    emit(["t": "at", "host": host])
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    loaded = true
    readMain()
  }

  /// window.open / target=_blank：不开新窗口，在同一个视图里打开。
  func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
    if let u = navigationAction.request.url, u.scheme?.lowercased() == "https" { webView.load(navigationAction.request) }
    return nil
  }

  // ---------- 权限一律不给 ----------
  func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
    decisionHandler(.deny)
  }

  func webView(_ webView: WKWebView, requestGeolocationPermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
    decisionHandler(.deny)
  }

  nonisolated func windowWillClose(_ notification: Notification) {
    MainActor.assumeIsolated {
      emit(["t": "closed"])
      exit(0)
    }
  }
}

/// 快捷键靠菜单分发：没有「编辑」菜单，登录框里 ⌘V 粘贴、⌘A 全选都不管用。
@MainActor func menu() -> NSMenu {
  let bar = NSMenu()
  let appItem = NSMenuItem(), appMenu = NSMenu()
  appMenu.addItem(withTitle: "Quit", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
  appItem.submenu = appMenu
  bar.addItem(appItem)
  let editItem = NSMenuItem(), edit = NSMenu(title: "Edit")
  edit.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
  edit.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "Z")
  edit.addItem(.separator())
  edit.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
  edit.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
  edit.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
  edit.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
  editItem.submenu = edit
  bar.addItem(editItem)
  let winItem = NSMenuItem(), win = NSMenu(title: "Window")
  win.addItem(withTitle: "Close", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
  winItem.submenu = win
  bar.addItem(winItem)
  return bar
}

// ---------- 参数 ----------
var argv = Array(CommandLine.arguments.dropFirst())
guard let command = argv.first else { exit(2) }
argv.removeFirst()
var options: [String: String] = [:]
var flags = Set<String>()
var index = 0
while index < argv.count {
  let a = argv[index]
  guard a.hasPrefix("--") else { index += 1; continue }
  let key = String(a.dropFirst(2))
  if index + 1 < argv.count, !argv[index + 1].hasPrefix("--") {
    options[key] = argv[index + 1]
    index += 2
  } else {
    flags.insert(key)
    index += 1
  }
}
guard let storeID = options["store"].flatMap(UUID.init(uuidString:)) else { exit(2) }
// count、clear 不开网页，不要地址
let url = URL(string: options["url"] ?? "").flatMap { $0.scheme?.lowercased() == "https" && $0.host != nil ? $0 : nil }
if command == "open" && url == nil { exit(2) }
let timeout = options["timeout"].flatMap(Double.init) ?? 300

MainActor.assumeIsolated {
  let agent = Agent(
    command: command,
    storeID: storeID,
    url: url,
    target: hosts(options["target"]),
    frames: hosts(options["frames"]),
    title: options["title"] ?? "",
    show: flags.contains("show"),
    timeout: timeout > 0 ? timeout : 300
  )
  let app = NSApplication.shared
  app.setActivationPolicy(.accessory)
  app.mainMenu = menu()
  app.delegate = agent
  app.run()
}
