/**
 * 用户问答块
 *
 * - `ask-user-question-block.tsx` 只适配工具协议并组合控制器与视图。
 * - `pending-human-question.tsx` 把稳定 `request_id` 的 pending interaction 适配为可回答或拒绝的结构化输入面，供 DM/Room Composer 确认卡共同消费。
 * - `ask-user-question-model.ts` 校验未知工具输入，并维护原子回答草稿、结果恢复、提交投影与交互状态；视图不得自行断言协议或拼装答案。
 * - `controller/` 分离草稿恢复、交互状态、展开生命周期和异步提交事务；异步提交只能更新发起时的工具作用域。
 * - `ask-user-question-item.tsx` 以原生 fieldset/input 语义渲染单个问题的行式选项和按需展开的自定义回答，选项组以卡片顶行的可见问题标题命名（aria-labelledby），不再重复渲染 legend：选项用 A/B/C 字母标记（无边框中性灰底，选中填品牌蓝），主标签与说明分两行，行间一根直分隔线；标签末尾的「(推荐)」「(Recommended)」只在展示时拆成推荐标记，提交仍用原始标签；自定义回答的入口「或者直接输入回答」在决定行左侧，点开或已有内容时才在选项下方显示输入框；自绘 radio/checkbox 与无壳 textarea 是该复合题目 pattern 明确拥有的几何例外，文字仍必须选择共享 Typography role；只发送用户意图，不维护草稿规则。
 * - `ask-user-question.css` 只定义行级中性选中态、焦点边界和克制动效（不再有步骤条样式），不恢复选项卡片、局部阴影或多层边框；悬停只改变未选中的字母标记，已选中的保持品牌蓝。
 * - `ask-user-question-view.tsx` 编排紧凑的分页问答：顶行依次是适配器传入的请求方头像、当前问题（即卡片标题，折叠时单行截断）和右侧工具组「← n/N →」翻页（仅多题）、折叠/展开、跳过（×，即拒绝）；多题时一次只显示一题，单选题选中后短暂停顿自动进入下一题；底行只有左侧「或者直接输入回答」入口和右侧一个主动作（下一题，最后一题或已全部答完时为提交）。当前题号与折叠只是视图状态，不进入草稿；折叠后只保留顶行，并以 `data-composer-interaction-collapsed` 让 Composer 释放高度保护。决定行不显示状态提示文字；同时负责终态摘要；翻页、折叠与跳过使用共享 `UiIconButton`，下一题/提交使用共享 `UiButton`，提示与终态摘要使用共享 Typography，交互文案与图标由状态表驱动。
 * - 选项树只允许由 `pending-human-question.tsx` 经 Composer 确认卡挂载；消息正文、Room Thread、历史结果和过程展开只显示静态工具证据，不得直接消费 `ask-user-question-block.tsx`。
 * - 单选项与自定义回答互斥，多选项可附加自定义回答；该约束必须在模型转换函数中保持原子更新。
 * - Composer 确认卡已是问答的唯一外层 task surface；问题、选项、自定义回答和 footer 禁止再次套独立卡片。
 * - SDK 的 `multiSelect` 只在输入解析时兼容，内部问题契约统一使用 `multi_select`。
 * - 问答提交属于标准动作，使用共享 `md` Spinner；视图不得自行维护旋转、尺寸或 reduced-motion class。
 * - `ask-user-question-view.test.tsx` 必须覆盖跳过/提交事件隔离、选项与自定义回答载荷、n/N 翻页与单选自动前进、推荐标记拆分、问题标题命名选项组、卡片折叠/展开、共享动作/排版和折叠终态摘要。
 *
 * Pending 请求 ID 是 Composer 问答的唯一身份，后到 tool ID 不得重建草稿。原生 radio name 使用实例 ID，防止两个问题面互相取消；选项主标签与说明分别用 control/supporting。自定义文本域在自身挂载时接入共享测高；提交期间答案和动作均只读，失败保留草稿。
 *
 * L2 | 父级: features/conversation/shared/message/blocks/index.ts
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查父级 features/conversation/shared/message/blocks/index.ts（L2）
 */
export {};
