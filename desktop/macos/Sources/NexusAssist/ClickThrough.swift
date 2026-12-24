// INPUT: whether the assistant is working, and the user's own pointer movement.
// OUTPUT: a panel that lets clicks through, or a normal panel while the user points at it.
// POS: the panel floats above the app being operated. A click there must reach that app, not the panel.
import AppKit
import Darwin

@MainActor
final class ClickThrough {
  private let panel: NSPanel
  private let linger: Duration
  private let pressed: () -> Bool
  private var monitors: [Any] = []
  private var release: Task<Void, Never>?
  /// Every movement by the user, also outside the panel and between tasks.
  var moved: (NSPoint) -> Void = { _ in }
  /// The user stopped pointing at the panel during a task.
  var released: () -> Void = {}
  private(set) var pointed = false {
    didSet {
      update()
      if oldValue && !pointed && working { released() }
    }
  }
  var working = false {
    didSet {
      guard working != oldValue else { return }
      // The pointer often still rests on the send button. Only a new movement claims the panel.
      release?.cancel()
      pointed = false
    }
  }

  init(panel: NSPanel, linger: Duration = .seconds(3), pressed: @escaping () -> Bool = { NSEvent.pressedMouseButtons != 0 }) {
    self.panel = panel
    self.linger = linger
    self.pressed = pressed
  }

  /// Mouse monitors need no permission. The global one works while the panel lets events through.
  func watch() {
    let events: NSEvent.EventTypeMask = [.mouseMoved, .leftMouseDown, .leftMouseDragged, .leftMouseUp]
    let handle: (NSEvent) -> Void = { [weak self] event in
      MainActor.assumeIsolated {
        guard let self, !Self.sentByAgent(event) else { return }
        let point = NSEvent.mouseLocation
        self.pointerMoved(to: point)
        self.moved(point)
      }
    }
    if let global = NSEvent.addGlobalMonitorForEvents(matching: events, handler: handle) { monitors.append(global) }
    if let local = NSEvent.addLocalMonitorForEvents(matching: events, handler: { handle($0); return $0 }) { monitors.append(local) }
  }

  func pointerMoved(to point: NSPoint) {
    guard working else { return }
    release?.cancel()
    let inside = panel.isVisible && panel.frame.contains(point)
    if pointed != inside { pointed = inside }
    guard inside else { return }
    release = Task { [weak self, linger, pressed] in
      // A pointer left on the panel must not block the assistant for the rest of the task.
      repeat { try? await Task.sleep(for: linger) } while !Task.isCancelled && pressed()
      if !Task.isCancelled { self?.pointed = false }
    }
  }

  private func update() {
    let through = working && !pointed
    if panel.ignoresMouseEvents != through { panel.ignoresMouseEvents = through }
  }

  /// Some clicks borrow the system pointer. That movement is not the user's.
  private static func sentByAgent(_ event: NSEvent) -> Bool {
    guard let pid = event.cgEvent?.getIntegerValueField(.eventSourceUnixProcessID), pid > 0 else { return false }
    var name = [CChar](repeating: 0, count: 64)
    guard proc_name(Int32(truncatingIfNeeded: pid), &name, UInt32(name.count)) > 0 else { return false }
    return String(cString: name).hasPrefix("nexuscua")
  }
}
