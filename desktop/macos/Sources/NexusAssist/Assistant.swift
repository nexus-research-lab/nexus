// INPUT: private host frames, local draft and form actions.
// OUTPUT: a single floating text panel bound to one Nexus conversation.
// POS: companion entry point. This process has no network or CUA client.
import AppKit
import AssistContract
import SwiftUI

@main
@MainActor
final class Assistant: NSObject, NSApplicationDelegate, ObservableObject {
  @Published var draft = ""
  @Published var reply = ""
  @Published var agent = ""
  @Published var collapsed = false
  @Published var pending: UUID?
  private var lastEscape: TimeInterval?
  private var connection: UUID?
  private var reader: Task<Void, Never>?
  private lazy var panel = NSPanel(
    contentRect: NSRect(x: 0, y: 0, width: 492, height: 170),
    styleMask: [.titled, .fullSizeContentView], backing: .buffered, defer: false)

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
    panel.titleVisibility = .hidden
    panel.titlebarAppearsTransparent = true
    panel.isMovableByWindowBackground = true
    panel.hidesOnDeactivate = false
    panel.isReleasedWhenClosed = false
    panel.isFloatingPanel = true
    panel.level = .floating
    panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
    panel.contentView = NSHostingView(rootView: AssistPanel(model: self))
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
      reply = "消息将发送到当前 Nexus 私聊"
      send(.init(.ready, id: frame.id))
      show()
    case .restore where connection != nil && pending == nil:
      pending = frame.id
      reply = frame.text
    case .show where frame.id == connection: show()
    case .progress, .result, .failure:
      guard pending == frame.id else { return }
      reply = frame.text
      if frame.kind != .progress { pending = nil }
    default: throw AssistFrame.Failure.invalid
    }
  }

  private func show() {
    resize(small: false)
    if !panel.isVisible {
      let screen = NSScreen.screens.first { $0.frame.contains(NSEvent.mouseLocation) } ?? NSScreen.main
      if let area = screen?.visibleFrame {
        panel.setFrameTopLeftPoint(NSPoint(x: area.midX - panel.frame.width / 2, y: area.maxY - 18))
      }
    }
    NSApp.activate(ignoringOtherApps: true)
    panel.makeKeyAndOrderFront(nil)
  }

  func resize(small: Bool) {
    let old = panel.frame
    collapsed = small
    let size = small ? NSSize(width: 232, height: 58) : NSSize(width: 492, height: 170)
    let rect = NSRect(x: old.midX - size.width/2, y: old.maxY - size.height, width: size.width, height: size.height)
    panel.setFrame(panel.constrainFrameRect(rect, to: panel.screen), display: true)
  }

  func submit() {
    let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
    guard pending == nil, !text.isEmpty else { return }
    guard text.utf8.count <= 4096 else { reply = "消息过长，请分段发送"; return }
    let id = UUID()
    lastEscape = nil
    pending = id
    reply = "正在等待 Nexus 受理…"
    send(.init(.submit, id: id, text: text))
    draft = ""
  }

  func stop() {
    guard let pending else { return }
    reply = "正在请求停止，请以会话结果为准"
    send(.init(.stop, id: pending))
  }

  func review() {
    if let connection { send(.init(.review, id: connection)) }
  }

  private func send(_ frame: AssistFrame) {
    do { try frame.write(.standardOutput) } catch { exit(1) }
  }
}
