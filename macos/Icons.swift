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
        // The SVG includes its own tile. Leave only the macOS safe margin around it.
        let padding = round(size * 0.06)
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
