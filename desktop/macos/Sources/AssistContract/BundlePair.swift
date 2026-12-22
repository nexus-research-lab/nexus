// INPUT: installed host and its nested application.
// OUTPUT: explicit pairing by path, signed identifiers, build and team.
// POS: local executable boundary, distinct from desktop session authorization.
import Foundation
import Security

public enum BundlePair {
  public static func companion(in host: Bundle) -> URL {
    host.bundleURL.appendingPathComponent("Contents/Helpers/Nexus Assist.app")
  }

  public static func verify(host: Bundle, assist: Bundle) throws {
    guard let id = host.bundleIdentifier, assist.bundleIdentifier == id + ".assist",
          companion(in: host).standardizedFileURL.path == assist.bundleURL.standardizedFileURL.path,
          let executable = assist.executableURL,
          executable.resolvingSymlinksInPath().path ==
            companion(in: host).appendingPathComponent("Contents/MacOS/NexusAssist").resolvingSymlinksInPath().path,
          (try assist.bundleURL.resourceValues(forKeys: [.isSymbolicLinkKey])).isSymbolicLink != true
    else { throw AssistFrame.Failure.invalid }
    for key in ["CFBundleVersion","CFBundleShortVersionString"] {
      guard let value = host.object(forInfoDictionaryKey: key) as? String, !value.isEmpty,
            assist.object(forInfoDictionaryKey: key) as? String == value else { throw AssistFrame.Failure.invalid }
    }
    let hostTeam = try signingTeam(host)
    guard try signingTeam(assist) == hostTeam else { throw AssistFrame.Failure.invalid }
  }

  private static func signingTeam(_ bundle: Bundle) throws -> String? {
    var code: SecStaticCode?
    var info: CFDictionary?
    guard SecStaticCodeCreateWithPath(bundle.bundleURL as CFURL, [], &code) == errSecSuccess,
          let code, SecStaticCodeCheckValidity(code, [], nil) == errSecSuccess,
          SecCodeCopySigningInformation(code, SecCSFlags(rawValue: kSecCSSigningInformation), &info) == errSecSuccess,
          let dict = info as? [String: Any],
          dict[kSecCodeInfoIdentifier as String] as? String == bundle.bundleIdentifier
    else { throw AssistFrame.Failure.invalid }
    return dict[kSecCodeInfoTeamIdentifier as String] as? String
  }
}
