// INPUT: the real composer view and input-method style marked text.
// OUTPUT: a failure if the placeholder is drawn under text being composed or an editing shortcut is lost.
// POS: offline AppKit regression, run by test-macos-assist.sh.
import AppKit

// Records clipboard commands, so the check never touches the user's clipboard.
private final class ClipboardProbe: NSView {
  var received: [String] = []
  override var acceptsFirstResponder: Bool { true }
  @objc func paste(_ sender: Any?) { received.append("v") }
  @objc func copy(_ sender: Any?) { received.append("c") }
  @objc func cut(_ sender: Any?) { received.append("x") }
}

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

    let panel = EditingPanel(contentRect: NSRect(x: 0, y: 0, width: 300, height: 60),
                             styleMask: [.titled, .nonactivatingPanel], backing: .buffered, defer: false)
    @MainActor func press(_ key: String, _ flags: NSEvent.ModifierFlags = .command) -> Bool {
      panel.performKeyEquivalent(with: NSEvent.keyEvent(
        with: .keyDown, location: .zero, modifierFlags: flags, timestamp: 0, windowNumber: panel.windowNumber,
        context: nil, characters: key, charactersIgnoringModifiers: key, isARepeat: false, keyCode: 0)!)
    }
    let probe = ClipboardProbe(frame: panel.contentView!.bounds)
    panel.contentView!.addSubview(probe)
    precondition(panel.makeFirstResponder(probe))
    precondition(press("v") && press("c") && press("x"), "clipboard shortcuts are ignored")
    precondition(!press("v", [.command, .option]) && !press("k"), "other shortcuts must pass through")
    precondition(probe.received == ["v", "c", "x"], "clipboard shortcuts reached the wrong command")

    view.allowsUndo = true
    panel.contentView!.addSubview(view)
    precondition(panel.makeFirstResponder(view))
    view.insertText("draft", replacementRange: NSRange(location: NSNotFound, length: 0))
    precondition(press("a") && view.selectedRange().length == 5, "select all is ignored")
    precondition(press("z") && view.string.isEmpty, "undo is ignored")
    precondition(press("z", [.command, .shift]) && view.string == "draft", "redo is ignored")
    print("Composer placeholder yields to composition and editing shortcuts work")
  }
}
