import { createHash, randomBytes } from "node:crypto";

export type TeamRole = "owner" | "rop" | "manager" | "full_delegate";
export type InviteRole = "rop" | "manager";
export type CrmScope = "all" | "own_and_unassigned" | "own_only";
export type WorkspaceSection =
  | "dashboard"
  | "agents"
  | "leads"
  | "ai-tasks"
  | "sites"
  | "crm"
  | "ads"
  | "smm"
  | "chats"
  | "billing"
  | "settings";

export const ALL_WORKSPACE_SECTIONS: readonly WorkspaceSection[] = [
  "dashboard",
  "agents",
  "leads",
  "ai-tasks",
  "sites",
  "crm",
  "ads",
  "smm",
  "chats",
  "billing",
  "settings",
];

const ROP_SECTIONS: readonly WorkspaceSection[] = ["dashboard", "crm", "chats"];
const MANAGER_SECTIONS: readonly WorkspaceSection[] = ["crm", "chats"];
const FULL_DELEGATE_SECTIONS: readonly WorkspaceSection[] = ALL_WORKSPACE_SECTIONS.filter(
  (s) => s !== "billing",
);

export type TeamPermissions = {
  role: TeamRole;
  crmScope: CrmScope;
  allowedSections: readonly WorkspaceSection[];
  canAccessBilling: boolean;
  canSeeCreditsBalance: boolean;
  canManageCrmStructure: boolean;
  canManageTeam: boolean;
  canViewAnalytics: boolean;
  canExportCsv: boolean;
  canDeleteDeals: boolean;
};

export function normalizeTeamRole(value: unknown, fallback: TeamRole = "full_delegate"): TeamRole {
  if (value === "owner" || value === "rop" || value === "manager" || value === "full_delegate") {
    return value;
  }
  return fallback;
}

export function normalizeInviteRole(value: unknown): InviteRole {
  return value === "rop" ? "rop" : "manager";
}

export function normalizeCrmScope(value: unknown, fallback: CrmScope = "all"): CrmScope {
  if (value === "all" || value === "own_and_unassigned" || value === "own_only") {
    return value;
  }
  return fallback;
}

export type CrmSettingsAccessInput = {
  authUserId: string;
  effectiveUserId: string;
  isPlatformAdmin?: boolean | null;
  role?: TeamRole | string | null;
  hasDelegation?: boolean;
};

const RESTRICTED_NON_OWNER_ROLES = new Set(["manager", "rop", "viewer", "read_only"]);
const DELEGATED_CRM_ADMIN_ROLES = new Set(["full_delegate", "admin", "owner"]);

/**
 * Единая проверка прав на управление настройками и структурой CRM
 * (воронки, этапы, кастомные поля, интеграции, автоматизации, телефония).
 */
export function canManageCrmSettings(ctx: CrmSettingsAccessInput): boolean {
  const authUserId = ctx.authUserId.trim();
  const effectiveUserId = ctx.effectiveUserId.trim();
  if (!authUserId || !effectiveUserId) return false;

  if (authUserId === effectiveUserId) {
    const normalizedRole = typeof ctx.role === "string" ? ctx.role.trim().toLowerCase() : "";
    if (normalizedRole && RESTRICTED_NON_OWNER_ROLES.has(normalizedRole)) {
      return false;
    }
    return true;
  }

  if (ctx.hasDelegation === false) return false;
  if (ctx.isPlatformAdmin === true) return true;

  const normalizedRole = typeof ctx.role === "string" ? ctx.role.trim().toLowerCase() : "";
  return DELEGATED_CRM_ADMIN_ROLES.has(normalizedRole);
}

export function resolveTeamPermissions(input: {
  isOwner: boolean;
  role?: TeamRole | string | null;
  crmScope?: CrmScope | string | null;
  canExportCsv?: boolean | null;
  isPlatformAdmin?: boolean | null;
}): TeamPermissions {
  if (input.isOwner) {
    return {
      role: "owner",
      crmScope: "all",
      allowedSections: ALL_WORKSPACE_SECTIONS,
      canAccessBilling: true,
      canSeeCreditsBalance: true,
      canManageCrmStructure: true,
      canManageTeam: true,
      canViewAnalytics: true,
      canExportCsv: true,
      canDeleteDeals: true,
    };
  }

  const role = normalizeTeamRole(input.role, "full_delegate");
  if (input.isPlatformAdmin === true) {
    return {
      role,
      crmScope: "all",
      allowedSections: FULL_DELEGATE_SECTIONS,
      canAccessBilling: false,
      canSeeCreditsBalance: true,
      canManageCrmStructure: true,
      canManageTeam: true,
      canViewAnalytics: true,
      canExportCsv: true,
      canDeleteDeals: true,
    };
  }

  if (role === "full_delegate") {
    return {
      role: "full_delegate",
      crmScope: "all",
      allowedSections: FULL_DELEGATE_SECTIONS,
      canAccessBilling: false,
      canSeeCreditsBalance: true,
      canManageCrmStructure: true,
      canManageTeam: true,
      canViewAnalytics: true,
      canExportCsv: true,
      canDeleteDeals: true,
    };
  }

  if (role === "rop") {
    return {
      role: "rop",
      crmScope: "all",
      allowedSections: ROP_SECTIONS,
      canAccessBilling: false,
      canSeeCreditsBalance: false,
      canManageCrmStructure: false,
      canManageTeam: true,
      canViewAnalytics: true,
      canExportCsv: input.canExportCsv !== false,
      canDeleteDeals: true,
    };
  }

  return {
    role: "manager",
    crmScope: normalizeCrmScope(input.crmScope, "own_and_unassigned"),
    allowedSections: MANAGER_SECTIONS,
    canAccessBilling: false,
    canSeeCreditsBalance: false,
    canManageCrmStructure: false,
    canManageTeam: false,
    canViewAnalytics: false,
    canExportCsv: Boolean(input.canExportCsv),
    canDeleteDeals: false,
  };
}

export function canAccessSection(permissions: Pick<TeamPermissions, "allowedSections">, section: WorkspaceSection): boolean {
  return permissions.allowedSections.includes(section);
}

const HREF_SECTION_MAP: Array<[string, WorkspaceSection]> = [
  ["/dashboard/billing", "billing"],
  ["/billing", "billing"],
  ["/dashboard", "dashboard"],
  ["/agents", "agents"],
  ["/leads", "leads"],
  ["/ai-tasks", "ai-tasks"],
  ["/funnels", "sites"],
  ["/sites", "sites"],
  ["/crm", "crm"],
  ["/ads", "ads"],
  ["/smm", "smm"],
  ["/chats", "chats"],
  ["/settings", "settings"],
];

export function sectionForNavHref(href: string): WorkspaceSection | null {
  for (const [prefix, section] of HREF_SECTION_MAP) {
    if (href === prefix || href.startsWith(`${prefix}/`)) return section;
  }
  return null;
}

export function canAccessDealByScope(input: {
  actorId: string;
  crmScope: CrmScope;
  dealOwnerId: string | null | undefined;
}): boolean {
  if (input.crmScope === "all") return true;
  if (input.crmScope === "own_only") {
    return Boolean(input.dealOwnerId && input.dealOwnerId === input.actorId);
  }
  // own_and_unassigned
  return !input.dealOwnerId || input.dealOwnerId === input.actorId;
}

export function canClaimUnassignedDeal(input: {
  crmScope: CrmScope;
  dealOwnerId: string | null | undefined;
}): boolean {
  return !input.dealOwnerId && (input.crmScope === "own_and_unassigned" || input.crmScope === "all");
}

export function canInviteRole(
  actorRole: TeamRole,
  targetRole: InviteRole,
  isPlatformAdmin = false,
): boolean {
  if (isPlatformAdmin || actorRole === "owner" || actorRole === "full_delegate") {
    return targetRole === "manager" || targetRole === "rop";
  }
  if (actorRole === "rop") return targetRole === "manager";
  return false;
}

export function canModifyTeamMember(
  actorRole: TeamRole,
  targetRole: TeamRole,
  nextRole?: TeamRole,
  isPlatformAdmin = false,
): boolean {
  if (targetRole === "owner") return false;
  if (isPlatformAdmin || actorRole === "owner" || actorRole === "full_delegate") {
    return !nextRole || nextRole === "manager" || nextRole === "rop" || nextRole === "full_delegate";
  }
  if (actorRole === "rop") {
    if (targetRole !== "manager") return false;
    return !nextRole || nextRole === "manager";
  }
  return false;
}

export function generateInviteToken(): { rawToken: string; tokenHash: string } {
  const rawToken = randomBytes(32).toString("base64url");
  return { rawToken, tokenHash: hashInviteToken(rawToken) };
}

export function hashInviteToken(rawToken: string): string {
  return createHash("sha256").update(rawToken.trim()).digest("hex");
}

export function maskEmail(email: string): string {
  const clean = email.trim();
  const at = clean.indexOf("@");
  if (at <= 1) return clean;
  const local = clean.slice(0, at);
  const domain = clean.slice(at);
  return `${local[0]}***${local.length > 2 ? local.slice(-1) : ""}${domain}`;
}

export type InviteStatus = "pending" | "accepted" | "revoked" | "expired";

export function evaluateInviteStatus(
  status: string,
  expiresAtIso: string,
  nowMs = Date.now(),
): { valid: boolean; effectiveStatus: InviteStatus } {
  if (status === "accepted") return { valid: false, effectiveStatus: "accepted" };
  if (status === "revoked") return { valid: false, effectiveStatus: "revoked" };
  const expMs = Date.parse(expiresAtIso);
  if (status === "expired" || !Number.isFinite(expMs) || expMs <= nowMs) {
    return { valid: false, effectiveStatus: "expired" };
  }
  if (status === "pending") return { valid: true, effectiveStatus: "pending" };
  return { valid: false, effectiveStatus: "revoked" };
}

export function teamRoleLabel(role: TeamRole): string {
  switch (role) {
    case "owner":
      return "Владелец";
    case "rop":
      return "РОП";
    case "manager":
      return "Менеджер";
    case "full_delegate":
      return "Полный доступ";
  }
}

export function crmScopeLabel(scope: CrmScope): string {
  switch (scope) {
    case "all":
      return "Все сделки";
    case "own_and_unassigned":
      return "Свои + нераспределённые";
    case "own_only":
      return "Только свои";
  }
}
