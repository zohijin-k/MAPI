import AppKit
import UserNotifications
import ServiceManagement

// Two lines keep route counts separate from names, even without the glass material.
@MainActor
private func summaryView(_ item: NSMenuItem, detail: String, color: NSColor) -> NSView {
    let title = NSTextField(labelWithString: item.title)
    title.font = .systemFont(ofSize: NSFont.systemFontSize, weight: .semibold)
    let subtitle = NSTextField(labelWithString: detail)
    subtitle.font = .systemFont(ofSize: NSFont.smallSystemFontSize)
    subtitle.textColor = NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast
        ? .labelColor : NSColor.labelColor.withAlphaComponent(0.70)
    let frame = NSRect(x: 0, y: 0, width: 254, height: 62)
    let wrapper = NSView(frame: frame)
    let inset = frame.insetBy(dx: 5, dy: 4)
    let body = NSView(frame: NSRect(origin: .zero, size: inset.size))
    body.autoresizingMask = [.width, .height]
    let dot = NSImageView(frame: NSRect(x: 13, y: 29, width: 12, height: 12))
    dot.image = NSImage(systemSymbolName: "circle.fill", accessibilityDescription: nil)?
        .withSymbolConfiguration(.init(paletteColors: [color]))
    dot.setAccessibilityElement(false)
    body.addSubview(dot)
    for label in [title, subtitle] {
        label.lineBreakMode = .byTruncatingTail
        label.maximumNumberOfLines = 1
        label.frame = NSRect(x: 33, y: label === title ? 25 : 9,
                             width: inset.width - 46, height: label === title ? 19 : 16)
        label.autoresizingMask = [.width]
        body.addSubview(label)
    }
    wrapper.toolTip = item.title + " · " + detail
    // Keep the same content and geometry on older SDKs and in high contrast.
    if #available(macOS 26, *),
       !NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency,
       !NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast,
       let type = NSClassFromString("NSGlassEffectView") as? NSView.Type {
        let glass = type.init()
        if glass.responds(to: NSSelectorFromString("setContentView:")),
           glass.responds(to: NSSelectorFromString("setCornerRadius:")) {
            glass.frame = inset
            glass.autoresizingMask = [.width, .height]
            glass.setValue(inset.height / 2, forKey: "cornerRadius")
            glass.setValue(body, forKey: "contentView")
            wrapper.addSubview(glass)
            return wrapper
        }
    }
    body.frame = inset
    wrapper.addSubview(body)
    return wrapper
}

// Keep native menu tracking, keyboard navigation and highlighting.
private struct ReadingColumns {
    private let style = NSMutableParagraphStyle()
    private let font = NSFont.menuFont(ofSize: 0)
    private let metric = NSFont.monospacedDigitSystemFont(ofSize: NSFont.systemFontSize, weight: .regular)
    private let maxName: CGFloat = 140

    init(_ readings: [Reading]) {
        let nameWidth = min(maxName, max(70, readings.map { width($0.projectName, font) }.max() ?? 0))
        let kindWidth = max(70, readings.map { width($0.kindLabel, font) }.max() ?? 0)
        let metricWidth = max(70, readings.map { width($0.detail, metric) }.max() ?? 0)
        style.tabStops = [
            NSTextTab(textAlignment: .left, location: nameWidth + 10),
            NSTextTab(textAlignment: .right, location: nameWidth + kindWidth + metricWidth + 28)
        ]
    }

    private func width(_ title: String, _ face: NSFont) -> CGFloat {
        ceil((title as NSString).size(withAttributes: [.font: face]).width)
    }

    func title(_ reading: Reading) -> NSAttributedString {
        var name = reading.projectName
        if width(name, font) > maxName {
            while !name.isEmpty && width(name + "…", font) > maxName { name.removeLast() }
            name += "…"
        }
        let text = NSMutableAttributedString(string: name + "\t" + reading.kindLabel + "\t",
                                            attributes: [.font: font, .paragraphStyle: style])
        text.append(NSAttributedString(string: reading.detail, attributes: [.font: metric, .paragraphStyle: style]))
        return text
    }
}

// One decision drives both the menu summary and the always-visible status dot.
enum StatusSignal {
    case healthy, attention, failed, inactive

    var color: NSColor {
        switch self {
        case .healthy: return .systemGreen
        case .attention: return .systemYellow
        case .failed: return .systemRed
        case .inactive: return .systemGray
        }
    }

    // Draw in one coordinate space so the badge stays on the corner.
    func badgedIcon(_ mark: NSImage) -> NSImage {
        NSImage(size: NSSize(width: 23, height: 20), flipped: false) { bounds in
            guard let context = NSGraphicsContext.current?.cgContext else { return false }
            context.saveGState()
            defer { context.restoreGState() }
            context.beginTransparencyLayer(auxiliaryInfo: nil)
            mark.draw(in: NSRect(x: 0, y: 0, width: bounds.height, height: bounds.height))
            context.setBlendMode(.sourceIn)
            NSColor.labelColor.setFill()
            bounds.fill()

            let badge = NSRect(x: bounds.maxX - 7, y: 0, width: 7, height: 7)
            context.setBlendMode(.clear)
            context.fillEllipse(in: badge.insetBy(dx: -1, dy: -1))
            context.setBlendMode(.normal)
            color.setFill()
            context.fillEllipse(in: badge)
            context.endTransparencyLayer()
            return true
        }
    }

    // Only the icon and its dot, so the item never widens in the menu bar. Counts
    // and reasons stay in the menu, the tooltip and the accessibility label.
    @MainActor func display(on button: NSStatusBarButton, label: String, summary: String) {
        let mark = NSImage(named: self == .inactive ? "mapiOffTemplate" : "mapiTemplate")
        button.image = mark.map(badgedIcon)
        button.title = mark == nil ? label : ""
        button.imagePosition = mark == nil ? .noImage : .imageOnly
        button.toolTip = "MAPI · " + summary
        button.setAccessibilityLabel(label + ", " + summary)
    }
}

// The accessibility label counts failed routes. The summary groups affected projects
// so one service with multiple checks isn't presented as several outages.
struct MenuStatus {
    let title, detail, label: String
    let signal: StatusSignal
    let issues: [Reading]

    init(_ dashboard: Dashboard?, _ readings: [Reading], starting: Bool) {
        guard let dashboard else {
            signal = .inactive
            label = "MAPI ?"
            title = starting ? "로컬 서버 연결 중" : "로컬 서버 연결 안 됨"
            detail = starting ? "모니터를 열면 Docker도 준비해요" : "서비스 상태를 확인할 수 없어요"
            issues = []
            return
        }
        guard !dashboard.paused, !readings.isEmpty else {
            signal = .inactive
            label = dashboard.paused ? "MAPI" : "MAPI –"
            title = dashboard.paused ? "자동 관측 일시중지 중" : "자동 관측 경로 없음"
            detail = dashboard.paused ? "더 보기에서 재개할 수 있어요" : "자동 관측 관리에서 설정하세요"
            issues = []
            return
        }
        // Red means that a person has to act, so failures MAPI still handles stay yellow.
        let checking = readings.filter { $0.checkingLatency || $0.waiver != nil }
        issues = readings.filter { $0.state != .healthy && !$0.checkingLatency && $0.waiver == nil }
        let failures = issues.filter { $0.state == .failed }.count
        label = failures > 0 ? "MAPI \(failures)" : "MAPI"
        if issues.isEmpty, let first = checking.first {
            signal = .attention
            title = checking.allSatisfy { $0.waiver == .agency } ? "기관 장애"
                : checking.allSatisfy { $0.waiver == .asleep } ? "맥 절전으로 끊긴 점검" : "자동 재확인 대기"
            detail = (checking.count == 1 ? first.projectName : "\(checking.count)개 경로") + " · 직접 조치 불필요"
        } else if issues.isEmpty {
            signal = .healthy
            title = "모든 서비스 정상"
            detail = "\(readings.count)개 경로 자동 관측 중"
        } else {
            signal = failures > 0 ? .failed : .attention
            var seen = Set<String>()
            let names = issues.compactMap { reading -> String? in
                let key = reading.projectID.map { "id:\($0)" } ?? "name:" + reading.projectName
                return seen.insert(key).inserted ? reading.projectName : nil
            }
            title = "\(names.count)개 서비스 확인 필요"
            if issues.count == 1, let one = issues.first {
                detail = one.projectName + " · " + one.detail
            } else if names.count == 1 {
                detail = names[0] + " · \(issues.count)개 경로"
            } else {
                detail = names.prefix(2).joined(separator: " · ") + (names.count > 2 ? " 외 \(names.count - 2)개" : "")
            }
        }
    }
}

enum LoginAction { case register, unregister, settings }

@available(macOS 13.0, *)
func loginAction(_ status: SMAppService.Status) -> LoginAction {
    switch status {
    case .enabled: return .unregister
    case .notRegistered, .notFound: return .register
    default: return .settings
    }
}

@MainActor
final class MenuApp: NSObject, NSApplicationDelegate, UNUserNotificationCenterDelegate {
    private let api: LocalAPI
    private(set) var dashboard: DashboardWindow?

    private func present(_ url: URL, report: Bool = false) {
        if dashboard == nil {
            let window = DashboardWindow(base: api.base, startup: .local(api))
            window.onServerReady = { [weak self] in
                guard let self, self.timer != nil else { return }
                self.refresh()
            }
            dashboard = window
        }
        dashboard?.show(url, report: report)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        reconnect()
        return false
    }

    // An accessory app has no default Edit menu. Send the usual shortcuts
    // through the responder chain so the API editor supports copy and paste.
    private func installCommands() {
        let bar = NSMenu()
        let commands = NSMenu()
        bar.addItem(withTitle: "MAPI", action: nil, keyEquivalent: "").submenu = commands
        commands.addItem(withTitle: "다시 불러오기", action: #selector(reloadDashboard), keyEquivalent: "r").target = self
        commands.addItem(withTitle: "창 닫기", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        commands.addItem(withTitle: "MAPI 종료", action: #selector(quit), keyEquivalent: "q").target = self
        let edit = NSMenu(title: "편집")
        bar.addItem(withTitle: "편집", action: nil, keyEquivalent: "").submenu = edit
        for (name, action, key) in [("실행 취소","undo:","z"), ("오려두기","cut:","x"),
                                    ("복사","copy:","c"), ("붙여넣기","paste:","v"), ("전체 선택","selectAll:","a")] {
            edit.addItem(withTitle: name, action: NSSelectorFromString(action), keyEquivalent: key)
        }
        edit.addItem(withTitle: "실행 복귀", action: NSSelectorFromString("redo:"), keyEquivalent: "Z")
        NSApp.mainMenu = bar
    }

    @objc private func reloadDashboard() { dashboard?.reload() }

    private let key: String
    private var incidents: Incidents
    private var failures = 0
    private let launchTime = ProcessInfo.processInfo.systemUptime
    private var connectedOnce = false

    static func waitingForServer(connectedOnce: Bool, elapsed: TimeInterval) -> Bool {
        !connectedOnce && elapsed < 180
    }
    private var starting: Bool {
        Self.waitingForServer(connectedOnce: connectedOnce,
            elapsed: ProcessInfo.processInfo.systemUptime - launchTime)
    }
    private var busy = false
    private var refreshPending = false
    private var historyUnavailable = false
    private var testResult: String?
    static func diagnostic(allowed: Bool, alerts: Bool, submitted: Bool, listed: Bool) -> String {
        if !allowed { return "알림 권한 꺼짐 · 설정 확인" }
        if !submitted { return "테스트 전송 실패 · 설정 확인" }
        if !alerts { return "알림 접수 · 배너 설정 확인" }
        return listed ? "알림 센터에 도착 · 배너가 안 보이나요?" : "전송 요청 접수 · 표시 여부 확인"
    }
    private var timer: Timer?
    private lazy var center = UNUserNotificationCenter.current()
    private lazy var item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)

    init(port: UInt16) {
        api = LocalAPI(port: port)
        key = "incidents-\(port)"
        incidents = UserDefaults.standard.data(forKey: key)
            .flatMap { try? JSONDecoder().decode(Incidents.self, from: $0) } ?? Incidents()
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        center.delegate = self
        installCommands()
        if let button = item.button {
            StatusSignal.inactive.display(on: button, label: "MAPI …", summary: "관측 결과 불러오는 중")
        }
        let loading = NSMenu()
        loading.addItem(withTitle: "관측 결과 불러오는 중…", action: nil, keyEquivalent: "")
        item.menu = loading
        timer = Timer.scheduledTimer(withTimeInterval: 30, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.refresh() }
        }
        NSWorkspace.shared.notificationCenter.addObserver(self, selector: #selector(woke(_:)),
            name: NSWorkspace.didWakeNotification, object: nil)
        refresh()
        if CommandLine.arguments.contains("--setup") {
            Task { await setupNotifications() }
        } else if dashboard == nil && !backgroundLaunch {
            openMonitor()
        }
    }

    private var backgroundLaunch: Bool {
        let event = NSAppleEventManager.shared().currentAppleEvent
        let launch = event?.paramDescriptor(forKeyword: AEKeyword(keyAEPropData))?.enumCodeValue
        return CommandLine.arguments.contains("--background") || launch == OSType(keyAELaunchedAsLogInItem)
    }

    // Explicit setup only. Normal starts never ask again or send a test.
    private func setupNotifications() async {
        do {
            let permission = await center.notificationSettings().authorizationStatus
            let loaded = item.button?.image != nil
            FileHandle.standardOutput.write(Data("status icon loaded: \(loaded), permission: \(permission.rawValue)\n".utf8))
            if permission == .notDetermined {
                FileHandle.standardOutput.write(Data("waiting for notification permission\n".utf8))
                _ = try await center.requestAuthorization(options: [.alert, .sound])
            }
            let settings = await center.notificationSettings()
            guard settings.authorizationStatus == .authorized else {
                FileHandle.standardOutput.write(Data("notifications not authorized\n".utf8))
                refresh()
                return
            }
            refresh()
            try await send(testNotice)
            FileHandle.standardOutput.write(Data("test submitted, alerts enabled: \(settings.alertSetting == .enabled)\n".utf8))
            try await Task.sleep(nanoseconds: 2_000_000_000)
            let delivered = await center.deliveredNotifications()
            if delivered.contains(where: { $0.request.identifier == testNotice.title }) {
                FileHandle.standardOutput.write(Data("test present in Notification Center\n".utf8))
            }
        } catch {
            FileHandle.standardOutput.write(Data("notification setup failed: \((error as NSError).domain) \((error as NSError).code)\n".utf8))
        }
    }

    @objc private func woke(_ note: Notification) { refresh() }

    @objc private func refresh() {
        guard !busy else {
            refreshPending = true
            return
        }
        busy = true
        Task {
            defer {
                busy = false
                if refreshPending {
                    refreshPending = false
                    refresh()
                }
            }
            let snapshot = try? await api.read()
            let now = Date()
            var readings = snapshot?.readings(at: now, pending: Set(incidents.open.keys)) ?? []
            if snapshot != nil { connectedOnce = true }
            failures = snapshot == nil ? failures + 1 : 0
            let permission = await center.notificationSettings().authorizationStatus
            var sendFailed = false
            if permission == .authorized || permission == .provisional {
                var next = incidents
                var notices = starting ? [] : next.connection(failures: failures)
                var recap: Notice?
                historyUnavailable = false
                if let snapshot {
                    if snapshot.paused {
                        next.checkpoint([], at: now)
                        next.gapNote = nil
                    } else {
                        if let start = next.checkedAt, now.timeIntervalSince(start) >= 90 {
                            let maxID = readings.compactMap { $0.endpoint.latest?.id }.max() ?? 0
                            let changed = readings.contains {
                                guard let prior = next.seen?[$0.endpoint.id] else { return false }
                                return ($0.endpoint.latest?.id ?? 0) > prior
                            }
                            do {
                                let window = changed ? try await api.history(since: start, through: maxID) : HistoryWindow()
                                recap = next.replay(window, for: readings, at: now)
                                readings = snapshot.readings(at: now, pending: Set(next.open.keys))
                            } catch {
                                historyUnavailable = true
                            }
                        }
                        if let recap { notices.append(recap) }
                        notices += next.update(readings)
                        if !historyUnavailable { next.checkpoint(readings, at: now) }
                    }
                }
                for notice in notices {
                    do { try await send(notice) }
                    catch {
                        // Only retry the failed delivery, never replay successful siblings.
                        sendFailed = true
                        if notice.title == recap?.title {
                            next.open = incidents.open
                            next.groups = incidents.groups
                            next.checkedAt = incidents.checkedAt
                            next.seen = incidents.seen
                        } else if let record = notice.record,
                           let path = readings.first(where: { $0.endpoint.latest?.id == record }) {
                            next.restore(path.endpoint.id, from: incidents)
                        } else {
                            next.disconnected = incidents.disconnected
                        }
                    }
                }
                if next.open != incidents.open || next.groups != incidents.groups || next.disconnected != incidents.disconnected ||
                   next.checkedAt != incidents.checkedAt,
                   let data = try? JSONEncoder().encode(next) {
                    UserDefaults.standard.set(data, forKey: key)
                    incidents = next
                }
            }
            if readings.contains(where: { $0.checkingLatency || $0.checkingFailure }) {
                // Only poll MAPI's saved readings. The server owns all external checks.
                timer?.fireDate = Date(timeIntervalSinceNow: 5)
            }
            let (title, menu, signal) = makeMenu(snapshot, readings, permission, sendFailed)
            if let button = item.button {
                signal.display(on: button, label: title, summary: menu.items.first?.toolTip ?? "")
            }
            item.menu = menu
        }
    }

    private func send(_ notice: Notice, identifier: String? = nil) async throws {
        let content = UNMutableNotificationContent()
        content.title = notice.title
        content.body = notice.body
        if notice.sound { content.sound = .default }
        if let id = notice.record { content.userInfo = ["record": id, "port": api.base.port!] }
        let id = identifier ?? notice.identifier
        try await center.add(UNNotificationRequest(identifier: id, content: content, trigger: nil))
    }

    func makeMenu(_ snapshot: Dashboard?, _ readings: [Reading],
                  _ permission: UNAuthorizationStatus, _ failed: Bool) -> (String, NSMenu, StatusSignal) {
        let menu = NSMenu()
        @discardableResult
        func add(_ parent: NSMenu, _ title: String, _ action: Selector?) -> NSMenuItem {
            let row = parent.addItem(withTitle: title, action: action, keyEquivalent: "")
            row.target = self
            return row
        }
        func group(_ parent: NSMenu, _ title: String) -> NSMenu {
            let child = NSMenu(title: title)
            add(parent, title, nil).submenu = child
            return child
        }
        func routes(_ parent: NSMenu, _ entries: [Reading]) {
            let columns = ReadingColumns(entries)
            for reading in entries {
                let record = reading.endpoint.latest?.id
                let row = add(parent, reading.name + " · " + reading.detail,
                              record == nil ? #selector(manage) : #selector(openRecord(_:)))
                row.attributedTitle = columns.title(reading)
                row.representedObject = record
                row.toolTip = reading.name + "   " + reading.endpoint.path
            }
        }

        let status = MenuStatus(snapshot, readings, starting: starting)
        let summary = menu.addItem(withTitle: status.title, action: nil, keyEquivalent: "")
        summary.toolTip = status.title + " · " + status.detail
        summary.setAccessibilityLabel(status.title + ", " + status.detail)
        summary.view = summaryView(summary, detail: status.detail, color: status.signal.color)
        menu.addItem(.separator())

        if snapshot == nil {
            add(menu, "다시 연결", #selector(reconnect))
        } else if !status.issues.isEmpty {
            let label = status.signal == .failed ? "문제 확인 및 해결" : "주의 항목 확인"
            if status.issues.count == 1, let reading = status.issues.first {
                let id = reading.endpoint.latest?.id
                let row = add(menu, label, id == nil ? #selector(manage) : #selector(openRecord(_:)))
                row.representedObject = id
                row.toolTip = reading.name + " · " + reading.detail
            } else {
                routes(group(menu, label), status.issues)
            }
        }
        add(menu, "모니터 열기", #selector(openMonitor))
        add(menu, "자동 관측 관리", #selector(manage))
        let more = group(menu, "더 보기")
        add(more, "운영 보고서", #selector(openReport))
        add(more, "관측 기록", #selector(showHistory))
        if !readings.isEmpty {
            routes(group(more, "경로별 상태"), readings)
        }
        add(more, "기록 새로고침", #selector(refresh))
        if historyUnavailable {
            add(more, "이전 기록 조회 실패 · 다음 조회 때 재시도", nil)
        } else if let note = incidents.gapNote {
            add(more, note, #selector(openHistory))
        }
        more.addItem(.separator())
        let settingsMenu = group(more, "설정")
        if failed { add(settingsMenu, "알림 전송 실패 · 다음 조회 시 재시도", nil) }
        switch permission {
        case .notDetermined: add(settingsMenu, "알림 켜기…", #selector(enable))
        case .denied: add(settingsMenu, "알림 꺼짐 · 시스템 설정 열기", #selector(settings))
        default:
            add(settingsMenu, "테스트 알림 보내기", #selector(test))
            add(settingsMenu, "알림 설정…", #selector(settings))
        }
        if let testResult { add(settingsMenu, testResult, #selector(helpNotifications)) }
        if #available(macOS 13.0, *) {
            let action = loginAction(SMAppService.mainApp.status)
            let title = action == .settings ? "로그인 항목 설정 확인…" : "로그인 시 MAPI 실행"
            let login = add(settingsMenu, title, #selector(toggleLogin))
            login.state = action == .unregister ? .on : .off
        }
        if let snapshot, snapshot.paused || !readings.isEmpty {
            let pause = !snapshot.paused
            let row = add(more, pause ? "자동 관측 일시중지…" : "자동 관측 재개…",
                          #selector(confirmAutomation(_:)))
            row.representedObject = pause
        }
        more.addItem(.separator())
        add(more, "MAPI 메뉴 종료", #selector(quit))
        let muted = permission == .denied || permission == .notDetermined
        let warning = muted ? " 알림 꺼짐" : failed ? " 알림 오류" : ""
        return (status.label + (status.signal == .failed ? "" : warning), menu, status.signal)
    }

    private var changingAutomation = false

    @objc private func confirmAutomation(_ sender: NSMenuItem) {
        guard !changingAutomation, let pause = sender.representedObject as? Bool else { return }
        let dialog = NSAlert()
        dialog.messageText = pause ? "자동 관측을 일시중지할까요?" : "자동 관측을 재개할까요?"
        dialog.informativeText = pause
            ? "모든 경로의 정기 점검과 새 장애 알림이 멈춰요. 기존 기록과 설정은 유지돼요."
            : "설정한 주기에 따라 등록한 경로를 다시 점검해요."
        dialog.addButton(withTitle: "취소")
        dialog.addButton(withTitle: pause ? "일시중지" : "재개")
        NSApp.activate(ignoringOtherApps: true)
        guard dialog.runModal() == .alertSecondButtonReturn else { return }
        changingAutomation = true
        Task {
            defer {
                changingAutomation = false
                refresh()
            }
            do {
                try await api.setPaused(pause)
            } catch {
                let alert = NSAlert()
                alert.messageText = "자동 관측 상태를 변경하지 못했어요"
                alert.informativeText = "로컬 서버 연결을 확인한 뒤 다시 시도하세요."
                alert.runModal()
            }
        }
    }

    @objc private func toggleLogin() {
        guard #available(macOS 13.0, *) else { return }
        let app = SMAppService.mainApp
        do {
            switch loginAction(app.status) {
            case .unregister: try app.unregister()
            case .register:
                try app.register()
                if app.status == .requiresApproval { SMAppService.openSystemSettingsLoginItems() }
            case .settings: SMAppService.openSystemSettingsLoginItems()
            }
        } catch {
            let alert = NSAlert()
            alert.messageText = "로그인 항목을 변경하지 못했습니다"
            alert.informativeText = "MAPI를 응용 프로그램 폴더에 설치하고 시스템 설정에서 로그인 항목과 허용 상태를 확인하세요."
            alert.addButton(withTitle: "로그인 항목 열기")
            alert.addButton(withTitle: "닫기")
            NSApp.activate(ignoringOtherApps: true)
            if alert.runModal() == .alertFirstButtonReturn { SMAppService.openSystemSettingsLoginItems() }
        }
        refresh()
    }

    @objc private func enable() {
        Task {
            _ = try? await center.requestAuthorization(options: [.alert, .sound])
            refresh()
        }
    }
    private let testNotice = Notice(title: "MAPI 알림 테스트", body: "장애와 복구를 이곳에서 알려드립니다.", record: nil)
    @objc private func test() {
        Task {
            let settings = await center.notificationSettings()
            let allowed = settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional
            let identifier = "mapi-test-" + UUID().uuidString
            var submitted = false
            if allowed {
                do {
                    try await send(testNotice, identifier: identifier)
                    submitted = true
                } catch {
                    testResult = "테스트 전송 실패 · 설정 확인"
                    refresh()
                    return
                }
                try? await Task.sleep(nanoseconds: 2_000_000_000)
            }
            let delivered = await center.deliveredNotifications()
            testResult = Self.diagnostic(allowed: allowed, alerts: settings.alertSetting == .enabled,
                submitted: submitted, listed: delivered.contains { $0.request.identifier == identifier })
            refresh()
        }
    }
    @objc private func helpNotifications() {
        let alert = NSAlert()
        alert.messageText = testResult ?? "알림 설정 확인"
        alert.informativeText = "전송 접수와 배너 노출은 다릅니다. 시스템 설정의 알림에서 MAPI 허용과 배너 스타일, 화면 공유 중 알림 허용을 확인하세요. 집중 모드에서도 배너가 가려질 수 있습니다."
        alert.addButton(withTitle: "알림 설정 열기")
        alert.addButton(withTitle: "닫기")
        NSApp.activate(ignoringOtherApps: true)
        if alert.runModal() == .alertFirstButtonReturn { settings() }
        testResult = nil
        refresh()
    }
    @objc private func settings() {
        NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.Notifications-Settings.extension")!)
    }
    @objc private func reconnect() {
        if let dashboard { dashboard.reopen() } else { openMonitor() }
    }
    @objc private func openReport() { present(api.link(nil), report: true) }
    @objc private func openMonitor() { present(api.link(nil)) }
    @objc private func openRecord(_ sender: NSMenuItem) { present(api.link(sender.representedObject as? Int)) }
    @objc private func showHistory() {
        present(URL(string: "#observations", relativeTo: api.base)!.absoluteURL)
    }
    @objc private func openHistory() {
        showHistory()
        incidents.gapNote = nil
        if let data = try? JSONEncoder().encode(incidents) { UserDefaults.standard.set(data, forKey: key) }
        refresh()
    }
    @objc private func manage() { present(URL(string: "#services", relativeTo: api.base)!.absoluteURL) }
    @objc private func quit() { NSApplication.shared.terminate(nil) }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter,
            willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .list, .sound]
    }

    func openNotification(record: Int?, port: Int?) {
        let valid = port == api.base.port && (record ?? 0) > 0
        present(api.link(valid ? record : nil))
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter,
            didReceive response: UNNotificationResponse) async {
        guard response.actionIdentifier == UNNotificationDefaultActionIdentifier else { return }
        let record = response.notification.request.content.userInfo["record"] as? Int
        let port = response.notification.request.content.userInfo["port"] as? Int
        await openNotification(record: record, port: port)
    }
}

// scripts/backup.sh runs this executable once to alert under MAPI's own name and
// icon. It must not start the menu, which may already be running.
func sendBackupAlert(_ body: String) async -> Int32 {
    let center = UNUserNotificationCenter.current()
    guard await center.notificationSettings().authorizationStatus == .authorized else { return 1 }
    let content = UNMutableNotificationContent()
    content.title = "MAPI 백업"
    content.body = body
    content.sound = .default
    do {
        try await center.add(UNNotificationRequest(identifier: "mapi-backup", content: content, trigger: nil))
        return 0
    } catch {
        return 1
    }
}

#if !MENU_TESTS
@main
struct Main {
    @MainActor static func main() {
        let arguments = CommandLine.arguments
        if arguments.count == 3, arguments[1] == "--backup-alert" {
            Task { exit(await sendBackupAlert(arguments[2])) }
            RunLoop.main.run()
        }
        let port = UInt16(Bundle.main.object(forInfoDictionaryKey: "MAPIPort") as? String ?? "") ?? 8083
        let app = NSApplication.shared
        app.setActivationPolicy(.accessory)
        let delegate = MenuApp(port: port)
        app.delegate = delegate
        withExtendedLifetime(delegate) { app.run() }
    }
}
#endif
