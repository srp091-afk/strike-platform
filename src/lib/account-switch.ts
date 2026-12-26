import { setActiveAccountHeader } from "@/lib/active-account";

export const DELEGATED_ACCESS_MANAGEMENT_FORBIDDEN = "DELEGATED_ACCESS_MANAGEMENT_FORBIDDEN" as const;

const OVERVIEW_PATHS = new Set([
  "/dashboard",
  "/agents",
  "/leads",
  "/funnels",
  "/sites",
  "/crm",
  "/chats",
  "/ads",
  "/smm",
  "/ai-tasks",
  "/settings",
]);

const SECTION_ROOTS: readonly string[] = [
  "/leads",
  "/funnels",
  "/sites",
  "/ads",
  "/smm",
  "/agents",
  "/crm",
  "/chats",
  "/ai-tasks",
  "/settings",
  "/dashboard",
];

const WORKSPACE_SESSION_KEYS = [
  "strike-playground-chat",
  "strike_sites_onboarding_dismissed",
];

const WORKSPACE_SESSION_PREFIXES = [
  "strike_crm_",
  "strike_chats_",
  "strike_leads_",
  "strike_agents_",
];

/**
 * Resolves where to navigate after switching active workspaces so the user stays on overview
 * sections, leaves nested entity IDs of the old account, and exits billing in delegated mode.
 */
export function resolvePostSwitchPath(
  pathname: string,
  options?: { targetIsDelegated?: boolean },
): string {
  const withoutHash = (pathname || "/").split("#")[0] ?? "/";
  const withoutQuery = withoutHash.split("?")[0] ?? "/";
  const normalized =
    withoutQuery.length > 1 ? withoutQuery.replace(/\/+$/, "") || "/" : withoutQuery || "/";

  if (
    normalized === "/dashboard/billing" ||
    normalized.startsWith("/dashboard/billing/") ||
    normalized === "/billing" ||
    normalized.startsWith("/billing/")
  ) {
    if (options?.targetIsDelegated === true) return "/dashboard";
    return normalized === "/billing" || normalized.startsWith("/billing/")
      ? "/billing"
      : "/dashboard/billing";
  }

  if (OVERVIEW_PATHS.has(normalized)) {
    return normalized;
  }

  for (const root of SECTION_ROOTS) {
    if (normalized.startsWith(`${root}/`)) {
      return root;
    }
  }

  return "/dashboard";
}

export type AccessManagementDecision =
  | { allowed: true }
  | { allowed: false; status: 403; code: typeof DELEGATED_ACCESS_MANAGEMENT_FORBIDDEN };

/**
 * Only the authenticated owner of their own cabinet may view or mutate delegated access.
 */
export function canManageDelegatedAccess(input: {
  authUserId: string;
  effectiveUserId: string;
}): AccessManagementDecision {
  const authId = input.authUserId.trim();
  const effectiveId = input.effectiveUserId.trim();
  if (authId && effectiveId && authId === effectiveId) {
    return { allowed: true };
  }
  return {
    allowed: false,
    status: 403,
    code: DELEGATED_ACCESS_MANAGEMENT_FORBIDDEN,
  };
}

export function clearWorkspaceClientCaches(): void {
  if (typeof window === "undefined") return;
  try {
    const storage = window.sessionStorage;
    for (const key of WORKSPACE_SESSION_KEYS) {
      storage.removeItem(key);
    }
    const toRemove: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key && WORKSPACE_SESSION_PREFIXES.some((prefix) => key.startsWith(prefix))) {
        toRemove.push(key);
      }
    }
    for (const key of toRemove) {
      storage.removeItem(key);
    }
  } catch {
    // Private browsing or blocked storage must never block workspace switching.
  }
}

export async function performWorkspaceSwitch(
  accountId: string,
  options?: {
    pathname?: string;
    targetIsDelegated?: boolean;
    targetPath?: string;
  },
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const response = await fetch("/api/account/switch", {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountId }),
    });

    const payload = (await response.json().catch(() => null)) as {
      ok?: boolean;
      error?: string;
      isDelegated?: boolean;
    } | null;

    if (!response.ok || !payload?.ok) {
      return {
        ok: false,
        error: typeof payload?.error === "string" && payload.error.trim()
          ? payload.error
          : "Не удалось переключить кабинет.",
      };
    }

    const isDelegated =
      typeof payload.isDelegated === "boolean"
        ? payload.isDelegated
        : Boolean(options?.targetIsDelegated);

    clearWorkspaceClientCaches();
    setActiveAccountHeader(isDelegated ? accountId : "");

    const targetPath =
      options?.targetPath ??
      resolvePostSwitchPath(options?.pathname ?? window.location.pathname, {
        targetIsDelegated: isDelegated,
      });

    window.location.assign(new URL(targetPath, window.location.origin).toString());
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Не удалось переключить кабинет.",
    };
  }
}
