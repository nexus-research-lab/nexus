/**
 * Nexus 状态视频头像
 *
 * 主窗口 Nexus（主智能体仍用默认头像时）的动态头像：一张首帧静态图打底，配一段约 5 秒的状态视频，由一张状态表决定当前播放哪段。
 *
 * - `nexus-avatar-clips.ts`：状态到素材（`/nexus/avatar/{state}.mp4|webp`）与播放方式（loop / one_shot）的唯一映射；前台回复中为 working，前台空闲而后台任务在跑为 making_something，其余为 idle；任务从进行中进入 ready/done 时庆祝一次。
 * - `use-nexus-avatar-state.ts`：状态机。基础状态读全局 Room 活动快照与主窗口任务快照；醒来片段在本次打开应用后头像第一次出现时播放一次，庆祝片段播完回到基础状态；减少动效时不播一次性片段。
 * - `nexus-motion-avatar.tsx`：套在公共 `UiAgentAvatar` 壳里的圆形播放器；视频就绪前显示首帧，减少动效或播放失败时只显示首帧静态图；窗口隐藏或头像滚出视口时暂停解码。同一时刻只有一个 `<video>`，切换状态时卸载旧片段。
 *
 * 消费者：空会话中央大头像（`2xl`）与主窗口 DM 顶栏居中头像（`md`）。其他智能体与用户换过头像的主智能体保持静态图片。
 * 素材目前只有白底亮色一套，深色主题沿用同一套。
 *
 * L2 | 父级: features/conversation/shared/index.ts
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查父级 features/conversation/shared/index.ts（L2）
 */
export {};
