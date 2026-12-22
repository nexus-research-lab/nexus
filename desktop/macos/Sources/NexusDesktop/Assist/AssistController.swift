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
  private var turn = AssistTurn()
  private var accepted = Set<UUID>()
  private var command: AssistFrame?
  private var shortcut: GlobalShortcutMonitor?
  private let launch: () -> Void
  private let wake: () -> Void
  private let review: () -> Void

  init(launch: @escaping () -> Void, wake: @escaping () -> Void, review: @escaping () -> Void) {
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
  }

  private func receive(_ frame: AssistFrame) throws {
    if !ready {
      guard frame.kind == .ready, frame.id == connection else { throw AssistFrame.Failure.invalid }
      ready = true
      handshake?.cancel()
      for snapshot in turn.recovery { try write(snapshot) }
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
    case .stop where turn.id == frame.id:
      if command?.kind == .submit {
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
    guard binding == key, let command else { return [:] }
    self.command = nil
    return ["op":command.kind.rawValue, "id":command.id.uuidString, "text":command.text]
  }

  func update(_ key: String, id: String, state: String, text: String) throws {
    guard binding == key, let frame = turn.accept(id: id, state: state, text: text) else { return }
    if turn.id == nil { command = nil }
    if ready { try write(frame) }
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
  }
}
