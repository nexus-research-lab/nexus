// INPUT: bound chat, local draft, pending turn and latest reply.
// OUTPUT: an editable composer, compact status or expandable response.
// POS: native companion chrome. Text editing and composition stay in AppKit.
import AppKit
import SwiftUI

struct AssistPanel: View {
  @ObservedObject var model: Assistant
  @Environment(\.colorScheme) private var scheme
  @Environment(\.colorSchemeContrast) private var contrast
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var editorFocus = 0

  private var paper: Color { scheme == .dark ? Color(white: 0.13) : .white }
  private var ink: Color { scheme == .dark ? .white : Color(red: 0.12, green: 0.13, blue: 0.18) }
  private var edge: LinearGradient {
    LinearGradient(colors: contrast == .increased ? [.primary, .primary] : [
      Color(red: 0.27, green: 0.74, blue: 0.96),
      Color(red: 0.38, green: 0.50, blue: 1),
      Color(red: 0.70, green: 0.43, blue: 1),
    ], startPoint: .leading, endPoint: .trailing)
  }

  private var accent: Color {
    scheme == .dark ? Color(red: 0.58, green: 0.73, blue: 1) : Color(red: 0.32, green: 0.28, blue: 0.87)
  }

  var body: some View {
    let shape = RoundedRectangle(cornerRadius: model.collapsed ? 22 : 28)
    VStack(spacing: 0) {
      HStack(spacing: 8) {
        if model.collapsed {
          Button { model.resize(small: false) } label: {
            HStack(spacing: 8) {
              logo
              Text(model.pending != nil ? "正在回复…" : model.reply.isEmpty ? "Nexus Assist" : "查看回复")
                .font(.system(size: 13, weight: .medium)).lineLimit(1)
              Spacer(minLength: 0)
              Image(systemName: "chevron.down").foregroundStyle(.secondary)
            }.contentShape(Rectangle())
          }.help("展开")
        } else {
          logo.overlay {
            Menu {
              Text(model.recipient)
              Button("在 Nexus 中查看", action: model.review)
              Button("收起助手") { model.resize(small: true) }
              Button("关闭助手") { NSApp.terminate(nil) }.disabled(model.pending != nil)
            } label: {
              Color.clear
            }.menuStyle(.borderlessButton).menuIndicator(.hidden)
              .accessibilityLabel("更多操作").help("更多操作")
          }
          DraftEditor(text: $model.draft, focus: editorFocus, submit: model.submit)
            .frame(height: model.editorHeight)
            .help(model.pending == nil ? "回车发送，Shift + 回车换行" : "可以继续输入，等本轮结束后再发送")
            .overlay(alignment: .leading) {
              if model.draft.isEmpty {
                Text(model.agent.hasPrefix("Nexus Assist · ") ? "想在电脑上做什么？" : "发给 " + model.agent + "…")
                  .font(.system(size: 15)).foregroundStyle(.secondary).lineLimit(1).allowsHitTesting(false)
              }
            }
          Button { model.resize(small: true) } label: {
            Image(systemName: "minus").font(.system(size: 13, weight: .medium))
              .frame(width: 28, height: 32).contentShape(Rectangle())
          }.accessibilityLabel("收起助手").help("收起助手")
        }
        if model.pending != nil {
          Button(action: model.stop) {
            Image(systemName: "stop.fill").font(.system(size: 12))
              .foregroundStyle(paper)
              .frame(width: model.collapsed ? 30 : 36, height: model.collapsed ? 30 : 36).background(ink, in: Circle())
          }.help("停止生成").accessibilityLabel("停止生成")
        } else if !model.collapsed {
          let empty = model.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
          Button(action: model.submit) {
            Image(systemName: "arrow.up").font(.system(size: 16, weight: .semibold))
              .foregroundStyle(.white)
              .frame(width: 36, height: 36)
              .background(empty ? Color(white: 0.55) : Color(red: 0.32, green: 0.28, blue: 0.87), in: Circle())
          }.disabled(empty).help("发送").accessibilityLabel("发送")
        }
      }
      .padding(.horizontal, model.collapsed ? 8 : 11)
      .frame(height: model.barHeight)
      .background(paper, in: shape)
      .clipShape(shape)
      .overlay(shape.strokeBorder(edge, lineWidth: 1.8))
      if !model.collapsed {
        if model.thinking {
          ThinkingIndicator(tint: accent)
            .frame(width: 52, height: 28)
            .background(paper, in: Capsule())
            .overlay(Capsule().strokeBorder(Color.secondary.opacity(0.18)))
            .padding(.top, 10)
        } else if !model.reply.isEmpty {
          replyCard.padding(.horizontal, 5).padding(.top, 14)
        }
      }
    }
    .buttonStyle(.plain)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
  }

  private var replyCard: some View {
    let shape = RoundedRectangle(cornerRadius: 20, style: .continuous)
    return VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: 6) {
        Image(systemName: model.failed ? "exclamationmark.circle" : "bubble.left")
          .foregroundStyle(model.failed ? Color.orange : .secondary)
        Text(model.recipient).lineLimit(1).foregroundStyle(.secondary)
        Spacer()
        Button(action: model.review) {
          HStack(spacing: 4) {
            Text("Nexus 会话")
            Image(systemName: "arrow.up.right")
          }
        }.foregroundStyle(accent)
        if model.pending == nil {
          Button(action: model.dismissReply) {
            Image(systemName: "xmark").frame(width: 22, height: 24).contentShape(Rectangle())
          }.foregroundStyle(.secondary).help("隐藏回复").accessibilityLabel("隐藏回复")
        }
      }.font(.system(size: 12, weight: .medium)).frame(height: 49)
      ScrollView {
        Text(model.reply).font(.system(size: 14)).foregroundStyle(ink).textSelection(.enabled)
          .frame(maxWidth: .infinity, alignment: .leading)
      }
      if model.offersFollowUp {
        HStack(spacing: 8) {
          followUp("展开讲讲", primary: true)
          followUp("整理成要点", primary: false)
        }.padding(.top, 10)
      }
    }
    .padding(.horizontal, 18).padding(.bottom, 16)
    .background(paper, in: shape)
    .overlay(shape.strokeBorder(Color.secondary.opacity(contrast == .increased ? 0.75 : 0.18)))
  }

  private func followUp(_ text: String, primary: Bool) -> some View {
    Button {
      model.draft = text
      editorFocus += 1
    } label: {
      Text(text).font(.system(size: 13, weight: .medium))
        .foregroundStyle(primary ? paper : accent)
        .padding(.horizontal, 13).frame(height: 32)
        .background(primary ? ink : accent.opacity(0.10), in: Capsule())
    }.help("填入输入框，确认后发送")
  }

  private static func mascot(_ pose: String) -> NSImage {
    guard let url = Bundle.main.url(forResource: "nexus-mascot-" + pose, withExtension: "png"),
          let image = NSImage(contentsOf: url) else {
      return NSImage(systemSymbolName: "sparkles", accessibilityDescription: nil) ?? NSImage()
    }
    return image
  }

  private static let greeting = mascot("front-wave")
  private static let typing = mascot("right-profile")

  // Show the character peeking over the edge of the bar, without the app icon tile.
  private var logo: some View {
    let compact = model.collapsed
    let working = model.pending != nil || !model.draft.isEmpty
    return Image(nsImage: working ? Self.typing : Self.greeting)
      .resizable().interpolation(.high).antialiased(true)
      .frame(width: compact ? 45 : 57, height: compact ? 60 : 76)
      .offset(y: compact ? 11 : 13)
      .frame(width: compact ? 37 : 46, height: compact ? 44 : 56)
      .clipped()
      .animation(reduceMotion ? nil : .easeInOut(duration: 0.16), value: working)
      .accessibilityHidden(true)
  }
}

private struct ThinkingIndicator: View {
  let tint: Color
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var raised = false

  var body: some View {
    HStack(spacing: 4) {
      ForEach(0..<3, id: \.self) { index in
        Circle().fill(tint).frame(width: 5, height: 5)
          .offset(y: reduceMotion ? 0 : raised ? -2 : 2)
          .animation(reduceMotion ? nil : .easeInOut(duration: 0.42)
            .repeatForever().delay(Double(index) * 0.12), value: raised)
      }
    }
    .accessibilityElement(children: .ignore).accessibilityLabel("正在思考")
    .onAppear { raised = true }
  }
}

private struct DraftEditor: NSViewRepresentable {
  @Binding var text: String
  let focus: Int
  let submit: () -> Void
  func makeCoordinator() -> Coordinator { Coordinator(self) }

  func makeNSView(context: Context) -> NSScrollView {
    let scroll = NSTextView.scrollableTextView()
    let editor = scroll.documentView as! NSTextView
    editor.isRichText = false
    editor.isAutomaticQuoteSubstitutionEnabled = false
    editor.drawsBackground = false
    editor.font = .systemFont(ofSize: 15)
    editor.setAccessibilityLabel("给 Nexus 发消息")
    editor.textContainerInset = NSSize(width: 0, height: 1)
    editor.textContainer?.lineFragmentPadding = 0
    editor.delegate = context.coordinator
    scroll.drawsBackground = false
    DispatchQueue.main.async { editor.window?.makeFirstResponder(editor) }
    return scroll
  }

  func updateNSView(_ view: NSScrollView, context: Context) {
    guard let editor = view.documentView as? NSTextView, !editor.hasMarkedText() else { return }
    if editor.string != text { editor.string = text }
    if context.coordinator.owner.focus != focus {
      editor.window?.makeFirstResponder(editor)
      editor.setSelectedRange(NSRange(location: text.utf16.count, length: 0))
    }
    context.coordinator.owner = self
  }

  final class Coordinator: NSObject, NSTextViewDelegate {
    var owner: DraftEditor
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
