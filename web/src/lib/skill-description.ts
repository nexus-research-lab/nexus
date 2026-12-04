/**
 * INPUT: Skill 目录对象与当前语言翻译函数。
 * OUTPUT: Nexus 随产品 Skill 的用户可读标题和短摘要。
 * POS: Skill 原始元数据到目录/详情文案的唯一只读投影。
 */
import type { TranslationKey } from "@/shared/i18n/messages";
import type { SkillInfo } from "@/types/capability/skill";

type Translate = (key: TranslationKey) => string;

const NEXUS_SKILL_DESCRIPTION_KEY_BY_NAME = {
  "avalon-8-10p": "capability.skill_description.avalon_8_10p",
  automation: "capability.skill_description.automation",
  "caixun-work-hours": "capability.skill_description.caixun_work_hours",
  "computer-use": "capability.skill_description.computer_use",
  docx: "capability.skill_description.docx",
  "execution-orchestrator": "capability.skill_description.execution_orchestrator",
  "goal-manager": "capability.skill_description.goal_manager",
  "ima-skill": "capability.skill_description.ima",
  imagegen: "capability.skill_description.imagegen",
  "nexus-configuration": "capability.skill_description.nexus_configuration",
  "nexus-product-guide": "capability.skill_description.nexus_product_guide",
  pdf: "capability.skill_description.pdf",
  pptx: "capability.skill_description.pptx",
  "room-playbook": "capability.skill_description.room_playbook",
  visualize: "capability.skill_description.visualize",
  "wechat-article-search": "capability.skill_description.wechat_article_search",
  "werewolf-6p": "capability.skill_description.werewolf_6p",
  xlsx: "capability.skill_description.xlsx",
} as const satisfies Readonly<Record<string, TranslationKey>>;

const NEXUS_SKILL_TITLE_KEY_BY_NAME = {
  "avalon-8-10p": "capability.skill_title.avalon_8_10p",
  automation: "capability.skill_title.automation",
  "caixun-work-hours": "capability.skill_title.caixun_work_hours",
  docx: "capability.skill_title.docx",
  "execution-orchestrator": "capability.skill_title.execution_orchestrator",
  "goal-manager": "capability.skill_title.goal_manager",
  "ima-skill": "capability.skill_title.ima",
  imagegen: "capability.skill_title.imagegen",
  "nexus-configuration": "capability.skill_title.nexus_configuration",
  "nexus-product-guide": "capability.skill_title.nexus_product_guide",
  pdf: "capability.skill_title.pdf",
  pptx: "capability.skill_title.pptx",
  "room-playbook": "capability.skill_title.room_playbook",
  visualize: "capability.skill_title.visualize",
  "wechat-article-search": "capability.skill_title.wechat_article_search",
  "werewolf-6p": "capability.skill_title.werewolf_6p",
  xlsx: "capability.skill_title.xlsx",
} as const satisfies Readonly<Record<string, TranslationKey>>;

type LocalizedSkillName = keyof typeof NEXUS_SKILL_DESCRIPTION_KEY_BY_NAME;
type LocalizedSkillTitleName = keyof typeof NEXUS_SKILL_TITLE_KEY_BY_NAME;

function isLocalizedSkillName(name: string): name is LocalizedSkillName {
  return Object.hasOwn(NEXUS_SKILL_DESCRIPTION_KEY_BY_NAME, name);
}

function isLocalizedSkillTitleName(name: string): name is LocalizedSkillTitleName {
  return Object.hasOwn(NEXUS_SKILL_TITLE_KEY_BY_NAME, name);
}

function isNexusBundledSkill(skill: SkillInfo): boolean {
  return skill.source_type === "system"
    || (
      skill.source_type === "builtin"
      && skill.source_kind === "nexus_platform"
    );
}

/** 只覆盖 Nexus 随产品提供的展示说明，不修改服务端 Skill 元数据。 */
export function getSkillDisplayDescription(
  skill: SkillInfo,
  t: Translate,
): string {
  const normalizedName = skill.name.trim().toLocaleLowerCase();
  if (!isNexusBundledSkill(skill) || !isLocalizedSkillName(normalizedName)) {
    return skill.description;
  }
  return t(NEXUS_SKILL_DESCRIPTION_KEY_BY_NAME[normalizedName]);
}

/** 只覆盖 Nexus 随产品提供的展示标题，不修改服务端 Skill 元数据。 */
export function getSkillDisplayTitle(
  skill: SkillInfo,
  t: Translate,
): string {
  const normalizedName = skill.name.trim().toLocaleLowerCase();
  if (!isNexusBundledSkill(skill) || !isLocalizedSkillTitleName(normalizedName)) {
    return skill.title || skill.name;
  }
  return t(NEXUS_SKILL_TITLE_KEY_BY_NAME[normalizedName]);
}

type SkillCategory = Pick<SkillInfo, "category_key" | "category_name">;

const SKILL_CATEGORY_LABEL_KEYS = {
  "builtin-misc": "capability.skill_category.builtin_misc",
  "content-docs": "capability.skill_category.content_docs",
  "custom-imports": "capability.skill_category.custom_imports",
  "data-automation": "capability.skill_category.data_automation",
  "design-frontend": "capability.skill_category.design_frontend",
  "ecommerce-growth": "capability.skill_category.ecommerce_growth",
  presentation: "capability.skill_category.presentation",
  "programming-development": "capability.skill_category.programming_development",
  "research-analysis": "capability.skill_category.research_analysis",
  "system-builtins": "capability.skill_category.system_builtins",
} as const satisfies Readonly<Record<string, TranslationKey>>;

type LocalizedSkillCategoryKey = keyof typeof SKILL_CATEGORY_LABEL_KEYS;

function isLocalizedSkillCategoryKey(
  key: string,
): key is LocalizedSkillCategoryKey {
  return Object.hasOwn(SKILL_CATEGORY_LABEL_KEYS, key);
}

/** 只翻译 Nexus 已知分类，用户自定义分类保持真实名称。 */
export function getSkillCategoryLabel(
  skill: SkillCategory,
  t: Translate,
): string {
  const key = skill.category_key.trim().toLocaleLowerCase();
  return isLocalizedSkillCategoryKey(key)
    ? t(SKILL_CATEGORY_LABEL_KEYS[key])
    : skill.category_name;
}
