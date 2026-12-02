import Foundation

struct DesktopAppVersion {
  let version: String
  let buildNumber: String

  static func fromBundle(_ bundle: Bundle = .main) -> DesktopAppVersion {
    DesktopAppVersion(
      version: bundle.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0.0.0",
      buildNumber: bundle.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "dev"
    )
  }

  var displayText: String {
    "版本 \(version)，构建 \(buildNumber)"
  }
}

/// 自动检查的节奏与自动提示的去重规则；纯函数，便于单测。
enum DesktopUpdateSchedule {
  /// 成功检查后的下一次间隔。
  static let checkInterval: TimeInterval = 4 * 60 * 60
  /// 调度器醒来判断是否到期的频率；短于失败重试间隔，睡眠唤醒后也能及时补检查。
  static let tickInterval: TimeInterval = 60
  /// 自动提示同一版本的最短间隔；“稍后”只推迟一天，不会永久沉默。
  static let promptSnoozeInterval: TimeInterval = 24 * 60 * 60
  /// 连续失败后的重试间隔，网络未就绪或被限流时不必等满 4 小时。
  static let retryDelays: [TimeInterval] = [2 * 60, 5 * 60, 15 * 60, 30 * 60, 60 * 60]

  static func nextCheck(after date: Date, consecutiveFailures: Int) -> Date {
    guard consecutiveFailures > 0 else {
      return date.addingTimeInterval(checkInterval)
    }
    let index = min(consecutiveFailures, retryDelays.count) - 1
    return date.addingTimeInterval(retryDelays[index])
  }

  static func shouldPromptAutomatically(
    version: String,
    lastPromptedVersion: String?,
    lastPromptedAt: Date?,
    now: Date
  ) -> Bool {
    guard lastPromptedVersion == version, let lastPromptedAt else {
      return true
    }
    return now.timeIntervalSince(lastPromptedAt) >= promptSnoozeInterval
  }

  /// 持久化的“有可用更新”只在仍比当前版本新时保留，避免升级后侧栏继续提示旧目标。
  static func isStillNewer(_ storedVersion: String?, than current: DesktopAppVersion) -> Bool {
    guard let storedVersion, !storedVersion.isEmpty else {
      return false
    }
    return ComparableVersion(storedVersion) > ComparableVersion(current.version)
  }
}

struct DesktopReleaseInfo {
  let version: String
  let buildNumber: String?
  let releaseName: String?
  let releasePageURL: URL
  let packageFileName: String?
  let packageDownloadURL: URL?
  let packageSHA256FileName: String?
  let packageSHA256URL: URL?
  let releaseNotes: String?
  let publishedAt: String?
  let isPrerelease: Bool
  let source: String
  let packageSigning: DesktopPackageSigning?

  var canDownloadPackage: Bool {
    guard let packageFileName, !packageFileName.isEmpty else {
      return false
    }
    return packageDownloadURL != nil && packageSHA256URL != nil
  }

  var canAutoInstallPackage: Bool {
    canDownloadPackage && automaticInstallUnavailableReason == nil
  }

  var automaticInstallUnavailableReason: String? {
    guard canDownloadPackage else {
      return "当前 Release 缺少可自动校验的 macOS 安装包或 sha256 文件。"
    }
    guard let packageSigning else {
      return nil
    }

    var missingRequirements: [String] = []
    if !packageSigning.developerID {
      missingRequirements.append("Developer ID 签名")
    }
    if !packageSigning.notarized {
      missingRequirements.append("公证")
    }
    guard !missingRequirements.isEmpty else {
      return nil
    }

    let signingKind = packageSigning.kind.isEmpty ? "未知" : packageSigning.kind
    let missingText = missingRequirements.joined(separator: "和")
    return "当前 Release 的 macOS 安装包为 \(signingKind) 签名，缺少 \(missingText)，无法通过 macOS Gatekeeper 自动安装。"
  }

  var displayText: String {
    if let buildNumber, !buildNumber.isEmpty {
      return "版本 \(version)，构建 \(buildNumber)"
    }
    return "版本 \(version)"
  }

  func isNewer(than current: DesktopAppVersion) -> Bool {
    let latestVersion = ComparableVersion(version)
    let currentVersion = ComparableVersion(current.version)

    if latestVersion > currentVersion {
      return true
    }
    if latestVersion < currentVersion {
      return false
    }

    guard let latestBuild = buildNumber.flatMap(Int.init),
          let currentBuild = Int(current.buildNumber) else {
      return false
    }
    return latestBuild > currentBuild
  }
}

struct ComparableVersion: Comparable {
  private let parts: [Int]

  init(_ rawValue: String) {
    let normalized = GitHubReleaseVersionNormalizer.version(from: rawValue)
    let base = normalized.split { character in
      character == "-" || character == "+"
    }
    .first ?? Substring(normalized)
    parts = base.split(separator: ".").map { Int($0) ?? 0 }
  }

  static func < (lhs: ComparableVersion, rhs: ComparableVersion) -> Bool {
    let count = max(lhs.parts.count, rhs.parts.count)
    for index in 0..<count {
      let left = index < lhs.parts.count ? lhs.parts[index] : 0
      let right = index < rhs.parts.count ? rhs.parts[index] : 0
      if left != right {
        return left < right
      }
    }
    return false
  }
}

enum GitHubReleaseVersionNormalizer {
  static func version(from rawValue: String) -> String {
    let trimmed = rawValue.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.lowercased().hasPrefix("v") {
      return String(trimmed.dropFirst())
    }
    return trimmed
  }
}

struct GitHubRelease: Decodable {
  let tagName: String
  let name: String?
  let htmlURL: URL?
  let body: String?
  let prerelease: Bool
  let publishedAt: String?
  let assets: [GitHubReleaseAsset]

  private enum CodingKeys: String, CodingKey {
    case tagName = "tag_name"
    case name
    case htmlURL = "html_url"
    case body
    case prerelease
    case publishedAt = "published_at"
    case assets
  }
}

struct GitHubReleaseAsset: Decodable {
  let name: String
  let browserDownloadURL: URL?

  private enum CodingKeys: String, CodingKey {
    case name
    case browserDownloadURL = "browser_download_url"
  }
}

enum DesktopReleaseAssetSelector {
  static func macOSMetadataAsset(
    in assets: [GitHubReleaseAsset],
    architecture: String = DesktopArchitecture.current
  ) -> GitHubReleaseAsset? {
    macOSAsset(in: assets, architecture: architecture) { name in
      name.contains("macos") && name.hasSuffix(".metadata.json")
    }
  }

  static func macOSPackageAsset(
    in assets: [GitHubReleaseAsset],
    architecture: String = DesktopArchitecture.current
  ) -> GitHubReleaseAsset? {
    macOSAsset(in: assets, architecture: architecture) { name in
      name.contains("macos") && (name.hasSuffix(".dmg") || name.hasSuffix(".zip"))
    }
  }

  static func macOSPackageSHA256Asset(
    in assets: [GitHubReleaseAsset],
    packageAsset: GitHubReleaseAsset?,
    architecture: String = DesktopArchitecture.current
  ) -> GitHubReleaseAsset? {
    if let packageAsset {
      return assets.first { asset in
        asset.name.caseInsensitiveCompare("\(packageAsset.name).sha256") == .orderedSame
      }
    }

    return macOSAsset(in: assets, architecture: architecture) { name in
      name.contains("macos") &&
        (name.hasSuffix(".dmg.sha256") || name.hasSuffix(".zip.sha256"))
    }
  }

  private static func macOSAsset(
    in assets: [GitHubReleaseAsset],
    architecture: String,
    matches: (String) -> Bool
  ) -> GitHubReleaseAsset? {
    let candidates = assets.filter { matches($0.name.lowercased()) }
    if let expectedArchitecture = DesktopArchitecture.normalized(architecture),
       let exactMatch = candidates.first(where: {
         macOSAssetArchitecture($0.name) == expectedArchitecture
       }) {
      return exactMatch
    }
    return candidates.first { macOSAssetArchitecture($0.name) == nil }
  }

  private static func macOSAssetArchitecture(_ name: String) -> String? {
    let normalizedName = name.lowercased()
    if normalizedName.contains("-arm64-") || normalizedName.contains("-aarch64-") {
      return "arm64"
    }
    if normalizedName.contains("-x86_64-") ||
      normalizedName.contains("-amd64-") ||
      normalizedName.contains("-intel-") {
      return "x86_64"
    }
    return nil
  }
}

struct DesktopPackageMetadata: Decodable {
  let architecture: String?
  let version: String
  let buildNumber: String
  let signing: DesktopPackageSigning?

  private enum CodingKeys: String, CodingKey {
    case architecture
    case version
    case buildNumber = "build_number"
    case signing
  }
}

enum DesktopArchitecture {
  static var current: String {
    #if arch(arm64)
      return "arm64"
    #elseif arch(x86_64)
      return "x86_64"
    #else
      return "unknown"
    #endif
  }

  static func normalized(_ value: String) -> String? {
    switch value.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
    case "arm64", "aarch64":
      return "arm64"
    case "x86_64", "amd64", "intel":
      return "x86_64"
    default:
      return nil
    }
  }

  static func matches(_ candidate: String, expected: String) -> Bool {
    guard let candidate = normalized(candidate), let expected = normalized(expected) else {
      return false
    }
    return candidate == expected
  }
}

struct DesktopPackageSigning: Decodable {
  let kind: String
  let developerID: Bool
  let notarized: Bool

  private enum CodingKeys: String, CodingKey {
    case kind
    case developerID = "developer_id"
    case notarized
  }

  init(from decoder: Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    kind = try container.decodeIfPresent(String.self, forKey: .kind) ?? "unknown"
    developerID = try container.decodeIfPresent(Bool.self, forKey: .developerID) ?? false
    notarized = try container.decodeIfPresent(Bool.self, forKey: .notarized) ?? false
  }
}

struct DesktopDownloadedUpdate {
  let packageURL: URL
  let sha256URL: URL
  let packageFileName: String
  let sha256Hash: String
}

struct DesktopProcessOutput {
  let standardOutput: String
  let standardError: String
}

enum DesktopUpdateError: LocalizedError {
  case invalidResponse
  case badStatusCode(Int)
  case missingPackage
  case missingSHA256
  case invalidSHA256File
  case sha256Mismatch
  case unsupportedPackageFormat(String)
  case appBundleNotFound
  case unsupportedInstallLocation
  case packageArchitectureMismatch(expected: String, actual: String)
  case appBundleIdentityUnavailable
  case appBundleIdentityMismatch(expected: String, actual: String)
  case processFailed(String, Int32, String)

  var errorDescription: String? {
    switch self {
    case .invalidResponse:
      return "更新服务返回了无效响应。"
    case let .badStatusCode(statusCode):
      return "更新服务返回 HTTP \(statusCode)。"
    case .missingPackage:
      return "当前 Release 缺少 macOS 安装包。"
    case .missingSHA256:
      return "当前 Release 缺少 macOS 安装包 sha256 文件。"
    case .invalidSHA256File:
      return "sha256 文件中没有找到有效的 SHA256 值。"
    case .sha256Mismatch:
      return "下载的 macOS 安装包 sha256 校验未通过，已丢弃本地文件。"
    case let .unsupportedPackageFormat(fileExtension):
      return "不支持的 macOS 更新包格式：\(fileExtension)。"
    case .appBundleNotFound:
      return "更新包中没有找到可替换的 Nexus.app。"
    case .unsupportedInstallLocation:
      return "当前 Nexus.app 所在位置不可自动替换。"
    case let .packageArchitectureMismatch(expected, actual):
      return "更新包架构不匹配，期望 \(expected)，实际 \(actual)。"
    case .appBundleIdentityUnavailable:
      return "更新包缺少可验证的 App 标识，无法自动安装。"
    case let .appBundleIdentityMismatch(expected, actual):
      return "更新包 App 标识不匹配，期望 \(expected)，实际 \(actual)。"
    case let .processFailed(executablePath, statusCode, output):
      let detail = output.trimmingCharacters(in: .whitespacesAndNewlines)
      if detail.isEmpty {
        return "\(executablePath) 执行失败，退出码 \(statusCode)。"
      }
      return "\(executablePath) 执行失败，退出码 \(statusCode)：\(detail)"
    }
  }
}
