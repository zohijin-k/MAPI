import AppKit

/// Resize the existing window without replacing the web view or its document.
@MainActor
final class WindowSizeControl: NSTitlebarAccessoryViewController {
    enum Layout: String, CaseIterable {
        case compact = "작은 창"
        case medium = "중간 창"
        case standard = "기본 크기"
        case fit = "화면에 맞추기"
        case left = "왼쪽 절반"
        case right = "오른쪽 절반"

        var symbol: String {
            switch self {
            case .compact: return "rectangle.compress.vertical"
            case .medium: return "rectangle"
            case .standard: return "macwindow"
            case .fit: return "arrow.up.left.and.arrow.down.right"
            case .left: return "rectangle.lefthalf.filled"
            case .right: return "rectangle.righthalf.filled"
            }
        }
    }

    private var defaultSize = NSSize.zero

    static func install(on window: NSWindow, defaultSize: NSSize) {
        window.contentMinSize = NSSize(width: 390, height: 440)
        window.collectionBehavior.formUnion([.fullScreenPrimary, .fullScreenAllowsTiling])
        let control = WindowSizeControl()
        control.defaultSize = defaultSize
        control.layoutAttribute = .right
        window.addTitlebarAccessoryViewController(control)
    }

    override func loadView() {
        let icon = NSImage(systemSymbolName: "rectangle.split.2x1", accessibilityDescription: "창 크기 및 배치")!
        let button = NSButton(image: icon, target: self, action: #selector(showSizes(_:)))
        button.setAccessibilityLabel("창 크기 및 배치")
        button.toolTip = "창 크기 및 배치"
        button.isBordered = false
        button.contentTintColor = .secondaryLabelColor
        button.frame = NSRect(x: 0, y: 0, width: 30, height: 24)
        let container = NSView(frame: NSRect(x: 0, y: 0, width: 38, height: 24))
        container.addSubview(button)
        view = container
    }

    @objc private func showSizes(_ sender: NSButton) {
        guard let window = sender.window else { return }
        let menu = sizeMenu(for: window)
        menu.popUp(positioning: nil, at: NSPoint(x: 0, y: sender.isFlipped ? sender.bounds.maxY : 0), in: sender)
    }

    func sizeMenu(for window: NSWindow) -> NSMenu {
        let menu = NSMenu(title: "창 크기 및 배치")
        menu.autoenablesItems = false
        if window.styleMask.contains(.fullScreen) {
            menu.addItem(withTitle: "전체 화면을 종료한 후 조절하세요", action: nil, keyEquivalent: "").isEnabled = false
        } else {
            for layout in Layout.allCases {
                if layout == .left { menu.addItem(.separator()) }
                let item = menu.addItem(withTitle: layout.rawValue, action: #selector(selectSize(_:)), keyEquivalent: "")
                item.target = self
                item.representedObject = layout
                item.image = NSImage(systemSymbolName: layout.symbol, accessibilityDescription: nil)
                if let frame = frame(for: layout) {
                    item.state = window.frame == frame ? .on : .off
                } else {
                    item.isEnabled = false
                }
            }
        }
        return menu
    }

    @objc private func selectSize(_ item: NSMenuItem) {
        if let layout = item.representedObject as? Layout { apply(layout) }
    }

    func apply(_ layout: Layout) {
        guard let window = view.window, !window.styleMask.contains(.fullScreen),
              let frame = frame(for: layout) else { return }
        window.setFrame(frame, display: true)
        if !window.frameAutosaveName.isEmpty { window.saveFrame(usingName: window.frameAutosaveName) }
    }

    private func frame(for layout: Layout) -> NSRect? {
        guard let window = view.window, let screen = window.screen ?? NSScreen.main else { return nil }
        let bounds = screen.visibleFrame
        let size: NSSize
        switch layout {
        case .compact: size = NSSize(width: 480, height: 620)
        case .medium: size = NSSize(width: 940, height: 660)
        case .standard: size = defaultSize
        case .fit: return bounds
        case .left, .right:
            let width = floor(bounds.width / 2)
            guard width >= window.contentMinSize.width else { return nil }
            let x = layout == .left ? bounds.minX : bounds.maxX - width
            return NSRect(x: x, y: bounds.minY, width: width, height: bounds.height)
        }
        // Center on the current window, keeping the title bar and Dock accessible.
        let frame = window.frameRect(forContentRect: NSRect(origin: .zero, size: size))
        let width = min(frame.width, bounds.width)
        let height = min(frame.height, bounds.height)
        let x = min(max(bounds.minX, floor(window.frame.midX - width / 2)), bounds.maxX - width)
        let y = min(max(bounds.minY, floor(window.frame.midY - height / 2)), bounds.maxY - height)
        return NSRect(x: x, y: y, width: width, height: height)
    }
}
