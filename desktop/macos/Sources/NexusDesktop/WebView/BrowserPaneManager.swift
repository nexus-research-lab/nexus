// INPUT: 主 WebView 宿主、桌面桥接发起的 browser.* 指令与视口 CSS 坐标矩形。
// OUTPUT: 与主会话 cookie/桥接严格隔离的子 WKWebView 窗格集合及导航状态事件回传。
// POS: macOS 工作台内置原生浏览器窗格管理器；仅允许 http/https，子视图不注入任何 Nexus 桥接脚本。

import AppKit
import WebKit

final class BrowserPaneManager: NSObject, WKNavigationDelegate, WKUIDelegate {
  private final class PaneEntry {
    let paneID: String
    let webView: WKWebView
    var cssBounds: CGRect
    var isVisible: Bool
    var lastFailedURL: String?
    var observations: [NSKeyValueObservation] = []

    init(paneID: String, webView: WKWebView, cssBounds: CGRect, isVisible: Bool) {
      self.paneID = paneID
      self.webView = webView
      self.cssBounds = cssBounds
      self.isVisible = isVisible
    }
  }

  private weak var hostWebView: WKWebView?
  private var panes: [String: PaneEntry] = [:]

  func attach(hostWebView: WKWebView) {
    self.hostWebView = hostWebView
  }

  deinit {
    destroyAll()
  }

  static func validatedBrowserURL(_ raw: String) -> URL? {
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty,
          let url = URL(string: trimmed),
          let scheme = url.scheme?.lowercased(),
          scheme == "http" || scheme == "https",
          let host = url.host,
          !host.isEmpty else {
      return nil
    }
    return url
  }

  /// 将浏览器视口左上角原点的 CSS 矩形转换为 AppKit 非翻转坐标系下的 NSRect，并裁剪到主 WebView 范围内。
  static func appKitFrame(forCSSBounds cssBounds: CGRect, hostFrame: CGRect) -> NSRect {
    let safeHostWidth = max(0, hostFrame.size.width)
    let safeHostHeight = max(0, hostFrame.size.height)
    let clampedX = max(0, min(cssBounds.origin.x, safeHostWidth))
    let clampedY = max(0, min(cssBounds.origin.y, safeHostHeight))
    let clampedWidth = max(0, min(cssBounds.size.width, safeHostWidth - clampedX))
    let clampedHeight = max(0, min(cssBounds.size.height, safeHostHeight - clampedY))
    let flippedY = hostFrame.maxY - clampedY - clampedHeight
    return NSRect(
      x: hostFrame.minX + clampedX,
      y: flippedY,
      width: clampedWidth,
      height: clampedHeight
    )
  }

  func createPane(paneID: String, rawURL: String, cssBounds: CGRect) throws {
    guard !paneID.isEmpty, let url = Self.validatedBrowserURL(rawURL) else {
      throw BrowserPaneError.invalidURL
    }
    guard let hostWebView, let superview = hostWebView.superview else {
      throw BrowserPaneError.hostUnavailable
    }

    if let existing = panes[paneID] {
      existing.lastFailedURL = nil
      existing.cssBounds = cssBounds
      applyFrame(for: existing, hostWebView: hostWebView)
      existing.webView.load(URLRequest(url: url))
      return
    }

    let configuration = WKWebViewConfiguration()
    // 使用独立非持久数据存储且不注册任何 WKScriptMessageHandler，杜绝向外部页面泄露 Nexus 本地会话凭据。
    configuration.websiteDataStore = .nonPersistent()
    configuration.userContentController = WKUserContentController()
    configuration.preferences.javaScriptCanOpenWindowsAutomatically = false

    let frame = Self.appKitFrame(forCSSBounds: cssBounds, hostFrame: hostWebView.frame)
    let childWebView = WKWebView(frame: frame, configuration: configuration)
    childWebView.translatesAutoresizingMaskIntoConstraints = true
    childWebView.navigationDelegate = self
    childWebView.uiDelegate = self
    childWebView.allowsBackForwardNavigationGestures = true
    childWebView.isHidden = frame.width <= 0 || frame.height <= 0

    superview.addSubview(childWebView, positioned: .above, relativeTo: hostWebView)

    let entry = PaneEntry(
      paneID: paneID,
      webView: childWebView,
      cssBounds: cssBounds,
      isVisible: !childWebView.isHidden
    )
    installObservers(for: entry)
    panes[paneID] = entry
    childWebView.load(URLRequest(url: url))
    emitState(for: entry)
  }

  func navigate(paneID: String, rawURL: String) throws {
    guard let url = Self.validatedBrowserURL(rawURL) else {
      throw BrowserPaneError.invalidURL
    }
    guard let entry = panes[paneID] else {
      throw BrowserPaneError.paneNotFound
    }
    entry.lastFailedURL = nil
    entry.webView.load(URLRequest(url: url))
  }

  func setBounds(paneID: String, cssBounds: CGRect) {
    guard let entry = panes[paneID], let hostWebView else {
      return
    }
    entry.cssBounds = cssBounds
    applyFrame(for: entry, hostWebView: hostWebView)
  }

  func setVisible(paneID: String, visible: Bool) {
    guard let entry = panes[paneID] else {
      return
    }
    entry.isVisible = visible
    let hasArea = entry.webView.frame.width > 0 && entry.webView.frame.height > 0
    entry.webView.isHidden = !(visible && hasArea)
  }

  func goBack(paneID: String) {
    guard let entry = panes[paneID], entry.webView.canGoBack else {
      return
    }
    entry.lastFailedURL = nil
    entry.webView.goBack()
  }

  func goForward(paneID: String) {
    guard let entry = panes[paneID], entry.webView.canGoForward else {
      return
    }
    entry.lastFailedURL = nil
    entry.webView.goForward()
  }

  func reload(paneID: String) {
    guard let entry = panes[paneID] else {
      return
    }
    entry.lastFailedURL = nil
    entry.webView.reload()
  }

  func stop(paneID: String) {
    panes[paneID]?.webView.stopLoading()
  }

  func clearData(paneID: String) {
    guard let entry = panes[paneID] else {
      return
    }
    entry.webView.configuration.websiteDataStore.removeData(
      ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(),
      modifiedSince: .distantPast
    ) { [weak entry] in
      DispatchQueue.main.async {
        entry?.webView.reload()
      }
    }
  }

  func destroyPane(paneID: String) {
    guard let entry = panes.removeValue(forKey: paneID) else {
      return
    }
    teardown(entry)
  }

  func destroyAll() {
    let entries = Array(panes.values)
    panes.removeAll()
    for entry in entries {
      teardown(entry)
    }
  }

  // MARK: - WKNavigationDelegate

  func webView(
    _ webView: WKWebView,
    decidePolicyFor navigationAction: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    guard let url = navigationAction.request.url else {
      decisionHandler(.cancel)
      return
    }
    let scheme = url.scheme?.lowercased() ?? ""
    if scheme == "http" || scheme == "https" || url.absoluteString == "about:blank" {
      decisionHandler(.allow)
      return
    }
    decisionHandler(.cancel)
  }

  func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
    if let entry = panes.values.first(where: { $0.webView === webView }) {
      entry.lastFailedURL = nil
    }
  }

  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
    handleNavigationError(webView: webView, error: error)
  }

  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    handleNavigationError(webView: webView, error: error)
  }

  // MARK: - WKUIDelegate

  func webView(
    _ webView: WKWebView,
    createWebViewWith configuration: WKWebViewConfiguration,
    for navigationAction: WKNavigationAction,
    windowFeatures: WKWindowFeatures
  ) -> WKWebView? {
    if let url = navigationAction.request.url,
       let validated = Self.validatedBrowserURL(url.absoluteString) {
      webView.load(URLRequest(url: validated))
    }
    return nil
  }

  // MARK: - Private helpers

  private func applyFrame(for entry: PaneEntry, hostWebView: WKWebView) {
    let frame = Self.appKitFrame(forCSSBounds: entry.cssBounds, hostFrame: hostWebView.frame)
    entry.webView.frame = frame
    let hasArea = frame.width > 0 && frame.height > 0
    entry.webView.isHidden = !(entry.isVisible && hasArea)
  }

  private func installObservers(for entry: PaneEntry) {
    let emit: () -> Void = { [weak self, weak entry] in
      guard let self, let entry else { return }
      self.emitState(for: entry)
    }
    entry.observations = [
      entry.webView.observe(\.url, options: [.new]) { _, _ in emit() },
      entry.webView.observe(\.title, options: [.new]) { _, _ in emit() },
      entry.webView.observe(\.canGoBack, options: [.new]) { _, _ in emit() },
      entry.webView.observe(\.canGoForward, options: [.new]) { _, _ in emit() },
      entry.webView.observe(\.isLoading, options: [.new]) { _, _ in emit() },
    ]
  }

  private func teardown(_ entry: PaneEntry) {
    for observation in entry.observations {
      observation.invalidate()
    }
    entry.observations.removeAll()
    entry.webView.navigationDelegate = nil
    entry.webView.uiDelegate = nil
    entry.webView.stopLoading()
    entry.webView.removeFromSuperview()
  }

  private func handleNavigationError(webView: WKWebView, error: Error) {
    let nsError = error as NSError
    if (nsError.domain == NSURLErrorDomain && nsError.code == NSURLErrorCancelled)
      || (nsError.domain == "WebKitErrorDomain" && nsError.code == 102) {
      return
    }
    guard let entry = panes.values.first(where: { $0.webView === webView }) else {
      return
    }
    let failingURL = (nsError.userInfo[NSURLErrorFailingURLStringErrorKey] as? String)
      ?? (nsError.userInfo[NSURLErrorFailingURLErrorKey] as? URL)?.absoluteString
    entry.lastFailedURL = failingURL
    emitState(for: entry, errorMessage: error.localizedDescription, overrideURL: failingURL)
  }

  private func emitState(for entry: PaneEntry, errorMessage: String? = nil, overrideURL: String? = nil) {
    guard let hostWebView else {
      return
    }
    // 临时导航失败后 WKWebView.url 仍停留在旧页面；优先保留失败目标地址，避免地址栏被覆盖回旧 URL。
    let effectiveURL = overrideURL ?? entry.lastFailedURL ?? entry.webView.url?.absoluteString ?? ""
    let effectiveTitle = (overrideURL != nil || entry.lastFailedURL != nil) ? "" : (entry.webView.title ?? "")
    var payload: [String: Any] = [
      "pane_id": entry.paneID,
      "url": effectiveURL,
      "title": effectiveTitle,
      "can_go_back": entry.webView.canGoBack,
      "can_go_forward": entry.webView.canGoForward,
      "is_loading": entry.webView.isLoading,
    ]
    if let errorMessage, !errorMessage.isEmpty {
      payload["error"] = errorMessage
    }
    guard let data = try? JSONSerialization.data(withJSONObject: payload),
          let json = String(data: data, encoding: .utf8) else {
      return
    }
    let script = "window.dispatchEvent(new CustomEvent('nexus:desktop-browser-state', { detail: \(json) }));"
    DispatchQueue.main.async { [weak hostWebView] in
      hostWebView?.evaluateJavaScript(script, completionHandler: nil)
    }
  }
}

enum BrowserPaneError: LocalizedError {
  case invalidURL
  case hostUnavailable
  case paneNotFound

  var errorDescription: String? {
    switch self {
    case .invalidURL:
      return "仅支持 http 或 https 链接。"
    case .hostUnavailable:
      return "桌面主窗口尚未就绪。"
    case .paneNotFound:
      return "找不到对应的内置浏览器窗格。"
    }
  }
}
