import AppKit
import WebKit

@main @MainActor
struct WindowTests {
    struct Failure: Error, CustomStringConvertible { let description: String }

    static func wait(_ label: String, _ test: () async throws -> Bool) async throws {
        for _ in 0..<160 {
            if try await test() { return }
            try await Task.sleep(nanoseconds: 50_000_000)
        }
        throw Failure(description: label)
    }

    static func route(_ dashboard: DashboardWindow, _ name: String) async throws {
        try await wait("route " + name) {
            guard dashboard.state == .ready, dashboard.webView.url?.fragment == name else { return false }
            return try await dashboard.webView.evaluateJavaScript("location.hash") as? String == "#" + name
        }
    }

    static func run(port: UInt16) async throws {
        let api = LocalAPI(port: port)
        let base = api.base
        let links = DashboardLinks(base: base)
        precondition(links.action(for: api.link(23), clicked: false) == .dashboard)
        let remote = URL(string: "https://example.org/project")!
        precondition(links.action(for: remote, clicked: true) == .browser)
        precondition(links.action(for: remote, clicked: false) == .reject)
        for href in ["javascript:alert(1)", "file:///tmp/a", "data:text/html,hello",
                     "https://user@example.org", base.absoluteString + "api/monitor"] {
            precondition(links.action(for: URL(string: href)!, clicked: true) == .reject)
        }
        // 845 points is a real visible height. The Dock's size changes it.
        precondition(DashboardWindow.defaultSize(on: NSSize(width: 1470, height: 845)) == NSSize(width: 1240, height: 752))
        precondition(DashboardWindow.defaultSize(on: NSSize(width: 1025, height: 700)) == NSSize(width: 963, height: 623))
        precondition(DashboardWindow.defaultSize(on: NSSize(width: 2560, height: 1400)) == NSSize(width: 1240, height: 820))
        let app = MenuApp(port: port)
        let snapshot = try await api.read()
        let readings = snapshot.readings(at: Date())
        let (_,menu,_) = app.makeMenu(snapshot, readings, .authorized, false)
        app.openNotification(record: 82, port: Int(port))
        guard let dashboard = app.dashboard else { throw Failure(description:"missing dashboard") }
        let window = dashboard.window
        let web = dashboard.webView
        precondition(!window.isReleasedWhenClosed && window.tabbingMode == .disallowed)
        try await wait("HTTP 503 retry screen") { dashboard.state == .failed }
        let panel = window.contentView?.subviews.compactMap { $0 as? NSStackView }.first
        guard let button = panel?.arrangedSubviews.compactMap({ $0 as? NSButton }).first,
              !button.isHiddenOrHasHiddenAncestor else { throw Failure(description: "retry button") }
        button.performClick(nil)
        try await route(dashboard, "observation/82")
        print("PASS retry opens original notification record")
        precondition(window.titlebarAppearsTransparent && window.titlebarSeparatorStyle == .none)
        try await wait("initial system appearance") { window.appearance == nil }
        _ = try await web.evaluateJavaScript("""
            window.theme = document.createElement('meta');
            theme.name = 'theme-color';
            theme.content = '#101011';
            document.head.append(theme);
            """)
        try await wait("dark title bar") {
            window.appearance?.name == .darkAqua &&
                abs((window.backgroundColor.usingColorSpace(.sRGB)?.redComponent ?? 1) - 16/255) < 0.001
        }
        _ = try await web.evaluateJavaScript("theme.content = '#ffffff'")
        try await wait("light title bar") { window.appearance?.name == .aqua }
        _ = try await web.evaluateJavaScript("theme.remove()")
        try await wait("restore inherited title bar") { window.appearance == nil }
        print("PASS title bar follows dark, light and system changes")
        _ = try await web.evaluateJavaScript("window.probe = 71")
        guard let sizes = window.titlebarAccessoryViewControllers.first as? WindowSizeControl,
              let bounds = window.screen?.visibleFrame else { preconditionFailure("window control") }
        precondition(window.styleMask.contains(.resizable))
        let original = window.contentView!.bounds.size
        guard let resizeButton = sizes.view.subviews.first as? NSButton,
              !resizeButton.isHiddenOrHasHiddenAncestor, resizeButton.window === window,
              resizeButton.visibleRect.width > 15 else { preconditionFailure("title bar button") }
        for layout in WindowSizeControl.Layout.allCases {
            let menu = sizes.sizeMenu(for: window)
            let option = menu.item(withTitle: layout.rawValue)!
            precondition(option.image == nil)
            if !option.isEnabled { continue }
            precondition(NSApp.sendAction(option.action!, to: option.target, from: option))
            precondition(bounds.insetBy(dx: -1, dy: -1).contains(window.frame))
            precondition(web.frame.size == window.contentView!.bounds.size)
            switch layout {
            case .compact: precondition(web.frame.width == min(480, bounds.width))
            case .left: precondition(window.frame.minX == bounds.minX)
            case .right: precondition(window.frame.maxX == bounds.maxX)
            case .fit: precondition(window.frame == bounds)
            default: break
            }
        }
        sizes.apply(.standard)
        precondition(window.contentView!.bounds.size == original)
        window.setContentSize(NSSize(width: 390, height: 440))
        precondition(web.frame.size == NSSize(width: 390, height: 440))
        print("PASS resize, fit, left/right halves and restore")

        func click(_ item: NSMenuItem) {
            precondition(NSApp.sendAction(item.action!, to: item.target, from: item))
        }
        let more = menu.item(withTitle: "더 보기")!.submenu!
        click(menu.item(withTitle: "자동 관측 관리")!)
        try await route(dashboard, "services")
        click(more.item(withTitle: "관측 기록")!)
        try await route(dashboard, "observations")
        window.performClose(nil)
        _ = app.applicationShouldHandleReopen(NSApp, hasVisibleWindows: false)
        try await route(dashboard, "observations")
        precondition(window.isVisible)
        click(more.item(withTitle: "운영 보고서")!)
        try await route(dashboard, "overview")
        try await wait("report opened") {
            try await web.evaluateJavaScript("!!document.querySelector('.opsReport[open]')") as? Bool == true
        }
        click(menu.item(withTitle: "모니터 열기")!)
        try await wait("report closed") {
            try await web.evaluateJavaScript("!!document.querySelector('.opsReport[open]')") as? Bool == false
        }
        click(more.item(withTitle: "경로별 상태")!.submenu!.items[0])
        try await route(dashboard, "observation/201")
        app.openNotification(record: 71, port: 0)
        try await route(dashboard, "overview")
        window.performClose(nil)
        precondition(!window.isVisible && !app.applicationShouldTerminateAfterLastWindowClosed(NSApp))
        _ = try await api.read()
        click(menu.item(withTitle: "모니터 열기")!)
        try await route(dashboard, "overview")
        precondition(window.isVisible && app.dashboard === dashboard && app.dashboard?.webView === web)
        let marker = try await web.evaluateJavaScript("window.probe") as? Int
        precondition(marker == 71 && web.frame.size == NSSize(width: 390, height: 440))
        print("PASS close, reopen, same window and SPA document, menu and port-safe deep links")
        window.close()

        var opened = [URL]()
        let other = DashboardWindow(base: base) { opened.append($0) }
        other.show(api.link(nil))
        other.show(api.link(39))
        try await route(other, "observation/39")
        _ = try await other.webView.evaluateJavaScript("document.getElementById('out').click()")
        try await wait("external link delivery") { opened == [remote] }
        _ = try await other.webView.evaluateJavaScript("document.getElementById('local').click()")
        try await route(other, "services")
        precondition(opened.count == 1)
        other.reload()
        try await route(other, "services")
        other.window.close()
        print("PASS latest selection wins, external target=_blank, internal navigation, reload")
        let offline = LocalAPI(port: UInt16(CommandLine.arguments[2])!)
        let disconnected = DashboardWindow(base: offline.base)
        disconnected.show(offline.link(nil))
        try await wait("connection refused") { disconnected.state == .failed }
        disconnected.window.close()
        print("PASS connection refused")
        let unavailable = await offline.health()
        let healthy = await api.health()
        guard unavailable == .offline && healthy == .ready else {
            throw Failure(description: "Unexpected health readings: \(unavailable), \(healthy)")
        }
        try await startupScenarios(api)
    }

    static func startupScenarios(_ api: LocalAPI) async throws {
        var launches = 0
        var checks = 0
        var didConnect = 0
        let cold = ServerStartup(probe: {
            checks += 1
            return checks < 4 ? .offline : .ready
        }, startDocker: {
            launches += 1
            return nil
        }, pause: { try await Task.sleep(nanoseconds: 50_000_000) })
        let dashboard = DashboardWindow(base: api.base, startup: cold)
        dashboard.onServerReady = { didConnect += 1 }
        dashboard.show(api.link(33))
        try await wait("cold start") { launches == 1 }
        dashboard.reopen()
        dashboard.show(api.link(87))
        try await route(dashboard, "observation/87")
        precondition(launches == 1 && checks == 4 && didConnect == 1)
        _ = try await dashboard.webView.evaluateJavaScript("window.keep = 42")
        dashboard.window.close()
        dashboard.reopen()
        try await wait("warm reopen") { checks == 5 }
        let retained = try await dashboard.webView.evaluateJavaScript("window.keep") as? Int
        precondition(launches == 1 && retained == 42)
        dashboard.window.close()
        print("PASS one Docker launch, last route, warm reopen without reloading")

        var missing = true
        let failing = ServerStartup(probe: { missing ? .offline : .ready },
                                    startDocker: { "Docker Desktop을 찾을 수 없어요." })
        let retry = DashboardWindow(base: api.base, startup: failing)
        retry.show(api.link(101))
        try await wait("Docker unavailable") { retry.state == .failed }
        missing = false
        retry.reload()
        try await route(retry, "observation/101")
        retry.window.close()
        for status in [ServerStartup.Status.wrongService, .waiting, .offline] {
            let startup = ServerStartup(probe: { status }, startDocker: {
                launches += 1
                return nil
            }, timeout: 0)
            let error = await startup.prepare { _ in }
            precondition(error != nil)
        }
        precondition(launches == 2)
        print("PASS Docker unavailable, retry, wrong service, server timeout")
    }

    static func main() {
        let app = NSApplication.shared
        app.setActivationPolicy(.accessory)
        Task { @MainActor in
            do {
                try await run(port: UInt16(CommandLine.arguments[1])!)
                exit(0)
            } catch {
                print("FAIL", error)
                exit(1)
            }
        }
        app.run()
    }
}
