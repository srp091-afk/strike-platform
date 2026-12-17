import "server-only";

import {
  isModuleAccessError,
  isRoleAccessError,
  KNOWLEDGE_LIMIT_CODE,
  ModuleAccessError,
  moduleAccessErrorResponse,
  RoleAccessError,
  roleRestrictedResponse,
  VOICE_REQUIRES_PRO_CODE,
  VOICE_REQUIRES_PRO_MESSAGE,
} from "@/lib/access-errors";
import { AccountAccessError, getEffectiveUserId, getWorkspaceContext } from "@/lib/account-context";
import {
  normalizeAgentTier,
  resolveAccess,
  type AccessModule,
  type ProfileAccess,
} from "@/lib/config/pricing";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { isMissingSystemRoleColumnError } from "@/lib/support/pure";
import { canAccessSection } from "@/lib/team-permissions";

export const AGENT_LIMIT_MESSAGE = "Вы достигли лимита агентов для вашего тарифа";
export {
  isModuleAccessError,
  isRoleAccessError,
  KNOWLEDGE_LIMIT_CODE,
  ModuleAccessError,
  moduleAccessErrorResponse,
  RoleAccessError,
  roleRestrictedResponse,
  VOICE_REQUIRES_PRO_CODE,
  VOICE_REQUIRES_PRO_MESSAGE,
};

export type AccountAccess = ReturnType<typeof resolveAccess> & { userId: string };

/** Тариф и is_admin кабинета, в котором сейчас работает пользователь. */
export async function readAccess(userId?: string): Promise<AccountAccess> {
  const id = userId ?? (await getEffectiveUserId());
  const profile = await readProfileAccess(id);
  return { userId: id, ...resolveAccess(profile) };
}

export function canUseModule(access: AccountAccess, module: AccessModule) {
  return access.allowedModules.includes(module);
}

/**
 * Единая серверная проверка доступа к модулю (для API Route Handlers и Server Actions).
 * Вызывает getEffectiveUserId() ровно один раз и возвращает AccountAccess вместе с userId.
 */
export async function requireModuleAccess(module: AccessModule, userId?: string): Promise<AccountAccess> {
  const access = await readAccess(userId);
  if (!canUseModule(access, module)) {
    throw new ModuleAccessError(module);
  }
  return access;
}

/**
 * Защита API Route Handler: проверяет авторизацию (401), делегирование (403)
 * и доступность модуля в тарифе (403 module_locked) за один проход.
 */
export async function guardModuleRoute(
  module: AccessModule,
  authErrorMessage = "Нужно войти в аккаунт.",
): Promise<{ ok: true; access: AccountAccess } | { ok: false; response: Response }> {
  try {
    const ctx = await getWorkspaceContext();
    if (!canAccessSection(ctx.permissions, module)) {
      return { ok: false, response: roleRestrictedResponse(new RoleAccessError(module)) };
    }
    const access = await requireModuleAccess(module, ctx.effectiveUserId);
    return { ok: true, access };
  } catch (error) {
    if (isRoleAccessError(error)) {
      return { ok: false, response: roleRestrictedResponse(error) };
    }
    if (isModuleAccessError(error)) {
      return { ok: false, response: moduleAccessErrorResponse(error) };
    }
    if (error instanceof AccountAccessError) {
      return {
        ok: false,
        response: Response.json({ error: error.message }, { status: 403, headers: { "Cache-Control": "no-store" } }),
      };
    }
    if (error instanceof Error && error.message.includes("Нужно войти")) {
      return {
        ok: false,
        response: Response.json({ error: authErrorMessage }, { status: 401, headers: { "Cache-Control": "no-store" } }),
      };
    }
    throw error;
  }
}

/** Серверная проверка перед вставкой агента. Админ не ограничен. Системные агенты поддержки не учитываются. */
export async function assertCanCreateAgent(userId: string) {
  const access = await readAccess(userId);
  if (access.isAdmin || !Number.isFinite(access.maxAgents)) return;

  const admin = createSupabaseAdminClient();
  let result = await admin
    .from("agents")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .is("system_role", null);
  if (result.error && isMissingSystemRoleColumnError(result.error.message)) {
    result = await admin.from("agents").select("id", { count: "exact", head: true }).eq("user_id", userId);
  }
  if (result.error) throw new Error(result.error.message);
  if ((result.count ?? 0) >= access.maxAgents) throw new Error(AGENT_LIMIT_MESSAGE);
}

function readOptionalTierString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

async function readProfileAccess(userId: string): Promise<ProfileAccess> {
  const admin = createSupabaseAdminClient();
  const full = await admin
    .from("profiles")
    .select("tier_agents, tier_smm, tier_ads, tier_sites, is_bundle_active, is_admin")
    .eq("id", userId)
    .maybeSingle();

  if (!full.error && full.data) {
    return {
      tier_agents: normalizeAgentTier(full.data.tier_agents),
      tier_smm: readOptionalTierString(full.data.tier_smm),
      tier_ads: readOptionalTierString(full.data.tier_ads),
      tier_sites: readOptionalTierString(full.data.tier_sites),
      is_bundle_active: Boolean(full.data.is_bundle_active),
      is_admin: Boolean(full.data.is_admin),
    };
  }

  // Fallback если одна из колонок миграций (tier_ads, is_bundle_active, is_admin) отсутствует в схеме.
  const mid = await admin
    .from("profiles")
    .select("tier_agents, tier_smm, tier_sites, is_bundle_active")
    .eq("id", userId)
    .maybeSingle();

  if (!mid.error && mid.data) {
    return {
      tier_agents: normalizeAgentTier(mid.data.tier_agents),
      tier_smm: readOptionalTierString(mid.data.tier_smm),
      tier_ads: null,
      tier_sites: readOptionalTierString(mid.data.tier_sites),
      is_bundle_active: Boolean(mid.data.is_bundle_active),
      is_admin: false,
    };
  }

  const base = await admin.from("profiles").select("tier_agents, is_admin").eq("id", userId).maybeSingle();
  if (!base.error && base.data) {
    return {
      tier_agents: normalizeAgentTier(base.data.tier_agents),
      is_admin: Boolean(base.data.is_admin),
    };
  }

  const min = await admin.from("profiles").select("tier_agents").eq("id", userId).maybeSingle();
  return {
    tier_agents: normalizeAgentTier(min.data?.tier_agents),
    is_admin: false,
  };
}
