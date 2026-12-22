// INPUT: current private chat, local draft and bounded text feedback.
// OUTPUT: text, submit, stop, collapse and return-to-chat actions.
// POS: macOS companion presentation. IME composition stays in AppKit.
import AppKit
import SwiftUI

struct AssistPanel: View {
  @ObservedObject var model: Assistant

  var body: some View {
    VStack(alignment: .leading, spacing: 9) {
      HStack(spacing: 8) {
        Image(nsImage: NSApp.applicationIconImage).resizable().frame(width: 28, height: 28)
        if model.collapsed {
          Text(model.pending == nil ? "Nexus Assist" : "正在回复…").lineLimit(1)
          Spacer()
        } else {
          DraftEditor(text: $model.draft, submit: model.submit)
            .frame(height: 39)
            .overlay(alignment: .topLeading) {
              if model.draft.isEmpty {
                Text("给 Nexus 发消息").foregroundStyle(.secondary).allowsHitTesting(false)
              }
            }
        }
        Button { model.resize(small: !model.collapsed) } label: {
          Image(systemName: model.collapsed ? "chevron.down" : "minus")
        }.help(model.collapsed ? "展开" : "收起")
        if model.pending != nil {
          Button(action: model.stop) { Image(systemName: "stop.circle.fill").font(.title) }.help("停止生成")
        } else if !model.collapsed {
          Button(action: model.submit) { Image(systemName: "arrow.up.circle.fill").font(.title).foregroundStyle(Color.accentColor) }.help("发送")
        }
      }
      if !model.collapsed {
        Divider()
        HStack {
          Text(model.agent).font(.caption).lineLimit(1)
          Spacer()
          Button("在 Nexus 中查看 ↗", action: model.review).foregroundStyle(Color.accentColor)
          Button("关闭") { NSApp.terminate(nil) }.disabled(model.pending != nil)
        }
        ScrollView { Text(model.reply).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading) }
      }
    }
    .buttonStyle(.plain).padding(.horizontal, 16).padding(.vertical, 12)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background(.regularMaterial)
    .overlay(RoundedRectangle(cornerRadius: 16).stroke(
      LinearGradient(colors: [.cyan, .blue, .purple], startPoint: .leading, endPoint: .trailing), lineWidth: 2))
  }
}

private struct DraftEditor: NSViewRepresentable {
  @Binding var text: String
  let submit: () -> Void
  func makeCoordinator() -> Coordinator { Coordinator(self) }

  func makeNSView(context: Context) -> NSScrollView {
    let scroll = NSTextView.scrollableTextView()
    let editor = scroll.documentView as! NSTextView
    editor.isRichText = false
    editor.isAutomaticQuoteSubstitutionEnabled = false
    editor.drawsBackground = false
    editor.font = .systemFont(ofSize: 15)
    editor.textContainer?.lineFragmentPadding = 0
    editor.delegate = context.coordinator
    scroll.drawsBackground = false
    DispatchQueue.main.async { editor.window?.makeFirstResponder(editor) }
    return scroll
  }

  func updateNSView(_ view: NSScrollView, context: Context) {
    if let editor = view.documentView as? NSTextView, !editor.hasMarkedText(), editor.string != text {
      editor.string = text
    }
  }

  final class Coordinator: NSObject, NSTextViewDelegate {
    let owner: DraftEditor
    init(_ owner: DraftEditor) { self.owner = owner }
    func textDidChange(_ notification: Notification) {
      if let editor = notification.object as? NSTextView { owner.text = editor.string }
    }
    func textView(_ textView: NSTextView, doCommandBy selector: Selector) -> Bool {
      guard selector == #selector(NSResponder.insertNewline(_:)), !textView.hasMarkedText(),
            NSApp.currentEvent?.modifierFlags.contains(.shift) != true else { return false }
      owner.submit()
      return true
    }
  }
}
