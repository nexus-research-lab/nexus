import AssistContract
import Foundation
import XCTest

final class AssistWireTests: XCTestCase {
  @MainActor
  func testMessagesStayFramedAcrossMultilineInput() async throws {
    let pipe = Pipe()
    let id = UUID()
    let frames = [AssistFrame(.submit, id: id, text: "一行\n第二行"), AssistFrame(.stop, id: id)]
    for frame in frames { try frame.write(pipe.fileHandleForWriting) }
    try pipe.fileHandleForWriting.close()
    var received: [AssistFrame] = []
    try await AssistFrame.read(pipe.fileHandleForReading) { received.append($0) }
    XCTAssertEqual(received, frames)
  }

  @MainActor
  func testRejectUnknownVersionAndOversize() async throws {
    let pipe = Pipe()
    XCTAssertThrowsError(try AssistFrame(.submit, id: UUID(), text: String(repeating: "字", count: 3000))
      .write(pipe.fileHandleForWriting))
    pipe.fileHandleForWriting.write(Data("""
    {"version":2,"id":"00000000-0000-0000-0000-000000000001","kind":"ready","text":""}

    """.utf8))
    try pipe.fileHandleForWriting.close()
    do {
      try await AssistFrame.read(pipe.fileHandleForReading) { _ in XCTFail("invalid handshake") }
      XCTFail("expected rejection")
    } catch AssistFrame.Failure.invalid {}
  }
}
