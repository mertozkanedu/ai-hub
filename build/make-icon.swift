// Draws build/icon.png (1024×1024): four tiles = four AIs, one highlighted = the active tab.
// Run: swift build/make-icon.swift   (electron-builder turns the PNG into a macOS .icns)
import AppKit

let size: CGFloat = 1024
let img = NSImage(size: NSSize(width: size, height: size))
img.lockFocus()

// macOS icon grid: the visible shape is 824×824, centred, corner radius ≈ 185
let bg = NSBezierPath(roundedRect: NSRect(x: 100, y: 100, width: 824, height: 824), xRadius: 185, yRadius: 185)
NSGradient(starting: NSColor(red: 0.20, green: 0.20, blue: 0.22, alpha: 1),
           ending: NSColor(red: 0.09, green: 0.09, blue: 0.10, alpha: 1))!.draw(in: bg, angle: -90)

let accent = NSColor(red: 0.851, green: 0.467, blue: 0.341, alpha: 1)   // #d97757, same as the app UI
let tile = NSColor(red: 0.33, green: 0.33, blue: 0.35, alpha: 1)
let s: CGFloat = 250, gap: CGFloat = 54
let x0 = (size - 2 * s - gap) / 2, y0 = x0
for row in 0..<2 {
  for col in 0..<2 {
    let r = NSRect(x: x0 + CGFloat(col) * (s + gap), y: y0 + CGFloat(row) * (s + gap), width: s, height: s)
    (row == 1 && col == 0 ? accent : tile).setFill()
    NSBezierPath(roundedRect: r, xRadius: 64, yRadius: 64).fill()
  }
}
img.unlockFocus()

let rep = NSBitmapImageRep(data: img.tiffRepresentation!)!
try! rep.representation(using: .png, properties: [:])!
  .write(to: URL(fileURLWithPath: CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "build/icon.png"))
