export type LeadsHubModuleId =
  | "whatsapp"
  | "telegram"
  | "email"
  | "meta-ads"
  | "google-ads"
  | "query-scanner";

export type LeadsHubPreviewModuleId = Exclude<LeadsHubModuleId, "whatsapp" | "meta-ads">;

export type LeadsHubModuleStatus = "active" | "coming_soon";

export type LeadsHubModuleConfig = {
  readonly id: LeadsHubModuleId;
  readonly href: string;
  readonly status: LeadsHubModuleStatus;
  readonly icon: LeadsHubModuleId;
};

export const LEADS_HUB_MODULES: readonly LeadsHubModuleConfig[] = [
  { id: "meta-ads", href: "/leads/meta-ads", status: "active", icon: "meta-ads" },
  { id: "whatsapp", href: "/leads/whatsapp", status: "active", icon: "whatsapp" },
  { id: "telegram", href: "/leads/telegram", status: "active", icon: "telegram" },
  { id: "email", href: "/leads/email", status: "active", icon: "email" },
  { id: "google-ads", href: "/leads/google-ads", status: "coming_soon", icon: "google-ads" },
  { id: "query-scanner", href: "/leads/scanner", status: "coming_soon", icon: "query-scanner" },
] as const;

export function getLeadsHubModule(id: LeadsHubModuleId): LeadsHubModuleConfig {
  const found = LEADS_HUB_MODULES.find((item) => item.id === id);
  if (!found) {
    throw new Error(`Unknown leads hub module: ${id}`);
  }
  return found;
}

export function resolveActiveLeadsModule(pathname: string | null | undefined): LeadsHubModuleId {
  const raw = pathname?.trim() ?? "";
  if (!raw) return "meta-ads";
  const withoutQuery = raw.split(/[?#]/)[0] ?? "";
  const normalized = withoutQuery.replace(/\/+$/, "") || "/";

  if (normalized === "/leads") return "meta-ads";

  for (const mod of LEADS_HUB_MODULES) {
    if (normalized === mod.href || normalized.startsWith(`${mod.href}/`)) {
      return mod.id;
    }
  }

  return "whatsapp";
}
