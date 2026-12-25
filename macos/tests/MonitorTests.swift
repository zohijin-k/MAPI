import AppKit
import UserNotifications
import ServiceManagement

@main
struct MonitorTests {
    static let start = "2026-12-20T02:30:00.123456Z"
    static let now = Reading.date("2026-12-20T02:45:00Z")!

    static func sample(_ failure: String? = "HTTP_ERROR", automatic: Bool = true, service: String = "ACTIVE",
                       allowed: Bool = true, minutes: Int = 15, id: Int = 101, at: String = start,
                       since: String = start, ms: Int = 235, runState: String? = nil, checking: Bool = false, rechecking: Bool = false,
                       asleep: Bool? = nil) -> [Reading] {
        let origin = "https://example.org"
        let project = Dashboard.Project(name: "Demo", environment: "Production", origin: origin)
        let route = Dashboard.Route(environment: "Production", origin: origin, path: "/health", kind: "HEALTH", automatic: allowed)
        let run = Dashboard.Run(id: id, ms: ms, at: at, automatic: automatic, failure: failure,
                                status: failure == "HTTP_ERROR" ? 503 : 200, runState: runState, asleep: asleep)
        let endpoint = Dashboard.Endpoint(id: 7, minutes: minutes, kind: "HEALTH", path: "/health", verified: true,
                                          latest: run, failureSince: failure == nil ? nil : since, latencyCheckPending: checking, failureCheckPending: rechecking)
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
        let gap = sample(nil, runState: "UNKNOWN")
        precondition(gap[0].state == .unknown && tracker.update(gap).isEmpty)
        let incident = tracker.update(sample())
        precondition(incident.count == 1 && incident[0].record == 101 && incident[0].body.contains("503"))
        precondition(tracker.update(sample(nil, id: 102, runState: "UNKNOWN")).isEmpty && tracker.open[7] != nil)
        var replay = tracker
        replay.checkpoint(sample(), at: Reading.date(start)!)
        let missing = HistoryWindow.Item(id: 102, endpoint: 7, at: recovered, automatic: true, failure: nil, runState: "UNKNOWN")
        precondition(replay.replay(HistoryWindow(items: [missing]), for: sample(nil,id:102,runState:"UNKNOWN"), at: now) == nil)
        precondition(replay.open[7] != nil && replay.gapNote != nil)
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
        var brief = Incidents()
        let waiting = sample("TIMEOUT", rechecking: true)
        precondition(waiting[0].state == .failed && waiting[0].checkingFailure)
        precondition(brief.update(waiting).isEmpty && brief.open.isEmpty)
        precondition(brief.update(sample(nil, id: 102, at: recovered)).isEmpty)
        precondition(brief.update(waiting).isEmpty)
        precondition(brief.update(sample("TIMEOUT", id: 102)).count == 1)
        precondition(brief.update(sample("TIMEOUT", id: 103, rechecking: true)).isEmpty && brief.open[7] != nil)
        var woke = Incidents()
        woke.checkpoint(sample(nil, id: 100), at: Reading.date(start)!)
        let lone = HistoryWindow(items: [.init(id: 101, endpoint: 7, at: start, automatic: true, failure: "TIMEOUT")])
        precondition(woke.replay(lone, for: waiting, at: now) == nil && woke.open.isEmpty)
        precondition(woke.update(sample("TIMEOUT", id: 102)).count == 1)
        print("PASS brief failure stays quiet, confirmed failure alerts once")
        // Cut off by the Mac's sleep: no alert, no recap, no recovery notice. Failing awake alerts.
        var slept = Incidents()
        slept.checkpoint(sample(nil, id: 100), at: Reading.date(start)!)
        let cut = sample("TIMEOUT", asleep: true)
        let night = HistoryWindow(items: [
            .init(id: 101, endpoint: 7, at: start, automatic: true, failure: "TIMEOUT", asleep: true),
            .init(id: 102, endpoint: 7, at: recovered, automatic: true, failure: nil)
        ])
        var recap = slept
        precondition(recap.replay(night, for: sample(nil, id: 102, at: recovered), at: now) == nil && recap.open.isEmpty)
        precondition(slept.update(cut).isEmpty && slept.open.isEmpty)
        var back = slept
        precondition(back.update(sample(nil, id: 102, at: recovered)).isEmpty)
        precondition(slept.update(sample("TIMEOUT", id: 102, asleep: false)).count == 1)
        // An outage that was already reported stays open through a sleep.
        precondition(slept.update(sample("TIMEOUT", id: 103, asleep: true)).isEmpty && slept.open[7] != nil)
        print("PASS sleep is not an incident, failing while awake is")
        // One cause, one alert. A later path updates it quietly, and the last recovery ends it.
        func path(_ id: Int, _ name: String, _ failure: String?, run: Int, at: String = start, event: Int?) -> Reading {
            var endpoint = Dashboard.Endpoint(id: id, minutes: 15, kind: "HEALTH", path: "/health", verified: true,
                latest: .init(id: run, ms: 90, at: at, automatic: true, failure: failure, status: 200),
                failureSince: failure == nil ? nil : at)
            endpoint.event = event
            return Reading(name: name, endpoint: endpoint, now: now)
        }
        let soon = "2026-12-20T02:37:00Z"
        let downA = path(1, "A", "UNHEALTHY", run: 201, event: 201)
        let downB = path(2, "B", "UNHEALTHY", run: 202, at: soon, event: 201)
        let fine = path(3, "C", nil, run: 203, event: nil)
        var shared = Incidents()
        let alone = shared.update([downA, fine])
        precondition(alone.count == 1 && alone[0].title == "A · 상태 API 실패" && alone[0].sound)
        let joined = shared.update([downA, downB, fine])
        precondition(joined.count == 1 && joined[0].title == "A 외 1곳 실패" && !joined[0].sound && joined[0].record == 202)
        precondition(joined[0].identifier == alone[0].identifier && joined[0].body.contains("같은 원인"))
        shared = try JSONDecoder().decode(Incidents.self, from: JSONEncoder().encode(shared))
        precondition(shared.update([downA, downB, fine]).isEmpty)
        let upA = path(1, "A", nil, run: 204, at: recovered, event: nil)
        let upB = path(2, "B", nil, run: 205, at: recovered, event: nil)
        var failedSend = shared
        precondition(shared.update([upA, downB, fine]).isEmpty && shared.open.keys.sorted() == [2])
        let over = shared.update([upA, upB, fine])
        precondition(over.count == 1 && over[0].title == "A 외 1곳 응답 복구" && over[0].body.contains("14분"))
        precondition(shared.open.isEmpty && shared.groups?.isEmpty == true)
        // Unrelated causes, and an older server that names none, still alert one by one.
        var apart = Incidents()
        precondition(apart.update([downA, path(2, "B", "TIMEOUT", run: 202, event: 202)]).filter { $0.sound }.count == 2)
        apart = Incidents()
        precondition(apart.update([path(1, "A", "TIMEOUT", run: 201, event: nil), path(2, "B", "TIMEOUT", run: 202, event: nil)])
            .filter { $0.sound }.count == 2)
        // A delivery that failed is tried again. The rest of the group stays.
        var retried = Incidents()
        _ = retried.update([downA, fine])
        let before = retried
        _ = retried.update([downA, downB, fine])
        retried.restore(2, from: before)
        precondition(retried.open.keys.sorted() == [1] && retried.groups?[201]?.members == [1])
        precondition(retried.update([downA, downB, fine]).count == 1)
        let whole = failedSend
        _ = failedSend.update([upA, upB, fine])
        failedSend.restore(2, from: whole)
        precondition(failedSend.update([upA, upB, fine]).map(\.title) == ["A 외 1곳 응답 복구"])
        // The recap after waking counts causes, not paths.
        var recapped = Incidents()
        recapped.checkpoint([path(1, "A", nil, run: 190, event: nil), path(2, "B", nil, run: 191, event: nil)], at: Reading.date(start)!)
        let night2 = HistoryWindow(items: [
            .init(id: 201, endpoint: 1, at: start, automatic: true, failure: "UNHEALTHY"),
            .init(id: 202, endpoint: 2, at: soon, automatic: true, failure: "UNHEALTHY"),
            .init(id: 204, endpoint: 1, at: recovered, automatic: true, failure: nil),
            .init(id: 205, endpoint: 2, at: recovered, automatic: true, failure: nil)
        ], events: [201: 201, 202: 201])
        precondition(recapped.replay(night2, for: [upA, upB], at: now)?.body.contains("장애 1건 · 복구 1건") == true)
        print("PASS one cause sends one alert and one recovery")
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
        if #available(macOS 26, *), !NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency,
           !NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast {
            let summary = menu.items[0].view!
            precondition(summary.subviews.first?.className == "NSGlassEffectView")
            precondition(summary.frame.width == 254 && summary.frame.height == 62 && menu.items[2].view == nil)
            print("PASS native glass summary")
        }
        func more(_ menu: NSMenu) -> NSMenu { menu.item(withTitle: "더 보기")!.submenu! }
        func settings(_ menu: NSMenu) -> NSMenu { more(menu).item(withTitle: "설정")!.submenu! }
        func paths(_ menu: NSMenu) -> [NSMenuItem] { more(menu).item(withTitle: "경로별 상태")!.submenu!.items }
        func actions(_ menu: NSMenu) -> [String] {
            menu.items.dropFirst().filter { !$0.isSeparatorItem }.map { $0.title }
        }
        let standard = ["모니터 열기", "자동 관측 관리", "더 보기"]
        precondition(actions(menu) == ["문제 확인 및 해결"] + standard)
        precondition(menu.items.first?.toolTip == "1개 서비스 확인 필요 · Example · HTTP 503")
        precondition(menu.item(withTitle: "문제 확인 및 해결")?.representedObject as? Int == 201)
        precondition(more(menu).item(withTitle: "운영 보고서")?.action != nil)
        precondition(more(menu).item(withTitle: "자동 관측 일시중지…")?.representedObject as? Bool == true)
        precondition(settings(menu).item(withTitle: "테스트 알림 보내기")?.action != nil)
        precondition(actions(app.makeMenu(dashboard, sample(nil), .authorized, false).1) == standard)
        let (two, disabled, _) = app.makeMenu(dashboard, readings + sample(), .denied, false)
        precondition(two == "MAPI 2" && settings(disabled).items.contains { $0.title.contains("알림 꺼짐") })
        let problems = disabled.item(withTitle: "문제 확인 및 해결")!.submenu!
        precondition(problems.items.compactMap { $0.representedObject as? Int } == [201,101])
        precondition(disabled.items.first?.title == "2개 서비스 확인 필요")
        let double = MenuStatus(dashboard, sample() + sample(id: 102), starting: false)
        precondition(double.title == "1개 서비스 확인 필요" && double.detail == "Demo · 2개 경로")
        let normal = app.makeMenu(dashboard, Array(repeating: sample(nil)[0], count: 17), .authorized, false).1
        precondition(normal.items.first?.toolTip == "모든 서비스 정상 · 17개 경로 자동 관측 중")
        precondition(actions(normal) == standard && paths(normal).count == 17)
        precondition(app.makeMenu(dashboard, sample(nil), .authorized, false).0 == "MAPI")
        precondition(app.makeMenu(dashboard, sample(nil, ms: 1500), .authorized, false).0 == "MAPI")
        let paused = Dashboard(paused: true, services: [], routes: [])
        let (pausedLabel, pausedMenu, pausedSignal) = app.makeMenu(paused, [], .authorized, false)
        precondition(pausedSignal == .inactive && pausedLabel == "MAPI")
        precondition(pausedMenu.items.first?.title == "자동 관측 일시중지 중")
        precondition(more(pausedMenu).item(withTitle: "자동 관측 재개…")?.representedObject as? Bool == false)
        precondition(actions(pausedMenu) == standard)
        precondition(app.makeMenu(dashboard, [], .authorized, false).2 == .inactive)
        precondition(app.makeMenu(dashboard, [pending], .authorized, false).2 == .attention)
        let good = sample(nil)
        let slow = sample(nil, ms: 1500)
        let checking = sample(nil, ms: 1218, checking: true)
        let (_, autoMenu, autoSignal) = app.makeMenu(dashboard, checking, .authorized, false)
        precondition(autoSignal == .attention && autoMenu.items.first?.title == "자동 재확인 대기")
        precondition(actions(autoMenu) == standard)
        precondition(app.makeMenu(dashboard, checking + sample(), .authorized, false).2 == .failed)
        // Red is reserved for a person. Every booked recheck stays yellow, not only the first.
        let first = sample("TIMEOUT", rechecking: true)
        let (firstLabel, firstMenu, firstSignal) = app.makeMenu(dashboard, first, .authorized, false)
        precondition(firstSignal == .attention && firstLabel == "MAPI" && actions(firstMenu) == standard)
        precondition(firstMenu.items.first?.title == "자동 재확인 대기")
        func local(_ failure: String, recheck: String? = nil, fault: String? = nil, watch: String? = nil) -> [Reading] {
            let origin = "http://127.0.0.1:18701"
            let project = Dashboard.Project(name: "Local", environment: "Local", origin: origin)
            let route = Dashboard.Route(environment: "Local", origin: origin, path: "/api/health", kind: "HEALTH", automatic: true)
            var endpoint = Dashboard.Endpoint(id: 8, minutes: 60, kind: "HEALTH", path: "/api/health", verified: true,
                                              latest: sample(failure)[0].endpoint.latest, failureSince: start)
            endpoint.failureRecheckAt = recheck
            let entry = Dashboard.Service(project: project, state: "ACTIVE", automatic: true, endpoints: [endpoint])
            return Dashboard(paused: false, services: [entry], routes: [route], sourceFaults: fault.map { [origin: $0] },
                             watches: watch.map { [.init(name: "stepnav", state: $0)] }).readings(at: now)
        }
        func light(_ readings: [Reading]) -> StatusSignal { MenuStatus(dashboard, readings, starting: false).signal }
        let later = local("TIMEOUT", recheck: recovered)
        var alerts = Incidents()
        precondition(light(later) == .attention && alerts.update(later).count == 1)
        precondition(light(local("TIMEOUT")) == .failed && light(later + sample()) == .failed)
        for state in ["SUSPECT", "RESTARTING"] { precondition(light(local("NETWORK_ERROR", watch: state)) == .attention) }
        for state in ["OK", "FAILED", "COOLDOWN"] { precondition(light(local("NETWORK_ERROR", watch: state)) == .failed) }
        let agency = MenuStatus(dashboard, local("UNHEALTHY", fault: "HTTP"), starting: false)
        precondition(agency.signal == .attention && agency.title == "기관 장애")
        precondition(light(local("UNHEALTHY", fault: "CONFIG")) == .failed && light(local("TIMEOUT", fault: "HTTP")) == .failed)
        let asleep = sample("TIMEOUT", asleep: true)
        let nap = MenuStatus(dashboard, asleep, starting: false)
        precondition(nap.signal == .attention && nap.title == "맥 절전으로 끊긴 점검" && nap.label == "MAPI")
        precondition(MenuStatus(dashboard, asleep + later, starting: false).title == "자동 재확인 대기")
        precondition(light(asleep + sample()) == .failed)
        print("PASS red only when a person is needed")
        let warning = app.makeMenu(dashboard, slow, .authorized, false).1
        precondition(actions(warning) == ["주의 항목 확인"] + standard)
        precondition(warning.items.first?.toolTip?.contains("지연") == true)
        precondition(warning.items[2].representedObject as? Int == 101)
        precondition(app.makeMenu(dashboard, good, .authorized, false).2 == .healthy)
        precondition(app.makeMenu(dashboard, good + slow, .authorized, false).2 == .attention)
        precondition(app.makeMenu(dashboard, slow + sample(), .authorized, false).2 == .failed)
        precondition(app.makeMenu(dashboard, sample("BODY_TOO_LARGE"), .authorized, false).2 == .attention)
        precondition(app.makeMenu(dashboard, sample(nil, at: "2026-12-20T01:00:00Z"), .authorized, false).2 == .attention)
        print("PASS status signals, failure priority, stale and inactive states")
        let rows = paths(menu)
        precondition(rows[0].representedObject as? Int == 201 && rows[0].title.contains("503"))
        precondition(rows[1].representedObject as? Int == 200)
        let stops = rows.map { row -> [NSTextTab] in
            let title = row.attributedTitle!
            precondition(title.string.split(separator: "\t").count == 3)
            let style = title.attribute(.paragraphStyle, at: 0, effectiveRange: nil) as! NSParagraphStyle
            return style.tabStops
        }
        precondition(stops[0] == stops[1] && stops[0].map { $0.alignment } == [.left, .right])
        func textOnly(_ parent: NSMenu) -> Bool {
            parent.items.allSatisfy { $0.image == nil && ($0.submenu.map(textOnly) ?? true) }
        }
        precondition(textOnly(menu) && textOnly(disabled) && textOnly(normal))
        precondition(menu.items.first?.view != nil)
        let longName = String(repeating: "프로젝트", count: 10)
        let long = Reading(name: longName, endpoint: readings[0].endpoint, now: now)
        let (_, wide, _) = app.makeMenu(dashboard, [long], .authorized, false)
        let longRow = paths(wide)[0]
        precondition(longRow.attributedTitle!.string.contains("…\t상태 API\tHTTP 503"))
        precondition(longRow.toolTip!.contains(longName) && longRow.representedObject as? Int == 201)
        print("PASS shared columns, right-aligned metric, long names, text-only menus")
        let (offline, muted, disconnected) = app.makeMenu(nil, [], .notDetermined, false)
        precondition(disconnected == .inactive && offline.contains("?") && settings(muted).item(withTitle: "알림 켜기…") != nil)
        precondition(actions(muted) == ["다시 연결"] + standard)
        precondition(more(muted).item(withTitle: "자동 관측 일시중지…") == nil)
        let button = NSStatusBarButton()
        disconnected.display(on: button, label: offline, summary: "")
        precondition(button.title == offline)
        for name in ["mapiTemplate", "mapiOffTemplate"] { precondition(NSImage(size: NSSize(width: 20, height: 20)).setName(name)) }
        for (signal, label) in [(StatusSignal.failed, two), (disconnected, offline)] {
            signal.display(on: button, label: label, summary: "")
            precondition(button.title.isEmpty && button.image != nil && button.accessibilityLabel()!.hasPrefix(label))
        }
        print("PASS macOS menu", label, menu.items.filter { !$0.isSeparatorItem }.map { $0.title })
        for _ in 0..<3 {
            let result = try? await mock.read()
            precondition(result == nil)
        }
        let page = try await mock.history(since: earlier, through: 210)
        precondition(page.items.count == 1 && page.items[0].id == 201 && !page.truncated && page.events == [201: 199])
        try await mock.setPaused(true)
        try await mock.setPaused(false)
        do {
            try await mock.setPaused(true)
            preconditionFailure("unexpected success on HTTP failure")
        } catch {}
        print("PASS explicit pause and resume on fixture only")
        print("PASS local JSON, status order, HTTP errors, invalid response, redirect rejection")
    }
}
