"use client";

import { useEffect } from "react";

import { captureMetaAttributionFromLocation } from "@/lib/meta/client-attribution";

export function MetaAttributionCapture() {
  useEffect(() => {
    captureMetaAttributionFromLocation();
  }, []);

  return null;
}
