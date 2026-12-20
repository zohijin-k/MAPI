import AppKit

// The app tile keeps the web mark. The menu bar uses the supplied waveform templates.
let iconset = URL(fileURLWithPath: CommandLine.arguments[1])
let mark = NSImage(contentsOfFile: "frontend/src/mark.svg")!
let appearance = NSAppearance(named: .aqua)!

func render(_ url: URL, pixels: Int) throws {
    let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: pixels, pixelsHigh: pixels,
        bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
        colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    let size = CGFloat(pixels)
    let rect = NSRect(x: 0, y: 0, width: size, height: size)
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)!
    appearance.performAsCurrentDrawingAppearance {
        let frame = rect.insetBy(dx: size * 0.095, dy: size * 0.095)
        NSColor(white: 0.98, alpha: 1).setFill()
        let path = NSBezierPath(roundedRect: frame, xRadius: size * 0.18, yRadius: size * 0.18)
        path.fill()
        NSColor(white: 0.82, alpha: 1).setStroke()
        path.lineWidth = max(0.5, size / 256)
        path.stroke()
        let padding = round(size * 0.17)
        mark.draw(in: rect.insetBy(dx: padding, dy: padding))
    }
    NSGraphicsContext.restoreGraphicsState()
    try bitmap.representation(using: .png, properties: [:])!.write(to: url)
}

for scale in [1, 2] {
    let suffix = scale == 1 ? "" : "@2x"
    for point in [16, 32, 128, 256, 512] {
        try render(iconset.appendingPathComponent("icon_\(point)x\(point)\(suffix).png"),
                   pixels: point * scale)
    }
}
