// INPUT: simulated pipe breaks before and after terminal projections.
// OUTPUT: recovery keeps the original request without replaying its input.
// POS: host-only regression tests for the companion turn state.
import XCTest
@testable import NexusDesktop

final class AssistTurnTests: XCTestCase {
  func testRestoresOnlyTheBoundTurn() {
    var turn = AssistTurn()
    let id = UUID()
    turn.begin(id)
    XCTAssertEqual(turn.recovery.map(\.kind), [.restore])
    XCTAssertNil(turn.accept(id: UUID().uuidString, state: "result", text: "foreign"))
    XCTAssertNil(turn.accept(id: id.uuidString, state: "submit", text: "replay"))
    XCTAssertNotNil(turn.accept(id: id.uuidString, state: "progress", text: "partial"))
    XCTAssertEqual(turn.recovery.map(\.kind), [.restore, .progress])
    XCTAssertNotNil(turn.accept(id: id.uuidString, state: "result", text: "done"))
    XCTAssertNil(turn.id)
    XCTAssertNil(turn.accept(id: id.uuidString, state: "progress", text: "late"))
    XCTAssertEqual(turn.recovery.map(\.kind), [.restore, .result])
    XCTAssertEqual(turn.recovery.last?.text, "done")
    turn.begin(UUID())
    XCTAssertEqual(turn.recovery.map(\.kind), [.restore])
  }
}

extension AssistTurnTests {
  func testOnlyDirectInstalledAppRequestsResolve() {
    XCTAssertEqual(AssistLaunch.resolve("帮我打开计算器")?.lastPathComponent, "Calculator.app")
    XCTAssertEqual(AssistLaunch.resolve("open Calculator")?.lastPathComponent, "Calculator.app")
    for text in ["怎么打开计算器", "不要打开计算器", "打开计算器然后发消息", "打开/Applications/Safari.app",
                 "open https://example.org", "open Calculator\nopen Mail", "open Calculator --args"] {
      XCTAssertNil(AssistLaunch.resolve(text), text)
    }
  }
}
