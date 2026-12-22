// INPUT: disposable signed host containing the actual built companion.
// OUTPUT: successful handshake and child exit after the host closes its pipe.
// POS: macOS integration test, never linked into either shipping executable.
import AppKit

@main
struct Smoke {
  @MainActor static func main() async throws {
    _ = NSApplication.shared
    let url = BundlePair.companion(in: .main)
    guard let bundle = Bundle(url: url) else { throw AssistFrame.Failure.invalid }
    try BundlePair.verify(host: .main, assist: bundle)
    let child = Process()
    let input = Pipe(), output = Pipe()
    child.executableURL = bundle.executableURL
    child.standardInput = input
    child.standardOutput = output
    try child.run()
    defer { if child.isRunning { child.terminate() } }
    DispatchQueue.global().asyncAfter(deadline: .now() + 15) {
      if child.isRunning { child.terminate() }
      exit(2)
    }
    let id = UUID()
    try AssistFrame(.hello, id: id, text: "Smoke").write(input.fileHandleForWriting)
    var ready = false
    try await AssistFrame.read(output.fileHandleForReading) { frame in
      guard !ready, frame == AssistFrame(.ready, id: id) else { throw AssistFrame.Failure.invalid }
      ready = true
      try AssistFrame(.show, id: id).write(input.fileHandleForWriting)
      try input.fileHandleForWriting.close()
    }
    child.waitUntilExit()
    guard ready, child.terminationStatus == 0 else { throw AssistFrame.Failure.disconnected }
    print("Assist ready, pipe closed, child exited")
  }
}
