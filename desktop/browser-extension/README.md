# Nexus Browser

Nexus 自有的 Chromium 扩展，通过 WebSocket 把完整 Browser 能力交给 Nexus Agent。

## 桌面端安装

在 Nexus 设置中打开「浏览器」并点击「开始安装」。Nexus 会自动打开已安装的 Google Chrome 或 Microsoft Edge 的扩展程序页面，并在系统文件管理器中定位随应用打包的扩展目录。按页面提示选择「加载未打包的扩展程序」；连接成功后，设置页会显示浏览器和扩展版本，旧协议扩展则会直接提示更新。

## 源码安装

1. 打开 `chrome://extensions` 或 `edge://extensions`。
2. 开启「开发者模式」。
3. 选择「加载已解压的扩展程序」，指向本目录 `desktop/browser-extension`。
4. 启动 Nexus Desktop。扩展角标显示 `ON` 即已连接。

源码开发时，先设置 `NEXUS_BROWSER_ENABLED=true` 再启动端口 8010 的 Nexus Server。扩展默认依次尝试桌面固定端口 `34343` 和开发端口 `8010`；也可以在扩展弹窗中填写任意 `ws://` 或 `wss://` 地址并测试、连接或断开。

## 页面入口

扩展弹窗显示当前活动页是否可控、是否正在被 Nexus 使用，并可直接打开 Nexus。网页、选中文本、链接和图片的右键菜单也提供「在 Nexus 中询问」；桌面端目前只唤起工作台，暂不携带所选页面上下文，也不会自动发送消息。

弹窗中的连接、测试和打开失败会按具体操作说明当前状态、是否影响已有网页或 Nexus 内容，以及核对或重试方式。后台错误原文只写入扩展诊断控制台，不直接显示在弹窗中；连接设置结果不确定时，弹窗要求重新打开并核对当前地址和连接状态，不会直接重复写入。

## 能力

- 每个 Nexus Session 通过绑定扩展代次和标签页实例的不透明引用独立管理多个标签页，支持导航、新建、查找、借用、前进后退、刷新、列出全部标签页和读取历史。
- 受控页面创建的 OAuth、登录或 `target=_blank` 子标签页会自动继承来源 Session、标签组与活动页控制。
- 每个 runtime round 结束时自动关闭 Agent 新建的临时页并解除用户页面控制；Agent 可用 `mark_tab` 把结果页移出 Nexus 临时标签组后交付给用户，或留给下一轮继续操作。
- Nexus 的浏览器工具是代码模式：模型写 JavaScript，宿主把页面运行时注入名为 `nexus-agent` 的隔离脚本世界（`Page.createIsolatedWorld`，按标签缓存、上下文清空时失效）读取页面状态、编号元素和等待稳定；扩展只提供坐标级真实输入（点击、悬停、拖拽、文本插入、按键），不再自带快照、正文提取或 selector 表单操作。
- 多个 Chrome 配置（profile）可以同时连接：每个配置的扩展有独立实例 ID，互不替换。智能体默认使用你最近在用的配置，已打开的标签页固定在所在配置；可在弹窗「高级设置」里给配置起名（如「工作」「个人」），方便在对话里指定。
- 标准点击与鼠标操作只在当前可见标签页显示以箭头尖端为热点、带白色描边与柔和品牌色辉光的半透明指针；近距离使用弹簧滑动，远距离沿平滑弧线转向并随速度轻微形变，抵达后完成一次缓入缓出的左右摆动并保持到本轮结束，受限页面无法显示时自动退回原有 CDP 操作。
- 支持剪贴板文本读写、会等待 Promise 的任意 JavaScript，以及用户明确开启后的完整 Chrome DevTools Protocol 命令。
- 支持网络记录、请求过滤、响应详情、控制台日志与 JavaScript 对话框处理。
- 支持本机文件上传、浏览器下载管理、PNG/JPEG 整页或元素截图，以及常用纸张规格的 PDF 导出。

扩展使用 `debugger`、`tabs`、`tabGroups`、`webNavigation`、`history`、`downloads`、`clipboardRead`、`clipboardWrite`、`contextMenus`、`offscreen`、`scripting`、`storage`、`windows` 与 `<all_urls>` 权限完成上述操作。

## 图标

`icons/browser-icon-master.png` 是图标母版。修改后导出 `16`、`32`、`48` 和 `128` 像素 PNG；Manifest 与扩展弹窗共用这些文件。

## 超时与恢复

0.9.0 使用宿主协议 7（`evaluate` 增加 `world: page|isolated`）；真实键鼠输入前会激活目标标签，避免后台页滚轮派发挂起。更新 Nexus 后，在扩展管理页重新加载 Nexus Browser；只重连 WebSocket 不会更新扩展代码。

命令超时会停止后续步骤，光标显示失败会自动降级。结果未知的会话和相关标签会被隔离，避免迟到操作和重试重复生效；先检查页面实际状态，再重新加载扩展恢复。不要自动重发提交、点击或下载。其他会话与标签目录查询仍可使用。

排查时按宿主日志中的 `Browser command` 和 `request_id` 对齐 send_start/send_end、queued/running、api_start/api_end/api_error、result_received/timeout。日志不包含页面正文或脚本；最后一个未结束的 API 阶段用于定位原生等待点。status 中 connected 只表示连接存在，执行健康见 execution_state。
