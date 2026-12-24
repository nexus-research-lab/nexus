// INPUT: the user's own pointer movement across displays.
// OUTPUT: one request to move the panel once the pointer has settled on another display.
// POS: keeps the assistant within reach on several displays, without chasing a pointer that only passes through.
import AppKit

@MainActor
final class ScreenFollow {
  private let panel: NSPanel
  private let settle: Duration
  private var target: NSRect?
  private var pending: Task<Void, Never>?
  /// The user is writing in the panel, so it stays where it is.
  var held: () -> Bool = { false }
  var move: (NSScreen) -> Void = { _ in }

  init(panel: NSPanel, settle: Duration = .milliseconds(250)) {
    self.panel = panel
    self.settle = settle
  }

  func pointerMoved(to point: NSPoint) {
    guard panel.isVisible, let screen = Self.screen(at: point), screen.frame != panel.screen?.frame else {
      pending?.cancel()
      target = nil
      return
    }
    guard screen.frame != target else { return }
    target = screen.frame
    pending?.cancel()
    pending = Task { [weak self, settle] in
      // A button held down means a drag, of this panel or of a window across displays.
      repeat { try? await Task.sleep(for: settle) } while !Task.isCancelled && NSEvent.pressedMouseButtons != 0
      guard !Task.isCancelled, let self else { return }
      let wanted = self.target
      self.target = nil
      // Displays can be rearranged while waiting.
      guard self.panel.isVisible, !self.held(), self.panel.screen?.frame != wanted,
            let screen = NSScreen.screens.first(where: { $0.frame == wanted }) else { return }
      self.move(screen)
    }
  }

  static func screen(at point: NSPoint) -> NSScreen? {
    NSScreen.screens.first { NSMouseInRect(point, $0.frame, false) }
  }
}
