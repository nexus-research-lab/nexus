// INPUT: mouse events on the assistant's bar and the visible area of each screen.
// OUTPUT: a panel moved by its bar, kept on screen, and a position that can be restored later.
// POS: SwiftUI claims every press in the panel, so AppKit's drag by window background never starts.
import AppKit

/// Where the panel hangs: its top center. The size changes around this point.
enum PanelPlacement {
  static func frame(_ size: NSSize, at anchor: NSPoint, in area: NSRect) -> NSRect {
    NSRect(x: max(area.minX, min(anchor.x - size.width / 2, area.maxX - size.width)),
           y: max(area.minY, min(anchor.y - size.height, area.maxY - size.height)),
           width: size.width, height: size.height)
  }

  /// The anchor relative to the top center of a screen, so that it fits any screen.
  static func offset(of anchor: NSPoint, in area: NSRect) -> NSSize {
    NSSize(width: anchor.x - area.midX, height: area.maxY - anchor.y)
  }

  static func anchor(_ offset: NSSize, in area: NSRect) -> NSPoint {
    NSPoint(x: area.midX + offset.width, y: area.maxY - offset.height)
  }
}

class DraggablePanel: EditingPanel {
  /// Height of the draggable part, from the top. Below it, a drag selects or scrolls the reply.
  var dragHeight: () -> CGFloat = { 0 }
  var pointer: () -> NSPoint = { NSEvent.mouseLocation }
  var moved: (_ anchor: NSPoint, _ ended: Bool) -> Void = { _, _ in }
  private var press: (pointer: NSPoint, origin: NSPoint, editor: ComposerTextView?)?
  private var dragging = false

  override func sendEvent(_ event: NSEvent) {
    switch event.type {
    case .leftMouseDown:
      press = nil
      dragging = false
      guard frame.height - event.locationInWindow.y <= dragHeight() else { break }
      let editor = editor(at: event.locationInWindow)
      // A drag over a draft selects text. An empty field has nothing to select.
      if let editor, !editor.string.isEmpty { break }
      press = (pointer(), frame.origin, editor)
      // The text view would track the mouse by itself, so it gets the click only on release.
      if editor != nil { return }
    case .leftMouseDragged:
      guard let press else { break }
      let now = pointer()
      let delta = NSSize(width: now.x - press.pointer.x, height: now.y - press.pointer.y)
      if !dragging && hypot(delta.width, delta.height) < 4 { return }
      dragging = true
      move(to: NSPoint(x: press.origin.x + delta.width, y: press.origin.y + delta.height), pointer: now)
      return
    case .leftMouseUp:
      guard let press else { break }
      self.press = nil
      if dragging {
        dragging = false
        moved(anchor, true)
        // End the press away from its button, so that the drag does not also click it.
        if press.editor == nil, let release = NSEvent.mouseEvent(
          with: .leftMouseUp, location: NSPoint(x: -10_000, y: -10_000), modifierFlags: [],
          timestamp: event.timestamp, windowNumber: windowNumber, context: nil,
          eventNumber: event.eventNumber, clickCount: 1, pressure: 0) { super.sendEvent(release) }
        return
      }
      if let editor = press.editor {
        makeKey()
        makeFirstResponder(editor)
        return
      }
    default: break
    }
    super.sendEvent(event)
  }

  private var anchor: NSPoint { NSPoint(x: frame.midX, y: frame.maxY) }

  private func move(to origin: NSPoint, pointer: NSPoint) {
    let target = NSPoint(x: origin.x + frame.width / 2, y: origin.y + frame.height)
    let screen = NSScreen.screens.first { NSMouseInRect(pointer, $0.frame, false) } ?? screen
    guard let area = screen?.visibleFrame else { return }
    setFrameOrigin(PanelPlacement.frame(frame.size, at: target, in: area).origin)
    moved(anchor, false)
  }

  private func editor(at point: NSPoint) -> ComposerTextView? {
    guard let content = contentView else { return nil }
    var view = content.hitTest(content.superview?.convert(point, from: nil) ?? point)
    while let current = view {
      if let editor = current as? ComposerTextView { return editor }
      if let editor = (current as? NSScrollView)?.documentView as? ComposerTextView { return editor }
      view = current.superview
    }
    return nil
  }
}
