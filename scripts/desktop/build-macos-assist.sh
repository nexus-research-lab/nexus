#!/usr/bin/env bash
# Assemble the same companion for local testing and nested host signing.
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
mac="$root/desktop/macos"
out="${1:-$mac/.build/assist/Nexus Assist.app}"
bin="${2:-}"
if [[ -z "$bin" ]]; then
  swift build --package-path "$mac" -c release --product NexusAssist
  bin="$(swift build --package-path "$mac" -c release --show-bin-path)"
fi
id="${NEXUS_DESKTOP_BUNDLE_IDENTIFIER:-com.leemysw.nexus}"
version="${NEXUS_DESKTOP_VERSION:-$(cd "$root/web" && node -p "require('./package.json').version")}"
build="${NEXUS_DESKTOP_BUILD_NUMBER:-$(git -C "$root" rev-list --count HEAD)}"
mkdir -p "$out/Contents/MacOS" "$out/Contents/Resources"
install -m 755 "$bin/NexusAssist" "$out/Contents/MacOS/NexusAssist"
cp "$mac/Resources/AppIcon.icns" "$out/Contents/Resources/"
for pose in front-wave right-profile; do
  cp "$root/web/public/nexus/nexus-mascot-$pose.png" "$out/Contents/Resources/"
done
python3 - "$out/Contents/Info.plist" "$id" "$version" "$build" <<'PY'
import plistlib,sys
path,identifier,version,build=sys.argv[1:]
with open(path,'wb') as f:
    plistlib.dump(dict(CFBundleName='Nexus Assist',CFBundleDisplayName='Nexus Assist',
        CFBundleIdentifier=identifier+'.assist',CFBundleExecutable='NexusAssist',
        CFBundleShortVersionString=version,CFBundleVersion=build,CFBundlePackageType='APPL',
        CFBundleIconFile='AppIcon',LSMinimumSystemVersion='14.2',LSUIElement=True,
        NSHighResolutionCapable=True),f)
PY
if [[ $# == 0 ]]; then
  codesign --force --sign - --timestamp=none "$out"
  codesign --verify --strict "$out"
fi
