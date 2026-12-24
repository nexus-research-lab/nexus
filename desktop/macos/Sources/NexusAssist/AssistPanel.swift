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
          Button {
            model.resize(small: false)
            editorFocus += 1
          } label: {
            HStack(spacing: 8) {
              logo
              Text(model.working ? model.status ?? "正在思考…" : model.pending != nil ? "正在回复…" : model.reply.isEmpty ? "Nexus Assist" : "查看回复")
                .font(.system(size: 13, weight: .medium)).foregroundStyle(ink).lineLimit(1).truncationMode(.tail)
              Spacer(minLength: 0)
              if !model.working { Image(systemName: "chevron.down").foregroundStyle(.secondary) }
            }.contentShape(Rectangle())
          }.help(model.working ? "点击可输入新的指示" : "展开")
        } else {
          logo.help("按住可拖动")
          DraftEditor(text: $model.draft, placeholder: model.dedicated ? "想在电脑上做什么？" : "发给 " + model.agent + "…",
                      focus: editorFocus, submit: model.submit)
            .frame(height: model.editorHeight)
            .help(model.pending == nil ? "回车发送，Shift + 回车换行" : model.dedicated ? "回车发送，立即改变接下来的操作" : "可以继续输入，等本轮结束后再发送")
          Menu {
            Button("查看会话记录", action: model.review)
            Button("关闭助手") { NSApp.terminate(nil) }.disabled(model.pending != nil)
          } label: {
            Image(systemName: "ellipsis").font(.system(size: 13, weight: .medium))
          }
          .menuStyle(.button).menuIndicator(.hidden).buttonStyle(HoverIcon(width: 28, height: 32))
          .fixedSize().accessibilityLabel("更多操作").help("更多操作")
          Button { model.resize(small: true) } label: {
            Image(systemName: "minus").font(.system(size: 13, weight: .medium))
          }.buttonStyle(HoverIcon(width: 28, height: 32)).accessibilityLabel("收起助手").help("收起助手")
        }
        if model.pending != nil {
          Button(action: model.stop) {
            Image(systemName: "stop.fill").font(.system(size: 12))
              .foregroundStyle(paper)
              .frame(width: model.collapsed ? 30 : 36, height: model.collapsed ? 30 : 36).background(ink, in: Circle())
          }.help("停止生成").accessibilityLabel("停止生成")
        }
        let empty = model.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        if !model.collapsed && (model.pending == nil || model.dedicated && !empty) {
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
        } else if let status = model.status {
          Text(status).font(.system(size: 12, weight: .medium)).foregroundStyle(ink)
            .lineLimit(1).truncationMode(.tail)
            .padding(.horizontal, 12).frame(height: 28)
            .background(paper, in: Capsule())
            .overlay(Capsule().strokeBorder(Color.secondary.opacity(0.18)))
            .padding(.horizontal, 12).padding(.top, 10)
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
            Text("会话记录")
            Image(systemName: "arrow.up.right")
          }
        }.foregroundStyle(accent)
        Button(action: model.dismissReply) {
          Image(systemName: "xmark")
        }.buttonStyle(HoverIcon(width: 24, height: 24)).foregroundStyle(.secondary).help("关闭卡片").accessibilityLabel("关闭卡片")
      }.font(.system(size: 12, weight: .medium)).frame(height: 49)
      ScrollView {
        ReplyText(model.reply).foregroundStyle(ink)
          .padding(.bottom, model.replyOverflows ? 18 : 0)
      }
      .scrollIndicators(model.replyOverflows ? .automatic : .never)
      .mask {
        // Longer replies fade out, so the edge reads as "scroll for more".
        VStack(spacing: 0) {
          Color.black
          LinearGradient(colors: [.black, model.replyOverflows ? .clear : .black], startPoint: .top, endPoint: .bottom)
            .frame(height: 22)
        }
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

private struct HoverIcon: ButtonStyle {
  let width: CGFloat
  let height: CGFloat
  func makeBody(configuration: Configuration) -> some View {
    Surface(configuration: configuration, width: width, height: height)
  }

  private struct Surface: View {
    let configuration: Configuration
    let width: CGFloat
    let height: CGFloat
    @State private var hovering = false
    var body: some View {
      configuration.label.frame(width: width, height: height).contentShape(Rectangle())
        .background(Color.primary.opacity(configuration.isPressed ? 0.16 : hovering ? 0.09 : 0),
                    in: RoundedRectangle(cornerRadius: 8, style: .continuous))
        .onHover { hovering = $0 }
    }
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
