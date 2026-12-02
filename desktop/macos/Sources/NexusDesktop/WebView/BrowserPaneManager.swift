// INPUT: 主 WebView 宿主、桌面桥接发起的 browser.* 指令（含 Agent 的 evaluate/screenshot 原语）与视口 CSS 坐标矩形。
// OUTPUT: 与主会话 cookie/桥接严格隔离的子 WKWebView 窗格集合、导航状态事件回传与异步脚本/截图结果。
// POS: macOS 工作台内置原生浏览器窗格管理器；仅允许 http/https，子视图不注册任何消息通道，只注入只读控制台缓冲脚本。

import AppKit
import WebKit

final class BrowserPaneManager: NSObject, WKNavigationDelegate, WKUIDelegate {
  private final class PaneEntry {
    let paneID: String
    let webView: WKWebView
    var cssBounds: CGRect
    var isVisible: Bool
    // 最近一次可见布局尺寸；窗格不在视口内时仍按它离屏布局，保证 Agent 读到的 DOM 有真实尺寸。
    var layoutSize: CGSize?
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
  // Agent 页面运行时所在的隔离脚本世界：共享 DOM，但与页面 JS 全局互不可见。
  private let agentContentWorld = WKContentWorld.world(name: "nexus-agent")

  /// 页面世界的控制台缓冲：只追加到页面自身可见的 Symbol 键上，不建立任何回传通道。
  static let consoleCaptureScript = """
  (() => {
    const key = Symbol.for("nexus.agent.console");
    if (globalThis[key]) return;
    const buffer = [];
    Object.defineProperty(globalThis, key, { value: buffer });
    const format = (value) => {
      if (typeof value === "string") return value;
      if (value instanceof Error) return value.stack || value.message;
      try { return JSON.stringify(value); } catch { return String(value); }
    };
    const push = (level, args) => {
      buffer.push({ level, text: args.map(format).join(" "), timestamp: Date.now() });
      if (buffer.length > 500) buffer.splice(0, buffer.length - 500);
    };
    for (const level of ["log", "info", "warn", "error", "debug"]) {
      const original = console[level];
      console[level] = function (...args) {
        try { push(level, args); } catch {}
        return original.apply(this, args);
      };
    }
    addEventListener("error", (event) => push("error", [event.message || "error"]));
    addEventListener("unhandledrejection", (event) => push("error", ["Unhandled rejection:", event.reason]));
  })();
  """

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

    // 幂等：Agent 中继与工作台视图都可能先创建同一窗格，已在该地址时不重载，避免打断进行中的页面。
    // 后到的零矩形（Agent 中继）不得覆盖视图已同步的真实矩形。
    if let existing = panes[paneID] {
      if cssBounds.width > 0 && cssBounds.height > 0 {
        existing.cssBounds = cssBounds
        applyFrame(for: existing, hostWebView: hostWebView)
      }
      if existing.webView.url?.absoluteString != url.absoluteString {
        existing.lastFailedURL = nil
        existing.webView.load(URLRequest(url: url))
      }
      emitState(for: existing)
      return
    }

    let configuration = WKWebViewConfiguration()
    // 使用独立非持久数据存储且不注册任何 WKScriptMessageHandler，杜绝向外部页面泄露 Nexus 本地会话凭据。
    configuration.websiteDataStore = .nonPersistent()
    let userContentController = WKUserContentController()
    userContentController.addUserScript(WKUserScript(
      source: Self.consoleCaptureScript,
      injectionTime: .atDocumentStart,
      forMainFrameOnly: true,
      in: .page
    ))
    configuration.userContentController = userContentController
    configuration.preferences.javaScriptCanOpenWindowsAutomatically = false

    let childWebView = WKWebView(frame: .zero, configuration: configuration)
    childWebView.translatesAutoresizingMaskIntoConstraints = true
    childWebView.navigationDelegate = self
    childWebView.uiDelegate = self
    childWebView.allowsBackForwardNavigationGestures = true

    superview.addSubview(childWebView, positioned: .above, relativeTo: hostWebView)

    let entry = PaneEntry(
      paneID: paneID,
      webView: childWebView,
      cssBounds: cssBounds,
      isVisible: cssBounds.width > 0 && cssBounds.height > 0
    )
    applyFrame(for: entry, hostWebView: hostWebView)
    installObservers(for: entry)
    panes[paneID] = entry
    childWebView.load(URLRequest(url: url))
    emitState(for: entry)
  }

  /// 在指定脚本世界执行异步函数体；脚本约定返回 JSON 字符串，原样作为 value 回传。
  func evaluate(
    paneID: String,
    script: String,
    world: String,
    completion: @escaping (Result<[String: Any], Error>) -> Void
  ) {
    guard let entry = panes[paneID] else {
      completion(.failure(BrowserPaneError.paneNotFound))
      return
    }
    let contentWorld: WKContentWorld = world == "page" ? .page : agentContentWorld
    entry.webView.callAsyncJavaScript(script, arguments: [:], in: nil, in: contentWorld) { result in
      switch result {
      case .success(let value):
        if let text = value as? String {
          completion(.success(["value": text]))
        } else {
          completion(.failure(BrowserPaneError.scriptResultNotString))
        }
      case .failure(let error):
        completion(.failure(BrowserPaneError.script(Self.scriptErrorMessage(error))))
      }
    }
  }

  /// 在视口 CSS 坐标投递一次原生左键单击。直接把 NSEvent 交给 WKWebView，页面收到 isTrusted 事件；
  /// 窗格隐藏或不在前台时同样有效，因此不抢用户焦点。WKWebView 是翻转坐标系，CSS 像素乘页面缩放即视图坐标。
  func click(paneID: String, x: Double, y: Double) throws {
    guard let entry = panes[paneID] else { throw BrowserPaneError.paneNotFound }
    let webView = entry.webView
    let scale = webView.pageZoom * webView.magnification
    let location = webView.convert(NSPoint(x: x * scale, y: y * scale), to: nil)
    // WebKit 在 mouseDown 时可能把自己设为第一响应者；Agent 的点击不应抢走用户正在输入的主界面焦点。
    let previousResponder = webView.window?.firstResponder
    defer {
      if let window = webView.window, let previousResponder, window.firstResponder !== previousResponder,
         !((previousResponder as? NSView)?.isDescendant(of: webView) ?? false) {
        window.makeFirstResponder(previousResponder)
      }
    }
    for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
      guard let event = NSEvent.mouseEvent(
        with: type, location: location, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
        windowNumber: webView.window?.windowNumber ?? 0, context: nil, eventNumber: 0, clickCount: 1, pressure: 1
      ) else { throw BrowserPaneError.inputFailed }
      if type == .leftMouseDown { webView.mouseDown(with: event) } else { webView.mouseUp(with: event) }
    }
  }

  /// 向窗格当前焦点投递一次原生按键；按键字段由服务端解析好（mac_key_code / mac_chars / modifiers）。
  /// Cmd 组合先临时把子窗格设为第一响应者再走 performKeyEquivalent，避免编辑命令误落到用户主窗口。
  func key(paneID: String, spec: [String: Any]) throws {
    guard let entry = panes[paneID] else { throw BrowserPaneError.paneNotFound }
    let webView = entry.webView
    let fields = Self.keyEventFields(spec)
    var events: [NSEvent] = []
    for type in [NSEvent.EventType.keyDown, .keyUp] {
      guard let event = NSEvent.keyEvent(
        with: type, location: .zero, modifierFlags: fields.flags, timestamp: ProcessInfo.processInfo.systemUptime,
        windowNumber: webView.window?.windowNumber ?? 0, context: nil, characters: fields.characters,
        charactersIgnoringModifiers: fields.ignoringModifiers, isARepeat: false, keyCode: fields.keyCode
      ) else { throw BrowserPaneError.inputFailed }
      events.append(event)
    }
    withFocusedWebView(webView) { focused in
      if focused, fields.flags.contains(.command), webView.performKeyEquivalent(with: events[0]) {
        return
      }
      webView.keyDown(with: events[0])
      webView.keyUp(with: events[1])
    }
  }

  /// 像输入法提交一样插入文本：页面收到 beforeinput/input，且不受键盘布局影响。
  func insertText(paneID: String, text: String) throws {
    guard let entry = panes[paneID] else { throw BrowserPaneError.paneNotFound }
    withFocusedWebView(entry.webView) { _ in
      entry.webView.insertText(text)
    }
  }

  /// 临时将子窗格设为第一响应者以接收编辑/输入事件，结束后恢复用户原有焦点。
  private func withFocusedWebView(_ webView: WKWebView, _ body: (Bool) -> Void) {
    guard let window = webView.window else {
      body(false)
      return
    }
    let previousResponder = window.firstResponder
    let alreadyFocused = (previousResponder as? NSView)?.isDescendant(of: webView) ?? false
    let focused = alreadyFocused || window.makeFirstResponder(webView)
    defer {
      if !alreadyFocused, let previousResponder, window.firstResponder !== previousResponder {
        window.makeFirstResponder(previousResponder)
      }
    }
    body(focused)
  }

  struct KeyEventFields: Equatable {
    var keyCode: UInt16
    var characters: String
    var ignoringModifiers: String
    var flags: NSEvent.ModifierFlags
  }

  /// mod 在 macOS 即 Cmd；Shift 改变 characters，非 Shift 组合键（如 Cmd+A）一律按小写字符投递。
  static func keyEventFields(_ spec: [String: Any]) -> KeyEventFields {
    var flags: NSEvent.ModifierFlags = []
    for modifier in spec["modifiers"] as? [String] ?? [] {
      switch modifier {
      case "mod", "meta": flags.insert(.command)
      case "ctrl": flags.insert(.control)
      case "alt": flags.insert(.option)
      case "shift": flags.insert(.shift)
      default: continue
      }
    }
    let base = spec["mac_chars"] as? String ?? ""
    let keyCode = (spec["mac_key_code"] as? NSNumber)?.uint16Value ?? 0
    let hasCommandModifier = !flags.intersection([.command, .control, .option]).isEmpty
    let characters: String
    if flags.contains(.shift) {
      characters = base.uppercased()
    } else if hasCommandModifier {
      characters = base.lowercased()
    } else {
      characters = base
    }
    return KeyEventFields(
      keyCode: keyCode, characters: characters, ignoringModifiers: base.lowercased(), flags: flags
    )
  }

  /// 截取窗格当前视口；窗格离屏时按离屏布局尺寸渲染。
  func screenshot(
    paneID: String,
    format: String,
    quality: Double?,
    completion: @escaping (Result<[String: Any], Error>) -> Void
  ) {
    guard let entry = panes[paneID] else {
      completion(.failure(BrowserPaneError.paneNotFound))
      return
    }
    let configuration = WKSnapshotConfiguration()
    configuration.afterScreenUpdates = true
    entry.webView.takeSnapshot(with: configuration) { image, error in
      guard let image, error == nil,
            let encoded = Self.encodeSnapshot(image, format: format, quality: quality) else {
        completion(.failure(BrowserPaneError.screenshotFailed))
        return
      }
      completion(.success(encoded))
    }
  }

  /// 输出逻辑像素（1x）尺寸的位图，控制回传体积并与 CSS 坐标一致。
  static func encodeSnapshot(_ image: NSImage, format: String, quality: Double?) -> [String: Any]? {
    let width = Int(image.size.width.rounded())
    let height = Int(image.size.height.rounded())
    guard width > 0, height > 0,
          let bitmap = NSBitmapImageRep(
            bitmapDataPlanes: nil, pixelsWide: width, pixelsHigh: height,
            bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
            colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0
          ) else {
      return nil
    }
    bitmap.size = NSSize(width: width, height: height)
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
    image.draw(in: NSRect(x: 0, y: 0, width: width, height: height))
    NSGraphicsContext.restoreGraphicsState()

    let isJPEG = format == "jpeg"
    let properties: [NSBitmapImageRep.PropertyKey: Any] = isJPEG
      ? [.compressionFactor: min(max((quality ?? 80) / 100, 0.1), 1)]
      : [:]
    guard let data = bitmap.representation(using: isJPEG ? .jpeg : .png, properties: properties) else {
      return nil
    }
    return [
      "data": data.base64EncodedString(),
      "mime_type": isJPEG ? "image/jpeg" : "image/png",
      "width": width,
      "height": height,
    ]
  }

  static func scriptErrorMessage(_ error: Error) -> String {
    let nsError = error as NSError
    if let message = nsError.userInfo["WKJavaScriptExceptionMessage"] as? String, !message.isEmpty {
      return message
    }
    return nsError.localizedDescription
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
    guard let entry = panes[paneID], let hostWebView else {
      return
    }
    entry.isVisible = visible
    applyFrame(for: entry, hostWebView: hostWebView)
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
    let hasArea = frame.width > 0 && frame.height > 0
    if hasArea {
      entry.layoutSize = frame.size
      entry.webView.frame = frame
    } else {
      entry.webView.frame = Self.offscreenLayoutFrame(layoutSize: entry.layoutSize, hostFrame: hostWebView.frame)
    }
    entry.webView.isHidden = !(entry.isVisible && hasArea)
  }

  /// 没有视口矩形（Agent 先于视图创建，或标签未显示）时沿用最近可见尺寸，否则取主窗口尺寸；视图保持隐藏。
  static func offscreenLayoutFrame(layoutSize: CGSize?, hostFrame: CGRect) -> NSRect {
    let fallback = CGSize(width: max(hostFrame.width, 800), height: max(hostFrame.height, 600))
    return NSRect(origin: hostFrame.origin, size: layoutSize ?? fallback)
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
  case scriptResultNotString
  case script(String)
  case screenshotFailed
  case inputFailed
  case cdpUnsupported

  var errorDescription: String? {
    switch self {
    case .scriptResultNotString:
      return "页面脚本必须返回 JSON 字符串。"
    case .script(let message):
      return "页面脚本执行失败：\(message)"
    case .screenshotFailed:
      return "内置浏览器截图失败；窗格可能尚未完成首次渲染。"
    case .inputFailed:
      return "无法构造原生输入事件。"
    case .cdpUnsupported:
      return "macOS 内置浏览器基于 WKWebView，不支持 cdp()；需要 DevTools 协议请改用 target=extension。"

    case .invalidURL:
      return "仅支持 http 或 https 链接。"
    case .hostUnavailable:
      return "桌面主窗口尚未就绪。"
    case .paneNotFound:
      return "找不到对应的内置浏览器窗格。"
    }
  }
}
