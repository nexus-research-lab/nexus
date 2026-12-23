#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
MACOS_DIR="${ROOT_DIR}/desktop/macos"
APP_NAME="${NEXUS_DESKTOP_APP_NAME:-Nexus}"
EXECUTABLE_NAME="${NEXUS_DESKTOP_EXECUTABLE_NAME:-Nexus}"
BUNDLE_IDENTIFIER="${NEXUS_DESKTOP_BUNDLE_IDENTIFIER:-com.leemysw.nexus}"
APP_VERSION="${NEXUS_DESKTOP_VERSION:-$(cd "${ROOT_DIR}/web" && node -p "require('./package.json').version")}"
BUILD_NUMBER="${NEXUS_DESKTOP_BUILD_NUMBER:-$(git -C "${ROOT_DIR}" rev-list --count HEAD 2>/dev/null || date +%Y%m%d%H%M%S)}"
APP_BUILD_DIR="${NEXUS_DESKTOP_APP_BUILD_DIR:-${MACOS_DIR}/.build/app}"
APP_BUNDLE="${APP_BUILD_DIR}/${APP_NAME}.app"
OUTPUT_DIR="${NEXUS_DESKTOP_PACKAGE_OUTPUT_DIR:-${MACOS_DIR}/.build/package}"

case "${NEXUS_DESKTOP_TARGET_ARCH:-$(uname -m)}" in
  arm64 | aarch64)
    TARGET_ARCH="arm64"
    TARGET_GOARCH="arm64"
    PACKAGE_ARCH_LABEL="arm64"
    PACKAGE_ARCH_DISPLAY="Apple Silicon (arm64)"
    ;;
  x86_64 | amd64 | intel)
    TARGET_ARCH="x86_64"
    TARGET_GOARCH="amd64"
    PACKAGE_ARCH_LABEL="intel"
    PACKAGE_ARCH_DISPLAY="Intel (x86_64)"
    ;;
  *)
    echo "unsupported macOS target architecture: ${NEXUS_DESKTOP_TARGET_ARCH:-$(uname -m)}" >&2
    echo "supported architectures: arm64, x86_64" >&2
    exit 1
    ;;
esac

DIST_NAME="${NEXUS_DESKTOP_PACKAGE_NAME:-${APP_NAME}-macos-${PACKAGE_ARCH_LABEL}-${APP_VERSION}-${BUILD_NUMBER}}"
STAGING_ROOT="${OUTPUT_DIR}/staging"
STAGING_DIR="${STAGING_ROOT}/${DIST_NAME}"
DMG_DIR="${STAGING_ROOT}/${DIST_NAME}-dmg"
ARTIFACT_FORMAT="${NEXUS_DESKTOP_PACKAGE_FORMAT:-zip}"
ARTIFACT_PATH="${OUTPUT_DIR}/${DIST_NAME}.${ARTIFACT_FORMAT}"
SHA256_PATH="${ARTIFACT_PATH}.sha256"
METADATA_PATH="${STAGING_DIR}/PACKAGE-METADATA.json"
if [[ "${ARTIFACT_FORMAT}" == "dmg" && -z "${NEXUS_DESKTOP_PACKAGE_METADATA_PATH:-}" ]]; then
  METADATA_EXPORT_PATH="${OUTPUT_DIR}/${DIST_NAME}.dmg.metadata.json"
else
  METADATA_EXPORT_PATH="${NEXUS_DESKTOP_PACKAGE_METADATA_PATH:-${OUTPUT_DIR}/${DIST_NAME}.metadata.json}"
fi
CREATED_AT="$(date -u +"%Y-%m-%dT%H:%M:%SZ")"
COMMIT_SHA="$(git -C "${ROOT_DIR}" rev-parse HEAD 2>/dev/null || echo unknown)"
COMMIT_SHORT="$(git -C "${ROOT_DIR}" rev-parse --short HEAD 2>/dev/null || echo unknown)"
SOURCE_DIRTY=false
PACKAGE_SIGNING_KIND="unsigned"
PACKAGE_SIGNING_DEVELOPER_ID=false
PACKAGE_SIGNING_NOTARIZED=false
PACKAGE_SIGNING_TEAM_ID=""
PACKAGE_KEYCHAIN_EXPECTED_STORAGE="file"
PACKAGE_KEYCHAIN_EXPECTED_REASON="ad_hoc_signature"

is_enabled() {
  case "$(printf '%s' "${1:-}" | tr '[:upper:]' '[:lower:]')" in
    1 | true | yes | on)
      return 0
      ;;
    *)
      return 1
      ;;
  esac
}

require_macho_architecture() {
  local executable_path="$1"
  local executable_architectures
  executable_architectures="$(lipo -archs "${executable_path}" 2>/dev/null || true)"
  if [[ " ${executable_architectures} " != *" ${TARGET_ARCH} "* ]]; then
    echo "macOS package architecture mismatch: ${executable_path}" >&2
    echo "expected ${TARGET_ARCH}, got ${executable_architectures:-unknown}" >&2
    exit 1
  fi
}

detect_app_signature() {
  if ! command -v codesign >/dev/null 2>&1; then
    return 0
  fi

  local signature_details
  signature_details="$(codesign -dv --verbose=4 "${APP_BUNDLE}" 2>&1 || true)"
  if printf '%s\n' "${signature_details}" | grep -q '^Authority=Developer ID Application:'; then
    PACKAGE_SIGNING_KIND="developer-id"
    PACKAGE_SIGNING_DEVELOPER_ID=true
    PACKAGE_KEYCHAIN_EXPECTED_STORAGE="keychain"
    PACKAGE_KEYCHAIN_EXPECTED_REASON="signed_auto"
  elif printf '%s\n' "${signature_details}" | grep -q '^Signature=adhoc'; then
    PACKAGE_SIGNING_KIND="ad-hoc"
  elif printf '%s\n' "${signature_details}" | grep -q '^Authority='; then
    PACKAGE_SIGNING_KIND="custom"
  fi

  PACKAGE_SIGNING_TEAM_ID="$(
    printf '%s\n' "${signature_details}" |
      awk -F= '/^TeamIdentifier=/ { print $2; exit }'
  )"
  if [[ "${PACKAGE_SIGNING_TEAM_ID}" == "not set" ]]; then
    PACKAGE_SIGNING_TEAM_ID=""
  fi
}

submit_for_notarization() {
  local package_path="$1"
  local label="$2"
  local auth_args=()

  if [[ -n "${NEXUS_DESKTOP_NOTARY_PROFILE:-}" ]]; then
    auth_args+=(--keychain-profile "${NEXUS_DESKTOP_NOTARY_PROFILE}")
  else
    if [[ -z "${NEXUS_DESKTOP_NOTARY_APPLE_ID:-}" ||
      -z "${NEXUS_DESKTOP_NOTARY_TEAM_ID:-}" ||
      -z "${NEXUS_DESKTOP_NOTARY_PASSWORD:-}" ]]; then
      echo "missing notarization credentials" >&2
      echo "set NEXUS_DESKTOP_NOTARY_PROFILE, or set NEXUS_DESKTOP_NOTARY_APPLE_ID/NEXUS_DESKTOP_NOTARY_TEAM_ID/NEXUS_DESKTOP_NOTARY_PASSWORD" >&2
      exit 1
    fi
    auth_args+=(
      --apple-id "${NEXUS_DESKTOP_NOTARY_APPLE_ID}"
      --team-id "${NEXUS_DESKTOP_NOTARY_TEAM_ID}"
      --password "${NEXUS_DESKTOP_NOTARY_PASSWORD}"
    )
  fi

  local attempts="${NEXUS_DESKTOP_NOTARY_ATTEMPTS:-3}"
  local attempt=1
  local log_path="${OUTPUT_DIR}/notarytool-submit.log"
  echo "==> Notarizing ${label}"
  # 上传或轮询时的网络抖动会让 notarytool 非零退出；Apple 明确判定 Invalid/Rejected 时重试无意义，直接失败。
  until xcrun notarytool submit "${package_path}" "${auth_args[@]}" --wait 2>&1 | tee "${log_path}"; do
    if grep -Eq 'status: (Invalid|Rejected)' "${log_path}"; then
      echo "notarization rejected for ${label}" >&2
      return 1
    fi
    if ((attempt >= attempts)); then
      return 1
    fi
    echo "notarytool attempt ${attempt}/${attempts} failed; retrying in $((attempt * 15))s" >&2
    sleep $((attempt * 15))
    attempt=$((attempt + 1))
  done
  rm -f "${log_path}"
}

staple_notarization_ticket() {
  local package_path="$1"
  local attempts="${NEXUS_DESKTOP_STAPLE_ATTEMPTS:-6}"
  local attempt=1
  local output
  echo "==> Stapling notarization ticket: ${package_path}"
  # 公证刚 Accepted 时票据可能尚未同步到 Apple CDN，stapler 会失败（CI 上见过 exit 68）；退避重试。
  # staple 成功后 validate 也可能因同一原因返回 68（dmg 上见过），两步一起重试。
  until output="$(xcrun stapler staple "${package_path}" 2>&1 && xcrun stapler validate "${package_path}" 2>&1)"; do
    if ((attempt >= attempts)); then
      echo "${output}" >&2
      return 1
    fi
    # 首次重试至少等 30s：Accepted 后票据同步到 CDN 通常要半分钟以上，过早重试只会再撞一次 68。
    echo "stapler attempt ${attempt}/${attempts} failed; retrying in $((attempt * 20 + 10))s" >&2
    sleep $((attempt * 20 + 10))
    attempt=$((attempt + 1))
  done
}

notarize_app_bundle() {
  if ! is_enabled "${NEXUS_DESKTOP_NOTARIZE:-0}"; then
    return 0
  fi
  if [[ "${PACKAGE_SIGNING_DEVELOPER_ID}" != "true" ]]; then
    echo "NEXUS_DESKTOP_NOTARIZE=1 requires a Developer ID Application signature" >&2
    echo "set NEXUS_DESKTOP_CODESIGN_IDENTITY='Developer ID Application: Your Name (TEAMID)'" >&2
    exit 1
  fi
  if ! command -v xcrun >/dev/null 2>&1; then
    echo "xcrun is required for notarization" >&2
    exit 1
  fi
  if ! command -v ditto >/dev/null 2>&1; then
    echo "ditto is required to create the notarization archive" >&2
    exit 1
  fi

  local notary_zip_path="${OUTPUT_DIR}/${DIST_NAME}-notary.zip"
  rm -f "${notary_zip_path}"
  echo "==> Creating notarization archive"
  (
    cd "$(dirname "${APP_BUNDLE}")"
    COPYFILE_DISABLE=1 ditto -c -k --keepParent "$(basename "${APP_BUNDLE}")" "${notary_zip_path}"
  )
  submit_for_notarization "${notary_zip_path}" "${APP_NAME}.app"
  staple_notarization_ticket "${APP_BUNDLE}"
  spctl --assess --type execute --verbose "${APP_BUNDLE}" >/dev/null
  PACKAGE_SIGNING_NOTARIZED=true
}

notarize_dmg_artifact() {
  if [[ "${ARTIFACT_FORMAT}" != "dmg" || "${PACKAGE_SIGNING_NOTARIZED}" != "true" ]]; then
    return 0
  fi
  if ! is_enabled "${NEXUS_DESKTOP_NOTARIZE_DMG:-1}"; then
    return 0
  fi
  submit_for_notarization "${ARTIFACT_PATH}" "${ARTIFACT_FORMAT} artifact"
  staple_notarization_ticket "${ARTIFACT_PATH}"
}

case "${ARTIFACT_FORMAT}" in
  zip | dmg)
    ;;
  *)
    echo "unsupported macOS artifact format: ${ARTIFACT_FORMAT}" >&2
    echo "supported formats: zip, dmg" >&2
    exit 1
    ;;
esac

if ! git -C "${ROOT_DIR}" diff --quiet --ignore-submodules -- ||
  ! git -C "${ROOT_DIR}" diff --cached --quiet --ignore-submodules -- ||
  [[ -n "$(git -C "${ROOT_DIR}" ls-files --others --exclude-standard)" ]]; then
  SOURCE_DIRTY=true
fi

export NEXUS_DESKTOP_VERSION="${APP_VERSION}"
export NEXUS_DESKTOP_BUILD_NUMBER="${BUILD_NUMBER}"
export NEXUS_DESKTOP_APP_BUILD_DIR="${APP_BUILD_DIR}"
export NEXUS_DESKTOP_BUNDLE_NXS_RUNTIME="${NEXUS_DESKTOP_BUNDLE_NXS_RUNTIME:-1}"
export NEXUS_DESKTOP_BUNDLE_CUA_RUNTIME="${NEXUS_DESKTOP_BUNDLE_CUA_RUNTIME:-${NEXUS_DESKTOP_ENABLE_ASSIST:-1}}"
export NEXUS_DESKTOP_TARGET_ARCH="${TARGET_ARCH}"
export NEXUS_DESKTOP_NXS_GOARCH="${NEXUS_DESKTOP_NXS_GOARCH:-${TARGET_GOARCH}}"

if [[ "${NEXUS_DESKTOP_PACKAGE_SKIP_BUILD:-0}" != "1" ]]; then
  "${ROOT_DIR}/scripts/desktop/build-macos-app.sh"
fi

if [[ ! -d "${APP_BUNDLE}" ]]; then
  echo "missing app bundle: ${APP_BUNDLE}" >&2
  exit 1
fi

require_macho_architecture "${APP_BUNDLE}/Contents/MacOS/${EXECUTABLE_NAME}"
require_macho_architecture "${APP_BUNDLE}/Contents/MacOS/nexus-server"
require_macho_architecture "${APP_BUNDLE}/Contents/Resources/bin/nexusctl"
require_macho_architecture "${APP_BUNDLE}/Contents/Resources/bin/nexuscfg"

NXS_RUNTIME_PATH="${APP_BUNDLE}/Contents/Resources/bin/nxs"
if is_enabled "${NEXUS_DESKTOP_BUNDLE_NXS_RUNTIME}" && [[ ! -x "${NXS_RUNTIME_PATH}" ]]; then
  echo "missing bundled nxs runtime: ${NXS_RUNTIME_PATH}" >&2
  exit 1
fi
if [[ -x "${NXS_RUNTIME_PATH}" ]]; then
  require_macho_architecture "${NXS_RUNTIME_PATH}"
fi
if [[ -x "${APP_BUNDLE}/Contents/Resources/bin/rg" ]]; then
  require_macho_architecture "${APP_BUNDLE}/Contents/Resources/bin/rg"
fi
if is_enabled "${NEXUS_DESKTOP_ENABLE_ASSIST:-1}"; then
  require_macho_architecture "${APP_BUNDLE}/Contents/Helpers/Nexus Assist.app/Contents/MacOS/NexusAssist"
  if [[ "$(/usr/libexec/PlistBuddy -c 'Print :NexusAssistEnabled' "${APP_BUNDLE}/Contents/Info.plist")" != true ]] ||
     ! is_enabled "${NEXUS_DESKTOP_BUNDLE_CUA_RUNTIME}"; then
    echo "Assist packages require both the enabled helper and bundled CUA." >&2
    exit 1
  fi
fi
CUA_RUNTIME_PATH="${APP_BUNDLE}/Contents/Resources/bin/nexuscua"
if is_enabled "${NEXUS_DESKTOP_BUNDLE_CUA_RUNTIME}" && [[ ! -x "${CUA_RUNTIME_PATH}" ]]; then
  echo "missing bundled CUA runtime: ${CUA_RUNTIME_PATH}" >&2
  exit 1
fi
if [[ -x "${CUA_RUNTIME_PATH}" ]]; then
  require_macho_architecture "${CUA_RUNTIME_PATH}"
fi

plutil -lint "${APP_BUNDLE}/Contents/Info.plist" >/dev/null
if command -v codesign >/dev/null 2>&1; then
  codesign --verify --deep --strict "${APP_BUNDLE}" >/dev/null
fi

detect_app_signature

# Even skip-build packages must pair the actual sidecar with its bundled nxs.
# Keep evidence outside the signed App so verification does not change its seal.
RUNTIME_COMPATIBILITY_PATH=""
if [[ -x "${NXS_RUNTIME_PATH}" ]]; then
  RUNTIME_COMPATIBILITY_PATH="${OUTPUT_DIR}/${DIST_NAME}.runtime-compatibility.json"
  bash "${ROOT_DIR}/scripts/desktop/check-macos-runtime.sh" "${APP_BUNDLE}" "${RUNTIME_COMPATIBILITY_PATH}"
fi

if [[ "${NEXUS_DESKTOP_PACKAGE_SKIP_SMOKE:-0}" != "1" ]]; then
  NEXUS_DESKTOP_SMOKE_EXPECTED_CREDENTIALS_STORAGE="${NEXUS_DESKTOP_SMOKE_EXPECTED_CREDENTIALS_STORAGE:-${PACKAGE_KEYCHAIN_EXPECTED_STORAGE}}" \
    NEXUS_DESKTOP_SMOKE_EXPECT_NXS_RUNTIME="${NEXUS_DESKTOP_SMOKE_EXPECT_NXS_RUNTIME:-${NEXUS_DESKTOP_BUNDLE_NXS_RUNTIME}}" \
    "${ROOT_DIR}/scripts/desktop/smoke-macos-app.sh"
fi

mkdir -p "${OUTPUT_DIR}"
notarize_app_bundle

rm -rf "${STAGING_DIR}" "${DMG_DIR}" "${ARTIFACT_PATH}" "${SHA256_PATH}" "${METADATA_EXPORT_PATH}"
mkdir -p "${STAGING_DIR}" "${OUTPUT_DIR}"

if [[ "${ARTIFACT_FORMAT}" == "zip" ]]; then
  rsync -a --delete --exclude ".DS_Store" "${APP_BUNDLE}/" "${STAGING_DIR}/${APP_NAME}.app/"
fi
NXS_RUNTIME_BUNDLED=false
if [[ -x "${NXS_RUNTIME_PATH}" ]]; then
  NXS_RUNTIME_BUNDLED=true
fi
CUA_STAGE_BUNDLED=false
if [[ -x "$(dirname "${CUA_RUNTIME_PATH}")/nexuscua-stage" ]]; then
  CUA_STAGE_BUNDLED=true
fi
CUA_RUNTIME_BUNDLED=false
if [[ -x "${CUA_RUNTIME_PATH}" ]]; then
  CUA_RUNTIME_BUNDLED=true
fi

{
  printf 'Nexus macOS app package\n\n'
  printf 'Version: %s\n' "${APP_VERSION}"
  printf 'Build: %s\n' "${BUILD_NUMBER}"
  printf 'Architecture: %s\n' "${PACKAGE_ARCH_DISPLAY}"
  printf 'Commit: %s\n' "${COMMIT_SHORT}"
  printf 'Created: %s\n\n' "${CREATED_AT}"
  if [[ "${PACKAGE_SIGNING_DEVELOPER_ID}" == "true" && "${PACKAGE_SIGNING_NOTARIZED}" == "true" ]]; then
    printf 'This package is Developer ID signed and notarized.\n'
    if [[ -n "${PACKAGE_SIGNING_TEAM_ID}" ]]; then
      printf 'Developer Team: %s\n' "${PACKAGE_SIGNING_TEAM_ID}"
    fi
    printf 'After verifying the sha256 file, drag %s.app to /Applications.\n\n' "${APP_NAME}"
  else
    printf 'This package is %s signed and not notarized.\n' "${PACKAGE_SIGNING_KIND}"
    printf 'After verifying the sha256 file, drag %s.app to /Applications.\n' "${APP_NAME}"
    printf 'If macOS blocks the app because it is not notarized, use Finder right-click Open for trusted builds.\n'
    printf 'For local test machines only, quarantine can also be removed with:\n'
    printf '  xattr -dr com.apple.quarantine /Applications/%s.app\n\n' "${APP_NAME}"
  fi
  printf 'Data directory: ~/.nexus\n'
  printf 'Log directory: ~/.nexus/app/logs\n'
  printf 'To reset app data, quit Nexus first, then remove ~/.nexus.\n'
} > "${STAGING_DIR}/README.txt"

PACKAGE_APP_NAME="${APP_NAME}" \
PACKAGE_EXECUTABLE_NAME="${EXECUTABLE_NAME}" \
PACKAGE_BUNDLE_IDENTIFIER="${BUNDLE_IDENTIFIER}" \
PACKAGE_APP_VERSION="${APP_VERSION}" \
PACKAGE_BUILD_NUMBER="${BUILD_NUMBER}" \
PACKAGE_ARCHITECTURE="${TARGET_ARCH}" \
PACKAGE_CREATED_AT="${CREATED_AT}" \
PACKAGE_COMMIT_SHA="${COMMIT_SHA}" \
PACKAGE_COMMIT_SHORT="${COMMIT_SHORT}" \
PACKAGE_SOURCE_DIRTY="${SOURCE_DIRTY}" \
PACKAGE_DIST_NAME="${DIST_NAME}" \
PACKAGE_ARTIFACT_FORMAT="${ARTIFACT_FORMAT}" \
PACKAGE_NXS_RUNTIME_BUNDLED="${NXS_RUNTIME_BUNDLED}" \
PACKAGE_NXS_RUNTIME_RELEASE="${NEXUS_DESKTOP_NXS_RELEASE:-${NEXUS_NXS_RUNTIME_RELEASE:-nxs-v0.4.1}}" \
PACKAGE_CUA_RUNTIME_BUNDLED="${CUA_RUNTIME_BUNDLED}" \
PACKAGE_CUA_STAGE_BUNDLED="${CUA_STAGE_BUNDLED}" \
PACKAGE_RUNTIME_COMPATIBILITY_PATH="${RUNTIME_COMPATIBILITY_PATH}" \
PACKAGE_SIGNING_KIND="${PACKAGE_SIGNING_KIND}" \
PACKAGE_SIGNING_DEVELOPER_ID="${PACKAGE_SIGNING_DEVELOPER_ID}" \
PACKAGE_SIGNING_NOTARIZED="${PACKAGE_SIGNING_NOTARIZED}" \
PACKAGE_SIGNING_TEAM_ID="${PACKAGE_SIGNING_TEAM_ID}" \
PACKAGE_KEYCHAIN_EXPECTED_STORAGE="${PACKAGE_KEYCHAIN_EXPECTED_STORAGE}" \
PACKAGE_KEYCHAIN_EXPECTED_REASON="${PACKAGE_KEYCHAIN_EXPECTED_REASON}" \
node - "${METADATA_PATH}" <<'NODE'
const fs = require("fs");

const outputPath = process.argv[2];
const env = process.env;
const metadata = {
  app_name: env.PACKAGE_APP_NAME,
  executable_name: env.PACKAGE_EXECUTABLE_NAME,
  bundle_identifier: env.PACKAGE_BUNDLE_IDENTIFIER,
  platform: "macos",
  architecture: env.PACKAGE_ARCHITECTURE,
  version: env.PACKAGE_APP_VERSION,
  build_number: env.PACKAGE_BUILD_NUMBER,
  created_at: env.PACKAGE_CREATED_AT,
  source: {
    commit: env.PACKAGE_COMMIT_SHA,
    short_commit: env.PACKAGE_COMMIT_SHORT,
    dirty: env.PACKAGE_SOURCE_DIRTY === "true",
  },
  signing: {
    kind: env.PACKAGE_SIGNING_KIND,
    developer_id: env.PACKAGE_SIGNING_DEVELOPER_ID === "true",
    notarized: env.PACKAGE_SIGNING_NOTARIZED === "true",
    team_id: env.PACKAGE_SIGNING_TEAM_ID || null,
  },
  keychain: {
    expected_storage: env.PACKAGE_KEYCHAIN_EXPECTED_STORAGE,
    expected_reason: env.PACKAGE_KEYCHAIN_EXPECTED_REASON,
  },
  runtime: {
    nxs: {
      bundled: env.PACKAGE_NXS_RUNTIME_BUNDLED === "true",
      release: env.PACKAGE_NXS_RUNTIME_RELEASE,
      relative_path: "Contents/Resources/bin/nxs",
      compatibility: env.PACKAGE_RUNTIME_COMPATIBILITY_PATH
        ? JSON.parse(fs.readFileSync(env.PACKAGE_RUNTIME_COMPATIBILITY_PATH, "utf8")) : null,
    },
    cua: {
      bundled: env.PACKAGE_CUA_RUNTIME_BUNDLED === "true",
      relative_path: "Contents/Resources/bin/nexuscua",
      stage_bundled: env.PACKAGE_CUA_STAGE_BUNDLED === "true",
    },
  },
  artifact: {
    name: env.PACKAGE_DIST_NAME,
    format: env.PACKAGE_ARTIFACT_FORMAT,
  },
  validation: {
    build_script: "scripts/desktop/build-macos-app.sh",
    smoke_script: "scripts/desktop/smoke-macos-app.sh",
    expected_credentials_storage: env.PACKAGE_KEYCHAIN_EXPECTED_STORAGE,
  },
};

fs.writeFileSync(outputPath, `${JSON.stringify(metadata, null, 2)}\n`);
NODE

case "${ARTIFACT_FORMAT}" in
  zip)
    if command -v zip >/dev/null 2>&1; then
      (cd "${STAGING_ROOT}" && COPYFILE_DISABLE=1 zip -qry "${ARTIFACT_PATH}" "$(basename "${STAGING_DIR}")" -x "*.DS_Store" "*/._*")
    else
      COPYFILE_DISABLE=1 ditto -c -k --keepParent "${STAGING_DIR}" "${ARTIFACT_PATH}"
    fi
    ;;
  dmg)
    if ! command -v hdiutil >/dev/null 2>&1; then
      echo "hdiutil is required to build macOS dmg artifacts" >&2
      exit 1
    fi
    DMG_BACKGROUND_PATH="${MACOS_DIR}/Resources/DMGBackground.png"
    if [[ ! -f "${DMG_BACKGROUND_PATH}" ]]; then
      echo "missing macOS dmg background: ${DMG_BACKGROUND_PATH}" >&2
      exit 1
    fi
    DMG_RW_PATH="${OUTPUT_DIR}/${DIST_NAME}-rw.dmg"
    DMG_MOUNT_DIR="${STAGING_ROOT}/${DIST_NAME}-mount"
    rm -rf "${DMG_DIR}" "${DMG_MOUNT_DIR}"
    rm -f "${DMG_RW_PATH}"
    mkdir -p "${DMG_MOUNT_DIR}"

    retry_hdiutil() {
      local attempt
      for attempt in 1 2 3; do
        if hdiutil "$@" >/dev/null 2>&1; then
          return 0
        fi
        sleep "${attempt}"
      done
      hdiutil "$@" >/dev/null
    }
    # 预先创建固定大小的空 HFS+ UDIF 镜像再挂载拷贝，避免 macOS Intel 上
    # hdiutil create -srcfolder 漫长的自动估算与内核拷贝路径（~130s -> ~5s）。
    APP_BUNDLE_KB="$(du -sk "${APP_BUNDLE}" | awk '{ print $1 }')"
    DMG_SIZE_MB="$(( (APP_BUNDLE_KB * 12 / 10 / 1024) + 64 ))"
    echo "==> [dmg] Creating writable HFS+ image (${DMG_SIZE_MB} MB)"
    COPYFILE_DISABLE=1 retry_hdiutil create \
      -megabytes "${DMG_SIZE_MB}" \
      -volname "${APP_NAME}" \
      -fs HFS+ \
      -ov \
      -type UDIF \
      "${DMG_RW_PATH}" >/dev/null

    DMG_DEVICE=""
    detach_dmg() {
      local device="$1"
      local attempt
      for attempt in 1 2 3; do
        if hdiutil detach "${device}" >/dev/null 2>&1; then
          return 0
        fi
        sleep "${attempt}"
      done
      # Finder/diskimages-helper can keep the mounted volume busy even after
      # its window closes. Force-unmount the volume before detaching the image.
      if command -v diskutil >/dev/null 2>&1; then
        diskutil unmountDisk force "${device}" >/dev/null 2>&1 || true
      fi
      # Force detach can also hit transient EBUSY (e.g. diskimages-helper
      # still holding the volume after the AppleScript/Finder styling step).
      # Retry the force path with backoff instead of failing the build on
      # a single attempt.
      for attempt in 1 2 3; do
        if hdiutil detach -force "${device}" >/dev/null 2>&1; then
          return 0
        fi
        sleep "$((attempt * 2))"
      done
      if command -v diskutil >/dev/null 2>&1 &&
        diskutil eject "${device}" >/dev/null 2>&1; then
        return 0
      fi
      # Final attempt: keep stderr visible and dump volume state so CI logs
      # show which process still holds the device instead of a bare EBUSY.
      hdiutil info | grep -A5 "${device}" >&2 || true
      hdiutil detach -force "${device}" >/dev/null
    }
    cleanup_dmg_mount() {
      if [[ -n "${DMG_DEVICE}" ]]; then
        detach_dmg "${DMG_DEVICE}" >/dev/null 2>&1 || true
      fi
      rm -f "${DMG_RW_PATH}"
    }
    trap cleanup_dmg_mount EXIT

    echo "==> [dmg] Attaching image, copying bundle, and applying Finder layout"
    hdiutil attach \
      -readwrite \
      -noverify \
      -noautoopen \
      -mountpoint "${DMG_MOUNT_DIR}" \
      "${DMG_RW_PATH}" >/dev/null
    DMG_DEVICE="$(df -P "${DMG_MOUNT_DIR}" | awk 'NR == 2 { print $1 }')"
    if [[ -z "${DMG_DEVICE}" ]]; then
      echo "failed to resolve mounted macOS dmg device" >&2
      exit 1
    fi

    mkdir -p "${DMG_MOUNT_DIR}/.background"
    rsync -a --exclude ".DS_Store" "${APP_BUNDLE}/" "${DMG_MOUNT_DIR}/${APP_NAME}.app/"
    ln -s /Applications "${DMG_MOUNT_DIR}/Applications"
    cp "${DMG_BACKGROUND_PATH}" "${DMG_MOUNT_DIR}/.background/DMGBackground.png"
    SetFile -a V "${DMG_MOUNT_DIR}/.background"

    osascript - "${DMG_MOUNT_DIR}" "${APP_NAME}" <<'APPLESCRIPT'
on run argv
  set mountPath to item 1 of argv
  set appName to item 2 of argv

  tell application "Finder"
    set volumeFolder to POSIX file mountPath as alias
    set volumeDisk to disk of volumeFolder
    tell volumeDisk
      open
      set current view of container window to icon view
      set toolbar visible of container window to false
      set statusbar visible of container window to false
      set bounds of container window to {100, 100, 820, 580}

      set viewOptions to icon view options of container window
      set arrangement of viewOptions to not arranged
      set icon size of viewOptions to 128
      set text size of viewOptions to 14
      set label position of viewOptions to bottom
      set background picture of viewOptions to file ".background:DMGBackground.png"

      set position of item (appName & ".app") to {180, 220}
      set position of item "Applications" to {540, 220}
      update without registering applications
      delay 1
      close container window
    end tell
  end tell
end run
APPLESCRIPT

    rm -rf \
      "${DMG_MOUNT_DIR}/.fseventsd" \
      "${DMG_MOUNT_DIR}/.Spotlight-V100" \
      "${DMG_MOUNT_DIR}/.Trashes"
    sync
    echo "==> [dmg] Detaching writable image"
    detach_dmg "${DMG_DEVICE}"
    DMG_DEVICE=""
    echo "==> [dmg] Converting to UDZO (zlib-level=${NEXUS_DESKTOP_DMG_ZLIB_LEVEL:-9})"
    retry_hdiutil convert \
      "${DMG_RW_PATH}" \
      -ov \
      -format UDZO \
      -imagekey zlib-level="${NEXUS_DESKTOP_DMG_ZLIB_LEVEL:-9}" \
      -o "${ARTIFACT_PATH}" >/dev/null
    rm -f "${DMG_RW_PATH}"
    trap - EXIT
    ;;
esac

notarize_dmg_artifact

ARTIFACT_SHA256="$(shasum -a 256 "${ARTIFACT_PATH}" | awk '{print $1}')"
printf '%s  %s\n' "${ARTIFACT_SHA256}" "$(basename "${ARTIFACT_PATH}")" > "${SHA256_PATH}"
cp "${METADATA_PATH}" "${METADATA_EXPORT_PATH}"

echo "macOS ${ARTIFACT_FORMAT}: ${ARTIFACT_PATH}"
echo "sha256: ${SHA256_PATH}"
echo "metadata: ${METADATA_EXPORT_PATH}"
echo "signing: ${PACKAGE_SIGNING_KIND}, notarized: ${PACKAGE_SIGNING_NOTARIZED}"
