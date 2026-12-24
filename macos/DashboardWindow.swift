import AppKit
import WebKit

// The dashboard is one local document. React owns all of its hash routes.
struct DashboardLinks {
    let base: URL
    enum Action: Equatable { case dashboard, browser, reject }

    func action(for url: URL, clicked: Bool) -> Action {
        guard let scheme = url.scheme, ["http", "https"].contains(scheme),
              url.host != nil, url.user == nil, url.password == nil else { return .reject }
        if scheme == base.scheme && url.host == base.host && url.port == base.port {
            return url.path == "/" && url.query == nil ? .dashboard : .reject
        }
        return clicked ? .browser : .reject
    }
}

@MainActor
final class DashboardWindow: NSObject, WKNavigationDelegate, NSWindowDelegate {
    enum State { case idle, loading, ready, failed }
    let window: NSWindow
    let webView: WKWebView
    private(set) var state: State = .idle
    private let links: DashboardLinks
    private let launchExternal: (URL) -> Void
    private var destination: URL
    private var showReport = false
    private let startup: ServerStartup?
    private var preparation: Task<Void, Never>?
    private var selectionPending = false
    var onServerReady: (() -> Void)?
    private var navigation: WKNavigation?
    private var themeObservation: NSKeyValueObservation?
    private static let darkBackground = NSColor(srgbRed: 16/255, green: 16/255, blue: 17/255, alpha: 1)
    private var timeout: Task<Void, Never>?
    private let message = NSTextField(labelWithString: "")
    private let detail = NSTextField(wrappingLabelWithString: "")
    private let retry = NSButton(title: "다시 시도", target: nil, action: nil)
    private let spinner = NSProgressIndicator()
    private let panel = NSStackView()

    // AppKit rounds a fractional size differently when it restores the window,
    // so "기본 크기" could end up a point taller than the window first opened.
    static func defaultSize(on screen: NSSize) -> NSSize {
        NSSize(width: min(1240, floor(screen.width * 0.94)), height: min(820, floor(screen.height * 0.89)))
    }

    init(base: URL, startup: ServerStartup? = nil, launchExternal: @escaping (URL) -> Void = { NSWorkspace.shared.open($0) }) {
        links = DashboardLinks(base: base)
        self.startup = startup
        self.launchExternal = launchExternal
        destination = base
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
        webView = WKWebView(frame: .zero, configuration: configuration)
        let screen = NSScreen.main?.visibleFrame.size ?? NSSize(width: 1240, height: 860)
        let size = Self.defaultSize(on: screen)
        window = NSWindow(contentRect: NSRect(origin: .zero, size: size),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable],
                          backing: .buffered, defer: false)
        super.init()
        window.title = "MAPI"
        window.titlebarAppearsTransparent = true
        window.titlebarSeparatorStyle = .none
        applyTheme(Self.darkBackground)
        // A missing theme-color means the user chose the system appearance.
        themeObservation = webView.observe(\.themeColor, options: [.new]) { [weak self] _, _ in
            Task { @MainActor [weak self] in
                guard let self else { return }
                self.applyTheme(self.webView.themeColor)
            }
        }
        window.isReleasedWhenClosed = false
        window.delegate = self
        window.tabbingMode = .disallowed
        WindowSizeControl.install(on: window, defaultSize: size)
        window.center()
        #if !MENU_TESTS
        window.setFrameAutosaveName("MAPI.dashboard")
        #endif
        webView.navigationDelegate = self
        webView.allowsBackForwardNavigationGestures = true
        let root = window.contentView!
        webView.frame = root.bounds
        webView.autoresizingMask = [.width, .height]
        webView.isHidden = true
        root.addSubview(webView)
        configurePanel(in: root)
    }

    private func applyTheme(_ color: NSColor?) {
        if let color = color?.usingColorSpace(.sRGB) {
            window.appearance = NSAppearance(named: color.brightnessComponent < 0.5 ? .darkAqua : .aqua)
            window.backgroundColor = color
        } else {
            window.appearance = nil
            window.backgroundColor = NSColor(name: nil) { appearance in
                appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? Self.darkBackground : .white
            }
        }
        webView.underPageBackgroundColor = window.backgroundColor
    }

    private func configurePanel(in root: NSView) {
        let mark = NSImageView()
        mark.image = NSImage(systemSymbolName: "waveform.path.ecg", accessibilityDescription: "MAPI")
        mark.symbolConfiguration = .init(pointSize: 34, weight: .medium)
        mark.contentTintColor = .labelColor
        message.font = .systemFont(ofSize: 20, weight: .semibold)
        detail.alignment = .center
        detail.textColor = .secondaryLabelColor
        detail.maximumNumberOfLines = 3
        retry.bezelStyle = .rounded
        retry.controlSize = .large
        retry.target = self
        retry.action = #selector(reload)
        retry.keyEquivalent = "\r"
        spinner.style = .spinning
        spinner.controlSize = .small
        panel.orientation = .vertical
        panel.alignment = .centerX
        panel.spacing = 14
        panel.translatesAutoresizingMaskIntoConstraints = false
        for view in [mark, message, detail, spinner, retry] as [NSView] { panel.addArrangedSubview(view) }
        root.addSubview(panel)
        NSLayoutConstraint.activate([
            panel.centerXAnchor.constraint(equalTo: root.centerXAnchor),
            panel.centerYAnchor.constraint(equalTo: root.centerYAnchor),
            detail.widthAnchor.constraint(equalToConstant: 342)
        ])
    }

    private func display(_ next: State) {
        timeout?.cancel()
        timeout = nil
        state = next
        panel.isHidden = next == .ready
        webView.isHidden = next != .ready
        retry.isHidden = next != .failed
        spinner.isHidden = next != .loading
        if next == .loading {
            message.stringValue = "MAPI 연결 중"
            detail.stringValue = "로컬 대시보드를 불러오고 있어요."
            spinner.startAnimation(nil)
        } else {
            spinner.stopAnimation(nil)
            if next == .failed {
                message.stringValue = "MAPI에 연결할 수 없어요"
                detail.stringValue = "Docker Desktop과 MAPI 서버가 실행 중인지 확인하세요.\n로컬 서버 · 127.0.0.1:\(links.base.port!)"
            }
            if window.isVisible { window.makeFirstResponder(next == .failed ? retry : webView) }
        }
    }

    private func bringToFront() {
        if window.isMiniaturized { window.deminiaturize(nil) }
        #if MENU_TESTS
        window.orderBack(nil)
        #else
        NSApp.activate(ignoringOtherApps: true)
        window.makeKeyAndOrderFront(nil)
        #endif
    }

    // Finder reopen preserves the current route, including a form in progress.
    func reopen() {
        bringToFront()
        connect()
    }

    func show(_ url: URL, report: Bool = false) {
        guard links.action(for: url, clicked: false) == .dashboard else { return }
        destination = url
        showReport = report
        bringToFront()
        selectionPending = true
        connect()
    }

    @objc func reload() {
        guard state == .failed || state == .ready else { return }
        rememberCurrentPage()
        connect(reload: true)
    }

    // Share one startup attempt across Finder, the menu and notification clicks.
    // Keep an already loaded document and its unsaved edits on a warm reopen.
    private func connect(reload: Bool = false) {
        guard preparation == nil, state != .loading else { return }
        let reuse = state == .ready && !reload
        if !reuse { display(.loading) }
        preparation = Task { [weak self] in
            guard let self else { return }
            defer { preparation = nil }
            var waited = false
            let error = await startup?.prepare { text in
                if !waited && reuse {
                    if !self.selectionPending { self.rememberCurrentPage() }
                    self.display(.loading)
                }
                waited = true
                self.detail.stringValue = text
            }
            if let error {
                if !waited && reuse && !selectionPending { rememberCurrentPage() }
                display(.failed)
                detail.stringValue = error + "\n로컬 서버 · 127.0.0.1:\(links.base.port!)"
                return
            }
            if waited || !reuse { onServerReady?() }
            if reuse {
                if waited { display(.ready) }
                if selectionPending { selectDestination() }
            } else {
                load()
            }
        }
    }

    private func rememberCurrentPage() {
        guard state == .ready, let url = webView.url,
              links.action(for: url, clicked: false) == .dashboard else { return }
        destination = url
    }

    private func load() {
        display(.loading)
        navigation = webView.load(URLRequest(url: destination,
            cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 4))
        guard navigation != nil else { display(.failed); return }
        // A stalled script can outlive the main request timeout.
        timeout = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 6_000_000_000)
            guard !Task.isCancelled, let self, self.state == .loading else { return }
            self.webView.stopLoading()
            self.display(.failed)
        }
    }

    private func selectDestination() {
        selectionPending = false
        let target = destination
        defer { showReport = false }
        // Pass the fragment as data, never as executable JavaScript. Navigation
        // within the same document retains the WebKit session and React state.
        webView.callAsyncJavaScript("""
            // An in-flight report request must yield to a newer menu action.
            const ticket = window.mapiNavigation = {};
            if (location.hash !== next) location.hash = next;
            if (next !== "#overview") return;
            if (!report) {
                document.querySelector(".opsReport[open]")?.close();
                return;
            }
            // The report is a dialog mounted after the overview request.
            for (let i = 0; i < 80; i++) {
                if (window.mapiNavigation !== ticket || location.hash !== next) return;
                const button = document.querySelector(".boardPage .reportToggle");
                if (button) {
                    if (!document.querySelector(".opsReport[open]")) button.click();
                    return;
                }
                await new Promise(resolve => setTimeout(resolve, 60));
            }
            """, arguments: ["next": "#" + (target.fragment ?? "overview"), "report": showReport],
            in: nil, in: .defaultClient) { [weak self] result in
                guard let self, self.destination == target else { return }
                if case .failure = result { self.display(.failed) }
            }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url, action.sourceFrame.isMainFrame else {
            decisionHandler(.cancel)
            return
        }
        let clicked = action.navigationType == .linkActivated
        switch links.action(for: url, clicked: clicked) {
        case .dashboard:
            if action.targetFrame == nil {
                decisionHandler(.cancel)
                if clicked { show(url) }
            } else {
                decisionHandler(action.targetFrame?.isMainFrame == true ? .allow : .cancel)
            }
        case .browser:
            decisionHandler(.cancel)
            launchExternal(url)
        case .reject:
            decisionHandler(.cancel)
            if state == .loading { display(.failed) }
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        guard response.isForMainFrame, let http = response.response as? HTTPURLResponse,
              http.statusCode == 200, http.mimeType == "text/html",
              let url = http.url, links.action(for: url, clicked: false) == .dashboard else {
            decisionHandler(.cancel)
            display(.failed)
            return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard self.navigation === navigation, state == .loading else { return }
        // A server returning an error document with HTTP 200 or an unavailable
        // JS bundle must not leave the user staring at an empty window.
        webView.callAsyncJavaScript("""
            for (let i = 0; i < 50; i++) {
              if (document.querySelector('#root .shell')) return true;
              await new Promise(resolve => setTimeout(resolve, 60));
            }
            return false;
            """, arguments: [:], in: nil, in: .defaultClient) { [weak self] result in
                guard let self, self.navigation === navigation, self.state == .loading else { return }
                guard case .success(let value) = result, value as? Bool == true else {
                    self.display(.failed)
                    return
                }
                self.applyTheme(webView.themeColor)
                self.display(.ready)
                self.selectDestination()
            }
    }

    private func failed(_ navigation: WKNavigation?) {
        if self.navigation === navigation { display(.failed) }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        failed(navigation)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
                 withError error: Error) {
        failed(navigation)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        rememberCurrentPage()
        display(.failed)
    }
}
