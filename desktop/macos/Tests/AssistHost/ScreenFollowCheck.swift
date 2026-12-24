// INPUT: a transparent panel and scripted pointer positions on the real displays.
// OUTPUT: a failure if the panel ignores a display change, follows a passing pointer, or leaves a display.
// POS: offline AppKit regression, run by test-macos-assist.sh. It sends no input.
import AppKit

@main
struct ScreenFollowCheck {
  @MainActor static func main() async {
    _ = NSApplication.shared
    let screens = NSScreen.screens
    guard screens.count > 1 else { print("One screen; skipped following the pointer"); return }
    let size = NSSize(width: 236, height: 44), offset = NSSize(width: 40, height: 18)
    @MainActor func frame(_ screen: NSScreen) -> NSRect {
      PanelPlacement.frame(size, at: PanelPlacement.anchor(offset, in: screen.visibleFrame), in: screen.visibleFrame)
    }
    let panel = NSPanel(contentRect: frame(screens[0]), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    panel.alphaValue = 0
    panel.ignoresMouseEvents = true
    panel.hidesOnDeactivate = false
    panel.orderFrontRegardless()
    let follow = ScreenFollow(panel: panel, settle: .milliseconds(80))
    var moves = 0, held = false
    follow.held = { held }
    follow.move = { moves += 1; panel.setFrame(frame($0), display: true) }
    @MainActor func point(_ screen: NSScreen) -> NSPoint { NSPoint(x: screen.frame.midX, y: screen.frame.midY) }
    @MainActor func wait() async { try? await Task.sleep(for: .milliseconds(350)) }
    for screen in screens.dropFirst() + [screens[0]] {
      follow.pointerMoved(to: point(screen))
      await wait()
      precondition(panel.screen?.frame == screen.frame, "the panel did not follow the pointer")
      precondition(screen.visibleFrame.contains(panel.frame), "the panel left the visible area")
    }
    precondition(moves == screens.count, "the panel moved more than once per display")
    follow.pointerMoved(to: point(screens[1]))
    follow.pointerMoved(to: point(screens[0]))
    await wait()
    precondition(moves == screens.count, "a passing pointer must not move the panel")
    held = true
    follow.pointerMoved(to: point(screens[1]))
    await wait()
    precondition(moves == screens.count, "the panel must stay while the user writes in it")
    held = false
    follow.pointerMoved(to: point(screens[1]))
    await wait()
    precondition(panel.screen?.frame == screens[1].frame, "the panel must follow again after writing")
    print("The panel follows the pointer across \(screens.count) displays")
  }
}
