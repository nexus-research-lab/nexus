// INPUT: private host frames, local draft and form actions.
// OUTPUT: a single floating text panel bound to one Nexus conversation.
// POS: companion entry point. This process has no network or CUA client.
import AppKit
import AssistContract
import SwiftUI

private final class FloatingPanel: DraggablePanel {
  override var canBecomeKey: Bool { true }
}

@main
@MainActor
final class Assistant: NSObject, NSApplicationDelegate, ObservableObject {
  @Published var draft = "" { didSet { if draft != oldValue { layoutPanel() } } }
  @Published var reply = ""
  @Published var agent = ""
  @Published private(set) var collapsed = false
  @Published private(set) var failed = false
  @Published private(set) var editorHeight: CGFloat = 22
  var recipient: String { agent.lowercased() == "nexus assist · nexus" ? "Nexus Assist" : agent }
  var dedicated: Bool { agent.hasPrefix("Nexus Assist · ") }
  var thinking: Bool { pending != nil && reply.isEmpty && !hiddenProgress }
  /// What the assistant is doing now, in one line.
  var status: String? {
    guard working, !reply.isEmpty else { return nil }
    return reply.split(whereSeparator: \.isNewline).last.map(String.init)
  }
  var offersFollowUp: Bool { !dedicated && pending == nil && !failed && !reply.isEmpty && draft.isEmpty }
  var barHeight: CGFloat { collapsed ? 44 : 34 + editorHeight }
  @Published var pending: UUID? {
    didSet {
      guard working != clickThrough.working else { return }
      clickThrough.working = working
      if working { shrink() } else if shrunk { shrunk = false; collapsed = false }
    }
  }
  var working: Bool { dedicated && pending != nil }
  /// The bar became small for the task, not because the user collapsed it.
  private var shrunk = false
  @Published private(set) var replyOverflows = false
  private var measured = (text: "", width: CGFloat(0), height: CGFloat(0))
  private var hiddenProgress = false
  private var lastEscape: TimeInterval?
  private var redirected: (text: String, at: TimeInterval)?
  private var connection: UUID?
  /// Top center of the panel. Collapsing or growing near a screen edge returns to this point.
  private var anchor: NSPoint?
  private static let positionKey = "panelOffset"
  private var reader: Task<Void, Never>?
  private lazy var panel = FloatingPanel(
    contentRect: NSRect(x: 0, y: 0, width: 480, height: 56),
    styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
  private lazy var clickThrough = ClickThrough(panel: panel)
  private lazy var screenFollow = ScreenFollow(panel: panel)

  static func main() {
    let app = NSApplication.shared
    let controller = Assistant()
    app.delegate = controller
    app.setActivationPolicy(.accessory)
    withExtendedLifetime(controller) { app.run() }
  }

  func applicationDidFinishLaunching(_ notification: Notification) {
    let url = Bundle.main.bundleURL.deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
    guard let host = Bundle(url: url),
          let parent = NSRunningApplication(processIdentifier: getppid()),
          parent.executableURL?.resolvingSymlinksInPath() == host.executableURL?.resolvingSymlinksInPath(),
          (try? BundlePair.verify(host: host, assist: .main)) != nil else { exit(1) }
    NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
      guard let self, self.pending != nil, event.keyCode == 53, !event.isARepeat,
            (self.panel.firstResponder as? NSTextView)?.hasMarkedText() != true
      else { self?.lastEscape = nil; return event }
      if let previous = self.lastEscape, event.timestamp - previous <= 1 {
        self.lastEscape = nil
        self.stop()
      } else {
        self.lastEscape = event.timestamp
      }
      return nil
    }
    panel.backgroundColor = .clear
    panel.isOpaque = false
    panel.hasShadow = true
    panel.dragHeight = { [weak self] in
      guard let self else { return 0 }
      let below: CGFloat = self.collapsed ? 0 : self.thinking || self.status != nil ? 38 : self.reply.isEmpty ? 0 : 63
      return self.barHeight + below
    }
    panel.moved = { [weak self] anchor, ended in
      guard let self else { return }
      self.anchor = anchor
      guard ended, let area = self.panel.screen?.visibleFrame else { return }
      UserDefaults.standard.set(NSStringFromSize(PanelPlacement.offset(of: anchor, in: area)), forKey: Self.positionKey)
    }
    panel.hidesOnDeactivate = false
    panel.isReleasedWhenClosed = false
    panel.isFloatingPanel = true
    panel.level = .floating
    panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
    let content = NSHostingView(rootView: AssistPanel(model: self))
    content.sizingOptions = []
    panel.contentView = content
    clickThrough.released = { [weak self] in self?.shrinkIfIdle() }
    screenFollow.held = { [weak self] in
      guard let self else { return true }
      return self.panel.isKeyWindow && !self.draft.isEmpty
    }
    screenFollow.move = { [weak self] in self?.place(on: $0) }
    clickThrough.moved = { [weak self] in self?.screenFollow.pointerMoved(to: $0) }
    clickThrough.watch()
    NotificationCenter.default.addObserver(forName: NSWindow.didResignKeyNotification, object: panel, queue: .main) { [weak self] _ in
      MainActor.assumeIsolated { self?.shrinkIfIdle() }
    }
    Task {
      try? await Task.sleep(for: .seconds(8))
      if connection == nil { exit(1) }
    }
    reader = Task {
      do { try await AssistFrame.read(.standardInput, receive: receive) }
      catch { exit(1) }
      NSApp.terminate(nil)
    }
  }

  private func receive(_ frame: AssistFrame) throws {
    switch frame.kind {
    case .hello where connection == nil:
      connection = frame.id
      agent = frame.text
      send(.init(.ready, id: frame.id))
      show()
    case .restore where connection != nil && pending == nil:
      pending = frame.id
      reply = frame.text
      layoutPanel()
    case .show where frame.id == connection: show()
    // A running turn continues. Showing the panel again brings back its state.
    case .hide where frame.id == connection: panel.orderOut(nil)
    case .progress, .result, .failure:
      guard pending == frame.id else { return }
      if frame.kind == .progress && hiddenProgress { return }
      reply = frame.text
      failed = frame.kind == .failure
      if frame.kind != .progress {
        pending = nil
        // An instruction sent as the turn ended was not picked up. Give it back.
        if let last = redirected, ProcessInfo.processInfo.systemUptime - last.at < 1, draft.isEmpty {
          draft = last.text
        }
        redirected = nil
      }
      layoutPanel()
    default: throw AssistFrame.Failure.invalid
    }
  }

  private func show() {
    if !panel.isVisible {
      if let screen = ScreenFollow.screen(at: NSEvent.mouseLocation) ?? NSScreen.main { place(on: screen) }
    }
    if !working { resize(small: false) }
    // The user's app stays active, so the assistant sees and works in that app.
    panel.makeKeyAndOrderFront(nil)
  }

  /// Every display uses the same position relative to its top center.
  private func place(on screen: NSScreen) {
    let area = screen.visibleFrame
    let saved = UserDefaults.standard.string(forKey: Self.positionKey).map(NSSizeFromString)
    let anchor = PanelPlacement.anchor(saved ?? NSSize(width: 0, height: 18), in: area)
    self.anchor = anchor
    panel.setFrame(PanelPlacement.frame(panel.frame.size, at: anchor, in: area), display: panel.isVisible)
    layoutPanel()
  }

  // Keystrokes reach the app being operated only while its own window has the keyboard.
  private func returnKeyboard() {
    guard dedicated, panel.isKeyWindow else { return }
    panel.orderOut(nil)
    panel.orderFrontRegardless()
  }

  func resize(small: Bool) {
    collapsed = small
    // Expanding during a task is temporary. Collapsing by hand outlasts the task.
    shrunk = working && !small
    layoutPanel()
  }

  /// During a task the bar is only a small status, so that it covers little of the app being operated.
  private func shrink() {
    if !collapsed { shrunk = true }
    collapsed = true
    layoutPanel()
  }

  private func shrinkIfIdle() {
    guard working, !collapsed, draft.isEmpty, !clickThrough.pointed, !panel.isKeyWindow else { return }
    shrink()
  }

  private func layoutPanel() {
    let screen = panel.screen ?? NSScreen.main
    let width = min(collapsed ? working ? 236.0 : 208.0 : 480.0, screen?.visibleFrame.width ?? 480)
    func height(_ text: String, font: CGFloat, inset: CGFloat) -> CGFloat {
      let size = NSSize(width: max(1, width - inset), height: .greatestFiniteMagnitude)
      return ceil((text as NSString).boundingRect(with: size, options: [.usesLineFragmentOrigin, .usesFontLeading],
        attributes: [.font: NSFont.systemFont(ofSize: font)]).height)
    }
    let lines = height(draft.hasSuffix("\n") ? draft + " " : draft, font: 15, inset: 144)
    editorHeight = min(76, max(22, lines + 3))
    if measured.text != reply || measured.width != width {
      measured = (reply, width, reply.isEmpty ? 0 : ReplyText.height(reply, width: width - 46))
    }
    let room = max(130, min(320, (screen?.visibleFrame.height ?? 900) * 0.4))
    replyOverflows = measured.height > room
    let card = 79 + min(room, max(24, measured.height)) + (offersFollowUp ? 42 : 0)
    let extra: CGFloat = thinking || status != nil ? 38 : reply.isEmpty ? 0 : card
    let size = NSSize(width: width, height: barHeight + (collapsed ? 0 : extra))
    let old = panel.frame
    guard old.size != size else { return }
    let top = anchor ?? NSPoint(x: old.midX, y: old.maxY)
    let area = screen?.visibleFrame ?? NSRect(x: top.x - size.width / 2, y: top.y - size.height, width: size.width, height: size.height)
    panel.setFrame(PanelPlacement.frame(size, at: top, in: area), display: true)
    panel.invalidateShadow()
  }

  func submit() {
    let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !text.isEmpty, pending == nil || dedicated else { return }
    guard text.utf8.count <= 4096 else {
      failed = true
      reply = "消息过长，请分段发送"
      layoutPanel()
      return
    }
    if let pending {
      redirected = (text, ProcessInfo.processInfo.systemUptime)
      hiddenProgress = false
      send(.init(.redirect, id: pending, text: text))
      draft = ""
      returnKeyboard()
      shrink()
      return
    }
    let id = UUID()
    lastEscape = nil
    redirected = nil
    hiddenProgress = false
    pending = id
    failed = false
    reply = ""
    send(.init(.submit, id: id, text: text))
    draft = ""
    returnKeyboard()
  }

  func stop() {
    guard let pending else { return }
    reply = working ? "正在停止…" : "已请求停止，等待会话确认"
    if working { layoutPanel() } else { resize(small: false) }
    send(.init(.stop, id: pending))
  }

  func dismissReply() {
    hiddenProgress = pending != nil
    reply = ""
    failed = false
    layoutPanel()
  }

  func review() {
    if let connection { send(.init(.review, id: connection)) }
  }

  private func send(_ frame: AssistFrame) {
    do { try frame.write(.standardOutput) } catch { exit(1) }
  }
}
