import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { AccountAccessError, getWorkspaceContext } from "@/lib/account-context";
import { canUseModule, readAccess } from "@/lib/access";
import { isCrmUuid } from "@/lib/crm/normalize";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import {
  canAccessDealByScope,
  canManageCrmSettings,
  type CrmScope,
  type TeamPermissions,
} from "@/lib/team-permissions";

export type CrmContext = {
  userId: string;
  actorId: string;
  sessionUserId: string;
  isPlatformAdmin: boolean;
  permissions: TeamPermissions;
  /** Полное управление структурой CRM (воронки, поля, интеграции, триггеры, телефония) — владелец, full_delegate или platform admin. */
  canManageSettings: boolean;
  /** Управление составом менеджеров и очередью Round-Robin — владелец, full_delegate, platform admin и РОП. */
  canManageTeam: boolean;
  canViewAnalytics: boolean;
  canExportCsv: boolean;
  canDeleteDeals: boolean;
};

/** CRM открыт для всех авторизованных тарифов; доступ к данным и настройкам задаётся ролью и скоупом. */
export async function requireCrmUser() {
  const ctx = await requireCrmContext();
  return ctx.userId;
}

/** Возвращает полный контекст рабочего пространства CRM и матрицу прав (единый вызов auth за запрос). */
export async function requireCrmContext(): Promise<CrmContext> {
  const workspace = await getWorkspaceContext();
  const access = await readAccess(workspace.effectiveUserId);
  if (!canUseModule(access, "crm")) {
    throw new AccountAccessError("Этот модуль недоступен в вашем тарифе.");
  }

  const canManageSettings = canManageCrmSettings({
    authUserId: workspace.sessionUserId,
    effectiveUserId: workspace.effectiveUserId,
    isPlatformAdmin: workspace.isPlatformAdmin,
    role: workspace.permissions.role,
    hasDelegation:
      workspace.sessionUserId === workspace.effectiveUserId || Boolean(workspace.delegationId),
  });

  return {
    userId: workspace.effectiveUserId,
    actorId: workspace.sessionUserId,
    sessionUserId: workspace.sessionUserId,
    isPlatformAdmin: workspace.isPlatformAdmin,
    permissions: workspace.permissions,
    canManageSettings,
    canManageTeam: workspace.permissions.canManageTeam || canManageSettings,
    canViewAnalytics: workspace.permissions.canViewAnalytics,
    canExportCsv: workspace.permissions.canExportCsv,
    canDeleteDeals: workspace.permissions.canDeleteDeals,
  };
}

export async function resolveActorDisplayName(
  admin: SupabaseClient,
  actorId: string,
): Promise<string> {
  const [{ data: profile }, { data: authData }] = await Promise.all([
    admin.from("profiles").select("full_name").eq("id", actorId).maybeSingle(),
    admin.auth.admin.getUserById(actorId).catch(() => ({ data: { user: null } })),
  ]);

  const profileName = typeof profile?.full_name === "string" ? profile.full_name.trim() : "";
  const metaName =
    typeof authData.user?.user_metadata?.full_name === "string"
      ? authData.user.user_metadata.full_name.trim()
      : "";
  const email = authData.user?.email?.trim() ?? "";

  return profileName || metaName || email || "Менеджер";
}

export type DealScopeRecord = {
  id: string;
  ownerId: string | null;
  contactId: string | null;
  conversationId: string | null;
};

/**
 * Проверяет существование сделки и право текущего пользователя на доступ по crmScope.
 * Возвращает `null`, если сделка не найдена; бросает AccountAccessError (403), если закрыта скоупом.
 */
export async function assertDealScopeAccess(
  admin: SupabaseClient,
  ctx: CrmContext,
  dealId: string,
): Promise<DealScopeRecord | null> {
  if (!isCrmUuid(dealId)) return null;
  const { data, error } = await admin
    .from("crm_deals")
    .select("id, owner_id, contact_id, conversation_id")
    .eq("id", dealId)
    .eq("user_id", ctx.userId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!data) return null;

  const ownerId = typeof data.owner_id === "string" ? data.owner_id : null;
  if (
    !canAccessDealByScope({
      actorId: ctx.actorId,
      crmScope: ctx.permissions.crmScope,
      dealOwnerId: ownerId,
    })
  ) {
    throw new AccountAccessError("Нет доступа к сделке другого менеджера.");
  }

  return {
    id: String(data.id),
    ownerId,
    contactId: typeof data.contact_id === "string" ? data.contact_id : null,
    conversationId: typeof data.conversation_id === "string" ? data.conversation_id : null,
  };
}

export async function assertTaskScopeAccess(
  admin: SupabaseClient,
  ctx: CrmContext,
  taskId: string,
): Promise<{ id: string; assigneeId: string | null; dealId: string | null } | null> {
  if (!isCrmUuid(taskId)) return null;
  const { data, error } = await admin
    .from("crm_tasks")
    .select("id, assignee_id, deal_id")
    .eq("id", taskId)
    .eq("user_id", ctx.userId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!data) return null;

  const assigneeId = typeof data.assignee_id === "string" ? data.assignee_id : null;
  const dealId = typeof data.deal_id === "string" ? data.deal_id : null;
  const scope: CrmScope = ctx.permissions.crmScope;

  if (scope === "all") {
    return { id: String(data.id), assigneeId, dealId };
  }

  if (scope === "own_only") {
    if (assigneeId === ctx.actorId) {
      return { id: String(data.id), assigneeId, dealId };
    }
    if (!assigneeId && dealId) {
      const deal = await assertDealScopeAccess(admin, ctx, dealId);
      if (deal) return { id: String(data.id), assigneeId, dealId };
    }
    throw new AccountAccessError("Нет доступа к задаче другого менеджера.");
  }

  // own_and_unassigned
  if (assigneeId === ctx.actorId || !assigneeId) {
    if (dealId) {
      // Проверяем, не принадлежит ли связанная сделка другому менеджеру
      await assertDealScopeAccess(admin, ctx, dealId);
    }
    return { id: String(data.id), assigneeId, dealId };
  }

  throw new AccountAccessError("Нет доступа к задаче другого менеджера.");
}

export async function checkConversationCrmOwnership(
  userId: string,
  conversationId: string,
): Promise<{ assignedToOtherOwner: boolean; assignedOwnerIds: string[] }> {
  const admin = createSupabaseAdminClient();
  const { data } = await admin
    .from("crm_deals")
    .select("owner_id")
    .eq("user_id", userId)
    .eq("conversation_id", conversationId)
    .not("owner_id", "is", null)
    .limit(20);

  const ownerIds = (data ?? [])
    .map((r) => (typeof r.owner_id === "string" ? r.owner_id : ""))
    .filter(Boolean);

  return {
    assignedToOtherOwner: ownerIds.length > 0,
    assignedOwnerIds: ownerIds,
  };
}
