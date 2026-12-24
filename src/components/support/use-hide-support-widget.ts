"use client";

import { useEffect, useSyncExternalStore } from "react";

import {
  acquireSupportWidgetHideLock,
  isSupportWidgetHidden,
  subscribeSupportWidgetHidden,
} from "@/lib/ui/support-widget-visibility";

export function useHideSupportWidget(active = true): void {
  useEffect(() => {
    if (!active) return;
    return acquireSupportWidgetHideLock();
  }, [active]);
}

export function useIsSupportWidgetHidden(): boolean {
  return useSyncExternalStore(
    subscribeSupportWidgetHidden,
    isSupportWidgetHidden,
    () => false,
  );
}
