# Nexus 桌面助手 · macOS 内部联调

配套 [Nexus Assist 规划](https://github.com/nexus-research-lab/nexus-cua/blob/5424cf6/docs/prd/live-desktop-assistance.zh-CN.md)（non-normative）。本页记录验证步骤，不代表发布验收通过。

## 构建与回退

在仓库根目录运行。使用独立应用名、标识和测试状态目录，避免覆盖日常账户或接管 URL scheme。

```sh
scripts/desktop/build-macos-assist.sh
scripts/desktop/test-macos-assist.sh
swift test --package-path desktop/macos --filter Assist
python3 scripts/desktop/check-macos-ui.py --suite assist
corepack pnpm@9.15.2 --dir web test desktop-assist desktop-bridge/assist.test app-layout.test use-input-queue-client-message-ids dm-chat-panel-projection
make check-web PNPM="corepack pnpm@9.15.2"
NEXUS_DESKTOP_APP_NAME='Nexus Preview' \
NEXUS_DESKTOP_BUNDLE_IDENTIFIER=dev.nexus.unifiedpreview \
NEXUS_DESKTOP_REGISTER_URL_SCHEME=0 NEXUS_DESKTOP_DISABLE_UPDATE_CHECK=1 \
NEXUS_DESKTOP_DEFAULT_STATE_ROOT="$PWD/desktop/macos/.build/unified-state" \
NEXUS_DESKTOP_START_IN_ASSIST=1 NEXUS_DESKTOP_BUNDLE_NXS_RUNTIME=1 \
scripts/desktop/build-macos-app.sh
codesign --verify --deep --strict 'desktop/macos/.build/app/Nexus Preview.app'
```

也可通过 NEXUS_DESKTOP_NXS_RUNTIME_PATH 指定已验证且同目录含 rg 的本机 nxs。单独构建产物用于嵌套，Finder 直接打开会退出。测试宿主使用临时目录和本地签名，检查非宿主启动、真实子应用握手及管道关闭后退出。发布签名、公证和跨版本升级须另验。标准包从 Nexus 主窗口启动，侧栏与快捷键唤起浮窗。上述预览配置让主窗口在后台加载，若 15 秒内无法打开助手则展示主窗口以便登录或排查。设置 NEXUS_DESKTOP_ENABLE_ASSIST=0 可构建不含助手入口的包，单独保留 CUA 可另设 NEXUS_DESKTOP_BUNDLE_CUA_RUNTIME=1。

标注组件从 nexus-cua 源码构建（`make stage`），再用 NEXUS_DESKTOP_CUA_STAGE_PATH 指定其路径。未指定时应用仍可构建和操作电脑，只是不显示指针与标注。

## 自动验证边界

`--suite assist` 使用独立签名测试宿主、真实 WKWebView、当前 Web 源码与实际助手子应用。通过 DOM 点击和快捷键对应的唤起事件检查按需启动、子进程复用和专用会话绑定。账号、目录、历史和 WebSocket 由本机只读夹具提供。物理键盘、输入法、模型与系统授权需要另验。

## 联调路径

1. 空白账号和未登录状态检查无私聊绑定。登录测试账号，禁用 Computer Use。在首页、项目页或普通私聊按 ⌘⇧Space，检查均进入同一专用私聊，回看时显示独立对话框。普通私聊通过宽侧栏「用桌面助手继续当前私聊」显式委派。项目、后台线程、外部渠道和嵌入式编辑器不能被自动委派。反复唤起只出现一个浮窗，原主窗快捷键仍可用。检查无语音入口、麦克风或采屏提示。
2. 隐藏主窗，输入中文并用回车选词，Shift+Enter 换行。发送「请只用一句话回答，法国的首都是哪里」，确认输入条保持展开，正文出现前下方仅有小动点，发送键切换为停止。等待时输入「它在哪里」，将光标移到句中，检查普通私聊中按回车不会提前发送，专用助手中按回车会作为新的指示进入当前轮次，流式更新和回复完成后草稿、焦点和光标位置保持不变。手动回车发送追问。检查原私聊每轮只有一条用户消息，浮窗只显示本轮回复末尾，点击「Nexus 会话」能打开原窗口。空草稿时点击「展开讲讲」只填入文字，隐藏回复仍保留草稿。
3. 长回复期间点减号收起，确认进度更新不自动展开，再点击停止，或在助手有焦点且无输入法组合时一秒内按两次 Esc。核对原会话终态。在另一轮已开始、历史加载及队列占用时检查拒绝行为。停止请求发出不代表中断完成。
4. 切私聊、切账号、退出登录、重载页面和退出宿主。确认旧草稿、回复与待取命令无法进入新会话。断网、杀掉子应用再打开，检查原会话回执，禁止重发未确认请求。退出浮窗不会撤回已提交的普通聊天。
5. 在无模型、未授权状态下输入「打开计算器」，核对应用打开、输入条恢复且无结果卡片。输入「你好」应提示设置路径，确认无新增待处理消息。确认设置页无需再下载 CUA。用关闭助手入口的包回归普通私聊。仅在本地保存脱敏结果。
6. 模拟无输出与停止未确认。首次无进度约 30 秒、停止约 10 秒后应提示核对，不能自动重发。关闭进度卡不触发停止，后续进度不反复弹卡，终态仍可见。
7. 在未启用电脑操控的账号点击侧栏「桌面助手」。面板应立即可输入，同时自动启用并检查权限，缺少权限时打开向导。权限齐全后再次点击应无提示。macOS 27.3 及以后应只显示两项，选「选取App」时不算完成，改为「覆盖系统保护」后返回应自动刷新；27.2 及更早应显示三项。
8. 侧栏只有一个桌面助手入口，点击显示，再点隐藏，图标在面板显示时变色。隐藏时正在进行的操作会继续，再次显示应回到同一会话和最新进度。回复中的加粗、列表和代码应正常排版，较长时可滚动。要求回复一段 HTML，应显示预览并可切换到代码，脚本不运行，外部图片不加载，点链接不跳转。点击面板「…」菜单里的「查看会话记录」，或回复卡片上的「会话记录」，都应打开同一会话。头像只是形象，不可点击。指针移到「…」、收起和关闭按钮上时应出现底色。新会话发送首条消息前后均不应出现「更早消息」读取失败提示。
9. 询问「计算器的等号在哪里」，确认标记落在按钮上，焦点和用户鼠标不变，点击可穿透。再要求「帮我算 12 加 30」，确认指针先到按钮再点击。移动窗口、遮挡、点击、滚动、停止和 10 秒过期均应清除标记。再要求「打开 PyCharm，新建项目，写一个圣诞贺卡网页并运行」，确认助手在应用内持续操作到完成，不提出转后台或开线程。操作中移动鼠标，应暂停并在停手后自动继续，无需输入「继续」。操作中输入「标题改成新年快乐」，剩余步骤应停止并按新指示执行。要求发送一条消息，点击发送前应请求确认。发送指令后面板不应占用键盘，前台应用保持不变。用拼音输入时占位文字应立即消失。在缩放比例不同的副屏和主屏上方、左侧的屏幕重复。询问重名或不存在的控件时只应有文字回复。

## 交接与剩余门槛

| 工作包 | 当前范围 | 继续条件 |
| --- | --- | --- |
| A01 / A02 | Swift 双目标、嵌套签名、父进程与包校验、继承管道、版本及请求 ID | 补发布身份及篡改测试、跨语言夹具、重连对账。当前只有 Swift 两端消费管道 |
| A03 / N01 | 原生文字面板、收起、停止、回看、固定快捷键 | 验证输入法和焦点，补可配置快捷键、冲突提示及直接打开子应用时唤醒可信宿主 |
| N02 / I01 | 全局快捷键进入主 Agent 专用 ws DM，按组织、账号、主 Agent 派生稳定引用。侧栏可委派当前私聊。按客户端消息 ID 和服务端轮次核对结果 | 执行真实模型、输入法和账号策略验收。未确认提交不重放，子应用断开后仅在同一宿主绑定存活时恢复最后状态 |
| V01 / M2 | [真实应用调查](https://github.com/nexus-research-lab/nexus-cua/tree/5424cf6/tools/live-assist)独立进行 | 三款软件各十项实测后再选定位路线。指针与标注由 nexus-cua 的 stage 组件绘制，动作前显示指针。真实模型与真实应用验收、连按 Esc 停止和持续陪伴尚未完成 |
| M3–M5 | 暂未开放 | 共用停止与写锁先于桌面代做。Windows 独立验收。语音在文字链路验收后开发，默认隐藏 |
