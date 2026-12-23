// INPUT: one submitted ID and bounded reply projections from the bound DM.
// OUTPUT: recovery frames for a replacement child, never a replayable submission.
// POS: in-memory state of one binding. Destroyed on detach or account switch.
import AssistContract
import Foundation

struct AssistTurn {
  private(set) var id: UUID?
  private var last: AssistFrame?

  mutating func begin(_ id: UUID) {
    self.id = id
    last = nil
  }

  mutating func accept(id: String, state: String, text: String) -> AssistFrame? {
    guard let current = self.id, current.uuidString == id,
          let kind = AssistFrame.Kind(rawValue: state), [.progress, .result, .failure].contains(kind),
          text.utf8.count <= 8192 else { return nil }
    if kind != .progress { self.id = nil }
    last = AssistFrame(kind, id: current, text: text)
    return last
  }

  var recovery: [AssistFrame] {
    guard let key = id ?? last?.id else { return [] }
    let restore = AssistFrame(.restore, id: key, text: "已重新连接，正在等待原会话结果")
    return [restore] + [last].compactMap { $0 }
  }
}
