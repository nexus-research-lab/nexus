/**
 * 消息内容块
 *
 * - 根目录只保留跨协议的消息内容块；问答、文件产物和工具执行分别进入独立子目录，通用代码渲染归 `shared/ui/markdown/code/`。
 * - `thinking-block.tsx` 只管理思考内容的流式展开边界和折叠展示，不参与消息活动状态推导。
 * - 内容块只解释一种协议内容，不负责轮次排序、权限归属或最终回复选择。
 * - 文件产物由 `artifact/{file,image}/` 分别解释展示协议，共用根域路径模型和唯一外部动作，不在内容渲染器复制下载或桌面 reveal。
 *
 * Thought 标题随当前语言变化，流式动画遵守 reduced motion，流式转终态不重置用户展开选择。
 *
 * L2 | 父级: features/conversation/shared/message/index.ts
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查父级 features/conversation/shared/message/index.ts（L2）
 */
export {};
