"use client";

import { useEffect, useMemo, useRef } from "react";

import { cn } from "@/lib/utils";

export type TextDemoSphereState = "idle" | "thinking" | "responding";
export type TextDemoSphereSize = "hero" | "compact" | "preview";

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

function hexToRgb(hex: string): [number, number, number] {
  const safe = HEX_RE.test(hex.trim()) ? hex.trim() : "#D91E48";
  const n = parseInt(safe.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mixRgb(a: [number, number, number], b: [number, number, number], t: number): [number, number, number] {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

function rgbStr(rgb: [number, number, number], alpha = 1): string {
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
}

const SIZE_PX: Record<TextDemoSphereSize, number> = {
  hero: 204,
  compact: 40,
  preview: 112,
};

/**
 * Интерактивная анимированная сфера для текстового демо STRIKE.
 * Работает на лёгком HTML5 Canvas (без риска потери WebGL-контекста),
 * поддерживает размеры hero (204px) / compact (40px) / preview (112px),
 * плавно реагирует на `idle` / `thinking` / `responding` и уважает `prefers-reduced-motion`.
 */
export function TextDemoSphere({
  state = "idle",
  accentColor = "#D91E48",
  size = "hero",
  className,
}: {
  state?: TextDemoSphereState;
  accentColor?: string;
  size?: TextDemoSphereSize;
  className?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<TextDemoSphereState>(state);
  const px = SIZE_PX[size];

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const colors = useMemo(() => {
    const base = hexToRgb(accentColor);
    const deep = mixRgb(base, [8, 4, 10], 0.82);
    const mid = mixRgb(base, [18, 6, 16], 0.42);
    const hot = mixRgb(base, [255, 220, 232], 0.22);
    const bright = mixRgb(base, [255, 250, 252], 0.72);
    return { base, deep, mid, hot, bright };
  }, [accentColor]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(2, typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1);
    const resolution = Math.max(80, Math.round(px * dpr * 1.35));
    canvas.width = resolution;
    canvas.height = resolution;

    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    let rafId = 0;
    let lastTs = performance.now();
    let time = 0;
    let smoothSpeed = 1;
    let smoothEnergy = 0.2;

    const particleCount = size === "compact" ? 14 : size === "preview" ? 24 : 38;
    const particles = Array.from({ length: particleCount }, (_, i) => {
      const seed = (i * 9301 + 49297) % 233280;
      const r1 = seed / 233280;
      const seed2 = (seed * 9301 + 49297) % 233280;
      const r2 = seed2 / 233280;
      return {
        angle: r1 * Math.PI * 2,
        orbit: 0.36 + r2 * 0.14,
        speed: (0.28 + r1 * 0.55) * (i % 2 === 0 ? 1 : -1),
        radius: (size === "compact" ? 0.012 : 0.008) + r2 * 0.009,
        phase: r2 * Math.PI * 2,
      };
    });

    const renderFrame = (ts: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
      lastTs = ts;

      const currentState = stateRef.current;
      const targetSpeed =
        currentState === "thinking" ? 2.6 : currentState === "responding" ? 1.85 : 0.72;
      const targetEnergy =
        currentState === "thinking" ? 0.92 : currentState === "responding" ? 0.68 : 0.22;

      smoothSpeed += (targetSpeed - smoothSpeed) * (1 - Math.exp(-dt * 4));
      smoothEnergy += (targetEnergy - smoothEnergy) * (1 - Math.exp(-dt * 4.5));
      time += reducedMotion ? 0 : dt * smoothSpeed;

      const w = canvas.width;
      const h = canvas.height;
      const cx = w / 2;
      const cy = h / 2;
      const baseR = Math.min(w, h) * 0.32;

      ctx.clearRect(0, 0, w, h);

      // Ambient halo glow
      const breathe = reducedMotion ? 0 : Math.sin(time * 1.9) * 0.035;
      const pulse =
        currentState === "thinking"
          ? Math.sin(time * 4.2) * 0.055
          : currentState === "responding"
            ? Math.sin(time * 5.6) * 0.03 + Math.sin(time * 2.4) * 0.025
            : breathe;
      const sphereR = baseR * (1 + (reducedMotion ? 0 : pulse));

      const haloGrad = ctx.createRadialGradient(cx, cy, sphereR * 0.45, cx, cy, sphereR * 1.85);
      haloGrad.addColorStop(0, rgbStr(colors.base, 0.42 + smoothEnergy * 0.34));
      haloGrad.addColorStop(0.5, rgbStr(colors.base, 0.14 + smoothEnergy * 0.14));
      haloGrad.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = haloGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, sphereR * 1.85, 0, Math.PI * 2);
      ctx.fill();

      // Clipped plasma sphere core
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, sphereR, 0, Math.PI * 2);
      ctx.clip();

      const coreGrad = ctx.createRadialGradient(
        cx - sphereR * 0.25,
        cy - sphereR * 0.28,
        sphereR * 0.08,
        cx,
        cy,
        sphereR * 1.05,
      );
      coreGrad.addColorStop(0, rgbStr(colors.hot, 0.96));
      coreGrad.addColorStop(0.45, rgbStr(colors.mid, 0.98));
      coreGrad.addColorStop(1, rgbStr(colors.deep, 1));
      ctx.fillStyle = coreGrad;
      ctx.fillRect(cx - sphereR, cy - sphereR, sphereR * 2, sphereR * 2);

      // Swirling plasma lobes
      ctx.globalCompositeOperation = "screen";
      const lobeCount = 4;
      for (let i = 0; i < lobeCount; i += 1) {
        const theta = time * (0.65 + i * 0.18) + i * ((Math.PI * 2) / lobeCount);
        const wobble = Math.sin(time * 1.1 + i * 1.7) * 0.14;
        const lx = cx + Math.cos(theta) * sphereR * (0.32 + wobble);
        const ly = cy + Math.sin(theta * 1.15) * sphereR * (0.28 - wobble * 0.6);
        const lr = sphereR * (0.62 + 0.12 * Math.sin(time * 1.5 + i));
        const lobeGrad = ctx.createRadialGradient(lx, ly, 0, lx, ly, lr);
        lobeGrad.addColorStop(
          0,
          rgbStr(i % 2 === 0 ? colors.bright : colors.hot, 0.26 + smoothEnergy * 0.28),
        );
        lobeGrad.addColorStop(0.55, rgbStr(colors.base, 0.16 + smoothEnergy * 0.12));
        lobeGrad.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = lobeGrad;
        ctx.beginPath();
        ctx.arc(lx, ly, lr, 0, Math.PI * 2);
        ctx.fill();
      }

      // Neural filament arcs inside core
      const arcCount = size === "compact" ? 2 : 3;
      ctx.lineWidth = Math.max(1.2, sphereR * 0.025);
      for (let i = 0; i < arcCount; i += 1) {
        const phase = time * (0.9 + i * 0.35) + i * 2.1;
        ctx.beginPath();
        for (let step = 0; step <= 28; step += 1) {
          const u = step / 28;
          const x = cx + (u - 0.5) * sphereR * 1.9;
          const wave =
            Math.sin(u * Math.PI * 2.4 + phase) * sphereR * (0.18 + smoothEnergy * 0.14) +
            Math.cos(u * Math.PI * 4.2 - phase * 0.7) * sphereR * 0.06;
          const y = cy + wave + (i - (arcCount - 1) / 2) * sphereR * 0.22;
          if (step === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = rgbStr(colors.bright, 0.14 + smoothEnergy * 0.26);
        ctx.stroke();
      }

      // Inner Fresnel rim highlight
      ctx.globalCompositeOperation = "source-over";
      const rimGrad = ctx.createRadialGradient(cx, cy, sphereR * 0.68, cx, cy, sphereR);
      rimGrad.addColorStop(0, "rgba(0,0,0,0)");
      rimGrad.addColorStop(0.84, rgbStr(colors.base, 0.25 + smoothEnergy * 0.2));
      rimGrad.addColorStop(1, rgbStr(colors.bright, 0.45 + smoothEnergy * 0.32));
      ctx.fillStyle = rimGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, sphereR, 0, Math.PI * 2);
      ctx.fill();

      // Top specular glass sheen
      const sheenGrad = ctx.createRadialGradient(
        cx - sphereR * 0.3,
        cy - sphereR * 0.36,
        sphereR * 0.02,
        cx - sphereR * 0.25,
        cy - sphereR * 0.3,
        sphereR * 0.42,
      );
      sheenGrad.addColorStop(0, "rgba(255,255,255,0.42)");
      sheenGrad.addColorStop(0.5, "rgba(255,255,255,0.10)");
      sheenGrad.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = sheenGrad;
      ctx.beginPath();
      ctx.arc(cx - sphereR * 0.25, cy - sphereR * 0.3, sphereR * 0.42, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();

      // Subtle orbiting spark particles
      if (!reducedMotion || size !== "compact") {
        ctx.save();
        ctx.globalCompositeOperation = "screen";
        for (const p of particles) {
          const a = p.angle + time * p.speed;
          const r = Math.min(w, h) * (p.orbit + Math.sin(time * 1.4 + p.phase) * 0.018);
          const x = cx + Math.cos(a) * r;
          const y = cy + Math.sin(a) * r * 0.88;
          const alpha = (0.28 + 0.52 * (0.5 + 0.5 * Math.sin(time * 2.5 + p.phase))) * (0.55 + smoothEnergy * 0.45);
          const pr = Math.min(w, h) * p.radius * (1 + smoothEnergy * 0.35);
          ctx.fillStyle = rgbStr(colors.bright, alpha);
          ctx.beginPath();
          ctx.arc(x, y, pr, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      if (!reducedMotion) {
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };

    if (reducedMotion) {
      renderFrame(lastTs);
    } else {
      rafId = window.requestAnimationFrame(renderFrame);
    }

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [colors, px, size]);

  return (
    <div
      aria-hidden
      className={cn(
        "relative flex shrink-0 items-center justify-center select-none transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]",
        className,
      )}
      style={{ width: px, height: px }}
    >
      <canvas
        ref={canvasRef}
        className="h-full w-full"
        style={{ width: px, height: px }}
      />
    </div>
  );
}
