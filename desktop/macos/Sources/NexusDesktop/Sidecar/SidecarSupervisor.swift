// INPUT: 桌面路径、sidecar bundle、宿主配置与 active/legacy Connector credentials keys。
// OUTPUT: 受控启动、监测并通过 boot-bound audit identity 停止的本机 nexus-server 与运行时地址。
// POS: macOS 宿主 sidecar 生命周期及显式环境注入边界；不承载业务规则。
import Darwin
import Foundation

final class SidecarSupervisor {
  private static let stopTimeoutSeconds: TimeInterval = 8
  private static let killTimeoutSeconds: TimeInterval = 2
  private static let stopPollInterval: TimeInterval = 0.1

  private let locator: SidecarBundleLocator
  private let port: Int
  private let runtimeConfig: SidecarRuntimeConfig
  private let orphanReaper: SidecarOrphanReaper
  private let startupTimeline: DesktopStartupTimeline?
  private let stdoutPipe = SidecarLogPipe()
  private let stderrPipe = SidecarLogPipe(label: "sidecar stderr")
  private var process: Process?

  init(startupTimeline: DesktopStartupTimeline? = nil) throws {
    self.startupTimeline = startupTimeline
    locator = try SidecarBundleLocator.resolve()
    orphanReaper = SidecarOrphanReaper(
      pidFileURL: DesktopPaths.sidecarPIDFileURL,
      expectedExecutablePath: locator.command
    )
    startupTimeline?.mark("sidecar.reap_begin")
    do { try orphanReaper.reapIfNeeded() }
    catch {
      NSLog("[Nexus Sidecar] recovery refused: \(error)")
      throw error
    }
    port = try SidecarPortAllocator.allocate(startupTimeline: startupTimeline)
    runtimeConfig = SidecarRuntimeConfig(
      port: port,
      sessionToken: try DesktopSessionToken.generate(),
      appRootPath: locator.appRootURL.path
    )
    startupTimeline?.mark("sidecar.config_resolved", metadata: [
      "mode": locator.projectRoot == nil ? "bundle" : "development",
      "port": "\(port)",
    ])
  }

  func start() async throws -> SidecarRuntimeConfig {
    startupTimeline?.mark("sidecar.launch_begin")

    let sidecarProcess = Process()
    sidecarProcess.executableURL = URL(fileURLWithPath: locator.command)
    sidecarProcess.arguments = locator.arguments
    sidecarProcess.currentDirectoryURL = locator.workingDirectory
    sidecarProcess.environment = try buildEnvironment()
    sidecarProcess.standardOutput = stdoutPipe.fileHandleForWriting
    sidecarProcess.standardError = stderrPipe.fileHandleForWriting

    try sidecarProcess.run()
    process = sidecarProcess
    startupTimeline?.mark("sidecar.process_started", metadata: [
      "pid": "\(sidecarProcess.processIdentifier)",
    ])
    do {
      try orphanReaper.write(pid: sidecarProcess.processIdentifier)
      try await waitUntilHealthy()
    } catch {
      stop()
      throw error
    }
    startupTimeline?.mark("sidecar.health_ready")
    return runtimeConfig
  }

  func stop() {
    var shouldRemoveRecord = true
    defer {
      if shouldRemoveRecord {
        orphanReaper.removeRecord()
      }
      stdoutPipe.close()
      stderrPipe.close()
      process = nil
    }

    guard let sidecarProcess = process else {
      return
    }
    guard sidecarProcess.isRunning else {
      sidecarProcess.waitUntilExit()
      return
    }

    let pid = sidecarProcess.processIdentifier
    startupTimeline?.mark("sidecar.stop_begin", metadata: [
      "pid": "\(pid)",
    ])
    do { try orphanReaper.signalOwned(pid: pid, signal: SIGTERM) }
    catch {
      shouldRemoveRecord = false
      NSLog("[Nexus Sidecar] stop identity failure: \(error)")
      return
    }
    if waitUntilExited(sidecarProcess, timeout: Self.stopTimeoutSeconds) {
      startupTimeline?.mark("sidecar.stop_finished", metadata: [
        "pid": "\(pid)",
        "exit_code": "\(sidecarProcess.terminationStatus)",
      ])
      return
    }

    startupTimeline?.mark("sidecar.stop_timeout", metadata: [
      "pid": "\(pid)",
    ])
    do { try orphanReaper.signalOwned(pid: pid, signal: SIGKILL) }
    catch {
      shouldRemoveRecord = false
      NSLog("[Nexus Sidecar] forced stop identity failure: \(error)")
      return
    }
    if waitUntilExited(sidecarProcess, timeout: Self.killTimeoutSeconds) {
      startupTimeline?.mark("sidecar.stop_killed", metadata: [
        "pid": "\(pid)",
        "exit_code": "\(sidecarProcess.terminationStatus)",
      ])
      return
    }

    // 仍未退出时保留 pid record，让下一次启动的 orphan reaper 继续清理。
    shouldRemoveRecord = false
    startupTimeline?.mark("sidecar.stop_failed", metadata: [
      "pid": "\(pid)",
    ])
  }

  private func buildEnvironment() throws -> [String: String] {
    var environment = ProcessInfo.processInfo.environment
    try DesktopPaths.createRuntimeDirectories()

    environment["NEXUS_APP_MODE"] = "desktop"
    environment["NEXUS_APP_ROOT"] = locator.appRootURL.path
    environment["NEXUS_STATE_ROOT"] = DesktopPaths.rootDirectory.path
    if let previousRoot = DesktopStateRootStore.previousRootDirectory {
      environment["NEXUS_PREVIOUS_STATE_ROOT"] = previousRoot.path
    } else {
      environment.removeValue(forKey: "NEXUS_PREVIOUS_STATE_ROOT")
    }
    environment["NEXUS_CONFIG_DIR"] = DesktopPaths.rootDirectory.path
    environment["CLAUDE_CONFIG_DIR"] = DesktopPaths.rootDirectory.path
    environment["HOST"] = "127.0.0.1"
    environment["PORT"] = "\(port)"
    environment["NEXUS_DESKTOP_SESSION_TOKEN"] = runtimeConfig.sessionToken
    environment["WEB_DIST_DIR"] = locator.webDistURL.path
    environment["DATABASE_DRIVER"] = "sqlite"
    environment["DATABASE_URL"] = DesktopPaths.dataDirectory.appendingPathComponent("nexus.db").path
    let credentialsKeyMode = connectorCredentialsKeyMode(environment: environment)
    startupTimeline?.mark("sidecar.credentials_key_begin", metadata: [
      "mode": credentialsKeyMode.rawValue,
    ])
    let credentialsKey = try DesktopKeychainStore.connectorCredentialsKey(mode: credentialsKeyMode)
    environment["CONNECTOR_CREDENTIALS_KEY"] = credentialsKey.value
    if credentialsKey.legacyValues.isEmpty {
      environment.removeValue(forKey: "CONNECTOR_CREDENTIALS_LEGACY_KEYS")
    } else {
      environment["CONNECTOR_CREDENTIALS_LEGACY_KEYS"] = credentialsKey.legacyValues.joined(separator: ",")
    }
    environment["CONNECTOR_CREDENTIALS_HOST_KEY_MODE"] = "explicit"
    startupTimeline?.mark("sidecar.credentials_key_ready", metadata: [
      "legacy_keys": "\(credentialsKey.legacyValues.count)",
      "mode": credentialsKeyMode.rawValue,
      "reason": credentialsKey.reason,
      "storage": credentialsKey.storage,
    ])
    environment["WORKSPACE_PATH"] = DesktopPaths.workspaceDirectory.path
    environment["CACHE_FILE_DIR"] = DesktopPaths.cacheDirectory.path
    environment["LOG_PATH"] = DesktopPaths.logsDirectory.appendingPathComponent("sidecar.log").path
    environment["LOG_STDOUT"] = "true"
    environment["LOG_FILE_ENABLED"] = "true"
    environment["DISCORD_ENABLED"] = "false"
    environment["TELEGRAM_ENABLED"] = "false"
    environment["CONNECTOR_OAUTH_REDIRECT_URI"] = runtimeConfig.oauthRedirectURL.absoluteString
    applyPackagedConnectorConfig(to: &environment)
    applyBundledControlCommands(to: &environment)
    applyBundledNXSRuntime(to: &environment)
    applyBundledCUARuntime(to: &environment)
    applyBundledToolSearchPath(to: &environment)
    let webOrigin = runtimeConfig.webURL.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    environment["CONNECTOR_OAUTH_ALLOWED_ORIGINS"] = webOrigin
    return environment
  }

  private func applyPackagedConnectorConfig(to environment: inout [String: String]) {
    let configURL = locator.appRootURL.appendingPathComponent("desktop.env")
    guard let data = try? String(contentsOf: configURL, encoding: .utf8) else {
      return
    }
    for rawLine in data.split(whereSeparator: \.isNewline) {
      let line = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
      if line.isEmpty || line.hasPrefix("#") {
        continue
      }
      let parts = line.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
      guard parts.count == 2 else {
        continue
      }
      let key = parts[0].trimmingCharacters(in: .whitespacesAndNewlines)
      let value = parts[1].trimmingCharacters(in: .whitespacesAndNewlines)
      if key == "CONNECTOR_GITHUB_CLIENT_ID" && !value.isEmpty {
        environment[key] = value
      }
    }
  }

  private func applyBundledControlCommands(to environment: inout [String: String]) {
    for (name, environmentKey) in [
      ("nexusctl", "NEXUSCTL_COMMAND_PATH"),
      ("nexuscfg", "NEXUSCFG_COMMAND_PATH"),
    ] {
      let timelineKey = "sidecar.\(name)_command"
      if let override = environment[environmentKey], !override.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
        startupTimeline?.mark(timelineKey, metadata: ["source": "override", "path": override])
        continue
      }
      guard locator.projectRoot == nil else {
        startupTimeline?.mark(timelineKey, metadata: ["source": "development"])
        continue
      }
      let commandURL = locator.appRootURL.appendingPathComponent("bin/\(name)")
      if FileManager.default.isExecutableFile(atPath: commandURL.path) {
        environment[environmentKey] = commandURL.path
        startupTimeline?.mark(timelineKey, metadata: ["source": "bundled", "path": commandURL.path])
      } else {
        startupTimeline?.mark(timelineKey, metadata: ["source": "missing"])
      }
    }
  }

  private func applyBundledNXSRuntime(to environment: inout [String: String]) {
    guard locator.projectRoot == nil else {
      startupTimeline?.mark("sidecar.nxs_runtime", metadata: [
        "source": "development",
      ])
      return
    }
    if let override = environment["NEXUS_NXS_COMMAND_PATH"], !override.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
      startupTimeline?.mark("sidecar.nxs_runtime", metadata: [
        "source": "override",
        "path": override,
      ])
      return
    }
    let nxsURL = locator.appRootURL.appendingPathComponent("bin/nxs")
    if FileManager.default.isExecutableFile(atPath: nxsURL.path) {
      environment["NEXUS_NXS_COMMAND_PATH"] = nxsURL.path
      startupTimeline?.mark("sidecar.nxs_runtime", metadata: [
        "source": "bundled",
        "path": nxsURL.path,
      ])
      return
    }
    startupTimeline?.mark("sidecar.nxs_runtime", metadata: [
      "source": "missing",
    ])
  }

  private func applyBundledCUARuntime(to environment: inout [String: String]) {
    let key = "NEXUS_COMPUTER_USE_BINARY"
    if let override = environment[key],
       !override.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
       FileManager.default.isExecutableFile(atPath: override) {
      startupTimeline?.mark("sidecar.cua_runtime", metadata: [
        "source": "override",
        "path": override,
      ])
      return
    }
    // Do not inherit a stale package directory or another invalid path. The
    // Computer Use service requires an executable binary and fails closed.
    environment.removeValue(forKey: key)
    guard locator.projectRoot == nil else {
      startupTimeline?.mark("sidecar.cua_runtime", metadata: [
        "source": "development",
      ])
      return
    }
    let cuaURL = locator.appRootURL.appendingPathComponent("bin/nexuscua")
    if FileManager.default.isExecutableFile(atPath: cuaURL.path) {
      environment[key] = cuaURL.path
      startupTimeline?.mark("sidecar.cua_runtime", metadata: [
        "source": "bundled",
        "path": cuaURL.path,
      ])
      return
    }
    startupTimeline?.mark("sidecar.cua_runtime", metadata: [
      "source": "missing",
    ])
  }

  // Finder 启动的 App 只有系统 PATH；把包内 bin（rg 等 sidecar 工具）追加到末尾，
  // 让沙箱诊断与 Agent 命令能找到随包依赖，同时不遮蔽用户 PATH 里的同名工具。
  private func applyBundledToolSearchPath(to environment: inout [String: String]) {
    guard locator.projectRoot == nil else {
      return
    }
    let binURL = locator.appRootURL.appendingPathComponent("bin")
    var isDirectory: ObjCBool = false
    guard FileManager.default.fileExists(atPath: binURL.path, isDirectory: &isDirectory), isDirectory.boolValue else {
      return
    }
    environment["PATH"] = Self.appendingSearchPath(binURL.path, to: environment["PATH"])
    startupTimeline?.mark("sidecar.tool_search_path", metadata: ["path": binURL.path])
  }

  static func appendingSearchPath(_ directory: String, to currentPath: String?) -> String {
    let entries = (currentPath ?? "").split(separator: ":", omittingEmptySubsequences: true).map(String.init)
    if entries.contains(directory) {
      return entries.joined(separator: ":")
    }
    return (entries + [directory]).joined(separator: ":")
  }

  private func connectorCredentialsKeyMode(environment: [String: String]) -> DesktopKeychainMode {
    if let mode = DesktopKeychainMode(environmentValue: environment["NEXUS_DESKTOP_KEYCHAIN_MODE"]) {
      return mode
    }
    // 自带独立数据目录的预览包只用自己的密钥文件，不读取正式版的 Keychain 条目。
    if Bundle.main.object(forInfoDictionaryKey: "NexusDefaultStateRoot") != nil {
      return .file
    }
    if locator.projectRoot != nil {
      return .file
    }
    return .auto
  }

  private func waitUntilHealthy() async throws {
    let deadline = Date().addingTimeInterval(45)
    while Date() < deadline {
      if let process, !process.isRunning {
        process.waitUntilExit()
        startupTimeline?.mark("sidecar.process_exited", metadata: processExitMetadata(process))
        throw DesktopShellError.sidecarExited
      }
      if await isHealthy() {
        return
      }
      try await Task.sleep(nanoseconds: 300_000_000)
    }
    startupTimeline?.mark("sidecar.health_timeout", metadata: outputMetadata())
    throw DesktopShellError.sidecarExited
  }

  private func processExitMetadata(_ process: Process) -> [String: String] {
    var metadata = outputMetadata()
    metadata["exit_code"] = "\(process.terminationStatus)"
    return metadata
  }

  private func outputMetadata() -> [String: String] {
    var metadata: [String: String] = [:]
    let stdout = stdoutPipe.tailText()
    if !stdout.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
      metadata["stdout_tail"] = stdout
    }
    let stderr = stderrPipe.tailText()
    if !stderr.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
      metadata["stderr_tail"] = stderr
    }
    return metadata
  }

  private func isHealthy() async -> Bool {
    do {
      let (_, response) = try await URLSession.shared.data(from: runtimeConfig.healthURL)
      guard let httpResponse = response as? HTTPURLResponse else {
        return false
      }
      return (200..<300).contains(httpResponse.statusCode)
    } catch {
      return false
    }
  }

  private func waitUntilExited(_ process: Process, timeout: TimeInterval) -> Bool {
    let deadline = Date().addingTimeInterval(timeout)
    while process.isRunning && Date() < deadline {
      Thread.sleep(forTimeInterval: Self.stopPollInterval)
    }
    guard !process.isRunning else {
      return false
    }
    process.waitUntilExit()
    return true
  }

}
