import AppKit
import UserNotifications
import ServiceManagement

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

    // Draw in one coordinate space so the badge stays on the corner even with a count.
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

    @MainActor func display(on button: NSStatusBarButton, label: String, summary: String) {
        let mark = NSImage(named: self == .inactive ? "mapiOffTemplate" : "mapiTemplate")
        button.image = mark.map(badgedIcon)
        let suffix = mark == nil ? label : String(label.dropFirst("MAPI".count))
        button.imagePosition = suffix.isEmpty ? .imageOnly : .imageLeading
        button.title = suffix
        button.toolTip = "MAPI · " + summary
        button.setAccessibilityLabel(label + ", " + summary)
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
        }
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
        guard !busy else { return }
        busy = true
        Task {
            defer { busy = false }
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
                            next.checkedAt = incidents.checkedAt
                            next.seen = incidents.seen
                        } else if let record = notice.record,
                           let path = readings.first(where: { $0.endpoint.latest?.id == record }) {
                            next.open[path.endpoint.id] = incidents.open[path.endpoint.id]
                        } else {
                            next.disconnected = incidents.disconnected
                        }
                    }
                }
                if next.open != incidents.open || next.disconnected != incidents.disconnected ||
                   next.checkedAt != incidents.checkedAt,
                   let data = try? JSONEncoder().encode(next) {
                    UserDefaults.standard.set(data, forKey: key)
                    incidents = next
                }
            }
            let (title, menu, signal) = makeMenu(snapshot, readings, permission, sendFailed)
            if let button = item.button {
                signal.display(on: button, label: title, summary: menu.items.first?.title ?? "")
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
        let id = identifier ?? notice.record.map { "observation-\($0)" } ?? notice.title
        try await center.add(UNNotificationRequest(identifier: id, content: content, trigger: nil))
    }

    func makeMenu(_ snapshot: Dashboard?, _ readings: [Reading],
                        _ permission: UNAuthorizationStatus, _ failed: Bool) -> (String, NSMenu, StatusSignal) {
        let menu = NSMenu()
        @discardableResult
        func add(_ title: String, _ action: Selector? = nil, icon: String? = nil) -> NSMenuItem {
            let row = menu.addItem(withTitle: title, action: action, keyEquivalent: "")
            row.target = self
            if let icon { row.image = NSImage(systemSymbolName: icon, accessibilityDescription: nil) }
            return row
        }
        let count = readings.filter { $0.state == .failed }.count
        let suffix: String
        let signal: StatusSignal
        if snapshot == nil {
            signal = .attention
            suffix = " ?"
            add(starting ? "로컬 서버 시작 대기 · Docker 확인" : "로컬 서버 연결 안 됨 · 서비스 상태 미확인")
        } else if snapshot?.paused == true {
            signal = .inactive
            suffix = " Ⅱ"
            add("자동 관측 일시중지 중")
        } else if readings.isEmpty {
            signal = .inactive
            suffix = " –"
            add("자동 관측 중인 경로 없음")
        } else {
            let normal = readings.filter { $0.state == .healthy }.count
            let other = readings.count - normal - count
            signal = count > 0 ? .failed : other > 0 ? .attention : .healthy
            suffix = count > 0 ? " \(count)" : ""
            add("자동 관측 \(readings.count)개  ·  실패 \(count)  ·  확인 필요 \(other)")
            menu.addItem(.separator())
            let columns = ReadingColumns(readings)
            for reading in readings {
                let record = reading.endpoint.latest?.id
                let row = add("\(reading.name) · \(reading.detail)", record == nil ? nil : #selector(openRecord(_:)))
                row.attributedTitle = columns.title(reading)
                row.representedObject = record
                row.toolTip = reading.name + "   " + reading.endpoint.path
                let symbol: String
                switch reading.state {
                case .failed: symbol = "exclamationmark.octagon.fill"
                case .pending: symbol = "clock.arrow.circlepath"
                case .unknown: symbol = "questionmark.circle"
                case .partial: symbol = "exclamationmark.circle"
                case .slow: symbol = "clock"
                case .healthy: symbol = "checkmark.circle"
                }
                row.image = NSImage(systemSymbolName: symbol, accessibilityDescription: reading.detail)
            }
        }
        menu.items.first?.image = NSImage(systemSymbolName: "circle.fill", accessibilityDescription: nil)?
            .withSymbolConfiguration(.init(paletteColors: [signal.color]))
        menu.addItem(.separator())
        if historyUnavailable {
            add("이전 기록 조회 실패 · 다음 조회 때 재시도", icon: "clock")
        } else if let note = incidents.gapNote {
            add(note, #selector(openHistory), icon: "clock")
        }
        if failed { add("알림 전송 실패 · 다음 조회 시 재시도", icon: "bell.slash") }
        switch permission {
        case .notDetermined: add("알림 켜기…", #selector(enable), icon: "bell")
        case .denied: add("알림 꺼짐 · 시스템 설정 열기", #selector(settings), icon: "bell.slash")
        default: add("테스트 알림 보내기", #selector(test), icon: "bell")
        }
        if let testResult { add(testResult, #selector(helpNotifications), icon: "info.circle") }
        add("모니터 열기", #selector(openMonitor), icon: "rectangle.3.group")
        add("프로젝트 관리", #selector(manage), icon: "folder")
        add("기록 새로고침", #selector(refresh), icon: "arrow.clockwise")
        menu.addItem(.separator())
        if #available(macOS 13.0, *) {
            let action = loginAction(SMAppService.mainApp.status)
            let title = action == .settings ? "로그인 항목 설정 확인…" : "로그인 시 MAPI 실행"
            let login = add(title, #selector(toggleLogin), icon: "power.circle")
            login.state = action == .unregister ? .on : .off
        }
        add("MAPI 메뉴 종료", #selector(quit), icon: "power")
        // Keep the failure count compact. Notification warnings remain in the menu.
        if signal == .failed { return ("MAPI" + suffix, menu, signal) }
        let muted = permission == .denied || permission == .notDetermined
        return ("MAPI" + suffix + (muted ? " 알림 꺼짐" : failed ? " 알림 오류" : ""), menu, signal)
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
    @objc private func openMonitor() { NSWorkspace.shared.open(api.link(nil)) }
    @objc private func openRecord(_ sender: NSMenuItem) { NSWorkspace.shared.open(api.link(sender.representedObject as? Int)) }
    @objc private func openHistory() {
        NSWorkspace.shared.open(URL(string: "#observations", relativeTo: api.base)!.absoluteURL)
        incidents.gapNote = nil
        if let data = try? JSONEncoder().encode(incidents) { UserDefaults.standard.set(data, forKey: key) }
        refresh()
    }
    @objc private func manage() { NSWorkspace.shared.open(URL(string: "#services", relativeTo: api.base)!.absoluteURL) }
    @objc private func quit() { NSApplication.shared.terminate(nil) }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter,
            willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .list, .sound]
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter,
            didReceive response: UNNotificationResponse) async {
        guard response.actionIdentifier == UNNotificationDefaultActionIdentifier else { return }
        let record = response.notification.request.content.userInfo["record"] as? Int
        let port = response.notification.request.content.userInfo["port"] as? Int
        _ = await MainActor.run { NSWorkspace.shared.open(api.link(port == api.base.port ? record : nil)) }
    }
}

#if !MENU_TESTS
@main
struct Main {
    @MainActor static func main() {
        let port = UInt16(Bundle.main.object(forInfoDictionaryKey: "MAPIPort") as? String ?? "") ?? 8083
        let app = NSApplication.shared
        let delegate = MenuApp(port: port)
        app.delegate = delegate
        withExtendedLifetime(delegate) { app.run() }
    }
}
#endif
