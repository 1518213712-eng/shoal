import AppKit
import ApplicationServices

private let keyPair = (CGEventMask(1) << CGEventType.keyDown.rawValue) |
    (CGEventMask(1) << CGEventType.keyUp.rawValue)
private let servicePath = NSHomeDirectory() + "/.codex/computer-use/Codex Computer Use.app/Contents/MacOS/SkyComputerUseService"

struct GuardGroup: Hashable {
    let target: pid_t
    let ids: Set<UInt32>
}

// 只看注册信息。同一个注册编号可能出现在列表里多次。
func guardGroup(front: pid_t, taps: [CGEventTapInformation], paths: [pid_t: String]) -> GuardGroup? {
    guard front > 1 else { return nil }
    var ids = Set<UInt32>()
    for tap in taps where tap.processBeingTapped == front && tap.enabled &&
        tap.options.rawValue & CGEventTapOptions.listenOnly.rawValue == 0 &&
        tap.eventsOfInterest & keyPair == keyPair && paths[tap.tappingProcess] == servicePath {
        ids.insert(tap.eventTapID)
    }
    return ids.count >= 2 ? GuardGroup(target: front, ids: ids) : nil
}

func currentGuardGroup() -> GuardGroup? {
    guard let app = NSWorkspace.shared.frontmostApplication, !app.isTerminated else { return nil }
    let front = app.processIdentifier
    var taps = [CGEventTapInformation](repeating: .init(), count: 128)
    var count: UInt32 = 0
    while true {
        guard CGGetEventTapList(UInt32(taps.count), &taps, &count) == .success else { return nil }
        if count < taps.count { break }
        taps = Array(repeating: .init(), count: taps.count * 2)
    }
    taps.removeLast(taps.count - Int(count))
    var paths = [pid_t: String]()
    for tap in taps where tap.processBeingTapped == front && tap.tappingProcess > 1 &&
        tap.eventsOfInterest & keyPair == keyPair && paths[tap.tappingProcess] == nil {
        var path = [CChar](repeating: 0, count: 4 * Int(MAXPATHLEN))
        if proc_pidpath(tap.tappingProcess, &path, UInt32(path.count)) > 0 {
            paths[tap.tappingProcess] = String(cString: path)
        }
    }
    return guardGroup(front: front, taps: taps, paths: paths)
}

// 主线程只管接拆。独立的事件循环直接原样返回，不等主线程采集画面或处理输入。
private final class GuardTap {
    let port: CFMachPort
    private(set) var loop: CFRunLoop!

    init?(_ pid: pid_t) {
        guard AXIsProcessTrusted(), CGPreflightPostEventAccess(),
              let port = CGEvent.tapCreateForPid(pid: pid, place: .headInsertEventTap, options: .defaultTap,
                eventsOfInterest: keyPair | (CGEventMask(1) << CGEventType.flagsChanged.rawValue),
                callback: { _, type, event, _ in
                    if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
                        let origin = CFRunLoopGetCurrent()!
                        DispatchQueue.main.async { keyGuard.disabled(from: origin) }
                    }
                    return Unmanaged.passUnretained(event)
                }, userInfo: nil) else { return nil }
        self.port = port
        guard let source = CFMachPortCreateRunLoopSource(nil, port, 0) else {
            CFMachPortInvalidate(port)
            return nil
        }
        let ready = DispatchSemaphore(value: 0)
        let thread = Thread {
            let loop = CFRunLoopGetCurrent()!
            CFRunLoopAddSource(loop, source, .defaultMode)
            // 线程真正开始处理事件后，主线程才可以发送第一键。
            CFRunLoopPerformBlock(loop, CFRunLoopMode.defaultMode.rawValue) {
                self.loop = loop
                ready.signal()
            }
            CFRunLoopRun()
            // 目标进程可能在启动线程的间隙退出，此时事件循环会直接返回。
            if self.loop == nil { ready.signal() }
        }
        thread.qualityOfService = .userInteractive
        thread.start()
        ready.wait()
        guard loop != nil, CGEvent.tapIsEnabled(tap: port) else { close(); return nil }
    }

    func close() {
        CFMachPortInvalidate(port)
        if let loop { CFRunLoopStop(loop) }
    }
}

final class KeyGuard {
    private var active: GuardGroup?
    private var failed = Set<GuardGroup>()
    private var tap: GuardTap?
    private var retried = false
    private var lastKey = 0.0
    private var timer: DispatchSourceTimer?
    private var observers = [NSObjectProtocol]()
    private var simulated: GuardGroup?
    private var refuse = false

    private func report(_ state: String, _ group: GuardGroup) {
        say("{\"k\":\"keyGuard\",\"state\":\"\(state)\",\"taps\":\(group.ids.count)}")
    }

    func beforeKey() {
        let group = dry ? simulated : currentGuardGroup()
        if group != active || inputClock - lastKey >= 10 { stop() }
        guard let group else { return }
        lastKey = inputClock
        // 停用通知可能仍排在当前输入之后。
        if let tap, !CGEvent.tapIsEnabled(tap: tap.port) { disabled(from: tap.loop) }
        guard active == nil, !failed.contains(group) else { return }
        if !dry { tap = GuardTap(group.target) }
        guard dry ? !refuse : tap != nil else {
            failed.insert(group)
            report("failed", group)
            return
        }
        active = group
        retried = false
        if !dry { watch() }
        report("on", group)
    }

    private func watch() {
        let center = NSWorkspace.shared.notificationCenter
        for name in [NSWorkspace.didActivateApplicationNotification, NSWorkspace.didDeactivateApplicationNotification,
                     NSWorkspace.didTerminateApplicationNotification] {
            observers.append(center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                self?.check()
            })
        }
        let timer = DispatchSource.makeTimerSource(queue: .main)
        timer.schedule(deadline: .now() + 0.1)
        timer.setEventHandler { [weak self] in self?.check() }
        timer.resume()
        self.timer = timer
    }

    func check() {
        guard let active else { return }
        let remaining = 10 - (inputClock - lastKey)
        if remaining <= 0 || (dry ? simulated : currentGuardGroup()) != active {
            stop()
        } else if let tap, !CFMachPortIsValid(tap.port) {
            failed.insert(active)
            stop()
        } else {
            timer?.schedule(deadline: .now() + min(0.1, remaining))
        }
    }

    func disabled(from origin: CFRunLoop) {
        // 旧线程排队的停用通知不能撤掉新接上的保护。
        guard let active, dry || tap?.loop === origin else { return }
        if let tap, CGEvent.tapIsEnabled(tap: tap.port) { return }
        if !retried {
            retried = true
            if dry { return }
            if let tap {
                CGEvent.tapEnable(tap: tap.port, enable: true)
                if CGEvent.tapIsEnabled(tap: tap.port) { return }
            }
        }
        failed.insert(active)
        stop()
    }

    func stop() {
        guard let active else { return }
        tap?.close()
        tap = nil
        timer?.cancel()
        timer = nil
        for token in observers { NSWorkspace.shared.notificationCenter.removeObserver(token) }
        observers.removeAll()
        self.active = nil
        report("off", active)
    }

    func simulate(_ msg: Message) {
        guard dry else { return }
        if msg["disabled"] as? Bool == true { return disabled(from: CFRunLoopGetCurrent()) }
        let taps = (msg["taps"] as? [Message] ?? []).map { row in
            var tap = CGEventTapInformation()
            tap.eventTapID = row["id"] as? UInt32 ?? 0
            tap.tappingProcess = row["owner"] as? pid_t ?? 2
            tap.processBeingTapped = row["target"] as? pid_t ?? 10
            tap.enabled = row["enabled"] as? Bool ?? true
            tap.options = row["readonly"] as? Bool == true ? .listenOnly : .defaultTap
            tap.eventsOfInterest = row["mask"] as? CGEventMask ?? keyPair
            return tap
        }
        simulated = guardGroup(front: msg["front"] as? pid_t ?? 10, taps: taps,
                               paths: [2: servicePath, 3: "/tmp/SkyComputerUseService"])
        refuse = msg["fail"] as? Bool == true
        check()
    }
}
