"use client";

import {
  shouldIgnoreClientError,
  type ClientErrorSource,
} from "@/lib/client-error";

const DEDUP_WINDOW_MS = 10_000;
const recentFingerprints = new Map<string, number>();

type ReportClientErrorInput = {
  source: ClientErrorSource;
  name?: string | null;
  message: string;
  stack?: string | null;
  componentStack?: string | null;
  digest?: string | null;
  url?: string | null;
};

export function reportClientError(input: ReportClientErrorInput): void {
  if (typeof window === "undefined") return;

  const message = typeof input.message === "string" ? input.message.trim() : "";
  if (!message) return;

  const name = typeof input.name === "string" && input.name.trim() ? input.name.trim() : "Error";
  if (shouldIgnoreClientError(message, name)) return;

  const stack = typeof input.stack === "string" ? input.stack : "";
  const fingerprint = `${input.source}|${name}|${message}|${stack.slice(0, 120)}`;
  const now = Date.now();
  const prevAt = recentFingerprints.get(fingerprint);
  if (prevAt !== undefined && now - prevAt < DEDUP_WINDOW_MS) {
    return;
  }

  recentFingerprints.set(fingerprint, now);
  if (recentFingerprints.size > 100) {
    const cutoff = now - DEDUP_WINDOW_MS;
    for (const [k, ts] of recentFingerprints.entries()) {
      if (ts < cutoff) recentFingerprints.delete(k);
    }
  }

  const body = JSON.stringify({
    source: input.source,
    name,
    message,
    stack,
    componentStack: input.componentStack ?? "",
    digest: input.digest ?? "",
    url: input.url ?? window.location.href,
  });

  try {
    void fetch("/api/client-error", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
      keepalive: true,
      credentials: "same-origin",
    }).catch(() => {});
  } catch {
    // Never throw from client error reporter
  }
}

export function extractUnknownErrorDetails(error: unknown): {
  name: string;
  message: string;
  stack: string;
  digest: string;
} {
  if (error instanceof Error) {
    const withDigest = error as Error & { digest?: unknown };
    return {
      name: error.name || "Error",
      message: error.message || "Unknown error",
      stack: error.stack ?? "",
      digest: typeof withDigest.digest === "string" ? withDigest.digest : "",
    };
  }
  if (typeof error === "string") {
    return { name: "Error", message: error, stack: "", digest: "" };
  }
  if (error && typeof error === "object") {
    const obj = error as Record<string, unknown>;
    return {
      name: typeof obj.name === "string" ? obj.name : "Error",
      message: typeof obj.message === "string" ? obj.message : String(error),
      stack: typeof obj.stack === "string" ? obj.stack : "",
      digest: typeof obj.digest === "string" ? obj.digest : "",
    };
  }
  return { name: "Error", message: String(error ?? "Unknown error"), stack: "", digest: "" };
}
