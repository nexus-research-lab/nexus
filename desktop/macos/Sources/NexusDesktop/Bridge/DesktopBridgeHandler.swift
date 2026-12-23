// INPUT: Origin-checked, schema-versioned requests from the embedded Nexus web UI.
// OUTPUT: Native results and log exports including host and local-owner runtime diagnostics, or safe failures.
// POS: macOS web/native trust boundary and the only rejection path visible to the embedded UI.

import AppKit
import ApplicationServices
import UniformTypeIdentifiers
import WebKit

final class DesktopBridgeHandler: NSObject, WKScriptMessageHandler {
  private weak var webView: WKWebView?
  private let runtime: SidecarRuntimeConfig
  private let startupTimeline: DesktopStartupTimeline?
  private let openRoute: (DesktopWebRoute) -> Void
  private let globalShortcutStatusProvider: () -> [String: Any]
  private let globalShortcutEnabledUpdater: (Bool) -> [String: Any]
  private let globalShortcutAcceleratorUpdater: (String) -> [String: Any]
  private let globalShortcutAcceleratorResetter: () -> [String: Any]
  private let updateStarter: () -> String
  private let browserPaneManager = BrowserPaneManager()
  var initialAssist = false
  private(set) var didOpenAssist = false
  private var pendingAttentionCount = 0
  @MainActor private lazy var assist = AssistController(
    launch: { [weak self] in self?.evaluate("window.dispatchEvent(new Event('nexus-assist-launch'))") },
    wake: { [weak self] in self?.evaluate("window.dispatchEvent(new Event('nexus-assist-wake'))") },
    review: { [weak self] in
      self?.evaluate("window.dispatchEvent(new Event('nexus-assist-review'))")
      NSApp.activate(ignoringOtherApps: true)
      self?.webView?.window?.makeKeyAndOrderFront(nil)
    },
    changed: { [weak self] in
      self?.evaluate("window.dispatchEvent(new CustomEvent('nexus-assist-panel', {detail: '\($0.rawValue)'}))")
    })
  private var permissionWizard: ComputerUsePermissionWizard?

  init(
    runtime: SidecarRuntimeConfig,
    startupTimeline: DesktopStartupTimeline?,
    openRoute: @escaping (DesktopWebRoute) -> Void,
    globalShortcutStatusProvider: @escaping () -> [String: Any],
    globalShortcutEnabledUpdater: @escaping (Bool) -> [String: Any],
    globalShortcutAcceleratorUpdater: @escaping (String) -> [String: Any],
    globalShortcutAcceleratorResetter: @escaping () -> [String: Any],
    updateStarter: @escaping () -> String
  ) {
    self.runtime = runtime
    self.startupTimeline = startupTimeline
    self.openRoute = openRoute
    self.globalShortcutStatusProvider = globalShortcutStatusProvider
    self.globalShortcutEnabledUpdater = globalShortcutEnabledUpdater
    self.globalShortcutAcceleratorUpdater = globalShortcutAcceleratorUpdater
    self.globalShortcutAcceleratorResetter = globalShortcutAcceleratorResetter
    self.updateStarter = updateStarter
  }

  func attach(webView: WKWebView) {
    self.webView = webView
    browserPaneManager.attach(hostWebView: webView)
    for name in [NSApplication.didBecomeActiveNotification, NSApplication.didResignActiveNotification,
                 NSWindow.didMiniaturizeNotification, NSWindow.didDeminiaturizeNotification] {
      NotificationCenter.default.addObserver(self, selector: #selector(updateAttention), name: name, object: nil)
    }
  }

  @MainActor func destroyBrowserPanes() {
    assist.unregister()
    browserPaneManager.destroyAll()
  }

  deinit {
    browserPaneManager.destroyAll()
    NotificationCenter.default.removeObserver(self)
    NSApp.dockTile.badgeLabel = nil
  }

  @objc private func updateAttention() {
    // 由原生生命周期判断后台状态，最小化后不依赖网页的可见性计时器。
    let background = !NSApp.isActive || webView?.window?.isMiniaturized == true
    NSApp.dockTile.badgeLabel = pendingAttentionCount > 0 && background ? String(pendingAttentionCount) : nil
  }

  @MainActor func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
    if let reason = DesktopWebOriginPolicy.rejectionReason(message: message, runtime: runtime) {
      var metadata = DesktopWebOriginPolicy.metadata(message: message, runtime: runtime)
      metadata["reason"] = reason
      startupTimeline?.mark("desktop_bridge.rejected", metadata: metadata)
      reject(
        requestID: requestID(from: message.body),
        message: DesktopFailureCopy.bridgeSecurityMessage
      )
      return
    }
    guard let request = DesktopBridgeRequest(body: message.body) else {
      startupTimeline?.mark("desktop_bridge.invalid_request")
      reject(
        requestID: requestID(from: message.body),
        message: DesktopFailureCopy.bridgeSecurityMessage
      )
      return
    }

    if handleAsyncBrowser(request) {
      return
    }

    do {
      let payload = try handle(request)
      resolve(requestID: request.requestID, payload: payload)
    } catch {
      startupTimeline?.mark("desktop_bridge.operation_failed", metadata: [
        "kind": request.kind,
        "error": error.localizedDescription,
      ])
      NSLog("[Nexus DesktopBridge] \(request.kind) failed: \(error.localizedDescription)")
      reject(
        requestID: request.requestID,
        message: Self.rejectMessage(for: request.kind, error: error)
      )
    }
  }

  /// Agent 浏览器原语的错误原样回传（与 Windows 端对齐），便于 Agent 识别不支持 cdp/窗格缺失等原因并修正下一步。
  static func rejectMessage(for kind: String, error: Error) -> String {
    switch kind {
    case "browser.evaluate", "browser.screenshot", "browser.click", "browser.key", "browser.insert_text", "browser.cdp":
      return error.localizedDescription
    default:
      return DesktopFailureCopy.bridgeMessage(for: kind)
    }
  }

  @MainActor private func handle(_ request: DesktopBridgeRequest) throws -> [String: Any] {
    switch request.kind {
    case "app.assist":
      guard Bundle.main.object(forInfoDictionaryKey: "NexusAssistEnabled") as? Bool == true
      else { return ["enabled": false] }
      let key = request.stringPayload("binding")
      switch request.stringPayload("op") {
      case "register":
        try assist.register(key)
        return ["enabled": true, "launch": initialAssist]
      case "unregister": assist.unregister(key)
      case "detach": assist.detach(key)
      case "open": try assist.open(host: request.stringPayload("host"), binding: key,
                                   agent: request.stringPayload("agent"))
        initialAssist = false
        didOpenAssist = true
      case "hide": try assist.hide(host: key)
      case "take": return assist.take(key)
      case "update":
        try assist.update(key, id: request.stringPayload("id"),
                          state: request.stringPayload("state"), text: request.stringPayload("text"))
      default: throw DesktopBridgeError.unsupportedKind(request.kind)
      }
      return ["enabled": true]
    case "app.get_app_version":
      return [
        "app_mode": runtime.appMode,
        "app_version": runtime.appVersion,
        "build_number": runtime.buildNumber,
        "platform": runtime.platform,
      ]
    case "app.set_attention":
      pendingAttentionCount = max(0, (request.payload["count"] as? Int) ?? 0)
      updateAttention()
      return ["updated": true]
    case "app.set_theme":
      return ["updated": true]
    case "app.get_system_fonts":
      return ["families": NSFontManager.shared.availableFontFamilies.sorted()]
    case "app.get_state_root":
      var payload = DesktopStateRootStore.statusPayload()
      if payload["migration_error"] != nil {
        payload["migration_error"] = DesktopFailureCopy.stateRootMigrationMessage
      }
      return payload
    case "app.choose_state_root":
      return chooseStateRoot(
        initialPath: request.stringPayload("initial_path"),
        title: request.stringPayload("title"),
        prompt: request.stringPayload("prompt")
      )
    case "app.relocate_state_root":
      let target = try DesktopStateRootMigration.scheduleMigration(
        to: request.stringPayload("path")
      )
      DispatchQueue.main.async {
        NSApp.terminate(nil)
      }
      return [
        "restarting": true,
        "target_path": target.path,
      ]
    case "app.open_external_url":
      let rawURL = request.stringPayload("url")
      try openExternalURL(rawURL)
      return ["opened": true]
    case "app.start_browser_extension_setup":
      return try startBrowserExtensionSetup()
    case "app.start_computer_use_permission_setup":
      showComputerUsePermissionWizard(request)
      return ["opened": true]
    case "app.update_computer_use_permission_setup":
      if request.boolPayload("dismiss") {
        permissionWizard?.close()
      } else {
        permissionWizard?.update(facts: request.payload["permissions"] as? [String: String],
                                 failed: request.boolPayload("check_failed"))
      }
      return ["updated": true]
    case "app.get_workspace_file_applications":
      return try DesktopWorkspaceFileActions.applicationsPayload(
        for: request.stringPayload("path")
      )
    case "app.open_workspace_file":
      return try DesktopWorkspaceFileActions.openPayload(
        path: request.stringPayload("path"),
        target: request.stringPayload("target"),
        applicationPath: request.stringPayload("application_path")
      )
    case "app.export_logs":
      return try exportLogs()
    case "app.open_route":
      let rawRoute = request.stringPayload("route")
      guard let route = DesktopWebRoute.appRoute(rawRoute) else {
        throw DesktopBridgeError.invalidRoute
      }
      DispatchQueue.main.async {
        self.openRoute(route)
      }
      return ["opened": true]
    case "app.show_notification":
      let shown = DesktopNotificationCenter.shared.show(
        title: request.stringPayload("title"),
        body: request.stringPayload("body"),
        tag: request.stringPayload("tag"),
        route: request.stringPayload("route")
      ) { [weak self] route in
        self?.openNotificationRoute(route)
      }
      return ["shown": shown]
    case "app.start_update":
      return ["status": updateStarter()]
    case "app.get_persistent_state":
      let key = request.stringPayload("key")
      let value = try DesktopPersistentStateStore.get(key)
      return [
        "key": key,
        "value": value ?? NSNull(),
      ]
    case "app.set_persistent_state":
      try DesktopPersistentStateStore.set(request.stringPayload("value"), forKey: request.stringPayload("key"))
      return ["saved": true]
    case "app.remove_persistent_state":
      try DesktopPersistentStateStore.remove(request.stringPayload("key"))
      return ["removed": true]
    case "app.get_global_shortcut_status":
      return globalShortcutStatusProvider()
    case "app.set_global_shortcut_enabled":
      return globalShortcutEnabledUpdater(request.boolPayload("enabled"))
    case "app.set_global_shortcut_accelerator":
      return globalShortcutAcceleratorUpdater(request.stringPayload("accelerator"))
    case "app.reset_global_shortcut_accelerator":
      return globalShortcutAcceleratorResetter()
    case "browser.create":
      try browserPaneManager.createPane(
        paneID: request.stringPayload("pane_id"),
        rawURL: request.stringPayload("url"),
        cssBounds: request.boundsPayload("bounds")
      )
      return ["created": true]
    case "browser.navigate":
      try browserPaneManager.navigate(
        paneID: request.stringPayload("pane_id"),
        rawURL: request.stringPayload("url")
      )
      return ["navigated": true]
    case "browser.set_bounds":
      browserPaneManager.setBounds(
        paneID: request.stringPayload("pane_id"),
        cssBounds: request.boundsPayload("bounds")
      )
      return ["updated": true]
    case "browser.set_visible":
      browserPaneManager.setVisible(
        paneID: request.stringPayload("pane_id"),
        visible: request.boolPayload("visible")
      )
      return ["updated": true]
    case "browser.go_back":
      browserPaneManager.goBack(paneID: request.stringPayload("pane_id"))
      return ["updated": true]
    case "browser.go_forward":
      browserPaneManager.goForward(paneID: request.stringPayload("pane_id"))
      return ["updated": true]
    case "browser.reload":
      browserPaneManager.reload(paneID: request.stringPayload("pane_id"))
      return ["updated": true]
    case "browser.stop":
      browserPaneManager.stop(paneID: request.stringPayload("pane_id"))
      return ["updated": true]
    case "browser.clear_data":
      browserPaneManager.clearData(paneID: request.stringPayload("pane_id"))
      return ["cleared": true]
    case "browser.destroy":
      browserPaneManager.destroyPane(paneID: request.stringPayload("pane_id"))
      return ["destroyed": true]
    case "browser.click":
      try browserPaneManager.click(
        paneID: request.stringPayload("pane_id"),
        x: (request.payload["x"] as? NSNumber)?.doubleValue ?? 0,
        y: (request.payload["y"] as? NSNumber)?.doubleValue ?? 0
      )
      return ["clicked": true]
    case "browser.key":
      try browserPaneManager.key(
        paneID: request.stringPayload("pane_id"),
        spec: request.payload["key"] as? [String: Any] ?? [:]
      )
      return ["sent": true]
    case "browser.insert_text":
      try browserPaneManager.insertText(
        paneID: request.stringPayload("pane_id"),
        text: request.payload["text"] as? String ?? ""
      )
      return ["inserted": true]
    case "browser.cdp":
      throw BrowserPaneError.cdpUnsupported
    default:
      throw DesktopBridgeError.unsupportedKind(request.kind)
    }
  }

  /// Agent 浏览器原语异步完成；页面脚本错误原样回传，Agent 需要据此修正下一步而非看到通用文案。
  private func handleAsyncBrowser(_ request: DesktopBridgeRequest) -> Bool {
    let requestID = request.requestID
    let completion: (Result<[String: Any], Error>) -> Void = { [weak self] result in
      switch result {
      case .success(let payload):
        self?.resolve(requestID: requestID, payload: payload)
      case .failure(let error):
        self?.reject(requestID: requestID, message: error.localizedDescription)
      }
    }
    switch request.kind {
    case "browser.evaluate":
      browserPaneManager.evaluate(
        paneID: request.stringPayload("pane_id"),
        script: request.payload["script"] as? String ?? "",
        world: request.stringPayload("world"),
        completion: completion
      )
    case "browser.screenshot":
      browserPaneManager.screenshot(
        paneID: request.stringPayload("pane_id"),
        format: request.stringPayload("format"),
        quality: (request.payload["quality"] as? NSNumber)?.doubleValue,
        completion: completion
      )
    default:
      return false
    }
    return true
  }

  /// 通知点击：唤回窗口后交给页面路由跳转，避免整页重载；页面已经不在时退回宿主打开路由。
  private func openNotificationRoute(_ rawRoute: String) {
    let route = DesktopWebRoute.appRoute(rawRoute)
    guard let window = webView?.window else {
      if let route {
        openRoute(route)
      }
      return
    }
    window.makeKeyAndOrderFront(nil)
    NSApp.activate()
    guard route != nil, let payload = try? JSONSerialization.data(withJSONObject: ["route": rawRoute]),
          let json = String(data: payload, encoding: .utf8) else {
      return
    }
    evaluate("window.dispatchEvent(new CustomEvent('nexus:notification-open', { detail: \(json) }));")
  }

  private func openExternalURL(_ rawURL: String) throws {
    guard let url = URL(string: rawURL) else {
      throw DesktopBridgeError.invalidURL
    }
    try DesktopExternalURLPolicy.open(url)
  }

  private func showComputerUsePermissionWizard(_ request: DesktopBridgeRequest) {
    let facts = request.payload["permissions"] as? [String: String] ?? [:]
    if let wizard = permissionWizard {
      wizard.present(near: webView?.window)
      wizard.update(facts: facts, failed: false)
      return
    }
    let wizard = ComputerUsePermissionWizard(locale: request.stringPayload("locale"), facts: facts) { [weak self] in
      self?.evaluate("window.dispatchEvent(new Event('nexus:computer-use-check'));")
    } onClose: { [weak self] in
      self?.permissionWizard = nil
      self?.evaluate("window.dispatchEvent(new Event('nexus:computer-use-guide-closed'));")
    }
    permissionWizard = wizard
    wizard.present(near: webView?.window)
  }

  private func startBrowserExtensionSetup() throws -> [String: Any] {
    let root = URL(fileURLWithPath: runtime.appRootPath, isDirectory: true)
    let extensionCandidates = [
      root.appendingPathComponent("Nexus Browser Extension", isDirectory: true),
      root.appendingPathComponent("desktop/browser-extension", isDirectory: true),
    ]
    guard let extensionURL = extensionCandidates.first(where: {
      FileManager.default.fileExists(atPath: $0.appendingPathComponent("manifest.json").path)
    }) else {
      throw DesktopBridgeError.browserExtensionUnavailable
    }
    let browserCandidates = [
      (kind: "chrome", name: "Google Chrome", bundleID: "com.google.Chrome", extensionsURL: "chrome://extensions"),
      (kind: "edge", name: "Microsoft Edge", bundleID: "com.microsoft.edgemac", extensionsURL: "edge://extensions"),
    ]
    var browser: (kind: String, name: String, applicationURL: URL, extensionsURL: URL)?
    for candidate in browserCandidates {
      guard let applicationURL = NSWorkspace.shared.urlForApplication(
              withBundleIdentifier: candidate.bundleID
            ),
            let extensionsURL = URL(string: candidate.extensionsURL) else {
        continue
      }
      browser = (candidate.kind, candidate.name, applicationURL, extensionsURL)
      break
    }
    guard let browser else {
      throw DesktopBridgeError.browserExtensionsPageUnavailable
    }
    let configuration = NSWorkspace.OpenConfiguration()
    configuration.activates = true
    NSWorkspace.shared.open(
      [browser.extensionsURL],
      withApplicationAt: browser.applicationURL,
      configuration: configuration
    ) { _, _ in
      NSWorkspace.shared.activateFileViewerSelecting([extensionURL])
    }
    return [
      "browser": browser.kind,
      "browser_name": browser.name,
      "opened": true,
    ]
  }

  private func chooseStateRoot(initialPath: String, title: String, prompt: String) -> [String: Any] {
    let panel = NSOpenPanel()
    panel.title = title.isEmpty ? "选择新的 Nexus 数据目录" : title
    panel.prompt = prompt.isEmpty ? "选择目录" : prompt
    panel.canChooseFiles = false
    panel.canChooseDirectories = true
    panel.allowsMultipleSelection = false
    panel.canCreateDirectories = true
    panel.resolvesAliases = true
    panel.treatsFilePackagesAsDirectories = false
    panel.directoryURL = existingDirectoryURL(for: initialPath)

    guard panel.runModal() == .OK, let destination = panel.url else {
      return ["cancelled": true]
    }
    return [
      "cancelled": false,
      "path": destination.standardizedFileURL.path,
    ]
  }

  private func existingDirectoryURL(for rawPath: String) -> URL? {
    let trimmedPath = rawPath.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmedPath.isEmpty else {
      return nil
    }

    let fileManager = FileManager.default
    var candidate = URL(fileURLWithPath: trimmedPath, isDirectory: true).standardizedFileURL
    while true {
      var isDirectory: ObjCBool = false
      if fileManager.fileExists(atPath: candidate.path, isDirectory: &isDirectory),
         isDirectory.boolValue {
        return candidate
      }
      let parent = candidate.deletingLastPathComponent()
      guard parent.path != candidate.path else {
        return nil
      }
      candidate = parent
    }
  }

  private func exportLogs() throws -> [String: Any] {
    let savePanel = NSSavePanel()
    savePanel.title = "导出 Nexus 日志"
    savePanel.nameFieldStringValue = "nexus-logs-\(timestampString()).zip"
    savePanel.allowedContentTypes = [.zip]
    savePanel.canCreateDirectories = true

    guard savePanel.runModal() == .OK, let destination = savePanel.url else {
      return ["cancelled": true]
    }

    let archiveURL = try buildLogsArchive()
    if FileManager.default.fileExists(atPath: destination.path) {
      try FileManager.default.removeItem(at: destination)
    }
    try FileManager.default.moveItem(at: archiveURL, to: destination)
    return [
      "cancelled": false,
      "path": destination.path,
    ]
  }

  private func buildLogsArchive() throws -> URL {
    let fileManager = FileManager.default
    let tempRoot = fileManager.temporaryDirectory
      .appendingPathComponent("nexus-log-export-\(UUID().uuidString)", isDirectory: true)
    let staging = tempRoot.appendingPathComponent("NexusLogs", isDirectory: true)
    try fileManager.createDirectory(at: staging, withIntermediateDirectories: true)

    try Self.stageLogDirectories(stateRoot: DesktopPaths.rootDirectory, staging: staging)
    try DesktopDiagnosticsReport.make(
      runtime: runtime,
      reason: "manual_log_export",
      startupTimeline: startupTimeline
    ).write(
      to: staging.appendingPathComponent("diagnostics.json"),
      atomically: true,
      encoding: .utf8
    )

    let archiveURL = tempRoot.appendingPathComponent("NexusLogs.zip")
    let process = Process()
    process.executableURL = URL(fileURLWithPath: "/usr/bin/ditto")
    process.arguments = ["-c", "-k", "--sequesterRsrc", "--keepParent", staging.lastPathComponent, archiveURL.path]
    process.currentDirectoryURL = tempRoot
    try process.run()
    process.waitUntilExit()
    guard process.terminationStatus == 0 else {
      throw DesktopBridgeError.archiveFailed
    }
    return archiveURL
  }

  // Runtime diagnostics live under the local owner, independently of host logs.
  static func stageLogDirectories(stateRoot: URL, staging: URL) throws {
    let fileManager = FileManager.default
    let directories = [
      ("app/logs", "Logs"),
      ("users/__system__/runtime/logs", "RuntimeLogs"),
      ("users/__system__/runtime/debug", "RuntimeDebug"),
    ]
    for (source, destination) in directories {
      let sourceURL = stateRoot.appendingPathComponent(source, isDirectory: true)
      if fileManager.fileExists(atPath: sourceURL.path) {
        try fileManager.copyItem(at: sourceURL, to: staging.appendingPathComponent(destination, isDirectory: true))
      }
    }
  }

  private func resolve(requestID: String, payload: [String: Any]) {
    guard !requestID.isEmpty else {
      return
    }
    do {
      let json = try jsonLiteral(payload)
      evaluate("window.__NEXUS_DESKTOP_BRIDGE__?.resolve(\(try jsonStringLiteral(requestID)), \(json));")
    } catch {
      NSLog("[Nexus DesktopBridge] resolve failed: \(error.localizedDescription)")
    }
  }

  private func reject(requestID: String, message: String) {
    guard !requestID.isEmpty else {
      return
    }
    do {
      evaluate("window.__NEXUS_DESKTOP_BRIDGE__?.reject(\(try jsonStringLiteral(requestID)), \(try jsonStringLiteral(message)));")
    } catch {
      NSLog("[Nexus DesktopBridge] reject failed: \(error.localizedDescription)")
    }
  }

  private func evaluate(_ script: String) {
    webView?.evaluateJavaScript(script) { _, error in
      if let error {
        NSLog("[Nexus DesktopBridge] callback failed: \(error.localizedDescription)")
      }
    }
  }

  private func timestampString() -> String {
    let formatter = DateFormatter()
    formatter.dateFormat = "yyyyMMdd-HHmmss"
    return formatter.string(from: Date())
  }

  private func jsonLiteral(_ value: Any) throws -> String {
    let data = try JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed])
    guard let text = String(data: data, encoding: .utf8) else {
      throw DesktopBridgeError.invalidResponse
    }
    return text
  }

  private func jsonStringLiteral(_ value: String) throws -> String {
    try jsonLiteral(value)
  }

  private func requestID(from body: Any) -> String {
    guard let record = body as? [String: Any] else {
      return ""
    }
    return (record["request_id"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
  }
}

private struct DesktopBridgeRequest {
  let requestID: String
  let kind: String
  let payload: [String: Any]

  init?(body: Any) {
    guard let record = body as? [String: Any] else {
      return nil
    }
    let schemaVersion = record["schema_version"] as? Int
    guard schemaVersion == 1 else {
      return nil
    }
    guard let requestID = record["request_id"] as? String,
          let kind = record["kind"] as? String else {
      return nil
    }
    self.requestID = requestID.trimmingCharacters(in: .whitespacesAndNewlines)
    self.kind = kind.trimmingCharacters(in: .whitespacesAndNewlines)
    self.payload = record["payload"] as? [String: Any] ?? [:]
    if self.requestID.isEmpty || self.kind.isEmpty {
      return nil
    }
  }

  func stringPayload(_ key: String) -> String {
    (payload[key] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
  }

  func boolPayload(_ key: String) -> Bool {
    payload[key] as? Bool ?? false
  }

  func boundsPayload(_ key: String) -> CGRect {
    guard let dict = payload[key] as? [String: Any] else {
      return .zero
    }
    func number(_ field: String) -> CGFloat {
      if let value = dict[field] as? NSNumber {
        return CGFloat(value.doubleValue)
      }
      return 0
    }
    return CGRect(
      x: number("x"),
      y: number("y"),
      width: max(0, number("width")),
      height: max(0, number("height"))
    )
  }
}

private enum DesktopBridgeError: LocalizedError {
  case unsupportedKind(String)
  case invalidURL
  case invalidRoute
  case archiveFailed
  case invalidResponse
  case browserExtensionUnavailable
  case browserExtensionsPageUnavailable

  var errorDescription: String? {
    switch self {
    case .unsupportedKind(let kind):
      return "不支持的桌面桥接请求：\(kind)"
    case .invalidURL:
      return "外部链接无效。"
    case .invalidRoute:
      return "桌面路由无效。"
    case .archiveFailed:
      return "日志归档失败。"
    case .invalidResponse:
      return "桌面桥接响应生成失败。"
    case .browserExtensionUnavailable:
      return "未找到 Nexus 浏览器扩展，请重新安装或更新 Nexus。"
    case .browserExtensionsPageUnavailable:
      return "无法打开浏览器扩展程序页面，请确认已安装 Google Chrome 或 Microsoft Edge。"
    }
  }
}
