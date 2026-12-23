// INPUT: mouse events sent to the real draggable panel, with a scripted pointer.
// OUTPUT: a failure if a drag does not move the panel, clicks a button, or breaks clicks and text selection.
// POS: offline AppKit regression, run by test-macos-assist.sh. Its window is fully transparent.
import AppKit

// Stands in for a SwiftUI button, which acts when the press ends inside it.
private final class ButtonProbe: NSView {
  var clicks = 0
  override func mouseDown(with event: NSEvent) {}
  override func mouseUp(with event: NSEvent) { if bounds.contains(convert(event.locationInWindow, from: nil)) { clicks += 1 } }
}

@main
struct DragCheck {
  @MainActor static func main() {
    _ = NSApplication.shared
    let area = NSRect(x: 0, y: 0, width: 1000, height: 800)
    let edge = PanelPlacement.frame(NSSize(width: 480, height: 56), at: NSPoint(x: 990, y: 700), in: area)
    precondition(edge.maxX == 1000 && edge.maxY == 700, "the panel left the screen")
    let small = PanelPlacement.frame(NSSize(width: 20, height: 44), at: NSPoint(x: 990, y: 700), in: area)
    precondition(small.midX == 990, "collapsing did not return to the dragged position")
    let offset = PanelPlacement.offset(of: NSPoint(x: 300, y: 600), in: area)
    precondition(PanelPlacement.anchor(offset, in: area) == NSPoint(x: 300, y: 600), "the saved position changed")

    guard let screen = NSScreen.main?.visibleFrame else { print("No screen; skipped panel drag"); return }
    let start = NSPoint(x: screen.midX - 150, y: screen.midY)
    let panel = DraggablePanel(contentRect: NSRect(origin: start, size: NSSize(width: 300, height: 100)),
                               styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    let button = ButtonProbe(frame: NSRect(x: 0, y: 50, width: 100, height: 50))
    let editor = ComposerTextView(frame: NSRect(x: 100, y: 50, width: 200, height: 50))
    panel.contentView!.addSubview(button)
    panel.contentView!.addSubview(editor)
    panel.dragHeight = { 50 }
    // AppKit delivers clicks to views only while the window is on screen.
    panel.alphaValue = 0
    panel.orderFrontRegardless()
    var pointer = NSPoint.zero
    var ended = 0
    panel.pointer = { pointer }
    panel.moved = { _, done in ended += done ? 1 : 0 }

    @MainActor func send(_ type: NSEvent.EventType, _ point: NSPoint) {
      panel.sendEvent(NSEvent.mouseEvent(with: type, location: point, modifierFlags: [], timestamp: 0,
        windowNumber: panel.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1)!)
    }
    @MainActor func drag(from point: NSPoint, by delta: CGFloat) -> CGFloat {
      let before = panel.frame.minX
      pointer = NSPoint(x: screen.midX, y: screen.midY)
      send(.leftMouseDown, point)
      pointer.x += delta
      send(.leftMouseDragged, point)
      send(.leftMouseUp, point)
      return panel.frame.minX - before
    }
    let onButton = NSPoint(x: 20, y: 75), onEditor = NSPoint(x: 200, y: 75), below = NSPoint(x: 20, y: 20)
    precondition(drag(from: onButton, by: 40) == 40 && button.clicks == 0, "dragging a button must move, not click")
    precondition(drag(from: onButton, by: 2) == 0 && button.clicks == 1, "a small movement must still click")
    precondition(drag(from: onEditor, by: -40) == -40, "an empty field must move the panel")
    precondition(drag(from: below, by: 40) == 0, "the reply area must not move the panel")
    precondition(ended == 2, "the final position was not reported once per drag")
    _ = panel.makeFirstResponder(nil)
    precondition(drag(from: onEditor, by: 0) == 0 && panel.firstResponder === editor, "a click must still focus the field")
    panel.orderOut(nil)
    print("Dragging the bar moves the panel, keeps clicks and stays on screen")
  }
}
