"use client";

import { PlasmaSphere } from "@/components/demo/plasma-sphere";

export type TextDemoSphereState = "idle" | "thinking" | "responding";
export type TextDemoSphereSize = "hero" | "compact" | "preview";

/**
 * Тонкая обёртка над оригинальной 3D WebGL-сферой `PlasmaSphere`
 * (полные плазменные волокна, гало, облако частиц, bokeh и горизонтальный энергетический луч).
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
  return (
    <PlasmaSphere
      state={state}
      accentColor={accentColor}
      theme="dark"
      variant={size}
      className={className}
    />
  );
}
