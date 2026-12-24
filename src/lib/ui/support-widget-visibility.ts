export const SUPPORT_WIDGET_ALLOWED_ROUTES = [
  "/dashboard",
  "/dashboard/billing",
  "/billing",
  "/agents",
  "/leads",
  "/ai-tasks",
  "/funnels",
  "/crm",
  "/ads",
  "/smm",
  "/chats",
  "/settings",
] as const;

const ALLOWED_ROUTE_SET = new Set<string>(SUPPORT_WIDGET_ALLOWED_ROUTES);

export function normalizeSupportWidgetPathname(pathname: string): string {
  if (!pathname || typeof pathname !== "string") return "";
  const trimmed = pathname.trim();
  if (!trimmed) return "";

  const queryIndex = trimmed.indexOf("?");
  const hashIndex = trimmed.indexOf("#");
  let cutIndex = trimmed.length;
  if (queryIndex !== -1 && queryIndex < cutIndex) cutIndex = queryIndex;
  if (hashIndex !== -1 && hashIndex < cutIndex) cutIndex = hashIndex;

  let normalized = trimmed.slice(0, cutIndex).trim();
  if (!normalized) return "";

  if (!normalized.startsWith("/")) {
    normalized = `/${normalized}`;
  }
  if (normalized.length > 1) {
    normalized = normalized.replace(/\/+$/, "");
    if (!normalized) return "/";
  }
  return normalized;
}

export function shouldShowSupportWidgetOnRoute(pathname: string): boolean {
  const normalized = normalizeSupportWidgetPathname(pathname);
  return ALLOWED_ROUTE_SET.has(normalized);
}

let hideCount = 0;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) {
    listener();
  }
}

export function getSupportWidgetHideCount(): number {
  return hideCount;
}

export function isSupportWidgetHidden(): boolean {
  return hideCount > 0;
}

export function subscribeSupportWidgetHidden(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function acquireSupportWidgetHideLock(): () => void {
  hideCount += 1;
  notify();

  let released = false;
  return () => {
    if (released) return;
    released = true;
    hideCount = Math.max(0, hideCount - 1);
    notify();
  };
}
