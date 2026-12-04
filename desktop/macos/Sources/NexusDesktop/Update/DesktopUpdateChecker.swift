// INPUT: Update-check reasons, release metadata, download progress, and verified package facts.
// OUTPUT: Stage-specific update behavior and safe native feedback with raw causes kept in diagnostics.
// POS: macOS update coordinator; check, download/verification, and installation preparation stay distinct.

import AppKit
import CryptoKit
import Foundation

@MainActor
final class DesktopUpdateChecker {
  private enum CheckReason: String {
    case startup
    case periodic
    case manual

    var isAutomatic: Bool {
      self != .manual
    }
  }

  private enum DefaultsKey {
    static let lastAutomaticCheckAt = "NexusUpdateChecker.lastAutomaticCheckAt"
    static let lastResult = "NexusUpdateChecker.lastResult"
    static let lastLatestVersion = "NexusUpdateChecker.lastLatestVersion"
    static let lastLatestBuildNumber = "NexusUpdateChecker.lastLatestBuildNumber"
    static let lastErrorMessage = "NexusUpdateChecker.lastErrorMessage"
    static let lastPromptedVersion = "NexusUpdateChecker.lastPromptedVersion"
    static let lastPromptedAt = "NexusUpdateChecker.lastPromptedAt"
  }

  private enum StateKey {
    /// 侧栏读取：存在即显示“更新到 Nexus x.y.z”。
    static let available = "desktop.update.available"
    /// 侧栏读取：更新包已下载并校验，存在即显示“重启以完成更新”。
    static let ready = "desktop.update.ready"
  }

  private struct StagedUpdate {
    let release: DesktopReleaseInfo
    let appURL: URL
  }

  private static let downloadTimeout: TimeInterval = 10 * 60
  private static let sha256ByteCount = 64
  private static let latestReleaseURL = URL(string: "https://api.github.com/repos/nexus-research-lab/nexus/releases/latest")!
  /// 发布流程上传的 Release 快照；走 release 下载 CDN，不受 API 匿名限流（60 次/小时/IP）影响。
  private static let latestReleaseManifestURL = URL(string: "https://github.com/nexus-research-lab/nexus/releases/latest/download/nexus-release.json")!
  private static let fallbackReleasePageURL = URL(string: "https://github.com/nexus-research-lab/nexus/releases/latest")!

  private let currentVersion: DesktopAppVersion
  private let startupTimeline: DesktopStartupTimeline
  private let defaults: UserDefaults
  private let session: URLSession
  private let isDisabled: Bool
  private var hasPerformedStartupCheck = false
  private var hasCompletedAutomaticCheck = false
  private var nextAutomaticCheckAt = Date.distantPast
  private var consecutiveAutomaticFailures = 0
  private var isPrompting = false
  private var checkTask: Task<Void, Never>?
  private var automaticCheckTask: Task<Void, Never>?
  private var availableRelease: DesktopReleaseInfo?
  private var stagedUpdate: StagedUpdate?
  private var updateTask: Task<Void, Never>?

  init(
    startupTimeline: DesktopStartupTimeline,
    defaults: UserDefaults = .standard,
    session: URLSession = .shared
  ) {
    self.currentVersion = DesktopAppVersion.fromBundle()
    self.startupTimeline = startupTimeline
    self.defaults = defaults
    self.session = session
    self.isDisabled = ProcessInfo.processInfo.environment["NEXUS_DESKTOP_DISABLE_UPDATE_CHECK"] == "1"
      || Bundle.main.object(forInfoDictionaryKey: "NexusDisableUpdateCheck") as? Bool == true
  }

  func checkOnLaunchIfNeeded() {
    guard !isDisabled else {
      startupTimeline.mark("update_check.skipped", metadata: ["reason": "disabled"])
      return
    }

    guard !hasPerformedStartupCheck else {
      return
    }
    hasPerformedStartupCheck = true

    startAutomaticChecks()
  }

  func checkNowFromMenu() {
    guard !isDisabled else {
      startupTimeline.mark("update_check.skipped", metadata: ["reason": "disabled"])
      return
    }

    runCheck(reason: .manual, showsUpToDateAlert: true)
  }

  func startAvailableUpdate() -> String {
    startUpdateOperation(preferredRelease: nil)
  }

  /// 在创建主窗口前调用：网页首屏就会读取更新状态，上次运行留下的值必须先于它清掉。
  func clearStaleUpdateCacheIfNeeded() async {
    resetPersistedUpdateState()
    await DesktopUpdateCacheCleaner.clearStaleCachesIfNeeded(
      currentVersion: currentVersion,
      startupTimeline: startupTimeline,
      defaults: defaults
    )
  }

  /// 已暂存的更新只活在本次进程里；上次运行留下的“已就绪”和已被追上的“可用版本”都要清掉。
  private func resetPersistedUpdateState() {
    try? DesktopPersistentStateStore.remove(StateKey.ready)
    let storedVersion = try? DesktopPersistentStateStore.get(StateKey.available)
    if !DesktopUpdateSchedule.isStillNewer(storedVersion, than: currentVersion) {
      try? DesktopPersistentStateStore.remove(StateKey.available)
    }
  }

  private func runCheck(reason: CheckReason, showsUpToDateAlert: Bool) {
    checkTask?.cancel()
    checkTask = Task { [weak self] in
      guard let self else {
        return
      }
      await self.performCheck(reason: reason, showsUpToDateAlert: showsUpToDateAlert)
    }
  }

  /// 每分钟醒来一次判断是否到期：成功后 4 小时再查，失败按退避重试；
  /// 系统睡眠唤醒后不必再等完整的 4 小时计时。
  private func startAutomaticChecks() {
    automaticCheckTask?.cancel()
    automaticCheckTask = Task { [weak self] in
      while !Task.isCancelled {
        guard let checker = self else {
          return
        }
        await checker.runAutomaticCheckIfDue()
        do {
          try await Task.sleep(for: .seconds(DesktopUpdateSchedule.tickInterval))
        } catch {
          return
        }
      }
    }
  }

  private func runAutomaticCheckIfDue() async {
    guard Date() >= nextAutomaticCheckAt,
          updateTask == nil,
          stagedUpdate == nil,
          !isPrompting else {
      return
    }
    let reason: CheckReason = hasCompletedAutomaticCheck ? .periodic : .startup
    hasCompletedAutomaticCheck = true
    await performCheck(reason: reason, showsUpToDateAlert: false)
  }

  private func performCheck(reason: CheckReason, showsUpToDateAlert: Bool) async {
    startupTimeline.mark("update_check.started", metadata: [
      "reason": reason.rawValue,
      "current_version": currentVersion.version,
      "current_build": currentVersion.buildNumber,
      "current_architecture": DesktopArchitecture.current,
    ])

    do {
      let latest = try await fetchLatestRelease()
      if reason.isAutomatic {
        defaults.set(Date(), forKey: DefaultsKey.lastAutomaticCheckAt)
        consecutiveAutomaticFailures = 0
      }
      nextAutomaticCheckAt = DesktopUpdateSchedule.nextCheck(after: Date(), consecutiveFailures: 0)
      defaults.set(latest.version, forKey: DefaultsKey.lastLatestVersion)
      if let buildNumber = latest.buildNumber {
        defaults.set(buildNumber, forKey: DefaultsKey.lastLatestBuildNumber)
      } else {
        defaults.removeObject(forKey: DefaultsKey.lastLatestBuildNumber)
      }
      defaults.removeObject(forKey: DefaultsKey.lastErrorMessage)

      let hasUpdate = latest.isNewer(than: currentVersion)
      availableRelease = hasUpdate ? latest : nil
      defaults.set(hasUpdate ? "update_available" : "up_to_date", forKey: DefaultsKey.lastResult)
      startupTimeline.mark("update_check.result", metadata: [
        "reason": reason.rawValue,
        "status": hasUpdate ? "update_available" : "up_to_date",
        "current_version": currentVersion.version,
        "current_build": currentVersion.buildNumber,
        "latest_version": latest.version,
        "latest_build": latest.buildNumber ?? "",
        "source": latest.source,
        "package_asset": latest.packageFileName ?? "",
        "sha256_asset": latest.packageSHA256FileName ?? "",
      ])

      if hasUpdate {
        try? DesktopPersistentStateStore.set(latest.version, forKey: StateKey.available)
        if !reason.isAutomatic || shouldPromptAutomatically(for: latest) {
          showUpdateAvailableAlert(latest)
        } else {
          startupTimeline.mark("update_check.prompt_snoozed", metadata: ["latest_version": latest.version])
        }
      } else {
        try? DesktopPersistentStateStore.remove(StateKey.available)
        if showsUpToDateAlert {
          showUpToDateAlert()
        }
      }
    } catch {
      if reason.isAutomatic {
        consecutiveAutomaticFailures += 1
        nextAutomaticCheckAt = DesktopUpdateSchedule.nextCheck(
          after: Date(),
          consecutiveFailures: consecutiveAutomaticFailures
        )
      }
      defaults.set("failed", forKey: DefaultsKey.lastResult)
      defaults.set(DesktopFailureCopy.updateCheckMessage, forKey: DefaultsKey.lastErrorMessage)
      startupTimeline.mark("update_check.failed", metadata: [
        "reason": reason.rawValue,
        "error": error.localizedDescription,
        "consecutive_failures": String(consecutiveAutomaticFailures),
      ])
      if showsUpToDateAlert && !(error is CancellationError) {
        showCheckFailedAlert()
      }
    }
  }

  private func shouldPromptAutomatically(for latest: DesktopReleaseInfo) -> Bool {
    DesktopUpdateSchedule.shouldPromptAutomatically(
      version: latest.version,
      lastPromptedVersion: defaults.string(forKey: DefaultsKey.lastPromptedVersion),
      lastPromptedAt: defaults.object(forKey: DefaultsKey.lastPromptedAt) as? Date,
      now: Date()
    )
  }

  /// 先读 API；API 被限流（403/429）或不可达时，改读发布流程上传的 Release 快照。
  private func fetchLatestGitHubRelease() async throws -> GitHubRelease {
    do {
      return try await fetchJSON(Self.latestReleaseURL)
    } catch is CancellationError {
      throw CancellationError()
    } catch {
      startupTimeline.mark("update_check.api_failed", metadata: [
        "error": error.localizedDescription,
      ])
      return try await fetchJSON(Self.latestReleaseManifestURL)
    }
  }

  private func fetchLatestRelease() async throws -> DesktopReleaseInfo {
    let release = try await fetchLatestGitHubRelease()
    let currentArchitecture = DesktopArchitecture.current
    let metadataAsset = DesktopReleaseAssetSelector.macOSMetadataAsset(
      in: release.assets,
      architecture: currentArchitecture
    )
    let packageAsset = DesktopReleaseAssetSelector.macOSPackageAsset(
      in: release.assets,
      architecture: currentArchitecture
    )
    let packageSHA256Asset = DesktopReleaseAssetSelector.macOSPackageSHA256Asset(
      in: release.assets,
      packageAsset: packageAsset,
      architecture: currentArchitecture
    )

    if let metadataURL = metadataAsset?.browserDownloadURL {
      do {
        let metadata: DesktopPackageMetadata = try await fetchJSON(metadataURL)
        if let packageArchitecture = metadata.architecture,
           !DesktopArchitecture.matches(packageArchitecture, expected: currentArchitecture) {
          throw DesktopUpdateError.packageArchitectureMismatch(
            expected: currentArchitecture,
            actual: packageArchitecture
          )
        }
        return DesktopReleaseInfo(
          version: metadata.version,
          buildNumber: metadata.buildNumber,
          releaseName: release.name,
          releasePageURL: release.htmlURL ?? Self.fallbackReleasePageURL,
          packageFileName: packageAsset?.name,
          packageDownloadURL: packageAsset?.browserDownloadURL,
          packageSHA256FileName: packageSHA256Asset?.name,
          packageSHA256URL: packageSHA256Asset?.browserDownloadURL,
          releaseNotes: release.body,
          publishedAt: release.publishedAt,
          isPrerelease: release.prerelease,
          source: "github_release_metadata",
          packageSigning: metadata.signing
        )
      } catch {
        startupTimeline.mark("update_check.metadata_failed", metadata: [
          "error": error.localizedDescription,
        ])
      }
    }

    return DesktopReleaseInfo(
      version: GitHubReleaseVersionNormalizer.version(from: release.tagName),
      buildNumber: nil,
      releaseName: release.name,
      releasePageURL: release.htmlURL ?? Self.fallbackReleasePageURL,
      packageFileName: packageAsset?.name,
      packageDownloadURL: packageAsset?.browserDownloadURL,
      packageSHA256FileName: packageSHA256Asset?.name,
      packageSHA256URL: packageSHA256Asset?.browserDownloadURL,
      releaseNotes: release.body,
      publishedAt: release.publishedAt,
      isPrerelease: release.prerelease,
      source: "github_release",
      packageSigning: nil
    )
  }

  private func fetchJSON<T: Decodable>(_ url: URL) async throws -> T {
    var request = URLRequest(url: url)
    request.timeoutInterval = 15
    request.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
    request.setValue("Nexus-macOS/\(currentVersion.version)", forHTTPHeaderField: "User-Agent")

    let (data, response) = try await session.data(for: request)
    guard let httpResponse = response as? HTTPURLResponse else {
      throw DesktopUpdateError.invalidResponse
    }
    guard (200..<300).contains(httpResponse.statusCode) else {
      throw DesktopUpdateError.badStatusCode(httpResponse.statusCode)
    }

    let decoder = JSONDecoder()
    return try decoder.decode(T.self, from: data)
  }

  private func showUpdateAvailableAlert(_ latest: DesktopReleaseInfo) {
    guard !isPrompting else {
      return
    }
    if let stagedUpdate, stagedUpdate.release.version == latest.version {
      offerStagedInstall(stagedUpdate)
      return
    }

    let canInstall = latest.canAutoInstallPackage && currentInstallTargetURL() != nil
    startupTimeline.mark("update_check.prompt_shown", metadata: [
      "latest_version": latest.version,
      "latest_build": latest.buildNumber ?? "",
      "can_download_package": latest.canDownloadPackage ? "true" : "false",
      "can_auto_install_package": latest.canAutoInstallPackage ? "true" : "false",
      "can_install_in_place": canInstall ? "true" : "false",
      "package_signing": latest.packageSigning?.kind ?? "unknown",
      "package_developer_id": latest.packageSigning.map { $0.developerID ? "true" : "false" } ?? "unknown",
      "package_notarized": latest.packageSigning.map { $0.notarized ? "true" : "false" } ?? "unknown",
    ])
    defaults.set(latest.version, forKey: DefaultsKey.lastPromptedVersion)
    defaults.set(Date(), forKey: DefaultsKey.lastPromptedAt)

    let alert = NSAlert()
    alert.messageText = "Nexus \(latest.version) 已发布"
    alert.informativeText = updateAvailableMessage(latest, canInstall: canInstall)
    alert.alertStyle = .informational
    alert.accessoryView = Self.releaseNotesAccessoryView(latest.releaseNotes)
    alert.addButton(withTitle: canInstall ? "更新" : "前往下载")
    alert.addButton(withTitle: "稍后")

    isPrompting = true
    let response = alert.runModal()
    isPrompting = false
    guard response == .alertFirstButtonReturn else {
      return
    }
    if canInstall {
      _ = startUpdateOperation(preferredRelease: latest)
    } else {
      openReleasePage(latest, reason: "prompt")
    }
  }

  private func startUpdateOperation(preferredRelease: DesktopReleaseInfo?) -> String {
    guard !isDisabled else {
      return "disabled"
    }
    guard updateTask == nil else {
      return "in_progress"
    }

    // 侧栏“重启以完成更新”：包已校验过，用户这次点击就是确认，直接安装。
    if let stagedUpdate {
      if FileManager.default.fileExists(atPath: stagedUpdate.appURL.path) {
        startupTimeline.mark("update_check.staged_install_requested", metadata: [
          "latest_version": stagedUpdate.release.version,
        ])
        do {
          try launchUpdaterAndQuit(stagedAppURL: stagedUpdate.appURL, latest: stagedUpdate.release)
        } catch {
          clearStagedUpdate()
          startupTimeline.mark("update_check.download_failed", metadata: [
            "latest_version": stagedUpdate.release.version,
            "error": error.localizedDescription,
          ])
          showDownloadFailedAlert(stagedUpdate.release)
        }
        return "started"
      }
      clearStagedUpdate()
    }

    startupTimeline.mark("update_check.update_requested", metadata: [
      "source": preferredRelease == nil ? "sidebar" : "prompt",
    ])
    updateTask = Task { [weak self] in
      guard let self else {
        return
      }
      await self.performUpdateOperation(preferredRelease: preferredRelease)
      self.updateTask = nil
    }
    return "started"
  }

  private func performUpdateOperation(preferredRelease: DesktopReleaseInfo?) async {
    do {
      let latest = try await resolveAvailableRelease(preferredRelease)
      guard latest.isNewer(than: currentVersion) else {
        availableRelease = nil
        try? DesktopPersistentStateStore.remove(StateKey.available)
        showUpToDateAlert()
        return
      }
      availableRelease = latest
      try? DesktopPersistentStateStore.set(latest.version, forKey: StateKey.available)
      await downloadAndInstallUpdate(latest)
    } catch {
      startupTimeline.mark("update_check.update_request_failed", metadata: [
        "error": error.localizedDescription,
      ])
      showCheckFailedAlert()
    }
  }

  private func resolveAvailableRelease(
    _ preferredRelease: DesktopReleaseInfo?
  ) async throws -> DesktopReleaseInfo {
    if let preferredRelease {
      return preferredRelease
    }
    if let availableRelease {
      return availableRelease
    }
    return try await fetchLatestRelease()
  }

  private func showUpToDateAlert() {
    let alert = NSAlert()
    alert.messageText = "Nexus 已是最新版本"
    alert.informativeText = "当前版本 \(currentVersion.version)（构建 \(currentVersion.buildNumber)）"
    alert.alertStyle = .informational
    alert.addButton(withTitle: "好")
    alert.runModal()
  }

  private func showCheckFailedAlert() {
    let alert = NSAlert()
    alert.messageText = DesktopFailureCopy.updateCheckTitle
    alert.informativeText = DesktopFailureCopy.updateCheckMessage
    alert.alertStyle = .warning
    alert.addButton(withTitle: "好")
    alert.runModal()
  }

  private func downloadAndInstallUpdate(_ latest: DesktopReleaseInfo) async {
    let canInstallInPlace = currentInstallTargetURL() != nil
    guard latest.canAutoInstallPackage && canInstallInPlace else {
      startupTimeline.mark("update_check.download_unavailable", metadata: [
        "latest_version": latest.version,
        "has_package": (latest.packageDownloadURL != nil) ? "true" : "false",
        "has_sha256": (latest.packageSHA256URL != nil) ? "true" : "false",
        "reason": latest.automaticInstallUnavailableReason
          ?? (canInstallInPlace ? "unknown" : "unsupported_install_location"),
      ])
      showManualDownloadOnlyAlert(latest)
      return
    }

    startupTimeline.mark("update_check.download_started", metadata: [
      "latest_version": latest.version,
      "latest_build": latest.buildNumber ?? "",
      "package_asset": latest.packageFileName ?? "",
    ])

    do {
      let progressWindow = DesktopDownloadProgressWindow(release: latest)
      progressWindow.show()
      let downloadedUpdate: DesktopDownloadedUpdate
      let stagedAppURL: URL
      do {
        if let delta = try? await prepareDirectoryDelta(latest, reportProgress: progressWindow.report) {
          downloadedUpdate = delta.0
          stagedAppURL = delta.1
        } else {
          downloadedUpdate = try await downloadAndVerifyUpdate(latest, reportProgress: progressWindow.report)
          stagedAppURL = try await prepareAppBundle(from: downloadedUpdate)
          try await verifyStagedAppTrust(stagedAppURL)
        }
      } catch {
        progressWindow.close()
        throw error
      }
      progressWindow.close()
      startupTimeline.mark("update_check.package_trust_verified", metadata: ["staged_app": stagedAppURL.path])

      startupTimeline.mark("update_check.install_prompt_shown", metadata: [
        "latest_version": latest.version,
        "latest_build": latest.buildNumber ?? "",
        "package_path": downloadedUpdate.packageURL.path,
      ])
      let staged = StagedUpdate(release: latest, appURL: stagedAppURL)
      guard promptInstall(latest) else {
        // “稍后”保留已校验的包；侧栏改为“重启以完成更新”，点一下即可安装，不再重复下载。
        stagedUpdate = staged
        try? DesktopPersistentStateStore.set(latest.version, forKey: StateKey.ready)
        return
      }

      try launchUpdaterAndQuit(stagedAppURL: staged.appURL, latest: staged.release)
    } catch {
      startupTimeline.mark("update_check.download_failed", metadata: [
        "latest_version": latest.version,
        "error": error.localizedDescription,
      ])
      showDownloadFailedAlert(latest)
    }
  }

  private func prepareDirectoryDelta(
    _ latest: DesktopReleaseInfo,
    reportProgress: @escaping (Int64, Int64?) -> Void
  ) async throws -> (DesktopDownloadedUpdate, URL) {
    guard let installed = currentInstallTargetURL(), let full = latest.packageDownloadURL,
          let build = latest.buildNumber else { throw DesktopUpdateError.missingPackage }
    let version = currentVersion.version.components(separatedBy: "+")[0]
    let from = "\(version)-\(currentVersion.buildNumber)"
    let to = "\(latest.version.components(separatedBy: "+")[0])-\(build)"
    let remote = full.appendingPathExtension("from-\(from).delta")
    let dir = try updateDirectory(for: latest)
    let patch = dir.appendingPathComponent(remote.lastPathComponent)
    let checksum = patch.appendingPathExtension("sha256")
    try await downloadFile(from: remote.appendingPathExtension("sha256"), to: checksum)
    let expected = try Self.readExpectedSHA256(from: checksum, packageFileName: patch.lastPathComponent)
    try await downloadFile(from: remote, to: patch, reportProgress: reportProgress)
    let actual = try await Task.detached(priority: .utility) { try Self.computeSHA256(patch) }.value
    guard actual.caseInsensitiveCompare(expected) == .orderedSame else { throw DesktopUpdateError.sha256Mismatch }
    let stage = dir.appendingPathComponent("delta-Nexus.app")
    if FileManager.default.fileExists(atPath: stage.path) { try FileManager.default.removeItem(at: stage) }
    let helper = Bundle.main.bundleURL.appendingPathComponent("Contents/MacOS/nexus-server")
    try await Self.runProcess(executablePath: helper.path, arguments: ["apply-update-delta", patch.path, from, to, installed.path, stage.path])
    let signing = try await Self.runProcess(executablePath: "/usr/bin/codesign", arguments: ["-dv", "--verbose=4", installed.path])
    guard let teamLine = signing.standardError.split(separator: "\n").first(where: { $0.hasPrefix("TeamIdentifier=") }) else {
      throw DesktopUpdateError.invalidResponse
    }
    let team = String(teamLine.dropFirst("TeamIdentifier=".count))
    guard team.count == 10, team.allSatisfy({ "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789".contains($0) }) else {
      throw DesktopUpdateError.invalidResponse
    }
    try await Self.runProcess(executablePath: "/usr/bin/codesign",
      arguments: ["--verify", "--deep", "--strict", "-R=anchor apple generic and certificate leaf[subject.OU] = \"\(team)\"", stage.path])
    try await verifyStagedAppTrust(stage)
    guard let stagedBundle = Bundle(url: stage) else { throw DesktopUpdateError.invalidResponse }
    let staged = DesktopAppVersion.fromBundle(stagedBundle)
    guard staged.version.components(separatedBy: "+")[0] == latest.version.components(separatedBy: "+")[0],
          staged.buildNumber == build else { throw DesktopUpdateError.invalidResponse }
    return (DesktopDownloadedUpdate(packageURL: patch, sha256URL: checksum, packageFileName: patch.lastPathComponent, sha256Hash: actual), stage)
  }

  private func downloadAndVerifyUpdate(
    _ latest: DesktopReleaseInfo,
    reportProgress: @escaping (Int64, Int64?) -> Void
  ) async throws -> DesktopDownloadedUpdate {
    guard let packageFileName = latest.packageFileName, !packageFileName.isEmpty else {
      throw DesktopUpdateError.missingPackage
    }
    guard let packageDownloadURL = latest.packageDownloadURL else {
      throw DesktopUpdateError.missingPackage
    }
    guard let packageSHA256URL = latest.packageSHA256URL else {
      throw DesktopUpdateError.missingSHA256
    }

    let updateDirectory = try updateDirectory(for: latest)
    let packageURL = updateDirectory.appendingPathComponent(Self.safePathSegment(packageFileName))
    let sha256FileName = latest.packageSHA256FileName?.isEmpty == false
      ? latest.packageSHA256FileName!
      : "\(packageFileName).sha256"
    let sha256URL = updateDirectory.appendingPathComponent(Self.safePathSegment(sha256FileName))

    try await downloadFile(from: packageDownloadURL, to: packageURL, reportProgress: reportProgress)
    try await downloadFile(from: packageSHA256URL, to: sha256URL)

    let expectedHash = try Self.readExpectedSHA256(from: sha256URL, packageFileName: packageFileName)
    let actualHash = try await Task.detached(priority: .utility) {
      try Self.computeSHA256(packageURL)
    }.value
    guard expectedHash.caseInsensitiveCompare(actualHash) == .orderedSame else {
      try? FileManager.default.removeItem(at: packageURL)
      throw DesktopUpdateError.sha256Mismatch
    }

    return DesktopDownloadedUpdate(
      packageURL: packageURL,
      sha256URL: sha256URL,
      packageFileName: packageFileName,
      sha256Hash: actualHash.lowercased()
    )
  }

  private func downloadFile(
    from url: URL,
    to destinationURL: URL,
    reportProgress: ((Int64, Int64?) -> Void)? = nil
  ) async throws {
    try FileManager.default.createDirectory(
      at: destinationURL.deletingLastPathComponent(),
      withIntermediateDirectories: true
    )

    let temporaryURL = destinationURL.appendingPathExtension("download")
    try? FileManager.default.removeItem(at: temporaryURL)
    try? FileManager.default.removeItem(at: destinationURL)

    var request = URLRequest(url: url)
    request.timeoutInterval = Self.downloadTimeout
    request.setValue("Nexus-macOS/\(currentVersion.version)", forHTTPHeaderField: "User-Agent")

    let (bytes, response) = try await session.bytes(for: request)
    guard let httpResponse = response as? HTTPURLResponse else {
      throw DesktopUpdateError.invalidResponse
    }
    guard (200..<300).contains(httpResponse.statusCode) else {
      throw DesktopUpdateError.badStatusCode(httpResponse.statusCode)
    }

    FileManager.default.createFile(atPath: temporaryURL.path, contents: nil)
    let fileHandle = try FileHandle(forWritingTo: temporaryURL)
    defer {
      try? fileHandle.close()
    }
    let totalBytes = response.expectedContentLength > 0 ? response.expectedContentLength : nil
    var receivedBytes: Int64 = 0
    var buffer = Data()
    buffer.reserveCapacity(64 * 1_024)
    for try await byte in bytes {
      buffer.append(byte)
      if buffer.count >= 64 * 1_024 {
        try fileHandle.write(contentsOf: buffer)
        receivedBytes += Int64(buffer.count)
        buffer.removeAll(keepingCapacity: true)
        reportProgress?(receivedBytes, totalBytes)
      }
    }
    if !buffer.isEmpty {
      try fileHandle.write(contentsOf: buffer)
      receivedBytes += Int64(buffer.count)
      reportProgress?(receivedBytes, totalBytes)
    }
    try FileManager.default.moveItem(at: temporaryURL, to: destinationURL)
  }

  private func prepareAppBundle(from downloadedUpdate: DesktopDownloadedUpdate) async throws -> URL {
    let extractionRoot = downloadedUpdate.packageURL
      .deletingLastPathComponent()
      .appendingPathComponent("extracted", isDirectory: true)
    try? FileManager.default.removeItem(at: extractionRoot)
    try FileManager.default.createDirectory(at: extractionRoot, withIntermediateDirectories: true)

    switch downloadedUpdate.packageURL.pathExtension.lowercased() {
    case "zip":
      try await Self.runProcess(
        executablePath: "/usr/bin/ditto",
        arguments: ["-x", "-k", downloadedUpdate.packageURL.path, extractionRoot.path]
      )
      return try await stageAppBundle(from: extractionRoot, in: extractionRoot)
    case "dmg":
      let sourceRoot = try await mountedDMGRoot(from: downloadedUpdate.packageURL, in: extractionRoot)
      do {
        let stagedAppURL = try await stageAppBundle(from: sourceRoot, in: extractionRoot)
        _ = try? await Self.runProcess(
          executablePath: "/usr/bin/hdiutil",
          arguments: ["detach", sourceRoot.path, "-quiet"]
        )
        return stagedAppURL
      } catch {
        _ = try? await Self.runProcess(
          executablePath: "/usr/bin/hdiutil",
          arguments: ["detach", sourceRoot.path, "-quiet"]
        )
        throw error
      }
    default:
      throw DesktopUpdateError.unsupportedPackageFormat(downloadedUpdate.packageURL.pathExtension)
    }
  }

  private func stageAppBundle(from sourceRoot: URL, in extractionRoot: URL) async throws -> URL {
    let extractedAppURL = try Self.findAppBundle(in: sourceRoot)
    let stagedAppURL = extractionRoot.appendingPathComponent("staged/Nexus.app", isDirectory: true)
    try? FileManager.default.removeItem(at: stagedAppURL)
    try FileManager.default.createDirectory(
      at: stagedAppURL.deletingLastPathComponent(),
      withIntermediateDirectories: true
    )
    try await Self.runProcess(
      executablePath: "/usr/bin/ditto",
      arguments: [extractedAppURL.path, stagedAppURL.path]
    )
    return stagedAppURL
  }

  private func mountedDMGRoot(from packageURL: URL, in extractionRoot: URL) async throws -> URL {
    let mountPoint = extractionRoot.appendingPathComponent("mount", isDirectory: true)
    try FileManager.default.createDirectory(at: mountPoint, withIntermediateDirectories: true)
    do {
      try await Self.runProcess(
        executablePath: "/usr/bin/hdiutil",
        arguments: ["attach", packageURL.path, "-nobrowse", "-readonly", "-mountpoint", mountPoint.path]
      )
      return mountPoint
    } catch {
      _ = try? await Self.runProcess(
        executablePath: "/usr/bin/hdiutil",
        arguments: ["detach", mountPoint.path, "-quiet"]
      )
      throw error
    }
  }

  private func promptInstall(_ latest: DesktopReleaseInfo) -> Bool {
    let alert = NSAlert()
    alert.messageText = "Nexus \(latest.version) 已准备就绪"
    alert.informativeText = "重启 Nexus 即可完成更新。"
    alert.alertStyle = .informational
    alert.addButton(withTitle: "重启并更新")
    alert.addButton(withTitle: "稍后")

    isPrompting = true
    defer { isPrompting = false }
    return alert.runModal() == .alertFirstButtonReturn
  }

  private func offerStagedInstall(_ staged: StagedUpdate) {
    guard promptInstall(staged.release) else {
      return
    }
    _ = startUpdateOperation(preferredRelease: staged.release)
  }

  private func clearStagedUpdate() {
    stagedUpdate = nil
    try? DesktopPersistentStateStore.remove(StateKey.ready)
  }

  private func launchUpdaterAndQuit(stagedAppURL: URL, latest: DesktopReleaseInfo) throws {
    guard let targetAppURL = currentInstallTargetURL() else {
      throw DesktopUpdateError.unsupportedInstallLocation
    }

    let updateDirectory = try updateDirectory(for: latest)
    let scriptDirectory = updateDirectory.appendingPathComponent("installer", isDirectory: true)
    try FileManager.default.createDirectory(at: scriptDirectory, withIntermediateDirectories: true)

    let scriptURL = scriptDirectory.appendingPathComponent("install-nexus-update.zsh")
    let logURL = DesktopPaths.logsDirectory.appendingPathComponent("update-install-\(Self.timestamp()).log")
    try FileManager.default.createDirectory(at: DesktopPaths.logsDirectory, withIntermediateDirectories: true)
    try Self.installScript.write(to: scriptURL, atomically: true, encoding: .utf8)
    try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: scriptURL.path)

    let process = Process()
    process.executableURL = URL(fileURLWithPath: "/bin/zsh")
    process.arguments = [
      scriptURL.path,
      String(ProcessInfo.processInfo.processIdentifier),
      stagedAppURL.path,
      targetAppURL.path,
      logURL.path,
      updateDirectory.path,
    ]
    try process.run()

    startupTimeline.mark("update_check.installer_started", metadata: [
      "latest_version": latest.version,
      "target_app": targetAppURL.path,
      "staged_app": stagedAppURL.path,
      "log": logURL.path,
    ])
    NSApp.terminate(nil)
  }

  private func showManualDownloadOnlyAlert(_ latest: DesktopReleaseInfo) {
    let alert = NSAlert()
    alert.messageText = DesktopFailureCopy.automaticUpdateUnavailableTitle
    alert.informativeText = DesktopFailureCopy.automaticUpdateUnavailableMessage
    alert.alertStyle = .informational
    alert.addButton(withTitle: "前往下载")
    alert.addButton(withTitle: "稍后")
    if alert.runModal() == .alertFirstButtonReturn {
      openReleasePage(latest, reason: "download_unavailable")
    }
  }

  private func showDownloadFailedAlert(_ latest: DesktopReleaseInfo) {
    let alert = NSAlert()
    alert.messageText = DesktopFailureCopy.updateIncompleteTitle
    alert.informativeText = DesktopFailureCopy.updateIncompleteMessage
    alert.alertStyle = .warning
    alert.addButton(withTitle: "前往下载")
    alert.addButton(withTitle: "稍后")
    if alert.runModal() == .alertFirstButtonReturn {
      openReleasePage(latest, reason: "download_failed")
    }
  }

  private func openReleasePage(_ latest: DesktopReleaseInfo, reason: String) {
    startupTimeline.mark("update_check.release_page_opened", metadata: [
      "latest_version": latest.version,
      "reason": reason,
    ])
    NSWorkspace.shared.open(latest.releasePageURL)
  }

  private func updateAvailableMessage(_ latest: DesktopReleaseInfo, canInstall: Bool) -> String {
    var summary = "当前版本 \(currentVersion.version)"
    if latest.isPrerelease {
      summary += " · 预发布版本"
    }
    guard canInstall else {
      return "\(summary)\n这个版本需要前往下载页手动安装。"
    }
    return summary
  }

  private func updateDirectory(for latest: DesktopReleaseInfo) throws -> URL {
    let versionSegment = Self.safePathSegment("\(latest.version)-\(latest.buildNumber ?? "unknown")")
    let directory = DesktopPaths.cacheDirectory
      .appendingPathComponent("updates", isDirectory: true)
      .appendingPathComponent(versionSegment, isDirectory: true)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    return directory
  }

  private func currentInstallTargetURL() -> URL? {
    let appURL = Bundle.main.bundleURL.standardizedFileURL
    guard appURL.pathExtension == "app" else {
      return nil
    }

    let targetPath = appURL.path
    guard !targetPath.hasPrefix("/Volumes/") else {
      return nil
    }

    let parentPath = appURL.deletingLastPathComponent().path
    guard FileManager.default.isWritableFile(atPath: parentPath) else {
      return nil
    }
    return appURL
  }

  private func verifyStagedAppTrust(_ stagedAppURL: URL) async throws {
    guard let expectedBundleIdentifier = Bundle.main.bundleIdentifier,
          !expectedBundleIdentifier.isEmpty else {
      throw DesktopUpdateError.appBundleIdentityUnavailable
    }
    guard let stagedBundle = Bundle(url: stagedAppURL),
          let actualBundleIdentifier = stagedBundle.bundleIdentifier,
          !actualBundleIdentifier.isEmpty else {
      throw DesktopUpdateError.appBundleIdentityUnavailable
    }
    guard actualBundleIdentifier == expectedBundleIdentifier else {
      throw DesktopUpdateError.appBundleIdentityMismatch(
        expected: expectedBundleIdentifier,
        actual: actualBundleIdentifier
      )
    }

    try await Self.runProcess(
      executablePath: "/usr/bin/codesign",
      arguments: ["--verify", "--deep", "--strict", stagedAppURL.path]
    )
    try await Self.runProcess(
      executablePath: "/usr/sbin/spctl",
      arguments: ["--assess", "--type", "execute", stagedAppURL.path]
    )
  }
}

private extension DesktopUpdateChecker {
  static let releaseNotesAccessoryWidth: CGFloat = 460
  static let releaseNotesAccessoryHeight: CGFloat = 220
  static let releaseNotesMaxCharacters = 20000

  static let installScript = """
  #!/bin/zsh
  set -euo pipefail

  APP_PID="$1"
  SOURCE_APP="$2"
  TARGET_APP="$3"
  LOG_PATH="$4"
  UPDATE_DIRECTORY="$5"

  {
    echo "Nexus update installer started at $(/bin/date -u '+%Y-%m-%dT%H:%M:%SZ')"
    echo "source: ${SOURCE_APP}"
    echo "target: ${TARGET_APP}"

    for _ in {1..120}; do
      if ! /bin/kill -0 "${APP_PID}" 2>/dev/null; then
        break
      fi
      /bin/sleep 0.5
    done

    if /bin/kill -0 "${APP_PID}" 2>/dev/null; then
      echo "target process still running; terminating ${APP_PID}"
      /bin/kill "${APP_PID}" 2>/dev/null || true
      /bin/sleep 2
    fi

    if /bin/kill -0 "${APP_PID}" 2>/dev/null; then
      echo "target process did not exit"
      exit 1
    fi

    if [[ ! -d "${SOURCE_APP}" ]]; then
      echo "missing staged app: ${SOURCE_APP}"
      exit 1
    fi

    TARGET_PARENT="$(/usr/bin/dirname "${TARGET_APP}")"
    /bin/mkdir -p "${TARGET_PARENT}"
    BACKUP_APP="${TARGET_APP}.previous-update-$(/bin/date +%s)"

    if [[ -d "${TARGET_APP}" ]]; then
      /bin/mv "${TARGET_APP}" "${BACKUP_APP}"
    fi

    if ! /usr/bin/ditto "${SOURCE_APP}" "${TARGET_APP}"; then
      echo "copy failed; restoring previous app"
      if [[ -d "${BACKUP_APP}" && ! -d "${TARGET_APP}" ]]; then
        /bin/mv "${BACKUP_APP}" "${TARGET_APP}"
      fi
      exit 1
    fi

    if [[ -d "${BACKUP_APP}" ]]; then
      /bin/rm -rf "${BACKUP_APP}"
    fi

    if [[ -d "${UPDATE_DIRECTORY}" ]]; then
      if ! /bin/rm -rf "${UPDATE_DIRECTORY}"; then
        echo "update cache cleanup failed: ${UPDATE_DIRECTORY}"
      fi
    fi
    /usr/bin/open "${TARGET_APP}"
    echo "Nexus update installer finished"
  } >> "${LOG_PATH}" 2>&1
  """

  static func formatReleaseNotes(_ rawNotes: String?) -> String? {
    guard let rawNotes else {
      return nil
    }

    let normalized = rawNotes
      .replacingOccurrences(of: "\r\n", with: "\n")
      .replacingOccurrences(of: "\r", with: "\n")
      .trimmingCharacters(in: .whitespacesAndNewlines)
    guard !normalized.isEmpty else {
      return nil
    }

    guard normalized.count > releaseNotesMaxCharacters else {
      return normalized
    }

    let endIndex = normalized.index(normalized.startIndex, offsetBy: releaseNotesMaxCharacters)
    let clipped = String(normalized[..<endIndex])
      .trimmingCharacters(in: .whitespacesAndNewlines)
    return "\(clipped)\n\n...\n完整内容见下载页。"
  }

  static func releaseNotesAccessoryView(_ rawNotes: String?) -> NSView? {
    guard let releaseNotes = formatReleaseNotes(rawNotes) else {
      return nil
    }

    let container = NSView(frame: NSRect(
      x: 0,
      y: 0,
      width: releaseNotesAccessoryWidth,
      height: releaseNotesAccessoryHeight
    ))
    container.setContentHuggingPriority(.required, for: .vertical)
    container.setContentCompressionResistancePriority(.required, for: .vertical)

    let scrollHeight = releaseNotesAccessoryHeight
    let scrollView = NSScrollView(frame: NSRect(
      x: 0,
      y: 0,
      width: releaseNotesAccessoryWidth,
      height: scrollHeight
    ))
    scrollView.borderType = .bezelBorder
    scrollView.hasVerticalScroller = true
    scrollView.hasHorizontalScroller = false
    scrollView.autohidesScrollers = false
    scrollView.translatesAutoresizingMaskIntoConstraints = false
    scrollView.drawsBackground = true
    scrollView.backgroundColor = .textBackgroundColor

    let textView = NSTextView(frame: NSRect(
      x: 0,
      y: 0,
      width: releaseNotesAccessoryWidth - 2,
      height: scrollHeight
    ))
    textView.textStorage?.setAttributedString(DesktopReleaseNotesRenderer.render(releaseNotes))
    textView.isEditable = false
    textView.isSelectable = true
    textView.drawsBackground = false
    textView.allowsUndo = false
    textView.isAutomaticLinkDetectionEnabled = true
    textView.textContainerInset = NSSize(width: 8, height: 8)
    textView.isHorizontallyResizable = false
    textView.isVerticallyResizable = true
    textView.autoresizingMask = [.width]
    textView.textContainer?.lineFragmentPadding = 0
    textView.textContainer?.containerSize = NSSize(
      width: releaseNotesAccessoryWidth - 18,
      height: CGFloat.greatestFiniteMagnitude
    )
    textView.textContainer?.widthTracksTextView = true
    if let textContainer = textView.textContainer,
       let layoutManager = textView.layoutManager
    {
      layoutManager.ensureLayout(for: textContainer)
      let usedHeight = layoutManager.usedRect(for: textContainer).height + textView.textContainerInset.height * 2
      var textFrame = textView.frame
      textFrame.size.height = max(scrollHeight, usedHeight)
      textView.frame = textFrame
    }

    scrollView.documentView = textView
    container.addSubview(scrollView)
    NSLayoutConstraint.activate([
      scrollView.leadingAnchor.constraint(equalTo: container.leadingAnchor),
      scrollView.trailingAnchor.constraint(equalTo: container.trailingAnchor),
      scrollView.topAnchor.constraint(equalTo: container.topAnchor),
      scrollView.bottomAnchor.constraint(equalTo: container.bottomAnchor),
    ])
    return container
  }

  static func readExpectedSHA256(from sha256URL: URL, packageFileName: String) throws -> String {
    let content = try String(contentsOf: sha256URL, encoding: .utf8)
    var fallbackHash: String?
    for line in content.components(separatedBy: .newlines) {
      let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !trimmed.isEmpty else {
        continue
      }

      let parts = trimmed
        .split { character in character == " " || character == "\t" }
        .map(String.init)
      guard let rawHash = parts.first else {
        continue
      }

      let hash = rawHash.trimmingCharacters(in: CharacterSet(charactersIn: "\u{feff}"))
      guard isSHA256Hash(hash) else {
        continue
      }

      if parts.count == 1 {
        return hash
      }

      let publishedFileName = parts
        .dropFirst()
        .joined(separator: " ")
        .trimmingCharacters(in: .whitespacesAndNewlines)
        .trimmingCharacters(in: CharacterSet(charactersIn: "*"))
      if URL(fileURLWithPath: publishedFileName)
        .lastPathComponent
        .caseInsensitiveCompare(packageFileName) == .orderedSame {
        return hash
      }

      if fallbackHash == nil {
        fallbackHash = hash
      }
    }

    guard let fallbackHash else {
      throw DesktopUpdateError.invalidSHA256File
    }
    return fallbackHash
  }

  static func findAppBundle(in directory: URL) throws -> URL {
    let resourceKeys: [URLResourceKey] = [.isDirectoryKey]
    guard let enumerator = FileManager.default.enumerator(
      at: directory,
      includingPropertiesForKeys: resourceKeys,
      options: [.skipsHiddenFiles]
    ) else {
      throw DesktopUpdateError.appBundleNotFound
    }

    var fallbackAppURL: URL?
    for case let appURL as URL in enumerator {
      guard appURL.pathExtension == "app" else {
        continue
      }
      if appURL.lastPathComponent == "Nexus.app" {
        return appURL
      }
      if fallbackAppURL == nil {
        fallbackAppURL = appURL
      }
      enumerator.skipDescendants()
    }

    guard let fallbackAppURL else {
      throw DesktopUpdateError.appBundleNotFound
    }
    return fallbackAppURL
  }

  @discardableResult
  static func runProcess(executablePath: String, arguments: [String]) async throws -> DesktopProcessOutput {
    try await withCheckedThrowingContinuation { continuation in
      let process = Process()
      let standardOutput = Pipe()
      let standardError = Pipe()

      process.executableURL = URL(fileURLWithPath: executablePath)
      process.arguments = arguments
      process.standardOutput = standardOutput
      process.standardError = standardError
      process.terminationHandler = { process in
        let outputData = standardOutput.fileHandleForReading.readDataToEndOfFile()
        let errorData = standardError.fileHandleForReading.readDataToEndOfFile()
        let output = String(data: outputData, encoding: .utf8) ?? ""
        let error = String(data: errorData, encoding: .utf8) ?? ""
        guard process.terminationStatus == 0 else {
          continuation.resume(throwing: DesktopUpdateError.processFailed(
            executablePath,
            process.terminationStatus,
            error.isEmpty ? output : error
          ))
          return
        }

        continuation.resume(returning: DesktopProcessOutput(
          standardOutput: output,
          standardError: error
        ))
      }

      do {
        try process.run()
      } catch {
        continuation.resume(throwing: error)
      }
    }
  }

  static func safePathSegment(_ value: String) -> String {
    let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "._-"))
    let sanitized = String(value.unicodeScalars.map { scalar in
      allowed.contains(scalar) ? Character(scalar) : "_"
    })
      .trimmingCharacters(in: CharacterSet(charactersIn: "._-"))
    return sanitized.isEmpty ? "latest" : sanitized
  }

  static func timestamp() -> String {
    let formatter = DateFormatter()
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.timeZone = TimeZone(secondsFromGMT: 0)
    formatter.dateFormat = "yyyyMMdd-HHmmss"
    return formatter.string(from: Date())
  }

  nonisolated static func computeSHA256(_ fileURL: URL) throws -> String {
    let fileHandle = try FileHandle(forReadingFrom: fileURL)
    defer {
      try? fileHandle.close()
    }

    var hasher = SHA256()
    while true {
      let chunk = try fileHandle.read(upToCount: 1024 * 1024) ?? Data()
      if chunk.isEmpty {
        break
      }
      hasher.update(data: chunk)
    }

    return hasher.finalize()
      .map { String(format: "%02x", $0) }
      .joined()
  }

  private static func isSHA256Hash(_ value: String) -> Bool {
    value.count == sha256ByteCount && value.allSatisfy { character in
      character.isHexDigit
    }
  }
}
