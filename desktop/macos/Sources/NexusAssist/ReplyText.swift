// INPUT: a short model reply in Markdown, possibly still streaming.
// OUTPUT: readable paragraphs, lists, headings and code, plus their exact height.
// POS: display only. Unknown syntax stays visible as plain text.
import SwiftUI

struct ReplyBlock: Equatable {
  enum Kind: Equatable { case paragraph, heading, code, html, item(marker: String, level: Int) }
  let kind: Kind
  let text: String

  static func parse(_ source: String) -> [ReplyBlock] {
    var blocks: [ReplyBlock] = []
    var open: [String] = []
    var code: [String]?
    var language = ""
    func flush() {
      if !open.isEmpty { blocks.append(.init(kind: .paragraph, text: open.joined(separator: "\n"))) }
      open = []
    }
    for line in fencePages(source).components(separatedBy: "\n") {
      let trimmed = line.trimmingCharacters(in: .whitespaces)
      if trimmed.hasPrefix("```") {
        if let lines = code {
          let kind: Kind = ["html", "htm", "svg"].contains(language) ? .html : .code
          blocks.append(.init(kind: kind, text: lines.joined(separator: "\n")))
          code = nil
        } else {
          flush()
          code = []
          language = trimmed.dropFirst(3).lowercased().trimmingCharacters(in: .whitespaces)
        }
        continue
      }
      if code != nil { code?.append(line); continue }
      if trimmed.isEmpty { flush(); continue }
      if let match = trimmed.firstMatch(of: #/^\#{1,6}\s+(.+)$/#) {
        flush()
        blocks.append(.init(kind: .heading, text: String(match.1)))
      } else if let match = trimmed.firstMatch(of: #/^([-*+•]|\d{1,3}[.)])\s+(.*)$/#) {
        flush()
        let indent = line.prefix { $0 == " " || $0 == "\t" }.reduce(0) { $0 + ($1 == "\t" ? 2 : 1) }
        let marker = match.1.first?.isNumber == true ? String(match.1) : "•"
        blocks.append(.init(kind: .item(marker: marker, level: min(indent / 2, 3)), text: String(match.2)))
      } else if open.isEmpty, line.first == " ", case .item(let marker, let level)? = blocks.last?.kind {
        // An indented line continues the item above it.
        let last = blocks.removeLast()
        blocks.append(.init(kind: .item(marker: marker, level: level), text: last.text + "\n" + trimmed))
      } else {
        open.append(trimmed)
      }
    }
    flush()
    if let code, !code.isEmpty { blocks.append(.init(kind: .code, text: code.joined(separator: "\n"))) }
    return blocks
  }

  // A whole page is sometimes sent without a fence.
  private static func fencePages(_ source: String) -> String {
    guard !source.contains("```"),
          let page = source.firstRange(of: #/(?i)(<!doctype html|<html[\s>])[\s\S]*<\/html>/#) else { return source }
    return source[..<page.lowerBound] + "\n```html\n" + source[page] + "\n```\n" + source[page.upperBound...]
  }

  // Simple tags that models mix into prose, written as the Markdown they stand for.
  private var prose: String {
    guard text.contains("<") else { return text }
    return text.replacing(#/(?i)<br\s*\/?>/#, with: "\n")
      .replacing(#/(?i)<(b|strong)>([^<]+)<\/\1>/#) { "**\($0.2)**" }
      .replacing(#/(?i)<(i|em)>([^<]+)<\/\1>/#) { "*\($0.2)*" }
      .replacing(#/(?i)<(code|kbd)>([^<]+)<\/\1>/#) { "`\($0.2)`" }
  }

  var inline: AttributedString {
    (try? AttributedString(markdown: prose, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)))
      ?? AttributedString(text)
  }

  var isItem: Bool { if case .item = kind { true } else { false } }
}

struct ReplyText: View {
  let blocks: [ReplyBlock]
  init(_ source: String) { blocks = ReplyBlock.parse(source) }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      ForEach(Array(blocks.enumerated()), id: \.offset) { index, block in
        row(block).padding(.top, index == 0 ? 0 : block.isItem && blocks[index - 1].isItem ? 6 : 10)
      }
    }
    .font(.system(size: 14)).lineSpacing(3)
    .textSelection(.enabled)
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  @ViewBuilder private func row(_ block: ReplyBlock) -> some View {
    switch block.kind {
    case .paragraph: line(block)
    case .heading: line(block).font(.system(size: 14, weight: .semibold))
    case .html: HtmlPreview(html: block.text)
    case .code:
      Text(block.text).font(.system(size: 12, design: .monospaced)).fixedSize(horizontal: false, vertical: true)
        .padding(10).frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.primary.opacity(0.06), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
    case .item(let marker, let level):
      HStack(alignment: .firstTextBaseline, spacing: 6) {
        Text(marker).foregroundStyle(.secondary).frame(minWidth: 12, alignment: .leading)
        line(block)
      }.padding(.leading, CGFloat(level) * 16)
    }
  }

  private func line(_ block: ReplyBlock) -> some View {
    Text(block.inline).fixedSize(horizontal: false, vertical: true)
  }

  @MainActor static func height(_ source: String, width: CGFloat) -> CGFloat {
    let view = NSHostingController(rootView: ReplyText(source).frame(width: width))
    return ceil(view.sizeThatFits(in: NSSize(width: width, height: .greatestFiniteMagnitude)).height)
  }
}
