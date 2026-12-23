// INPUT: 当前系统是否提供按 App 授权的辅助功能检查。
// OUTPUT: “系统与 App 保护覆盖”是否存在、是否已允许控制全部 App，以及对应的系统请求。
// POS: macOS 27.3 权限变化的唯一判断点。按系统符号判断，不读可能返回兼容值的版本号。
import ApplicationServices
import Foundation

enum ComputerUseProtectionOverride {
  static let isAvailable = allApplications != nil

  // 只选部分 App 时 AXIsProcessTrusted 也会返回 true，模拟的键鼠却会被系统丢弃。
  static var allowsAllApplications: Bool { check(prompt: false) }

  static func request() { _ = check(prompt: true) }

  private static let allApplications: [String: Any]? = {
    guard let option = symbol("kAXTrustedCheckOptionTargetBundleIdentifier"),
          let target = symbol("kAXTrustedCheckTargetAllApplications") else { return nil }
    return [option: target]
  }()

  private static func check(prompt: Bool) -> Bool {
    guard var options = allApplications else { return false }
    if prompt { options[kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String] = true }
    return AXIsProcessTrustedWithOptions(options as CFDictionary)
  }

  private static func symbol(_ name: String) -> String? {
    guard let address = dlsym(UnsafeMutableRawPointer(bitPattern: -2), name) else { return nil }
    return address.assumingMemoryBound(to: CFString?.self).pointee as String?
  }
}
