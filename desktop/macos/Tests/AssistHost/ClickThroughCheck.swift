// INPUT: a real floating panel above another window, and scripted pointer positions.
// OUTPUT: a failure if the working panel still blocks the window below, or cannot be used by the user.
// POS: offline AppKit regression, run by test-macos-assist.sh. It sends no input.
import AppKit

@main
struct ClickThroughCheck {
  @MainActor static func main() async {
    _ = NSApplication.shared
    guard let screen = NSScreen.main?.visibleFrame else { print("No screen; skipped click-through"); return }
    let frame = NSRect(x: screen.midX - 60, y: screen.midY - 20, width: 120, height: 40)
    @MainActor func make(_ level: Int) -> NSPanel {
      let panel = NSPanel(contentRect: frame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
      panel.level = NSWindow.Level(rawValue: level)
      panel.hidesOnDeactivate = false
      panel.backgroundColor = .white
      panel.orderFrontRegardless()
      return panel
    }
    let below = make(NSWindow.Level.statusBar.rawValue), bar = make(NSWindow.Level.statusBar.rawValue + 1)
    let center = NSPoint(x: frame.midX, y: frame.midY), away = NSPoint(x: frame.maxX + 50, y: frame.midY)
    // The same lookup decides in Nexus CUA whether another window covers the target.
    @MainActor func top() async -> Int {
      try? await Task.sleep(for: .milliseconds(150))
      return NSWindow.windowNumber(at: center, belowWindowWithWindowNumber: 0)
    }
    // The real buttons belong to whoever uses this Mac while the check runs.
    var pressed = false
    let through = ClickThrough(panel: bar, linger: .milliseconds(600), pressed: { pressed })
    var hit = await top()
    precondition(hit == bar.windowNumber, "the idle panel must take clicks")
    through.working = true
    hit = await top()
    precondition(hit == below.windowNumber, "the working panel must let clicks through")
    var releases = 0
    through.released = { releases += 1 }
    through.pointerMoved(to: center)
    hit = await top()
    precondition(hit == bar.windowNumber, "pointing at the panel must make it usable")
    through.pointerMoved(to: away)
    hit = await top()
    precondition(hit == below.windowNumber, "leaving the panel must release it")
    precondition(releases == 1, "leaving the panel must be reported once")
    pressed = true
    through.pointerMoved(to: center)
    try? await Task.sleep(for: .milliseconds(900))
    hit = await top()
    precondition(hit == bar.windowNumber, "a held button must keep the panel")
    pressed = false
    try? await Task.sleep(for: .milliseconds(600))
    hit = await top()
    precondition(hit == below.windowNumber, "a resting pointer must not block the assistant")
    through.pointerMoved(to: center)
    through.working = false
    hit = await top()
    precondition(hit == bar.windowNumber, "the panel must return to normal after the task")
    print("The working panel lets clicks through and stays usable")
  }
}
