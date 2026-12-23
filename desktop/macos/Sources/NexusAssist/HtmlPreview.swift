// INPUT: an HTML fragment or page written by the model.
// OUTPUT: its static appearance, with the source one click away.
// POS: untrusted content. No scripts, no network, no stored data, no navigation.
import SwiftUI
import WebKit

struct HtmlPreview: View {
  let html: String
  static let height: CGFloat = 240
  @State private var source = false

  var body: some View {
    let shape = RoundedRectangle(cornerRadius: 10, style: .continuous)
    VStack(spacing: 0) {
      HStack(spacing: 4) {
        tab("预览", selected: !source) { source = false }
        tab("代码", selected: source) { source = true }
        Spacer()
      }.padding(.horizontal, 6).frame(height: 32)
      Divider()
      if source {
        ScrollView {
          Text(html).font(.system(size: 12, design: .monospaced))
            .frame(maxWidth: .infinity, alignment: .leading).padding(10)
        }
      } else {
        StaticPage(html: html).background(Color.white).accessibilityLabel("网页预览")
      }
    }
    .frame(height: Self.height)
    .background(Color.primary.opacity(0.04)).clipShape(shape)
    .overlay(shape.strokeBorder(Color.secondary.opacity(0.22)))
  }

  private func tab(_ title: String, selected: Bool, action: @escaping () -> Void) -> some View {
    Button(action: action) {
      Text(title).font(.system(size: 12, weight: selected ? .semibold : .regular))
        .foregroundStyle(selected ? .primary : .secondary)
        .padding(.horizontal, 8).frame(height: 22).contentShape(Rectangle())
        .background(Color.primary.opacity(selected ? 0.08 : 0), in: RoundedRectangle(cornerRadius: 6, style: .continuous))
    }.buttonStyle(.plain).accessibilityAddTraits(selected ? .isSelected : [])
  }
}

struct StaticPage: NSViewRepresentable {
  let html: String

  // Policies only add up, so markup in the page cannot loosen this one.
  static func page(_ html: String) -> String {
    "<!doctype html><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; "
      + "style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'; base-uri 'none'\">"
      + "<meta http-equiv=\"x-dns-prefetch-control\" content=\"off\">"
      + "<style>body{font:14px -apple-system,sans-serif}</style>" + html
  }

  @MainActor static func makeView() -> WKWebView {
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .nonPersistent()
    configuration.defaultWebpagePreferences.allowsContentJavaScript = false
    configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
    let view = WKWebView(frame: .zero, configuration: configuration)
    // Pages are written for a window, the card is narrower.
    view.pageZoom = 0.8
    return view
  }

  func makeCoordinator() -> Coordinator { Coordinator() }
  func makeNSView(context: Context) -> WKWebView {
    let view = Self.makeView()
    view.navigationDelegate = context.coordinator
    return view
  }
  func updateNSView(_ view: WKWebView, context: Context) {
    guard context.coordinator.shown != html else { return }
    context.coordinator.shown = html
    context.coordinator.loading = true
    view.loadHTMLString(Self.page(html), baseURL: nil)
  }

  final class Coordinator: NSObject, WKNavigationDelegate {
    var shown: String?
    var loading = false

    // Only the page handed over above may load. Links, refreshes and frames stay put.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
      let own = loading && action.targetFrame?.isMainFrame == true && action.request.url?.absoluteString == "about:blank"
      loading = false
      decisionHandler(own ? .allow : .cancel)
    }
  }
}
