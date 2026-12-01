// INPUT: 当前主题与系统减少动态效果偏好。
// OUTPUT: 可卸载的装饰视频/雨景；减少动效或文档隐藏时不运行视频与 Canvas 帧。
// POS: 主题专用装饰层，不承载交互；Canvas 不可用时静默保留静态主题。
"use client";

import { useEffect, useRef } from "react";

import { useDocumentVisible } from "@/shared/lib/react/use-document-visible";
import { usePrefersReducedMotion } from "@/shared/lib/react/use-prefers-reduced-motion";

import { useTheme } from "./theme-context";

/* ─────────────────────────────────────
   Rain canvas — 三层视差雨滴 + 水花溅射
   性能关键点：
   - DPR 缩放 → Retina 清晰渲染
   - 每层透明度量化为少量档位，同档雨滴合成一条路径 stroke（每帧约 12 次而非 340 次）
   - active 控制 start/stop → 非激活或页面隐藏不跑空帧
   ───────────────────────────────────── */

interface RainDrop {
  x: number; y: number;
  len: number; speed: number;
  drift: number; splash_chance: number;
}
interface Splash {
  x: number; y: number;
  radius: number; max_radius: number;
  alpha: number; life: number; max_life: number;
}

const RAIN_LAYERS = [
  { count: 70, len: [12, 22] as [number, number], speed: 20, w: 1.0, c: [200, 210, 225] as const, a: [0.20, 0.38] as [number, number], sc: 0.30 },
  { count: 150, len: [7, 15] as [number, number], speed: 14, w: 0.7, c: [185, 195, 212] as const, a: [0.12, 0.25] as [number, number], sc: 0.05 },
  { count: 120, len: [4, 9] as [number, number], speed: 9, w: 0.4, c: [170, 180, 200] as const, a: [0.06, 0.15] as [number, number], sc: 0.02 },
];

// 每层透明度在原区间内均分为固定档位；档位内雨滴共用一次 stroke。
const RAIN_ALPHA_LEVELS = 4;

interface RainBatch {
  drops: RainDrop[];
  strokeStyle: string;
  w: number;
}

function makeRainBatches(W: number, H: number): RainBatch[] {
  return RAIN_LAYERS.flatMap((l) => Array.from({ length: RAIN_ALPHA_LEVELS }, (_, level) => {
    const alpha = l.a[0] + ((level + 0.5) / RAIN_ALPHA_LEVELS) * (l.a[1] - l.a[0]);
    const count = Math.round(((level + 1) * l.count) / RAIN_ALPHA_LEVELS)
      - Math.round((level * l.count) / RAIN_ALPHA_LEVELS);
    return {
      drops: Array.from({ length: count }, () => ({
        x: Math.random() * (W + 60) - 30,
        y: Math.random() * H,
        len: l.len[0] + Math.random() * (l.len[1] - l.len[0]),
        speed: l.speed + Math.random() * l.speed * 0.4,
        drift: 1.5 + Math.random(),
        splash_chance: l.sc,
      })),
      strokeStyle: `rgba(${l.c[0]},${l.c[1]},${l.c[2]},${alpha.toFixed(3)})`,
      w: l.w + 0.075,
    };
  }));
}

/** 推进粒子状态并绘制当前帧。 */
function drawRain(
  ctx: CanvasRenderingContext2D,
  W: number, H: number,
  batches: RainBatch[],
  splashes: Splash[],
) {
  ctx.clearRect(0, 0, W, H);

  ctx.lineCap = "round";
  for (const batch of batches) {
    ctx.lineWidth = batch.w;
    ctx.strokeStyle = batch.strokeStyle;
    ctx.beginPath();
    for (const d of batch.drops) {
      ctx.moveTo(d.x, d.y);
      ctx.lineTo(d.x + d.drift * (d.len / d.speed), d.y + d.len);

      d.y += d.speed;
      d.x += d.drift;
      if (d.y > H) {
        if (Math.random() < d.splash_chance)
          splashes.push({
            x: d.x, y: H - 2 + Math.random() * 4,
            radius: 0, max_radius: 2 + Math.random() * 3,
            alpha: 0.2 + Math.random() * 0.15,
            life: 0, max_life: 8 + Math.random() * 6,
          });
        d.y = -d.len - Math.random() * 80;
        d.x = Math.random() * (W + 60) - 30;
      }
    }
    ctx.stroke();
  }

  ctx.lineWidth = 0.5;
  for (let i = splashes.length - 1; i >= 0; i--) {
    const s = splashes[i];
    s.life++;
    s.radius = s.max_radius * (s.life / s.max_life);
    const a = s.alpha * (1 - s.life / s.max_life);
    if (a <= 0 || s.life >= s.max_life) { splashes.splice(i, 1); continue; }
    ctx.beginPath();
    ctx.ellipse(s.x, s.y, s.radius * 1.5, s.radius * 0.5, 0, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(180,190,205,${a})`;
    ctx.stroke();
  }
}

// 限制全屏装饰画布 DPR 上限，避免高分屏（2x/2.5x）单张离屏纹理占用数十 MB GPU 内存。
const RAIN_MAX_DPR = 1.5;

function RainCanvas({ active }: { active: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  const stateRef = useRef({
    raf: 0,
    W: 0, H: 0,
    batches: [] as RainBatch[],
    splashes: [] as Splash[],
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const s = stateRef.current;

    /* ── resize：DPR 封顶缩放 + 重新生成雨滴（隐藏态不分配离屏显存） ── */
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, RAIN_MAX_DPR);
      s.W = window.innerWidth;
      s.H = window.innerHeight;
      canvas.style.width = s.W + "px";
      canvas.style.height = s.H + "px";
      s.batches = makeRainBatches(s.W, s.H);
      s.splashes.length = 0;
      if (!activeRef.current) {
        return;
      }
      canvas.width = Math.round(s.W * dpr);
      canvas.height = Math.round(s.H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    window.addEventListener("resize", resize);
    return () => {
      window.removeEventListener("resize", resize);
      canvas.width = 0;
      canvas.height = 0;
    };
  }, []);

  /* ── active 变化 → 启动/停止 RAF，并在隐藏时释放画布后备缓冲 ── */
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const s = stateRef.current;

    if (!active) {
      cancelAnimationFrame(s.raf);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      canvas.width = 0;
      canvas.height = 0;
      return;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, RAIN_MAX_DPR);
    if (s.W <= 0 || s.H <= 0) {
      s.W = window.innerWidth;
      s.H = window.innerHeight;
      canvas.style.width = s.W + "px";
      canvas.style.height = s.H + "px";
      s.batches = makeRainBatches(s.W, s.H);
    }
    const targetWidth = Math.round(s.W * dpr);
    const targetHeight = Math.round(s.H * dpr);
    if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
      canvas.width = targetWidth;
      canvas.height = targetHeight;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    let running = true;
    const tick = () => {
      if (!running) return;
      drawRain(ctx, s.W, s.H, s.batches, s.splashes);
      s.raf = requestAnimationFrame(tick);
    };
    s.raf = requestAnimationFrame(tick);

    return () => {
      running = false;
      cancelAnimationFrame(s.raf);
    };
  }, [active]);

  return <canvas ref={canvasRef} style={{ position: "fixed", inset: 0, pointerEvents: "none" }} />;
}

function SunnyLeavesVideo({ active }: { active: boolean }) {
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) {
      return;
    }

    if (!active) {
      // 离开主题时整个视频层卸载；这里只处理页面隐藏，恢复可见时从当前帧继续。
      video.pause();
      return;
    }

    const playResult = video.play();
    if (playResult && typeof playResult.catch === "function") {
      playResult.catch((err: unknown) => console.debug("[theme-overlay] Video autoplay blocked:", err));
    }
    return () => video.pause();
  }, [active]);

  return (
    <video
      aria-label="主题动态背景"
      ref={videoRef}
      src="/sunny/leaves.mp4"
      muted
      loop
      playsInline
      preload="metadata"
      style={{
        width: "100%",
        height: "100%",
        objectFit: "cover",
        objectPosition: "center 58%",
        mixBlendMode: "multiply",
      }}
    />
  );
}

/* ─────────────────────────────────────
   ThemeOverlay — 根组件
   ───────────────────────────────────── */

export function ThemeOverlay() {
  const { theme } = useTheme();
  const reducedMotion = usePrefersReducedMotion();
  // 隐藏页面（含最小化的桌面窗口）暂停视频与 Canvas 帧；恢复可见时从当前状态继续。
  const documentVisible = useDocumentVisible();
  const transition = reducedMotion ? "none" : "opacity 700ms var(--motion-ease-standard)";
  const isSunny = theme === "sunny";
  const isRain = theme === "rain";

  return (
    <>
      {/* ── Sunny leaves overlay：亮色底盘复用 light，只叠加轻量树荫视频层 ── */}
      {isSunny && !reducedMotion ? (
        <div
          aria-hidden
          style={{
            position: "fixed", inset: 0, pointerEvents: "none", zIndex: "var(--layer-theme-decoration)",
            opacity: 0.38, transition,
            WebkitMaskImage: "linear-gradient(180deg, rgba(0,0,0,0.96) 0%, rgba(0,0,0,0.9) 18%, rgba(0,0,0,0.66) 42%, rgba(0,0,0,0.28) 68%, rgba(0,0,0,0.08) 82%, transparent 92%)",
            maskImage: "linear-gradient(180deg, rgba(0,0,0,0.96) 0%, rgba(0,0,0,0.9) 18%, rgba(0,0,0,0.66) 42%, rgba(0,0,0,0.28) 68%, rgba(0,0,0,0.08) 82%, transparent 92%)",
          }}
        >
          <SunnyLeavesVideo active={isSunny && documentVisible} />
        </div>
      ) : null}

      {/* ── Rain fog layer ── */}
      {isRain ? (
        <div
          aria-hidden
          style={{
            position: "fixed", inset: 0, pointerEvents: "none", zIndex: "var(--layer-theme-decoration)",
            opacity: 1, transition,
            background: "radial-gradient(ellipse at 50% 100%,rgba(70,80,95,0.18) 0%,transparent 45%),radial-gradient(ellipse at 20% 85%,rgba(60,70,85,0.1) 0%,transparent 35%)",
            animation: reducedMotion ? "none" : "nexus-fog-drift 25s ease-in-out infinite alternate",
          }}
        />
      ) : null}

      {/* ── Rain canvas ── */}
      {isRain && !reducedMotion ? (
        <div
          aria-hidden
          style={{
            position: "fixed", inset: 0, pointerEvents: "none", zIndex: "var(--layer-theme-decoration)",
            opacity: 1, transition,
          }}
        >
          <RainCanvas active={isRain && documentVisible} />
        </div>
      ) : null}
    </>
  );
}
