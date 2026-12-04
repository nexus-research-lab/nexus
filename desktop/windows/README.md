# Nexus Windows Desktop

这是 Windows 原生壳的第一阶段骨架，目标是对齐 macOS dogfood app 的边界：原生 shell 负责窗口、WebView2、sidecar 生命周期和 runtime config 注入，业务 UI 继续复用 `web/dist`。

## 架构边界

- Native shell：C# + WPF，负责窗口、单实例、基础 `nexus://` 唤起和后续任务栏、系统菜单、通知、更新。
- WebView：WebView2，只作为 React/Vite UI 的渲染面。
- 窗口 chrome：WPF `WindowChrome` 保留四边缩放；独立 34-DIP 原生栏承载应用图标、前进/后退、文件/编辑/视图/帮助菜单和最小化、最大化/还原、关闭控件，且只有该栏空白区参与拖窗。`WebView2CompositionControl` 从下一行完整铺开并始终保持客户区，Web Header、搜索区和内容不再投影为非客户区；最小化或隐藏到托盘前显式切换 WPF `Visibility`，由 WebView2 映射到 controller 可见性，恢复时走同一路径重新启用输入。标题栏/托盘的重载与清缓存一律重建 `WebView2CompositionControl`，不在原控件上重新导航；显示设置变化或远程桌面连上、切回本地控制台时防抖后重建一次，因为 CompositionControl 的画面转运在显示设备切换后可能失效，而页面 JS 照常运行，DOM 探针无法发现。`/app` 无空白 Header、透明拖动条或 caption controls 留白。
- 原生反馈：菜单、更新和启动错误统一使用 Nexus 原生主题与模态对话框；系统 `MessageBox`、菜单默认模板和独立更新窗口不得形成第二套视觉语言。
- `Theme/NexusNativeTheme.cs` 投影 Web 三套视觉主题（`light` / `dark` / `rain`），并随 Web `app.set_theme` 桥接调用实时切换标题栏、菜单浮层、对话框与托盘菜单；颜色所有权与校验方式见[前端工程规范](../../docs/specs/frontend-engineering-spec.md#41-design-token)。前端门禁会检查投影漂移，但不替代 Windows 实机的菜单、对话框与 WebView2 验收。
- Sidecar：复用当前 Go `nexus-server`，由 shell 随机端口启动并注入 `NEXUS_DESKTOP_SESSION_TOKEN`，正式包优先使用 `Resources\bin\nxs.exe` 作为 `nxs` runtime。
- Web UI：复用 `web/dist/app.html`，默认路由为工作台 `/app`；旧 `nexus://launcher` 深链与 `nexus://open` 同义。
- 主窗口保持 `1280×820` 默认启动尺寸；常规屏幕可缩小到 `360×520`，极小可用工作区回退到 `320×480`，由 Web 层切换为手机布局。
- GitHub OAuth：桌面包只注入公开 `NEXUS_DESKTOP_GITHUB_CLIENT_ID`，WebView 内使用 Device Flow 授权码完成连接，不打包 Client Secret。

第一阶段已支持 Inno Setup 安装器、WebView2 Evergreen Runtime bootstrapper、可选 Authenticode 签名和启动后更新检测/下载校验。覆盖安装前，安装器会通过单实例退出协议结束仍驻留托盘的 Nexus，并等待可执行文件解除占用。

## 构建

构建需要 Windows、.NET 8 SDK、Go、Node.js 和 pnpm。生成安装器还需要 Inno Setup 6.3+；安装器会内置 Microsoft Edge WebView2 Evergreen bootstrapper：

```powershell
winget install --id JRSoftware.InnoSetup -e
```

```powershell
pwsh scripts/desktop/build-windows-app.ps1
```

也可以通过 Makefile 构建或直接运行临时测试包；Makefile 目标默认会预置 `nxs` runtime，避免受限 Agent 启动时缺少后端：

```powershell
make app-win-build
make app-win-run
make app-win-run APP_WIN_RUN_SKIP_BUILD=1
```

Windows 沙箱由 nxs 旁随包签名的 Rust helper `nxs-mxc.exe`（固定版本的 Microsoft mxc-sdk）执行，用户无需安装 Rust 或 MXC。需要 Windows 11 24H2（build 26100.9278）或更新受支持版本，并以普通用户运行。helper 缺失、API 不可用或提权时能力关闭，受限会话失败关闭。原生验收见 [验收清单](../../docs/testing/desktop-sandbox-acceptance.md)。

如需临时关闭随包预置 runtime：

```powershell
make app-win-build APP_WIN_BUNDLE_NXS_RUNTIME=0
```

默认输出：

```text
desktop/windows/.build/app/Nexus/
```

启动：

```powershell
desktop/windows/.build/app/Nexus/Nexus.exe
```

烟测已组装 app：

```powershell
pwsh scripts/desktop/smoke-windows-app.ps1
```

构建、烟测并生成安装器 exe、sha256 与 metadata：

```powershell
pwsh scripts/desktop/package-windows-app.ps1
```

package 脚本默认从 bridge runtime release 的 `nxs-stable` 通道下载并预置当前平台的 `nxs` runtime。可通过 `NEXUS_DESKTOP_NXS_RELEASE` 固定到某个 `nxs-v*` 版本。如目标 release 不是公开可匿名下载，需配置 `NEXUS_DESKTOP_NXS_DOWNLOAD_TOKEN`，或在 GitHub Actions 中配置 `NEXUS_NXS_RUNTIME_RELEASE_TOKEN` secret。临时关闭预置 runtime 可设置 `NEXUS_DESKTOP_BUNDLE_NXS_RUNTIME=0`。

package 脚本默认要求 MXC 三件套，并将其布局写入 metadata；正式包还会对三个 MXC PE/DLL 文件执行与 Nexus 其他二进制相同的 Authenticode 签名。MXC SDK checkout、构建产物、签名证书和 Windows 实机均是外部发布依赖。

package 脚本默认用 self-contained .NET 发布 shell，当前只构建 `win-x64`；安装器允许在 x64-compatible Windows 上运行，也就是 x64 Windows 和支持 x64 仿真的 Windows 11 ARM64。

如需签名，配置以下环境变量后再运行 package 脚本；脚本会签 `Nexus.exe`、`Nexus.dll`、`Resources\nexus-server.exe`、`Resources\bin\nexusctl.exe`、`Resources\bin\nexuscfg.exe`（二者为 `cmd/nexus-cli-shim` 编译的薄转发器，转调 `Resources\nexus-server.exe`）、`Resources\bin\nxs.exe`、MXC 三件套和安装器：

```powershell
$env:NEXUS_WINDOWS_SIGNING_CERT_PFX_BASE64 = "<base64 pfx>"
$env:NEXUS_WINDOWS_SIGNING_CERT_PASSWORD = "<pfx password>"
$env:NEXUS_WINDOWS_TIMESTAMP_SERVER = "http://timestamp.digicert.com"
```

默认输出：

```text
desktop/windows/.build/package/Nexus-windows-<version>-<build>.metadata.json
desktop/windows/.build/package/NexusSetup-<version>-<build>.exe
desktop/windows/.build/package/NexusSetup-<version>-<build>.exe.sha256
```

注册当前目录下的 `nexus://` 协议：

```powershell
pwsh desktop/windows/.build/app/Nexus/register-nexus-protocol.ps1
```

安装器会注册开始菜单快捷方式、可选桌面快捷方式和当前用户的 `nexus://` 协议；本地 build 目录仍可手动运行上面的注册脚本。

## 当前边界

- 目前只在仓库内落了骨架；非 Windows 环境无法本地运行 WPF/WebView2。
- 桌面运行数据统一写入 `~/.nexus`，数据库位于 `~/.nexus/app/data/nexus.db`，日志位于 `~/.nexus/app/logs`。
- 设置页可以迁移完整状态根；确认后 shell 退出 sidecar、离线复制并直接重启。新实例健康后才删除旧根，启动失败会通过当前用户注册表中的根指针自动回滚。
- sidecar 凭据加密 key 优先使用 DPAPI current user 保护后保存到 `~/.nexus/app/config/connector-credentials.dpapi`，DPAPI 不可用时才降级到本地文件。
- 桥接接口覆盖版本读取、状态根目录选择与完整迁移、外链打开、日志导出、主窗口路由打开和全局快捷键状态占位；日志导出包含宿主 `app/logs` 和本地 owner 的 `users/__system__/runtime/logs`（含嵌套 SDK 诊断）、`runtime/debug`，分别保存为 `logs`、`runtime-logs`、`runtime-debug`，并带 `diagnostics.json`；启动失败会写 `startup-failure-*.json`。
- 启动、更新和桌面桥接失败统一说明“发生了什么、已有数据是否受影响、接下来能做什么”；底层异常、诊断路径和进程输出只进入 Trace 或诊断报告，不直接显示给用户。更新检查与下载/校验失败按实际阶段分别说明，后者在安装器启动前不会替换当前版本。
- 应用启动后立即检测 GitHub Release 中的 Windows metadata，成功后每 4 小时复查，失败按 2/5/15/30/60 分钟退避重试；Releases API 限流或不可达时改读 `releases/latest/download/nexus-release.json`。自动检查发现新版本会弹出提示，同一版本“稍后”后 24 小时内不再自动弹出。侧栏目录底部的更新条通过桌面桥直接下载 `NexusSetup-*.exe` 与对应 `.sha256` 到 `~/.nexus/app/cache/updates`，校验通过后提示是否重启更新；选“稍后”时安装器保留在本次运行中，更新条改为“x.y.z 已就绪 · 重启”，点击即启动安装器。新版本首次启动成功后会清理旧的更新缓存目录。可设置 `NEXUS_DESKTOP_DISABLE_UPDATE_CHECK=1` 禁用检测。
- GitHub `Publish Release` workflow 会在 `windows-latest` 上构建、烟测并上传 Windows installer exe、sha256 与 metadata；未配置 Windows 签名证书时产物会明确标记为 unsigned。托盘在后续阶段补齐。

外观设置通过 `app.get_system_fonts` 读取 WPF Fonts.SystemFontFamilies 的本机字体家族目录。

待人工确认（含提问）通过 `app.set_attention` 同步到宿主；后台或最小化时用 FlashWindowEx 闪烁任务栏，回到窗口或清空待处理请求时停止，不抢焦点。隐藏 WebView 只停止绘制，不暂停事件连接。

聊天完成通知通过 `app.show_notification {title, body, tag, route}` 交给托盘 NotifyIcon 的气泡（Windows 10/11 呈现为系统通知）；点击后唤回窗口并向页面派发 `nexus:notification-open`，由 Web 路由跳转。

## 退出与重启回归

Windows 普通用户运行：

```powershell
dotnet run --project desktop/windows/Nexus.Desktop.LifecycleTests -c Release
```

随后用打包桌面端验证：启动长命令和 stdio MCP → 点窗口 × → 选择退出 → 界面仍可响应 → `shell.log` 出现 `sidecar.stop_finished` → 原后端、nxs 及后代退出 → 端口 34343 释放 → 立即重启成功。另测取消关闭、最小化到托盘、连续点击退出、启动过程中退出、仅结束桌面壳进程，以及换输出目录重新打包后启动。PSEC 嵌套 Job 必须在支持该 API 的 Windows 主机测试。

诊断位于当前状态目录 `app/logs/shell.log` 和 `shutdown-failure-*.json` / `startup-failure-*.json`。旧版 `NexusSidecar.pid.json` 若缺少启动时间，不能证明进程身份；新版本会保留记录并要求先识别、退出旧实例，不会按名称批量强杀。

增量更新直接以已安装应用目录为基准，逐文件重建到新目录并验证摘要。macOS 验证新版应用的标识、签名团队和 Gatekeeper；Windows 复用 Inno 安装器生命周期并在安装时校验外部文件。没有匹配版本/构建/架构的补丁或准备失败时自动回退全量安装包。
此前缺少目录差分应用命令的版本先全量升级一次；发布流程使用上一正式版随包的服务程序验证后续差分。
