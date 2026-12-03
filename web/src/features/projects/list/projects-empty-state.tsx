/**
 * INPUT: 无。
 * OUTPUT: 项目列表首次空态：一句说明，下面是项目图标的淡色像素画。
 * POS: 项目列表正文的空态视图；只在目录确认为空且没有搜索词时由列表页渲染。新建入口只留在页头，空态不再重复。
 */
import { useI18n } from "@/shared/i18n/i18n-context";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";

/** 项目图标的像素版：# 是实心格，+ 是半透明格；两道横线叠在托盘上，托盘中间一排是把手。 */
const PIXELS = [
  "....##+####....",
  "...............",
  "...............",
  "..##+######+#..",
  "...............",
  "...............",
  ".#############.",
  "#+...........+#",
  "#.............#",
  "#.....+++.....#",
  "#.............#",
  "#+...........+#",
  ".#####+#######.",
] as const;

const CELL = 9;
const STEP = CELL + 1;
const WIDTH = PIXELS[0].length * STEP;
const HEIGHT = PIXELS.length * STEP;

export function ProjectsEmptyState() {
  const { t } = useI18n();
  return (
    <section className="flex flex-col items-center gap-8 px-4 pb-12 pt-[14vh] text-center">
      <p className={getUiTypographyClassName({ role: "body", tone: "muted" })}>
        {t("project.empty_title")}
      </p>
      <svg aria-hidden className="text-(--divider-strong-color)" height={HEIGHT} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} width={WIDTH}>
        {PIXELS.flatMap((row, y) => [...row].map((cell, x) => (cell === "." ? null : (
          <rect
            fill="currentColor"
            height={CELL}
            key={`${x}-${y}`}
            opacity={cell === "+" ? 0.45 : 1}
            width={CELL}
            x={x * STEP}
            y={y * STEP}
          />
        ))))}
      </svg>
    </section>
  );
}
