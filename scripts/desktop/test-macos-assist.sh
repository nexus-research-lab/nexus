#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
temp="$(mktemp -d)"
trap 'rm -rf "$temp"' EXIT
host="$temp/Host.app"
mkdir -p "$host/Contents/MacOS" "$host/Contents/Helpers"
mac=desktop/macos
swiftc -parse-as-library "$mac"/Sources/AssistContract/*.swift "$mac/Tests/AssistHost/Smoke.swift" -o "$host/Contents/MacOS/Host"
swiftc -parse-as-library "$mac/Sources/NexusAssist/Composer.swift" "$mac/Tests/AssistHost/ComposerCheck.swift" -o "$temp/composer"
"$temp/composer"
swiftc -parse-as-library "$mac/Sources/NexusAssist/"{Composer,PanelDrag}.swift "$mac/Tests/AssistHost/DragCheck.swift" -o "$temp/drag"
"$temp/drag"
swiftc -parse-as-library -target "$(uname -m)-apple-macos14" "$mac/Sources/NexusAssist/ClickThrough.swift" "$mac/Tests/AssistHost/ClickThroughCheck.swift" -o "$temp/through"
"$temp/through"
swiftc -parse-as-library -target "$(uname -m)-apple-macos14" "$mac/Sources/NexusAssist/"{Composer,PanelDrag,ScreenFollow}.swift "$mac/Tests/AssistHost/ScreenFollowCheck.swift" -o "$temp/follow"
"$temp/follow"
swiftc -parse-as-library -target "$(uname -m)-apple-macos14" "$mac/Sources/NexusAssist/"{ReplyText,HtmlPreview}.swift "$mac/Tests/AssistHost/ReplyCheck.swift" -o "$temp/reply"
"$temp/reply"
helper="$host/Contents/Helpers/Nexus Assist.app"
scripts/desktop/build-macos-assist.sh "$helper"
cp "$helper/Contents/Info.plist" "$host/Contents/Info.plist"
/usr/libexec/PlistBuddy -c 'Set :CFBundleExecutable Host' -c "Set :CFBundleIdentifier ${NEXUS_DESKTOP_BUNDLE_IDENTIFIER:-com.leemysw.nexus}" -c 'Set :CFBundleName Host' "$host/Contents/Info.plist"
codesign -fs - "$helper"
codesign -fs - "$host"
codesign --verify --deep --strict "$host"
if "$helper/Contents/MacOS/NexusAssist" </dev/null; then
  echo 'Assistant accepted a foreign parent' >&2
  exit 1
fi
"$host/Contents/MacOS/Host"
