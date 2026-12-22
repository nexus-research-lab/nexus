// INPUT: origin-checked DM registrations and commands from the nested child.
// OUTPUT: one scoped command at a time and a bounded reply projection.
// POS: macOS host owns the companion lifetime, never the chat transcript.
import AppKit
import AssistContract

@MainActor
final class AssistController {
  private var binding: String?
  private var label = ""
  private var child: Process?
  private var writer: FileHandle?
  private var reader: Task<Void, Never>?
  private var handshake: Task<Void, Never>?
  private var connection = UUID()
  private var ready = false
  private var current: UUID?
  private var accepted = Set<UUID>()
  private var command: AssistFrame?
  private var shortcut: GlobalShortcutMonitor?
  private let wake: () -> Void
  private let review: () -> Void

  init(wake: @escaping () -> Void, review: @escaping () -> Void) {
    self.wake = wake
    self.review = review
  }

  func bind(_ key: String, agent: String) throws {
    guard UUID(uuidString: key) != nil, !agent.isEmpty else { throw AssistFrame.Failure.invalid }
    if binding != key { detach() }
    binding = key
    label = String(agent.prefix(80))
    if shortcut == nil {
      let monitor = GlobalShortcutMonitor(id: 2) { [weak self] in
        do { try self?.open() } catch { self?.review() }
      }
      do {
        try monitor.start(definition: GlobalShortcutDefinition.parse("Command+Shift+Space"))
        shortcut = monitor
      } catch { monitor.stop() } // The sidebar remains available on conflict.
    }
  }

  func detach(_ key: String? = nil) {
    guard key == nil || binding == key else { return }
    binding = nil
    label = ""
    shortcut?.stop()
    shortcut = nil
    close()
  }

  func open() throws {
    guard binding != nil else { throw AssistFrame.Failure.invalid }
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
      return
    }
    switch frame.kind {
    case .review where frame.id == connection:
      review()
      return
    case .submit where current == nil && !frame.text.isEmpty && frame.text.utf8.count <= 4096:
      guard accepted.count < 4096, accepted.insert(frame.id).inserted else {
        throw AssistFrame.Failure.invalid
      }
      current = frame.id
    case .stop where current == frame.id:
      if command?.kind == .submit {
        command = nil
        current = nil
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
    guard binding == key, let current, current.uuidString == id,
          let kind = AssistFrame.Kind(rawValue: state), [.progress,.result,.failure].contains(kind)
    else { return }
    if kind != .progress { self.current = nil; command = nil }
    try write(.init(kind, id: current, text: text))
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
    accepted.removeAll()
    child = nil
    writer = nil
    ready = false
    current = nil
    command = nil
  }
}
