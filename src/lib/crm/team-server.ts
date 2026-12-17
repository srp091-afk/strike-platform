import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { readTeamSettingsCore, updateTeamSettingsCore } from "@/lib/crm/phase3";
import type { CrmTeamInvite, CrmTeamMember } from "@/lib/crm/phase3-types";
import { getSupabaseUrl } from "@/lib/supabase";
import {
  normalizeCrmScope,
  normalizeInviteRole,
  normalizeTeamRole,
  type CrmScope,
  type TeamRole,
} from "@/lib/team-permissions";

type DelegationMeta = {
  delegateId: string;
  email: string;
  teamRole: TeamRole;
  crmScope: CrmScope;
  canExportCsv: boolean;
  displayName: string | null;
};

function isMissingTeamColumns(message: string): boolean {
  return /role|crm_scope|can_export_csv|display_name|account_team_invites|schema cache/i.test(message);
}

async function loadActiveSipExtensionMap(
  admin: SupabaseClient,
  ownerUserId: string,
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const { data, error } = await admin
    .from("crm_telephony_configs")
    .select("extension_map")
    .eq("user_id", ownerUserId)
    .eq("is_active", true)
    .order("created_at", { ascending: false })
    .limit(5);

  if (error || !data) return map;

  for (const row of data as Array<Record<string, unknown>>) {
    const extMap = row.extension_map;
    if (!extMap || typeof extMap !== "object" || Array.isArray(extMap)) continue;
    for (const [ext, target] of Object.entries(extMap as Record<string, unknown>)) {
      if (!target || typeof target !== "object") continue;
      const userId = (target as { userId?: unknown }).userId;
      if (typeof userId === "string" && userId && !map.has(userId)) {
        map.set(userId, ext);
      }
    }
  }
  return map;
}

async function loadUserSummary(
  admin: SupabaseClient,
  userId: string,
  role: "owner" | "member",
  meta?: DelegationMeta,
  sipExtension?: string | null,
): Promise<CrmTeamMember> {
  const [{ data: authData }, { data: profile }] = await Promise.all([
    admin.auth.admin.getUserById(userId).catch(() => ({ data: { user: null } })),
    admin.from("profiles").select("full_name").eq("id", userId).maybeSingle(),
  ]);

  const email = authData.user?.email?.trim() || meta?.email || "";
  const profileName = typeof profile?.full_name === "string" ? profile.full_name.trim() : "";
  const metaName =
    typeof authData.user?.user_metadata?.full_name === "string"
      ? authData.user.user_metadata.full_name.trim()
      : "";

  const displayName =
    meta?.displayName ||
    profileName ||
    metaName ||
    email ||
    (role === "owner" ? "Владелец" : "Менеджер");

  return {
    userId,
    name: displayName,
    email,
    role,
    teamRole: role === "owner" ? "owner" : (meta?.teamRole ?? "full_delegate"),
    crmScope: role === "owner" ? "all" : (meta?.crmScope ?? "all"),
    canExportCsv: role === "owner" ? true : (meta?.canExportCsv ?? false),
    sipExtension: sipExtension ?? null,
  };
}

export async function loadAccountTeamMembers(
  admin: SupabaseClient,
  ownerUserId: string,
): Promise<CrmTeamMember[]> {
  const [sipMap, delegationsRes] = await Promise.all([
    loadActiveSipExtensionMap(admin, ownerUserId),
    admin
      .from("account_delegations")
      .select("delegate_id, delegate_email, role, crm_scope, can_export_csv, display_name")
      .eq("owner_id", ownerUserId)
      .not("delegate_id", "is", null),
  ]);

  let rows: Array<Record<string, unknown>> = [];
  if (!delegationsRes.error) {
    rows = (delegationsRes.data ?? []) as Array<Record<string, unknown>>;
  } else if (isMissingTeamColumns(delegationsRes.error.message)) {
    const legacy = await admin
      .from("account_delegations")
      .select("delegate_id, delegate_email")
      .eq("owner_id", ownerUserId)
      .not("delegate_id", "is", null);
    rows = (legacy.data ?? []) as Array<Record<string, unknown>>;
  }

  const owner = await loadUserSummary(admin, ownerUserId, "owner", undefined, sipMap.get(ownerUserId) ?? null);
  if (rows.length === 0) {
    return [owner];
  }

  const metaByDelegateId = new Map<string, DelegationMeta>();
  for (const row of rows) {
    const id = typeof row.delegate_id === "string" ? row.delegate_id : "";
    if (!id || id === ownerUserId || metaByDelegateId.has(id)) continue;
    metaByDelegateId.set(id, {
      delegateId: id,
      email: typeof row.delegate_email === "string" ? row.delegate_email.trim() : "",
      teamRole: normalizeTeamRole(row.role, "full_delegate"),
      crmScope: normalizeCrmScope(row.crm_scope, "all"),
      canExportCsv: Boolean(row.can_export_csv),
      displayName: typeof row.display_name === "string" && row.display_name.trim() ? row.display_name.trim() : null,
    });
  }

  const delegates = await Promise.all(
    Array.from(metaByDelegateId.values()).map((meta) =>
      loadUserSummary(admin, meta.delegateId, "member", meta, sipMap.get(meta.delegateId) ?? null),
    ),
  );

  return [owner, ...delegates.sort((a, b) => a.name.localeCompare(b.name, "ru"))];
}

export async function listPendingTeamInvites(
  admin: SupabaseClient,
  ownerUserId: string,
): Promise<CrmTeamInvite[]> {
  const { data, error } = await admin
    .from("account_team_invites")
    .select(
      "id, email, display_name, role, crm_scope, can_export_csv, add_to_round_robin, sip_extension, status, expires_at, created_at",
    )
    .eq("owner_user_id", ownerUserId)
    .eq("status", "pending")
    .gt("expires_at", new Date().toISOString())
    .order("created_at", { ascending: false })
    .limit(100);

  if (error) {
    if (isMissingTeamColumns(error.message)) return [];
    throw new Error(error.message);
  }

  return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
    id: String(row.id),
    email: String(row.email),
    displayName: typeof row.display_name === "string" && row.display_name.trim() ? row.display_name.trim() : null,
    role: normalizeInviteRole(row.role),
    crmScope: normalizeCrmScope(row.crm_scope, "own_and_unassigned"),
    canExportCsv: Boolean(row.can_export_csv),
    addToRoundRobin: row.add_to_round_robin !== false,
    sipExtension: typeof row.sip_extension === "string" && row.sip_extension.trim() ? row.sip_extension.trim() : null,
    status: "pending",
    expiresAt: String(row.expires_at),
    createdAt: String(row.created_at),
  }));
}

export async function findAuthUserByEmail(emailInput: string): Promise<{ id: string; email: string } | null> {
  const email = emailInput.trim().toLowerCase();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key || !email) return null;
  const response = await fetch(`${getSupabaseUrl()}/auth/v1/admin/users?filter=${encodeURIComponent(email)}`, {
    headers: { Authorization: `Bearer ${key}`, apikey: key },
    cache: "no-store",
  }).catch(() => null);
  if (!response?.ok) return null;
  const payload = (await response.json().catch(() => null)) as {
    users?: Array<{ id?: string; email?: string }>;
  } | null;
  const match = (payload?.users ?? []).find((u) => u.email?.trim().toLowerCase() === email);
  return match?.id ? { id: match.id, email: match.email ?? email } : null;
}

export async function ensureMemberInRoundRobin(
  admin: SupabaseClient,
  ownerUserId: string,
  member: { userId: string; name: string; email: string },
): Promise<void> {
  const current = await readTeamSettingsCore(admin, ownerUserId).catch(() => null);
  if (!current) return;
  const exists = current.roundRobinMembers.some((m) => m.userId === member.userId);
  const nextMembers = exists
    ? current.roundRobinMembers.map((m) =>
        m.userId === member.userId
          ? { ...m, name: member.name || m.name, email: member.email || m.email, active: true }
          : m,
      )
    : [...current.roundRobinMembers, { userId: member.userId, name: member.name, email: member.email, active: true }];
  await updateTeamSettingsCore(admin, ownerUserId, { roundRobinMembers: nextMembers }).catch(() => {});
}

export async function removeMemberFromRoundRobin(
  admin: SupabaseClient,
  ownerUserId: string,
  memberUserId: string,
): Promise<void> {
  const current = await readTeamSettingsCore(admin, ownerUserId).catch(() => null);
  if (!current) return;
  const nextMembers = current.roundRobinMembers.filter((m) => m.userId !== memberUserId);
  if (nextMembers.length === current.roundRobinMembers.length) return;
  await updateTeamSettingsCore(admin, ownerUserId, { roundRobinMembers: nextMembers }).catch(() => {});
}

export async function assignSipExtensionIfActive(
  admin: SupabaseClient,
  ownerUserId: string,
  extensionInput: string | null | undefined,
  member: { userId: string; name: string },
): Promise<void> {
  const extension = typeof extensionInput === "string" ? extensionInput.trim() : "";
  if (!extension) return;

  const { data: configs } = await admin
    .from("crm_telephony_configs")
    .select("id, extension_map")
    .eq("user_id", ownerUserId)
    .eq("is_active", true)
    .order("created_at", { ascending: false })
    .limit(1);

  const config = (configs?.[0] ?? null) as { id?: string; extension_map?: unknown } | null;
  if (!config?.id) return;

  const currentMap =
    config.extension_map && typeof config.extension_map === "object" && !Array.isArray(config.extension_map)
      ? { ...(config.extension_map as Record<string, { userId: string; name: string }>) }
      : {};
  currentMap[extension] = { userId: member.userId, name: member.name };

  await admin
    .from("crm_telephony_configs")
    .update({ extension_map: currentMap, updated_at: new Date().toISOString() })
    .eq("id", config.id)
    .eq("user_id", ownerUserId);
}
