// INPUT: the real composer view and input-method style marked text.
// OUTPUT: a failure if the placeholder is drawn under text being composed.
// POS: offline AppKit regression, run by test-macos-assist.sh.
import AppKit

@main
struct ComposerCheck {
  @MainActor static func main() {
    _ = NSApplication.shared
    let view = ComposerTextView(frame: NSRect(x: 0, y: 0, width: 300, height: 24))
    view.font = .systemFont(ofSize: 15)
    view.drawsBackground = false

    func ink() -> Int {
      let bitmap = view.bitmapImageRepForCachingDisplay(in: view.bounds)!
      view.cacheDisplay(in: view.bounds, to: bitmap)
      // The right part of the view is covered only by the long placeholder.
      return (bitmap.pixelsWide / 4..<bitmap.pixelsWide).reduce(0) { sum, x in
        sum + (0..<bitmap.pixelsHigh).filter { (bitmap.colorAt(x: x, y: $0)?.alphaComponent ?? 0) > 0.1 }.count
      }
    }
    view.placeholder = "想在电脑上做什么？想在电脑上做什么？"
    precondition(ink() > 0, "placeholder is missing")
    view.setMarkedText("da", selectedRange: NSRange(location: 2, length: 0),
                       replacementRange: NSRange(location: NSNotFound, length: 0))
    precondition(view.hasMarkedText() && ink() == 0, "placeholder overlaps composed text")
    view.setMarkedText("", selectedRange: NSRange(location: 0, length: 0),
                       replacementRange: NSRange(location: NSNotFound, length: 0))
    precondition(ink() > 0, "placeholder did not return")
    print("Composer placeholder yields to composition")
  }
}
