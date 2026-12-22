import AppKit
import UserNotifications
import ServiceManagement

@main
struct MonitorTests {
    static let start = "2026-12-20T02:30:00.123456Z"
    static let now = Reading.date("2026-12-20T02:45:00Z")!

    static func sample(_ failure: String? = "HTTP_ERROR", automatic: Bool = true, service: String = "ACTIVE",
                       allowed: Bool = true, minutes: Int = 15, id: Int = 101, at: String = start,
                       since: String = start, ms: Int = 235) -> [Reading] {
        let origin = "https://example.org"
        let project = Dashboard.Project(name: "Demo", environment: "Production", origin: origin)
        let route = Dashboard.Route(environment: "Production", origin: origin, path: "/health", kind: "HEALTH", automatic: allowed)
        let run = Dashboard.Run(id: id, ms: ms, at: at, automatic: automatic, failure: failure,
                                status: failure == "HTTP_ERROR" ? 503 : 200)
        let endpoint = Dashboard.Endpoint(id: 7, minutes: minutes, kind: "HEALTH", path: "/health", verified: true,
                                          latest: run, failureSince: failure == nil ? nil : since)
        let entry = Dashboard.Service(project: project, state: service, automatic: true, endpoints: [endpoint])
        return Dashboard(paused: false, services: [entry], routes: [route]).readings(at: now)
    }

    @MainActor static func main() async throws {
        var tracker = Incidents()
        let recovered = "2026-12-20T02:45:00Z"
        precondition(sample(service: "PAUSED").isEmpty && sample(service: "ARCHIVED").isEmpty)
        precondition(sample(allowed: false).isEmpty && sample(minutes: 0).isEmpty)
        precondition(tracker.update(sample(automatic: false)).isEmpty)
        precondition(tracker.update(sample(nil)).isEmpty)
        let incident = tracker.update(sample())
        precondition(incident.count == 1 && incident[0].record == 101 && incident[0].body.contains("503"))
        let stored = try JSONEncoder().encode(tracker)
        precondition(!String(decoding: stored, as: UTF8.self).contains("Demo"))
        tracker = try JSONDecoder().decode(Incidents.self, from: stored)
        precondition(tracker.update(sample(id: 102, at: recovered)).isEmpty)
        precondition(tracker.update(sample("BODY_TOO_LARGE")).isEmpty)
        precondition(tracker.update(sample(nil, at: "2026-12-20T01:00:00Z")).isEmpty)
        precondition(tracker.update(sample(nil, automatic: false)).isEmpty)
        let manual = sample(nil, automatic: false)[0]
        let pending = Reading(name: "Demo", endpoint: manual.endpoint, now: now, pending: tracker.open[7] != nil)
        precondition(pending.state == .pending && pending.detail.contains("자동 재확인"))
        precondition(tracker.update([pending]).isEmpty)
        var repeated = sample(id: 105, since: recovered)[0].endpoint
        repeated.automaticFailureSince = start
        precondition(tracker.update([Reading(name: "Demo", endpoint: repeated, now: now)]).isEmpty)
        let ok = tracker.update(sample(nil, id: 103, at: recovered))
        precondition(ok.count == 1 && ok[0].record == 103 && !ok[0].sound && ok[0].body.contains("14분"))
        precondition(tracker.update(sample(nil, id: 103, at: recovered)).isEmpty)
        precondition(tracker.update(sample(nil, ms: 1500)).isEmpty && sample(nil, ms: 1500)[0].state == .slow)
        precondition(tracker.update(sample()).count == 1)
        precondition(tracker.update(sample(id: 104, at: recovered, since: recovered)).count == 1)
        precondition(tracker.update([]).isEmpty && tracker.open.isEmpty)
        precondition(tracker.connection(failures: 2).isEmpty)
        precondition(tracker.connection(failures: 3).count == 1)
        precondition(tracker.connection(failures: 4).isEmpty)
        precondition(tracker.connection(failures: 0).count == 1)
        precondition(tracker.connection(failures: 0).isEmpty)
        print("PASS incident, restart, duplicate, stale, recovery, scope, server outage")
        var resume = Incidents()
        let earlier = now.addingTimeInterval(-1800)
        resume.checkpoint(sample(nil,id: 100), at: earlier)
        let window = HistoryWindow(items: [
            .init(id: 101, endpoint: 7, at: start, automatic: true, failure: "TIMEOUT"),
            .init(id: 102, endpoint: 7, at: start, automatic: false, failure: nil),
            .init(id: 103, endpoint: 7, at: recovered, automatic: true, failure: nil)
        ])
        let latest = sample(nil,id: 103,at: recovered)
        let summary = resume.replay(window, for: latest, at: now)
        precondition(summary?.body.contains("장애 1건 · 복구 1건") == true && summary?.sound == false)
        resume = try JSONDecoder().decode(Incidents.self, from: JSONEncoder().encode(resume))
        precondition(resume.replay(window, for: latest, at: now) == nil && resume.open.isEmpty)
        precondition(resume.replay(HistoryWindow(), for: latest, at: now.addingTimeInterval(1800)) == nil)
        precondition(resume.gapNote?.contains("미관측") == true)
        var partial = Incidents()
        partial.checkpoint(sample(nil,id: 100), at: earlier)
        let ongoing = sample(id: 102, at: recovered)
        let short = HistoryWindow(items: Array(window.items.prefix(2)), truncated: true)
        precondition(partial.replay(short, for: ongoing, at: now)?.sound == true)
        precondition(partial.gapNote?.contains("일부") == true)
        precondition(partial.update(ongoing).isEmpty)
        precondition(partial.update(sample("BODY_TOO_LARGE", id: 103)).isEmpty)
        precondition(partial.update(sample(nil,id:104,at:recovered)).count == 1)
        print("PASS catch-up, truncation, no duplicate after restart, unobserved gap")
        let api = LocalAPI(port: 8083)
        precondition(api.link(103).absoluteString == "http://127.0.0.1:8083/#observation/103")
        precondition(api.link(nil).absoluteString == "http://127.0.0.1:8083/#overview")
        guard let arg = CommandLine.arguments.dropFirst().first, let port = UInt16(arg) else { return }
        let mock = LocalAPI(port: port)
        let dashboard = try await mock.read()
        let readings = dashboard.readings(at: now)
        precondition(readings.count == 2 && readings.first?.state == .failed && readings.last?.state == .healthy)
        precondition(tracker.update(readings).first?.record == 201)
        _ = NSApplication.shared
        if #available(macOS 13.0, *) {
            precondition(loginAction(.notRegistered) == .register)
            precondition(loginAction(.enabled) == .unregister)
            precondition(loginAction(.requiresApproval) == .settings)
            precondition(loginAction(.notFound) == .register)
        }
        precondition(MenuApp.waitingForServer(connectedOnce: false, elapsed: 179))
        precondition(!MenuApp.waitingForServer(connectedOnce: false, elapsed: 180))
        precondition(!MenuApp.waitingForServer(connectedOnce: true, elapsed: 1))
        print("PASS opt-in login action and startup grace")
        let diagnostic = MenuApp.diagnostic
        precondition(diagnostic(false,false,false,false).contains("권한"))
        precondition(diagnostic(true,true,false,false).contains("실패"))
        precondition(diagnostic(true,false,true,true).contains("배너 설정"))
        precondition(diagnostic(true,true,true,false).contains("표시 여부"))
        precondition(diagnostic(true,true,true,true).contains("알림 센터"))
        print("PASS notification guidance")
        let app = MenuApp(port: port)
        let (label, menu, signal) = app.makeMenu(dashboard, readings, .authorized, false)
        precondition(label == "MAPI 1" && signal == .failed && signal.color == .systemRed)
        let (two, disabled, _) = app.makeMenu(dashboard, readings + sample(), .denied, false)
        precondition(two == "MAPI 2" && disabled.items.contains { $0.title.contains("알림 꺼짐") })
        precondition(app.makeMenu(dashboard, sample(nil), .authorized, false).0 == "MAPI")
        precondition(app.makeMenu(dashboard, sample(nil, ms: 1500), .authorized, false).0 == "MAPI")
        let paused = Dashboard(paused: true, services: [], routes: [])
        precondition(app.makeMenu(paused, [], .authorized, false).2 == .inactive)
        precondition(app.makeMenu(dashboard, [], .authorized, false).2 == .inactive)
        precondition(app.makeMenu(dashboard, [pending], .authorized, false).2 == .attention)
        let good = sample(nil)
        let slow = sample(nil, ms: 1500)
        precondition(app.makeMenu(dashboard, good, .authorized, false).2 == .healthy)
        precondition(app.makeMenu(dashboard, good + slow, .authorized, false).2 == .attention)
        precondition(app.makeMenu(dashboard, slow + sample(), .authorized, false).2 == .failed)
        precondition(app.makeMenu(dashboard, sample("BODY_TOO_LARGE"), .authorized, false).2 == .attention)
        precondition(app.makeMenu(dashboard, sample(nil, at: "2026-12-20T01:00:00Z"), .authorized, false).2 == .attention)
        print("PASS status signals, failure priority, stale and inactive states")
        precondition(menu.items[2].representedObject as? Int == 201 && menu.items[2].title.contains("503"))
        precondition(menu.items[3].representedObject as? Int == 200 && menu.items[3].image != nil)
        let rows = [menu.items[2], menu.items[3]]
        let stops = rows.map { row -> [NSTextTab] in
            let title = row.attributedTitle!
            precondition(title.string.split(separator: "\t").count == 3)
            let style = title.attribute(.paragraphStyle, at: 0, effectiveRange: nil) as! NSParagraphStyle
            return style.tabStops
        }
        precondition(stops[0] == stops[1] && stops[0].map { $0.alignment } == [.left, .right])
        precondition(menu.items.filter { !$0.isSeparatorItem }.allSatisfy { $0.image != nil })
        let longName = String(repeating: "프로젝트", count: 10)
        let long = Reading(name: longName, endpoint: readings[0].endpoint, now: now)
        let (_, wide, _) = app.makeMenu(dashboard, [long], .authorized, false)
        let longRow = wide.items[2]
        precondition(longRow.attributedTitle!.string.contains("…\t상태 API\tHTTP 503"))
        precondition(longRow.toolTip!.contains(longName) && longRow.representedObject as? Int == 201)
        print("PASS shared columns, right-aligned metric, long names, icons")
        let (offline, muted, disconnected) = app.makeMenu(nil, [], .notDetermined, false)
        precondition(disconnected == .attention && offline.contains("?") && muted.item(withTitle: "알림 켜기…") != nil)
        print("PASS macOS menu", label, menu.items.filter { !$0.isSeparatorItem }.map { $0.title })
        for _ in 0..<3 {
            let result = try? await mock.read()
            precondition(result == nil)
        }
        let page = try await mock.history(since: earlier, through: 210)
        precondition(page.items.count == 1 && page.items[0].id == 201 && !page.truncated)
        print("PASS local JSON, status order, HTTP errors, invalid response, redirect rejection")
    }
}
