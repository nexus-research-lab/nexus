/**
 * INPUT: 项目名称、共享头像尺寸，以及是否去掉底色。
 * OUTPUT: 由项目名确定性生成的彩色线条曲线头像；默认垫一层淡灰底，bare 时只剩线条。名称为空时用固定种子，保证新建时也有占位。
 * POS: 项目在侧栏、列表、详情头部、新建与设置里的唯一身份图标；生成规则与线条色归 shared UiSeededAvatar，本文件只决定种子与底色。
 */
import { cn } from "@/shared/ui/class-name";
import { UiSeededAvatar } from "@/shared/ui/display/seeded-avatar";

type ProjectAvatarSize = "2xs" | "xs" | "sm" | "md";

export function ProjectAvatar({
  bare = false,
  name,
  size = "md",
}: {
  bare?: boolean;
  name: string;
  size?: ProjectAvatarSize;
}) {
  // 名称是用户自己起的、不随界面语言变化，按名称生成能在新建时边输入边预览。
  // 线条色已经区分项目，底色只用中性淡灰，避免一排彩色方块显得乱。
  return (
    <UiSeededAvatar
      aria-hidden
      className={cn(!bare && "bg-(--surface-control-background)")}
      seed={`project:${name.trim() || "untitled"}`}
      size={size}
      tone="line"
    />
  );
}
