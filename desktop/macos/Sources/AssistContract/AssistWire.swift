// INPUT: private inherited pipes from a verified Nexus bundle pair.
// OUTPUT: bounded versioned frames. No runtime credentials or user identities.
// POS: shared transport for the desktop host and the Assist executable.
import Foundation
import Darwin

public struct AssistFrame: Codable, Equatable {
  public enum Kind: String, Codable {
    case hello, ready, restore, show, hide, submit, redirect, stop, review, progress, result, failure
  }
  public let version: Int
  public let kind: Kind
  public let id: UUID
  public let text: String

  public init(_ kind: Kind, id: UUID, text: String = "") {
    self.version = 1
    self.kind = kind
    self.id = id
    self.text = text
  }

  @MainActor public static func read(_ file: FileHandle, receive: (AssistFrame) throws -> Void) async throws {
    var line = Data()
    for try await byte in file.bytes {
      try Task.checkCancellation()
      if byte == 10 {
        let frame = try JSONDecoder().decode(Self.self, from: line)
        guard frame.version == 1, frame.text.utf8.count <= 8192 else { throw Failure.invalid }
        try receive(frame)
        line.removeAll(keepingCapacity: true)
      } else {
        guard line.count < 16384 else { throw Failure.invalid }
        line.append(byte)
      }
    }
  }

  public enum Failure: Error { case invalid, disconnected }

  // Never queue a late command behind a blocked peer. Short writes retire
  // the connection, so a truncated line cannot be combined with another.
  public func write(_ file: FileHandle) throws {
    var data = try JSONEncoder().encode(self)
    let fd = file.fileDescriptor
    let flags = fcntl(fd, F_GETFL)
    guard flags >= 0, text.utf8.count <= 8192, data.count <= 16384,
          fcntl(fd, F_SETNOSIGPIPE, 1) == 0, fcntl(fd, F_SETFL, flags | O_NONBLOCK) == 0
    else { throw Failure.invalid }
    data.append(10)
    let n = data.withUnsafeBytes { Darwin.write(fd, $0.baseAddress, $0.count) }
    guard n == data.count else { throw Failure.disconnected }
  }
}
