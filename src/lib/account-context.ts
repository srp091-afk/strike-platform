import "server-only";

import { cookies, headers } from "next/headers";
import { cache } from "react";

import { getAuthenticatedUserId } from "@/lib/auth-user";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import type { ClientAccount } from "@/lib/active-account";
import {
  normalizeCrmScope,
  normalizeTeamRole,
  resolveTeamPermissions,
  type CrmScope,
  type TeamPermissions,
  type TeamRole,
} from "@/lib/team-permissions";

export const ACCOUNT_COOKIE = "strike_account_id";
export const ACCOUNT_HEADER = "x-account-id";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class AccountAccessError extends Error {
  readonly status = 403;

  constructor(message = "Нет доступа к этому аккаунту.") {
    super(message);
    this.name = "AccountAccessError";
  }
}

export function deniedStatus(error: unknown, fallback = 500) {
  return error instanceof AccountAccessError ? 403 : fallback;
}

export type WorkspaceContext = {
  sessionUserId: string;
  effectiveUserId: string;
  isSeatOnly: boolean;
  isPlatformAdmin: boolean;
  delegationId: string | null;
  permissions: TeamPermissions;
};

type DelegationRecord = {
  id: string;
  ownerId: string;
  role: TeamRole;
  crmScope: CrmScope;
  canExportCsv: boolean;
  displayName: string | null;
};

function isMissingTeamColumnError(message: string): boolean {
  return /role|crm_scope|can_export_csv|display_name|is_seat_only|schema cache/i.test(message);
}

async function requestedAccountId(): Promise<string> {
  const headerList = await headers();
  const cookieStore = await cookies();
  const fromHeader = headerList.get(ACCOUNT_HEADER)?.trim() ?? "";
  const fromCookie = cookieStore.get(ACCOUNT_COOKIE)?.value?.trim() ?? "";
  return fromHeader || fromCookie;
}

function mapDelegationRow(row: Record<string, unknown>): DelegationRecord {
  return {
    id: String(row.id),
    ownerId: String(row.owner_id),
    role: normalizeTeamRole(row.role, "full_delegate"),
    crmScope: normalizeCrmScope(row.crm_scope, "all"),
    canExportCsv: Boolean(row.can_export_csv),
    displayName: typeof row.display_name === "string" && row.display_name.trim() ? row.display_name.trim() : null,
  };
}

async function loadDelegationForOwner(
  ownerId: string,
  delegateId: string,
): Promise<DelegationRecord | null> {
  const admin = createSupabaseAdminClient();
  const res = await admin
    .from("account_delegations")
    .select("id, owner_id, role, crm_scope, can_export_csv, display_name")
    .eq("owner_id", ownerId)
    .eq("delegate_id", delegateId)
    .maybeSingle();

  if (res.error && isMissingTeamColumnError(res.error.message)) {
    const legacy = await admin
      .from("account_delegations")
      .select("id, owner_id")
      .eq("owner_id", ownerId)
      .eq("delegate_id", delegateId)
      .maybeSingle();
    if (legacy.error) {
      if (/account_delegations/.test(legacy.error.message)) return null;
      throw new AccountAccessError(legacy.error.message);
    }
    return legacy.data ? mapDelegationRow(legacy.data as Record<string, unknown>) : null;
  }

  if (res.error) {
    if (/account_delegations/.test(res.error.message)) return null;
    throw new AccountAccessError(res.error.message);
  }
  return res.data ? mapDelegationRow(res.data as Record<string, unknown>) : null;
}

async function loadSessionProfileFlags(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  sessionId: string,
): Promise<{ isSeatOnly: boolean; isPlatformAdmin: boolean }> {
  const full = await admin
    .from("profiles")
    .select("is_seat_only, is_admin")
    .eq("id", sessionId)
    .maybeSingle();

  if (!full.error) {
    return {
      isSeatOnly: Boolean(full.data?.is_seat_only),
      isPlatformAdmin: Boolean(full.data?.is_admin),
    };
  }

  const [seatRes, adminRes] = await Promise.all([
    admin.from("profiles").select("is_seat_only").eq("id", sessionId).maybeSingle(),
    admin.from("profiles").select("is_admin").eq("id", sessionId).maybeSingle(),
  ]);

  return {
    isSeatOnly: !seatRes.error && Boolean(seatRes.data?.is_seat_only),
    isPlatformAdmin: !adminRes.error && Boolean(adminRes.data?.is_admin),
  };
}

async function loadSeatAutoWorkspace(sessionId: string): Promise<{
  isSeatOnly: boolean;
  isPlatformAdmin: boolean;
  delegations: DelegationRecord[];
}> {
  const admin = createSupabaseAdminClient();
  const [profileFlags, delegationsRes] = await Promise.all([
    loadSessionProfileFlags(admin, sessionId),
    admin
      .from("account_delegations")
      .select("id, owner_id, role, crm_scope, can_export_csv, display_name")
      .eq("delegate_id", sessionId)
      .order("created_at", { ascending: true })
      .limit(20),
  ]);

  const { isSeatOnly, isPlatformAdmin } = profileFlags;

  if (!delegationsRes.error) {
    const delegations = ((delegationsRes.data ?? []) as Array<Record<string, unknown>>).map(mapDelegationRow);
    return { isSeatOnly, isPlatformAdmin, delegations };
  }

  if (isMissingTeamColumnError(delegationsRes.error.message)) {
    const legacy = await admin
      .from("account_delegations")
      .select("id, owner_id")
      .eq("delegate_id", sessionId)
      .limit(20);
    const delegations = ((legacy.data ?? []) as Array<Record<string, unknown>>).map(mapDelegationRow);
    return { isSeatOnly, isPlatformAdmin, delegations };
  }

  return { isSeatOnly, isPlatformAdmin, delegations: [] };
}

/**
 * Единое разрешение контекста воркспейса в рамках запроса (React cache):
 * определяет sessionUserId, effectiveUserId (с автоподключением seat_only сотрудников) и матрицу прав.
 */
export const getWorkspaceContext = cache(async (): Promise<WorkspaceContext> => {
  const sessionId = await getAuthenticatedUserId();
  const requested = await requestedAccountId();

  if (requested && requested !== sessionId) {
    if (!UUID_PATTERN.test(requested)) throw new AccountAccessError();
    const delegation = await loadDelegationForOwner(requested, sessionId);
    if (!delegation) throw new AccountAccessError();
    const admin = createSupabaseAdminClient();
    const { isSeatOnly, isPlatformAdmin } = await loadSessionProfileFlags(admin, sessionId);
    return {
      sessionUserId: sessionId,
      effectiveUserId: requested,
      isSeatOnly,
      isPlatformAdmin,
      delegationId: delegation.id,
      permissions: resolveTeamPermissions({
        isOwner: false,
        role: delegation.role,
        crmScope: delegation.crmScope,
        canExportCsv: delegation.canExportCsv,
        isPlatformAdmin,
      }),
    };
  }

  // Нет явного переключения на чужой кабинет -> проверяем seat_only или единственную командную делегацию
  const { isSeatOnly, isPlatformAdmin, delegations } = await loadSeatAutoWorkspace(sessionId);

  if (isSeatOnly && delegations.length > 0) {
    const chosen = delegations[0]!;
    return {
      sessionUserId: sessionId,
      effectiveUserId: chosen.ownerId,
      isSeatOnly: true,
      isPlatformAdmin,
      delegationId: chosen.id,
      permissions: resolveTeamPermissions({
        isOwner: false,
        role: chosen.role,
        crmScope: chosen.crmScope,
        canExportCsv: chosen.canExportCsv,
        isPlatformAdmin,
      }),
    };
  }

  if (!requested && delegations.length === 1 && (delegations[0]!.role === "manager" || delegations[0]!.role === "rop")) {
    const chosen = delegations[0]!;
    return {
      sessionUserId: sessionId,
      effectiveUserId: chosen.ownerId,
      isSeatOnly,
      isPlatformAdmin,
      delegationId: chosen.id,
      permissions: resolveTeamPermissions({
        isOwner: false,
        role: chosen.role,
        crmScope: chosen.crmScope,
        canExportCsv: chosen.canExportCsv,
        isPlatformAdmin,
      }),
    };
  }

  if (isSeatOnly && delegations.length === 0) {
    return {
      sessionUserId: sessionId,
      effectiveUserId: sessionId,
      isSeatOnly: true,
      isPlatformAdmin,
      delegationId: null,
      permissions: resolveTeamPermissions({
        isOwner: false,
        role: "manager",
        crmScope: "own_only",
        canExportCsv: false,
        isPlatformAdmin,
      }),
    };
  }

  return {
    sessionUserId: sessionId,
    effectiveUserId: sessionId,
    isSeatOnly,
    isPlatformAdmin,
    delegationId: null,
    permissions: resolveTeamPermissions({ isOwner: true }),
  };
});

/** Сессия остаётся своей. Чужой id возвращается только если этот пользователь явно выдал доступ. */
export const getEffectiveUserId = cache(async () => {
  const ctx = await getWorkspaceContext();
  return ctx.effectiveUserId;
});

export async function readAccountSwitcher() {
  const ctx = await getWorkspaceContext();
  const accounts = await listClientAccounts(ctx.sessionUserId);
  const activeAccountId =
    ctx.effectiveUserId !== ctx.sessionUserId && accounts.some((a) => a.id === ctx.effectiveUserId)
      ? ctx.effectiveUserId
      : ctx.sessionUserId;
  return {
    sessionId: ctx.sessionUserId,
    activeAccountId,
    accounts,
    isSeatOnly: ctx.isSeatOnly,
    permissions: ctx.permissions,
  };
}

async function listClientAccounts(sessionId: string): Promise<ClientAccount[]> {
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.from("account_delegations").select("owner_id").eq("delegate_id", sessionId);
  if (error || !data) return [];

  const ids = [...new Set(data.map((row) => row.owner_id).filter((id): id is string => typeof id === "string"))];
  const accounts: ClientAccount[] = [];
  for (const id of ids) {
    const [{ data: userData }, { data: profile }] = await Promise.all([
      admin.auth.admin.getUserById(id),
      admin.from("profiles").select("full_name").eq("id", id).maybeSingle(),
    ]);
    const email = userData.user?.email?.trim() ?? "";
    const name = typeof profile?.full_name === "string" ? profile.full_name.trim() : "";
    accounts.push({ id, email, name: name || email || "Клиент" });
  }
  return accounts.sort((left, right) => left.name.localeCompare(right.name, "ru"));
}
