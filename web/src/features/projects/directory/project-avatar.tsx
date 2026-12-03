/**
 * INPUT: 项目名称与共享头像尺寸。
 * OUTPUT: 由项目名确定性生成的数学曲线头像；名称为空时用固定种子，保证新建时也有占位。
 * POS: 项目在侧栏、列表、新建与设置里的唯一身份图标；生成规则归 shared UiSeededAvatar，本文件只决定种子。
 */
import { UiSeededAvatar } from "@/shared/ui/display/seeded-avatar";

type ProjectAvatarSize = "2xs" | "xs" | "sm" | "md";

export function ProjectAvatar({ name, size = "md" }: { name: string; size?: ProjectAvatarSize }) {
  // 名称是用户自己起的、不随界面语言变化，按名称生成能在新建时边输入边预览。
  return <UiSeededAvatar aria-hidden seed={`project:${name.trim() || "untitled"}`} size={size} />;
}
