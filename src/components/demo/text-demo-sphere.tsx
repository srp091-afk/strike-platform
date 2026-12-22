"use client";

import type { RefObject } from "react";

import { PlasmaSphere } from "@/components/demo/plasma-sphere";

export type TextDemoSphereState = "idle" | "recording" | "thinking" | "responding";
export type TextDemoSphereSize = "hero" | "compact" | "preview";

/**
 * Тонкая обёртка над оригинальной 3D WebGL-сферой `PlasmaSphere`
 * (полные плазменные волокна, гало, облако частиц, bokeh и горизонтальный энергетический луч).
 */
export function TextDemoSphere({
  state = "idle",
  accentColor = "#D91E48",
  size = "hero",
  audioLevelRef,
  className,
}: {
  state?: TextDemoSphereState;
  accentColor?: string;
  size?: TextDemoSphereSize;
  audioLevelRef?: RefObject<number>;
  className?: string;
}) {
  return (
    <PlasmaSphere
      state={state}
      accentColor={accentColor}
      audioLevelRef={audioLevelRef}
      theme="dark"
      variant={size}
      className={className}
    />
  );
}
