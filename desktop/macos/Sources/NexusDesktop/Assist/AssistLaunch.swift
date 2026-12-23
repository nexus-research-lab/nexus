// INPUT: a direct user submission on the verified companion pipe.
// OUTPUT: a unique installed app URL for a single explicit open command.
// POS: host-only shortcut. Never accepts model output, paths, arguments or URLs.
import AppKit

enum AssistLaunch {
  static func target(_ input: String) -> String? {
    let text = input.lowercased()
    let prefixes = ["请帮我打开", "帮我打开", "请打开", "打开", "启动", "open ", "launch "]
    guard let prefix = prefixes.first(where: { text.hasPrefix($0) }) else { return nil }
    let name = String(text.dropFirst(prefix.count)).trimmingCharacters(in: .whitespaces)
    guard !name.isEmpty, name.count <= 80,
          name.rangeOfCharacter(from: CharacterSet(charactersIn: "/:\n\r;|&")) == nil else { return nil }
    let aliases = ["计算器": "calculator", "备忘录": "notes", "日历": "calendar",
      "邮件": "mail", "终端": "terminal", "系统设置": "system settings",
      "微信": "wechat", "飞书": "lark", "谷歌浏览器": "google chrome", "chrome": "google chrome",
      "访达": "finder", "浏览器": "safari", "vscode": "visual studio code"]
    return aliases[name] ?? name
  }

  static func resolve(_ input: String) -> URL? {
    guard let name = target(input) else { return nil }
    let roots = ["/Applications", "/System/Applications", "/System/Applications/Utilities"]
    var matches = roots.flatMap { root in
      (try? FileManager.default.contentsOfDirectory(at: URL(fileURLWithPath: root),
        includingPropertiesForKeys: nil, options: .skipsHiddenFiles)) ?? []
    }
    matches.append(URL(fileURLWithPath: "/System/Library/CoreServices/Finder.app"))
    let apps = matches.filter {
      $0.pathExtension == "app" && $0.deletingPathExtension().lastPathComponent.lowercased() == name &&
        (try? $0.resourceValues(forKeys: [.isSymbolicLinkKey]).isSymbolicLink) == false &&
        Bundle(url: $0)?.executableURL != nil
    }
    return apps.count == 1 ? apps.first : nil
  }
}
