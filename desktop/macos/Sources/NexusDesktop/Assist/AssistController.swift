// INPUT: origin-checked DM registrations and commands from the nested child.
// OUTPUT: one scoped command at a time and a bounded reply projection.
// POS: macOS host owns the companion lifetime, never the chat transcript.
import AppKit
import AssistContract

@MainActor
final class AssistController {
  private var host: String?
  private var binding: String?
  private var label = ""
  private var child: Process?
  private var writer: FileHandle?
  private var reader: Task<Void, Never>?
  private var handshake: Task<Void, Never>?
  private var connection = UUID()
  private var ready = false
  private var watchdog: Task<Void, Never>?
  private var opening: UUID?
  private var stopping = false
  private var turn = AssistTurn()
  private var accepted = Set<UUID>()
  private var command: AssistFrame?
  // New instructions for the running turn, in order.
  private var redirects: [AssistFrame] = []
  private var shortcut: GlobalShortcutMonitor?
  private let launch: () -> Void
  private let wake: () -> Void
  private let review: () -> Void
  private let changed: (Panel) -> Void

  /// What the sidebar entry reflects. A hidden panel keeps its chat and any running turn.
  enum Panel: String { case visible, hidden, closed }
  private(set) var panel = Panel.closed {
    didSet { if panel != oldValue { changed(panel) } }
  }

  init(launch: @escaping () -> Void, wake: @escaping () -> Void, review: @escaping () -> Void,
       changed: @escaping (Panel) -> Void) {
    self.changed = changed
    self.launch = launch
    self.wake = wake
    self.review = review
  }

  func register(_ id: String) throws {
    guard UUID(uuidString: id) != nil else { throw AssistFrame.Failure.invalid }
    if host != id { unregister() }
    host = id
    if shortcut == nil {
      let monitor = GlobalShortcutMonitor(id: 2) { [weak self] in
        guard self?.host == id else { return }
        self?.launch()
      }
      do {
        try monitor.start(definition: GlobalShortcutDefinition.parse("Command+Shift+Space"))
        shortcut = monitor
      } catch { monitor.stop() } // The sidebar remains available on conflict.
    }
  }

  func unregister(_ id: String? = nil) {
    guard id == nil || id == host else { return }
    host = nil
    shortcut?.stop()
    shortcut = nil
    if let binding { detach(binding) }
  }

  func detach(_ key: String) {
    guard key == binding else { return }
    watchdog?.cancel()
    opening = nil
    binding = nil
    label = ""
    turn = AssistTurn()
    accepted.removeAll()
    close()
  }

  func open(host id: String, binding key: String, agent: String) throws {
    guard host == id, UUID(uuidString: key) != nil, !agent.isEmpty else {
      throw AssistFrame.Failure.invalid
    }
    if let binding, binding != key {
      // Never silently discard a running request to serve another chat.
      guard turn.id == nil else { throw AssistFrame.Failure.invalid }
      detach(binding)
    }
    binding = key
    label = String(agent.prefix(80))
    if child != nil {
      if ready { try write(.init(.show, id: connection)) }
      panel = .visible
      return
    }
    guard let bundle = Bundle(url: BundlePair.companion(in: .main)),
          let executable = bundle.executableURL else { throw AssistFrame.Failure.invalid }
    try BundlePair.verify(host: .main, assist: bundle)
    let process = Process()
    let input = Pipe(), output = Pipe()
    process.executableURL = executable
    process.environment = ProcessInfo.processInfo.environment.filter {
      ["HOME","LANG","TMPDIR","USER","LOGNAME","__CF_USER_TEXT_ENCODING"].contains($0.key)
    }
    process.standardInput = input
    process.standardOutput = output
    try process.run()
    child = process
    connection = UUID()
    writer = input.fileHandleForWriting
    reader = Task { [weak self, file = output.fileHandleForReading] in
      do {
        try await AssistFrame.read(file) { frame in
          guard let self, self.child === process else { throw AssistFrame.Failure.disconnected }
          try self.receive(frame)
        }
      } catch {}
      if self?.child === process { self?.close() }
    }
    handshake = Task { [weak self] in
      do { try await Task.sleep(for: .seconds(10)) } catch { return }
      if self?.child === process && self?.ready == false { self?.close() }
    }
    try write(.init(.hello, id: connection, text: label))
    panel = .visible
  }

  func hide(host id: String) throws {
    guard host == id, child != nil else { return }
    // Before the handshake ends, receive(_:) hides the panel once it is up.
    if ready { try write(.init(.hide, id: connection)) }
    panel = .hidden
  }

  private func receive(_ frame: AssistFrame) throws {
    if !ready {
      guard frame.kind == .ready, frame.id == connection else { throw AssistFrame.Failure.invalid }
      ready = true
      handshake?.cancel()
      for snapshot in turn.recovery { try write(snapshot) }
      if panel == .hidden { try write(.init(.hide, id: connection)) }
      return
    }
    switch frame.kind {
    case .review where frame.id == connection:
      review()
      return
    case .submit where turn.id == nil && !frame.text.isEmpty && frame.text.utf8.count <= 4096:
      guard accepted.count < 4096, accepted.insert(frame.id).inserted else {
        throw AssistFrame.Failure.invalid
      }
      turn.begin(frame.id)
      redirects.removeAll()
      stopping = false
      if let url = AssistLaunch.resolve(frame.text) {
        let id = frame.id
        opening = id
        watch(frame.id, seconds: 12)
        NSWorkspace.shared.openApplication(at: url, configuration: .init()) { [weak self] app, error in
          let success = app != nil && error == nil
          Task { @MainActor in
            guard let self, self.opening == id, let binding = self.binding else { return }
            try? self.update(binding, id: id.uuidString, state: success ? "result" : "failure",
              text: success ? "" : "无法打开应用，请检查安装状态")
          }
        }
        return
      }
      watch(frame.id, seconds: 6)
    case .redirect:
      // The turn may have ended while this was on its way. The panel keeps the text.
      guard turn.id == frame.id, opening == nil, !stopping, !frame.text.isEmpty,
            frame.text.utf8.count <= 4096, redirects.count < 16 else { return }
      redirects.append(frame)
      if command == nil { wake() }
      return
    case .stop where turn.id == frame.id:
      guard !stopping else { return }
      stopping = true
      redirects.removeAll()
      if opening == frame.id {
        try write(.init(.progress, id: frame.id, text: "打开请求已交给系统，无法撤回"))
        return
      }
      watch(frame.id, seconds: 12)
      if command?.kind == .submit {
        watchdog?.cancel()
        command = nil
        turn = AssistTurn()
        try write(.init(.result, id: frame.id, text: "已取消发送"))
        return
      }
    case .stop: return // A terminal reply may already be in flight.
    default: throw AssistFrame.Failure.invalid
    }
    command = frame
    wake()
  }

  func take(_ key: String) -> [String: Any] {
    guard binding == key else { return [:] }
    guard let command else {
      guard !redirects.isEmpty, turn.id != nil else { return [:] }
      let next = redirects.removeFirst()
      if !redirects.isEmpty { wake() }
      return ["op":next.kind.rawValue, "id":next.id.uuidString, "text":next.text]
    }
    self.command = nil
    if !redirects.isEmpty { wake() }
    if command.kind == .submit { watch(command.id, seconds: 35) }
    return ["op":command.kind.rawValue, "id":command.id.uuidString, "text":command.text]
  }

  func update(_ key: String, id: String, state: String, text: String) throws {
    guard binding == key, let frame = turn.accept(id: id, state: state, text: text) else { return }
    if turn.id == nil {
      watchdog?.cancel()
      command = nil
      redirects.removeAll()
      opening = nil
    } else if !stopping {
      watch(frame.id, seconds: 185)
    }
    if ready { try write(frame) }
  }

  // WebKit timers may be suspended when the workspace is hidden.
  private func watch(_ id: UUID, seconds: Int) {
    watchdog?.cancel()
    watchdog = Task { [weak self] in
      do { try await Task.sleep(for: .seconds(seconds)) } catch { return }
      guard let self, self.turn.id == id, let binding = self.binding else { return }
      let message: String
      if self.opening == id { message = "未确认应用是否打开，请检查桌面" }
      else if self.command?.kind == .submit { message = "Nexus 未接收消息，请检查连接" }
      else if self.stopping { message = "未确认停止，请在 Nexus 核对本轮状态" }
      else { message = "未收到会话结果，请在 Nexus 核对，勿重复发送" }
      try? self.update(binding, id: id.uuidString, state: "failure", text: message)
    }
  }

  private func write(_ frame: AssistFrame) throws {
    guard let writer else { throw AssistFrame.Failure.disconnected }
    do { try frame.write(writer) } catch { close(); throw error }
  }

  private func close() {
    handshake?.cancel()
    reader?.cancel()
    try? writer?.close()
    if let child, child.isRunning { child.terminate() }
    if command?.kind == .submit { turn = AssistTurn() }
    child = nil
    writer = nil
    ready = false
    command = nil
    panel = .closed
  }
}
