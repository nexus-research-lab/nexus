// INPUT: Markdown as models write it, including unfinished streaming text.
// OUTPUT: a failure if syntax leaks into the card or its height is too small.
// POS: offline regression, run by test-macos-assist.sh.
import AppKit
import SwiftUI
import WebKit

@main
struct ReplyCheck {
  @MainActor static func main() {
    _ = NSApplication.shared
    let blocks = ReplyBlock.parse("简单说：\n\n- **操作应用**：点、输入\n  接着写\n  - 子项\n1. 第一\n## 标题\n```html\n<b>**原样**</b>\n```\n2 * 3 * 4")
    precondition(blocks.map(\.kind) == [.paragraph, .item(marker: "•", level: 0), .item(marker: "•", level: 1),
                                        .item(marker: "1.", level: 0), .heading, .html, .paragraph], "\(blocks)")
    precondition(String(blocks[1].inline.characters) == "操作应用：点、输入\n接着写")
    precondition(blocks[5].text == "<b>**原样**</b>")
    precondition(String(blocks[6].inline.characters) == "2 * 3 * 4")
    precondition(ReplyBlock.parse("写到一半 **还没").count == 1 && ReplyBlock.parse("```\nlet a").last?.kind == .code)
    precondition(String(ReplyBlock.parse("<b>粗</b><br>`<b>x</b>`")[0].inline.characters).hasPrefix("粗\n"))
    precondition(ReplyBlock.parse("看：\n<!DOCTYPE html><html><p>a</p></html>\n好").map(\.kind) == [.paragraph, .html, .paragraph])
    precondition(ReplyBlock.parse("```html\n<p>还没写完").map(\.kind) == [.code])
    let one = ReplyText.height("一行", width: 400)
    precondition(one > 14 && one < 30 && ReplyText.height("一行\n\n- 二\n- 三", width: 400) > one * 3)
    checkPage()
    print("Reply Markdown and height are correct")
  }

  // The preview must look right while its scripts and requests stay dead.
  @MainActor static func checkPage() {
    let page = StaticPage(html: """
      <!DOCTYPE html><html><head><style>h1{color:rgb(1,2,3)}</style><meta http-equiv="refresh" content="0;url=https://example.com"></head>
      <body><h1>好</h1><script>document.title='ran'</script><img src="x" onerror="document.title='ran'"></body></html>
      """)
    let host = NSHostingView(rootView: page.frame(width: 300, height: 200))
    let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 300, height: 200), styleMask: .borderless, backing: .buffered, defer: false)
    window.contentView = host
    host.layoutSubtreeIfNeeded()
    func find(_ view: NSView) -> WKWebView? { view as? WKWebView ?? view.subviews.lazy.compactMap(find).first }
    func wait(_ seconds: Double) { RunLoop.main.run(until: Date().addingTimeInterval(seconds)) }
    guard let web = find(host) else { fatalError("no page view") }
    var result = ""
    for _ in 0..<50 where !result.hasPrefix("rgb(1, 2, 3)") {
      wait(0.1)
      web.evaluateJavaScript("(h => h ? getComputedStyle(h).color + document.title : '')(document.querySelector('h1'))") { value, _ in
        result = value as? String ?? ""
      }
    }
    wait(1)
    precondition(result == "rgb(1, 2, 3)" && web.url?.absoluteString == "about:blank", "\(result) \(String(describing: web.url))")
  }
}
