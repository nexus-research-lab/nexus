/**
 * INPUT: Liquid Glass 滤镜 ID、尺寸与折射/高光参数（可选前置放大折射层）。
 * OUTPUT: 放大镜与开关共用的 SVG 折射/饱和度/高光混合滤镜链。
 * POS: shared/ui/liquid-glass 滤镜定义唯一所有者；动画与交互由各自外层组件负责。
 */

interface LiquidGlassFilterProps {
  blur: number;
  className: string;
  displacementMapUrl: string;
  displacementScale: number;
  filterId: string;
  height?: number | string;
  magnifyingMapUrl?: string;
  magnifyingScale?: number;
  preserveAspectRatio?: string;
  saturation: number;
  specularFadeSlope?: number;
  specularMapUrl: string;
  width?: number | string;
}

export function LiquidGlassFilter({
  blur,
  className,
  displacementMapUrl,
  displacementScale,
  filterId,
  height = "100%",
  magnifyingMapUrl,
  magnifyingScale,
  preserveAspectRatio,
  saturation,
  specularFadeSlope = 0.5,
  specularMapUrl,
  width = "100%",
}: LiquidGlassFilterProps) {
  const filterBounds = height === "100%" && width === "100%"
    ? { height: "100%", width: "100%", x: "0", y: "0" }
    : {};
  return (
    <svg aria-hidden="true" className={className} colorInterpolationFilters="sRGB" focusable="false">
      <defs>
        <filter id={filterId} {...filterBounds}>
          {magnifyingMapUrl ? (
            <>
              <feImage height={height} href={magnifyingMapUrl} preserveAspectRatio={preserveAspectRatio} result="magnifying_displacement_map" width={width} x={0} y={0} />
              <feDisplacementMap in="SourceGraphic" in2="magnifying_displacement_map" result="magnified_source" scale={magnifyingScale} xChannelSelector="R" yChannelSelector="G" />
            </>
          ) : null}
          <feGaussianBlur in={magnifyingMapUrl ? "magnified_source" : "SourceGraphic"} result="blurred_source" stdDeviation={blur} />
          <feImage height={height} href={displacementMapUrl} preserveAspectRatio={preserveAspectRatio} result="displacement_map" width={width} x={0} y={0} />
          <feDisplacementMap in="blurred_source" in2="displacement_map" result="displaced" scale={displacementScale} xChannelSelector="R" yChannelSelector="G" />
          <feColorMatrix in="displaced" result="displaced_saturated" type="saturate" values={String(saturation)} />
          <feImage height={height} href={specularMapUrl} preserveAspectRatio={preserveAspectRatio} result="specular_layer" width={width} x={0} y={0} />
          <feComposite in="displaced_saturated" in2="specular_layer" operator="in" result="specular_saturated" />
          <feComponentTransfer in="specular_layer" result="specular_faded">
            <feFuncA slope={specularFadeSlope} type="linear" />
          </feComponentTransfer>
          <feBlend in="specular_saturated" in2="displaced" mode="normal" result="with_saturation" />
          <feBlend in="specular_faded" in2="with_saturation" mode="normal" />
        </filter>
      </defs>
    </svg>
  );
}
