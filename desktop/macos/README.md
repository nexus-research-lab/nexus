# Nexus macOS Shell

这是 Nexus 桌面 App 的 macOS shell。

当前形态：

- SwiftPM 可执行程序，使用 AppKit + WKWebView。
- 开发模式下从仓库根目录启动 `go run ./cmd/nexus-server`；启动前会校验 `web/dist` 不早于 Web 源码、入口和构建配置，避免误跑旧前端。
- Bundle 模式下从 `.app/Contents/MacOS/nexus-server` 启动 Go sidecar，并优先使用 `.app/Contents/Resources/bin/nxs` 作为 `nxs` runtime。
- Shell 优先使用 loopback 端口 34343，被占用时在 34344–34443 中选择可用端口。
- Sidecar 通过 `WEB_DIST_DIR` 托管 `web/dist`，WebView 访问同源 `http://127.0.0.1:<port>/`。
- Shell 在 document start 注入 `window.__NEXUS_DESKTOP_RUNTIME__`，前端优先使用注入的 API / WebSocket 地址。
- 桌面运行数据统一写入 `~/.nexus`；宿主日志写入 `~/.nexus/app/logs`，用户 runtime 数据写入 `~/.nexus/users/<owner>/runtime`。
- 设置页可以迁移完整状态根；确认后 shell 退出 sidecar、离线复制并直接重启。新实例健康后才删除旧根，启动失败会通过 `UserDefaults` 中的根指针自动回滚。
- Shell 会在 `~/.nexus/NexusSidecar.pid.json` 记录当前 sidecar；下次启动前会清理同 bundle 路径下的崩溃遗留进程。
- Shell 会把本地 session token 同步进 WKWebView cookie store，保证 WebSocket 握手也能通过本地 API 校验。
- Shell 在正式签名包中优先使用 macOS Keychain 持久化 connector credentials encryption key；开发模式和 ad-hoc 本地包默认直接使用 `~/.nexus/app/config/connector-credentials.key` 的 0600 本地密钥，避免反复重签后 Keychain ACL 弹密码或阻塞启动。sidecar 通过 `CONNECTOR_CREDENTIALS_KEY` 使用现有 Go 加密存储。
- Go sidecar 在任何布局/数据库迁移前独立持有状态根 `app/sidecar.lock` 的内核独占锁，直到所有服务关闭；第二个采用同协议的 sidecar 拒绝启动。锁文件不按 PID/年龄清除，不向执行的子进程继承。此锁不能单独证明旧版未持锁的遗留宿主退出，完整监督自动恢复仍需单独接线。
- Shell 负责单实例、Dock 重新打开、标准菜单、外链拦截和 `nexus://` URL scheme；冷启动默认显示 `/app` 工作台；重复启动、全局快捷键、「窗口 › 显示主窗口」与 Dock 重新打开只恢复现有主窗口，不主动改写当前路由。旧 `nexus://launcher` 深链与 `nexus://open` 同义，只唤起工作台。
- Shell 使用 `NSVisualEffectView` material 承载 WKWebView：主窗口使用 `windowBackground` material，WKWebView under-page 背景保持透明。
- 主窗口使用 titlebar-only 原生框保留 16pt 系统圆角，标准 traffic lights 在每次原生布局后对齐 24pt 中线，让 full-size Web Header 获得 48pt 高度；宿主把窗口按钮尾部安全区和红色按钮双轴中心注入 Web，使 NEXUS、折叠动作和红灯共用水平中线且上下等距，导航轨的横向几何仍由 Web 设计规范持有。Web 只同步窗口手势面与编辑控件矩形，`NSWindow` 用 AppKit 事件跟踪仲裁完整鼠标序列：4pt 内松手仍向 WKWebView 分发原始点击，越过阈值则把原始 mouse-down 交给系统窗口拖动，双击执行缩放；窗口四边 8pt 与四角 20pt 的候选带内以按下瞬间屏幕实际显示的光标（`NSCursor.currentSystem`）为准：显示缩放光标时交给系统缩放，显示箭头时照常拖窗。`NSCursor.current` 会被 WKWebView 持续设为箭头，不能用来判断；系统缩放带左右不对称且随系统版本变化，也不能用固定几何代替。标签、按钮和菜单因此同时支持点击与按住拖窗，输入控件不被接管。
- 主窗口保持 `1280×820` 默认启动尺寸；常规屏幕可缩小到 `360×520`，极小可用工作区回退到 `320×480`，由 Web 层切换为手机布局。
- Shell 不再默认注册 `Option + Space` 全局唤起；窗口菜单仍保留“显示启动器”入口，设置页不再展示启动器快捷键配置。
- Shell 会按窗口职责加载 `app.html`、`settings.html`、`oauth-callback.html`，并用 `desktop_route` 把原始业务路由交给前端；`/app` 由主窗口 `app.html` 承载，sidecar 静态 fallback 支持直接刷新 `/app`、`/settings` 和 OAuth callback。
- 最小 native bridge 已支持版本读取、状态根目录选择与完整迁移、外链打开、日志导出、主窗口路由打开和全局快捷键状态读写。
- 日志导出包会包含宿主 `app/logs` 和本地 owner 的 `users/__system__/runtime/logs`（包含嵌套 SDK 诊断）、`runtime/debug`，分别保存为 `Logs`、`RuntimeLogs`、`RuntimeDebug`。`diagnostics.json` 记录版本、系统、bundle、runtime URL、关键目录和本地文件存在性；启动失败会在 `~/.nexus/app/logs` 写入 `startup-failure-*.json`。
- 启动、主窗口和更新失败统一说明“发生了什么、已有数据是否受影响、接下来能做什么”；底层错误、诊断路径和进程输出只进入日志或诊断报告，不直接显示给用户。更新检查与下载/校验失败按实际阶段分别说明，后者在安装程序启动前不会替换当前 App。
- Shell 会写 `[Nexus Startup]` 冷启动时间线，覆盖 sidecar、窗口、WebView navigation、Web ready 和 reveal；日志导出的 `diagnostics.json` 会带上 `startup_timeline`。
- 窗口遮挡、最小化和恢复事件会进入启动时间线；恢复探针受导航代次栅栏保护，不会在显式路由仍启动时二次 reload。
- WebView 内容进程终止时，Shell 会记录 `webview.content_process_terminated`、写入 `~/.nexus/app/logs/webcontent-terminated-*.json` 并 reload 当前路由，避免 WebContent crash 后停在空白窗口。
- Shell 会记录外链打开、未知 scheme 阻断和右键菜单抑制，便于桌面 QA 追踪 native 行为。
- 前端 ready signal 会带 source 和 performance marks；隐藏窗口 rAF 被节流时会用短 timer 兜底，避免主窗口等待 ready 时只能靠原生 fallback reveal。sidecar 会记录桌面 Web 静态资源请求摘要；两边都只记录 path 和 query key，不记录 OAuth code/state/token 等 query value。
- 首屏通过前端 ready signal 后再显示窗口，避免直接暴露 WebView 白屏。
- 桌面 OAuth 默认使用 `http://127.0.0.1:34343/capability/connectors/oauth/callback`，由本地 sidecar 接收 provider 回调；GitHub 在桌面包中走 Device Flow，只需要 `NEXUS_DESKTOP_GITHUB_CLIENT_ID` 注入公开 Client ID，不打包 Client Secret。

## 开发命令

```bash
scripts/desktop/build-macos-dev.sh
scripts/desktop/run-macos-dev.sh
swift test --package-path desktop/macos
swift scripts/desktop/generate-macos-icon.swift
scripts/desktop/build-macos-app.sh
scripts/desktop/run-macos-app.sh
scripts/desktop/smoke-macos-app.sh
make app-check-ui
scripts/desktop/package-macos-app.sh
```

`run-macos-dev.sh` 会先构建前端，再启动 Swift shell。直接运行 Swift shell 时若 `web/dist` 缺失或已过期，启动会明确失败并提示执行 `make app-run-dev`；正式 `.app` 内的打包资源不参与该开发态时效校验。首次启动会初始化桌面专用 SQLite 数据库。
应用图标的矢量母版为 `desktop/macos/Resources/AppIconSource.svg`。更新时先导出透明背景的满幅 1024×1024 `AppIconSource.png`，再运行 `swift scripts/desktop/generate-macos-icon.swift` 生成 Finder / Dock 使用的 `AppIcon.icns`（脚本会自动将主体居中内缩至 Apple HIG 规范的 824×824/1024 安全区并叠加柔和底阴影，避免在 Dock 里比系统图标大一圈）。Windows 的 `desktop/windows/Nexus.Desktop/Resources/AppIcon.ico` 直接从同一满幅 PNG 导出，包含 16、24、32、48、64、128、256 像素层；同步更新官网仓 `nexus-atlas/public/images/nexus-app-icon.png`，首页、下载页及结构化数据复用该文件。
`build-macos-app.sh` 会组装 `desktop/macos/.build/app/Nexus.app`，其中包含 Swift shell、Go sidecar、`web/dist`、`db/migrations` 与内置 `skills`。
`smoke-macos-app.sh` 会启动已组装 `.app`，校验 ad-hoc Keychain 旁路、主窗口默认 `/app` ready reveal、`nexus://open` 路由 ready、旧 `nexus://launcher` 进入 `/app`、material 标记和退出后 sidecar 无残留。
测试从目标 App 的 Info.plist 读取 bundle ID，通知和 URL 路由只发给该 App。未注册 URL scheme 的独立预览包通过自身通知验证窗口路由，不注册或打开正式版的深链接。
`make app-check-ui` 从当前 Swift 源码编译独立 QA App，复用实际 `WindowManager`、
`WebViewHost` 和 bridge，通过临时端口加载当前前端 Gallery。它使用独立 Bundle ID、
偏好 suite、状态根和 Vite 缓存，不启动 `AppDelegate`、sidecar 或更新器，业务 API
在测试服务器上统一拒绝；远端聊天字体与浏览器夹具一样阻断，等待本地样式就绪后测量。
`make app-check-ui-app` 改为加载真实 `app.html` 与 App Router，提供固定的
认证、目录、Provider 只读快照和空闲事件连接。测试服务器禁用 Vite 的 HTTP/WS
后端代理，只接受已登记的读取及 ping/订阅；未知请求和业务命令均失败关闭。
独立合同测试用本地哨兵确认不会向后端转发。
需要已解锁的 macOS 图形会话、Command Line Tools、Node
及已安装的 `web` 依赖；运行时 QA 窗口会取得焦点，应保持其在前台直到检查结束。
三主题、双语和 360/1280pt 窗口检查原生输入、Select 碰撞、嵌套弹窗焦点与隐藏恢复。
App 套件使用同一矩阵检查真实输入、工作台导航、完整标签、响应式切换、
Header 双击缩放与窗口隐藏恢复；`--suite app-shell --smoke` 仅运行浅色英文桌面一组。
产物默认保存于 `/tmp/nexus-native-ui/<run>/`，含源码 SHA-256 清单、日志、JSON
报告和 WKWebView 截图；截图不含系统窗口 chrome，原生按钮指标另记录在报告中。
`python3 scripts/desktop/check-macos-ui.py --build-only` 只编译，不能作为 UI 验收通过。
两套检查均不覆盖真实聊天读写、系统拖窗移动、发布签名或 Windows；App 只读夹具不能
作为后端业务验收。锁屏阻止原生输入时应解锁后重新运行，不得据编译成功判定 UI 通过。
`package-macos-app.sh` 会先构建目标架构的 `.app`、下载并预置同架构的 `nxs` runtime、跑 smoke，再输出 zip/dmg、sha256 和 metadata。

DMG 中转卷固定使用 HFS+，不继承 runner 的 APFS 默认值，避免 Finder 布局后残留的 APFS 合成设备阻塞卸载和压缩；最终产物仍使用 UDZO 压缩并验证校验和。
人工 macOS App 验收维护在[回归目录](../../docs/testing/nexus-regression-catalog.md)的桌面升级与桌面集成章节；前端跨宿主验收范围见[前端工程规范](../../docs/specs/frontend-engineering-spec.md)。

本地验证 Keychain 时可以显式设置：

```bash
NEXUS_DESKTOP_KEYCHAIN_MODE=keychain scripts/desktop/run-macos-app.sh
```

默认 `auto` 会在 ad-hoc 本地包中绕开 Keychain。正式签名、公证后的包再验证 Keychain 不降级。

## App 打包

本地测试包默认使用 ad-hoc 签名且不公证：

```bash
make app-dmg
```

`make app-dmg` 构建当前 Mac 的原生架构包；在 Apple Silicon 开发机上需要 Intel 包时运行：

```bash
make app-dmg-intel
```

正式对外分发时，使用 Apple Developer 账号下的 `Developer ID Application` 证书签名，并通过 Apple notary service 公证。先在钥匙串确认本机已有证书：

```bash
security find-identity -v -p codesigning | grep "Developer ID Application"
```

首次配置公证凭据时，把 Apple ID、Team ID 和 App 专用密码存进本机钥匙串 profile：

```bash
xcrun notarytool store-credentials nexus-notary \
  --apple-id "you@example.com" \
  --team-id "TEAMID" \
  --password "app-specific-password"
```

正式打包命令：

```bash
export NEXUS_DESKTOP_CODESIGN_IDENTITY="Developer ID Application: Your Name (TEAMID)"
export NEXUS_DESKTOP_NOTARIZE=1
export NEXUS_DESKTOP_NOTARY_PROFILE=nexus-notary
make app-dmg
```

`build-macos-app.sh` 在 Developer ID 签名时默认启用 hardened runtime 和 timestamp，`Contents/Resources/bin/nexusctl` 与 `nexuscfg` 以相对软链指向 `Contents/MacOS/nexus-server`（multi-call 复用单份 Go 二进制）；`package-macos-app.sh` 会先校验 Swift shell、Go sidecar、`nexusctl`/`nexuscfg` 链接目标、`nxs` 与 `rg` 的目标架构，再提交 `.app` 公证并 staple，最后生成 dmg。dmg 默认也会提交并 staple；如果只想公证包内 `.app`，可设置 `NEXUS_DESKTOP_NOTARIZE_DMG=0`。如果用证书 SHA-1 而不是完整名称作为签名 identity，同时设置 `NEXUS_DESKTOP_CODESIGN_DEVELOPER_ID=1`。

GitHub Actions 的 `macOS Desktop Build` workflow 会分别在 Apple Silicon 与 Intel runner 上构建、smoke 并生成 ad-hoc dmg 验证打包路径，但不会使用 Apple 证书或上传 Release。`Publish Release` workflow 会为两个架构分别导入 Developer ID `.p12`，并把各自公证后的 dmg、sha256、metadata 上传到 Release。仓库需要配置：

| 名称 | 类型 | 说明 |
|------|------|------|
| `MACOS_DEVELOPER_ID_APPLICATION` | Repository variable 或 secret | `Developer ID Application: Your Name (TEAMID)` |
| `MACOS_DEVELOPER_ID_CERTIFICATE_BASE64` | Secret | Developer ID Application `.p12` 的 base64 内容 |
| `MACOS_DEVELOPER_ID_CERTIFICATE_PASSWORD` | Secret | 导出 `.p12` 时设置的密码 |
| `APPLE_NOTARY_APPLE_ID` | Secret | Apple Developer 账号邮箱 |
| `APPLE_NOTARY_TEAM_ID` | Secret | Team ID |
| `APPLE_NOTARY_PASSWORD` | Secret | Apple ID App 专用密码 |

导出 `.p12` 后可用下面命令生成 secret 内容：

```bash
base64 -i DeveloperIDApplication.p12 | pbcopy
```

打包默认从 bridge runtime release 的 `nxs-stable` 通道下载并预置当前平台的 `nxs` runtime。可通过 `NEXUS_DESKTOP_NXS_RELEASE` 固定到某个 `nxs-v*` 版本。如目标 release 不是公开可匿名下载，需配置 `NEXUS_DESKTOP_NXS_DOWNLOAD_TOKEN`，或在 GitHub Actions 中配置 `NEXUS_NXS_RUNTIME_RELEASE_TOKEN` secret。临时关闭预置 runtime 可设置 `NEXUS_DESKTOP_BUNDLE_NXS_RUNTIME=0`，此时运行时必须通过 `NEXUS_NXS_COMMAND_PATH` 指向可执行的 `nxs`。

默认输出到 `desktop/macos/.build/package/`：

- `Nexus-macos-arm64-<version>-<build>.dmg`
- `Nexus-macos-arm64-<version>-<build>.dmg.sha256`
- `Nexus-macos-arm64-<version>-<build>.dmg.metadata.json`
- `Nexus-macos-intel-<version>-<build>.dmg`
- `Nexus-macos-intel-<version>-<build>.dmg.sha256`
- `Nexus-macos-intel-<version>-<build>.dmg.metadata.json`

安装前先校验 sha256：

```bash
cd desktop/macos/.build/package
shasum -a 256 -c Nexus-macos-<architecture>-<version>-<build>.dmg.sha256
```

打开 dmg 后，把 `Nexus.app` 拖到同一窗口里的 `Applications`。ad-hoc 本地测试包可能被 macOS 拦截首次打开；可信构建优先用 Finder 右键 Open。仅本地测试机器可在校验 sha256 后清理 quarantine：

```bash
xattr -dr com.apple.quarantine /Applications/Nexus.app
```

应用主窗口出现后立即检测 GitHub Release 中的 macOS metadata，成功后每 4 小时复查；检查失败按 2/5/15/30/60 分钟退避重试，调度器每分钟判断一次是否到期，系统睡眠唤醒后不必等满 4 小时。Release 信息先读 Releases API，API 限流或不可达时改读发布流程上传的 `releases/latest/download/nexus-release.json`。自动检查（启动与后台）发现新版本时弹出提示，同一版本被“稍后”后 24 小时内不再自动弹出，新版本立即提示；也可以从应用菜单选择“检查更新...”。有新版本时侧栏目录底部出现与头像同行的更新条（“新版本 x.y.z · 更新”），点击通过桌面桥直接启动原生下载流程；下载校验完成后用户选“稍后”，更新包保留在本次运行中，更新条改为“x.y.z 已就绪 · 重启”，点击即安装。更新器会先按当前 CPU 架构选择 `arm64` 或 `intel` 资产，不会在两个安装包之间取任意一个。只有匹配架构的 metadata 标记 macOS 包已 Developer ID 签名并公证时，Shell 才会提供自动下载安装：下载对应 dmg 或 zip 包及 sha256 到 `~/.nexus/app/cache/updates`，校验 sha256、Bundle Identifier、`codesign --verify --deep --strict` 与 `spctl --assess --type execute` 全部通过后，才提示退出、替换当前 `.app` 并自动重新打开。新版本首次启动成功后会清理旧的更新缓存目录；更新器不会自动移除 quarantine；如果当前 App 不在可替换位置，或者更新包未标记为可通过 Gatekeeper 自动安装，会退回打开下载页手动处理。

卸载或重置应用数据时，先退出 Nexus，再按需要删除：

- `/Applications/Nexus.app`
- `~/.nexus`

## 当前边界

- 还没有 Sparkle；内置自动更新器依赖 Release metadata、sha256、Developer ID 签名、公证和 Gatekeeper 本地校验。
- 还没有由 Go 协议真相源生成的 desktop bridge schema。
- 还没有更完整的快捷键冲突引导、逐项 secret 级 Keychain API、occlusion 长时间/异常路径验证和多窗口生命周期细化。

外观设置通过 `app.get_system_fonts` 读取 NSFontManager 的本机字体家族目录。

待人工确认（含提问）通过 `app.set_attention` 同步到宿主；后台使用 Dock 数字角标显示待确认事项总数，不弹跳，回到应用或清空待处理请求时取消，窗口最小化不切断事件连接。

聊天完成通知通过 `app.show_notification {title, body, tag, route}` 交给 `Bridge/DesktopNotificationCenter.swift`，经 UNUserNotificationCenter 发出（首次请求授权；只在 .app bundle 内可用，`swift run` 开发进程返回 `shown=false`）。同一 tag 替换旧通知；点击后宿主唤回窗口并向页面派发 `nexus:notification-open`，由 Web 路由跳转，不整页重载。

## 独立测试 App（Preview）

在仓库根目录执行：

```bash
make preview          # 构建当前工作树（包含未提交改动）
make preview-run      # 重新构建并启动；终端保持运行
make preview-package  # 重新构建、烟测，输出 zip、sha256 和 metadata
```

三个入口复用正式构建/运行/打包脚本，由 `scripts/desktop/preview-macos-app.sh`
统一配置 `Nexus Preview.app`、`dev.nexus.preview` 和 `NexusPreview` 可执行文件。
App 位于 `desktop/macos/.build/preview/`，分发包位于
`desktop/macos/.build/preview-package/`；正式版 App 和分发产物不会被覆盖。
前端和 Swift 编译缓存仍复用现有构建流程，不要同时运行正式版和 Preview 构建。

默认状态根 `~/.nexus-preview` 写入 App 的 Info.plist，在运行机器上展开；从 Finder
双击或复制到另一台机器后也生效。Bundle ID 隔离系统偏好，后端在首选端口占用时使用有限范围的备用端口，支持与正式版并行运行。Preview 不注册正式版
URL Scheme，也不检查正式版更新。首次启动是空白环境，需要重新完成配置；不自动
复制或迁移 `~/.nexus`、`~/.nexus-cua-preview`。设置中的显式状态根迁移仍然可用，
测试时应保持独立目录。

依赖 macOS、Xcode Command Line Tools、Go、Node.js/pnpm、Python 3 和本地 `rg`。
每次调用都会从同级 `nexus-agent-sdk-go` 当前源码重新构建 nxs，并通过专用 Go
workspace 将宿主的 Bridge 依赖绑定到同级 `nexus-agent-sdk-bridge` 当前源码。
Go 编译缓存仍可复用；不会使用旧 `dist/nxs`，不会修改正式构建的 go.mod/go.work。
缺少本地源码、编译不兼容或随包 runtime 检查失败时直接失败，不回退到发布版。

默认使用各目录当前检出的提交及未提交改动；不会自动切分支、拉取远端或合并其他
工作树。需要测试特定分支时，先在对应源码目录切换，或指定现有工作树：

```bash
make preview NEXUS_PREVIEW_SDK_ROOT=/absolute/path/to/sdk-worktree \
  NEXUS_PREVIEW_BRIDGE_ROOT=/absolute/path/to/bridge-worktree
```

`NEXUS_PREVIEW_RIPGREP_PATH` 可指定本地 rg（默认 PATH 中的 rg；跨架构构建时需匹配
目标架构）。App 的 `Contents/Resources/preview-sources.json` 记录 Nexus、SDK、Bridge
的源码目录、提交、分支和 dirty 状态；这些是开发构建来源信息，不是发布验收证明。

Preview 启动会清除 `.env` 继承的 `NEXUSCTL_COMMAND_PATH`、`NEXUSCFG_COMMAND_PATH`、
`NEXUS_NXS_COMMAND_PATH`，使用本次 App 捆绑的 CLI 与 runtime。
不会自动带入其他工作树的 CUA 集成。Preview 是开发测试产物；本地默认 ad-hoc
签名，构建或烟测成功不等于完整发布验收。

增量更新直接以已安装应用目录为基准，逐文件重建到新目录并验证摘要。macOS 验证新版应用的标识、签名团队和 Gatekeeper；Windows 复用 Inno 安装器生命周期并在安装时校验外部文件。没有匹配版本/构建/架构的补丁或准备失败时自动回退全量安装包。
此前缺少目录差分应用命令的版本先全量升级一次；发布流程使用上一正式版随包的服务程序验证后续差分。
