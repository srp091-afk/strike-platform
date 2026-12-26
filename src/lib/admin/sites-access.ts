import { FREE_SITES_LEAD_LIMIT, type SitesPlanId } from "@/lib/billing/sites-plans";
import type { AgentTier } from "@/lib/config/pricing";

export const MAX_ADMIN_FREE_LEAD_LIMIT = 1_000_000;
export const ADMIN_SITES_PLAN_OPTIONS: readonly SitesPlanId[] = ["free", "starter", "pro", "agency"];

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PLAN_SET = new Set<string>(ADMIN_SITES_PLAN_OPTIONS);
const DAY_MS = 24 * 60 * 60 * 1000;

export type AdminSitesUserSummary = {
  userId: string;
  email: string;
  fullName: string | null;
  rawTierSites: string | null;
  effectivePlan: SitesPlanId;
  effectivePlanName: string;
  customFreeLeadLimit: number | null;
  effectiveFreeLeadLimit: number;
  subscriptionStatus: string | null;
  subscriptionEndsAt: string | null;
  paddleSubscriptionId: string | null;
  isBundleActive: boolean;
  isAdmin: boolean;
  isManualGrantExpired: boolean;
  totalSites: number;
  publishedSites: number;
  maxSites: number;
  totalLeads: number;
  strikeCredits: number;
  tierAgents: AgentTier;
  platformTierLabel: string;
  updatedAt: string | null;
};

export type AdminSitesAccessPatchInput = {
  userId?: unknown;
  sitesFreeLeadLimit?: unknown;
  tierSites?: unknown;
  subscriptionEndsAt?: unknown;
  subscriptionStatus?: unknown;
  resetToFree?: unknown;
};

export function isValidAdminUserId(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value.trim());
}

export function parseSitesFreeLeadLimitInput(
  value: unknown,
): { ok: true; value: number | null } | { ok: false; error: string } {
  if (value === null) return { ok: true, value: null };
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return { ok: true, value: null };
    if (!/^\d+$/.test(trimmed)) {
      return { ok: false, error: "Лимит должен быть целым числом >= 0 или пустым (стандарт 10)." };
    }
    const parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > MAX_ADMIN_FREE_LEAD_LIMIT) {
      return {
        ok: false,
        error: `Лимит должен быть целым числом от 0 до ${MAX_ADMIN_FREE_LEAD_LIMIT}.`,
      };
    }
    return { ok: true, value: parsed };
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value) || !Number.isInteger(value) || value < 0 || value > MAX_ADMIN_FREE_LEAD_LIMIT) {
      return {
        ok: false,
        error: `Лимит должен быть целым числом от 0 до ${MAX_ADMIN_FREE_LEAD_LIMIT}.`,
      };
    }
    return { ok: true, value };
  }
  return { ok: false, error: `Лимит должен быть целым числом >= 0 (по умолчанию ${FREE_SITES_LEAD_LIMIT}).` };
}

export function parseAdminTierSitesInput(
  value: unknown,
): { ok: true; value: SitesPlanId } | { ok: false; error: string } {
  if (typeof value !== "string") {
    return { ok: false, error: "Некорректный тариф сайтов." };
  }
  const normalized = value.trim().toLowerCase();
  if (!PLAN_SET.has(normalized)) {
    return { ok: false, error: "Допустимые тарифы сайтов: free, starter, pro, agency." };
  }
  return { ok: true, value: normalized as SitesPlanId };
}

export function parseSubscriptionEndsAtInput(
  value: unknown,
): { ok: true; value: string | null } | { ok: false; error: string } {
  if (value === null) return { ok: true, value: null };
  if (typeof value !== "string") {
    return { ok: false, error: "Некорректная дата окончания доступа." };
  }
  const trimmed = value.trim();
  if (!trimmed) return { ok: true, value: null };
  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed)) {
    return { ok: false, error: "Не удалось распознать дату окончания доступа." };
  }
  return { ok: true, value: new Date(parsed).toISOString() };
}

export function computePresetEndsAt(days: number, now: Date = new Date()): string {
  return new Date(now.getTime() + days * DAY_MS).toISOString();
}

export function toDatetimeLocalValue(iso: string | null): string {
  if (!iso) return "";
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return "";
  const date = new Date(parsed);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function fromDatetimeLocalValue(localValue: string): string | null {
  const trimmed = localValue.trim();
  if (!trimmed) return null;
  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toISOString();
}

export type AdminSitesProfilePatchResult =
  | {
      ok: true;
      userId: string;
      patch: Record<string, string | number | null>;
      touchesPaddleSubscription: boolean;
    }
  | {
      ok: false;
      error: string;
    };

export function buildAdminSitesProfileUpdate(
  input: AdminSitesAccessPatchInput,
  current: {
    paddleSubscriptionId?: string | null;
    subscriptionStatus?: string | null;
  } = {},
  now: Date = new Date(),
): AdminSitesProfilePatchResult {
  if (!isValidAdminUserId(input.userId)) {
    return { ok: false, error: "Некорректный UID пользователя." };
  }
  const userId = input.userId.trim();
  const hasPaddleSub = Boolean(
    typeof current.paddleSubscriptionId === "string" && current.paddleSubscriptionId.trim().length > 0,
  );
  const patch: Record<string, string | number | null> = {};

  if (input.sitesFreeLeadLimit !== undefined) {
    const parsedLimit = parseSitesFreeLeadLimitInput(input.sitesFreeLeadLimit);
    if (!parsedLimit.ok) return parsedLimit;
    patch.sites_free_lead_limit = parsedLimit.value;
  }

  if (input.resetToFree === true) {
    patch.tier_sites = "free";
    patch.subscription_ends_at = null;
    if (!hasPaddleSub) {
      patch.subscription_status = null;
    }
  } else {
    let parsedTier: SitesPlanId | undefined;
    if (input.tierSites !== undefined) {
      const tierResult = parseAdminTierSitesInput(input.tierSites);
      if (!tierResult.ok) return tierResult;
      parsedTier = tierResult.value;
      patch.tier_sites = parsedTier;
    }

    if (input.subscriptionEndsAt !== undefined) {
      const dateResult = parseSubscriptionEndsAtInput(input.subscriptionEndsAt);
      if (!dateResult.ok) return dateResult;
      patch.subscription_ends_at = dateResult.value;
    }

    if (input.subscriptionStatus !== undefined) {
      if (input.subscriptionStatus === null || input.subscriptionStatus === "") {
        patch.subscription_status = null;
      } else if (typeof input.subscriptionStatus === "string") {
        patch.subscription_status = input.subscriptionStatus.trim().slice(0, 40) || null;
      } else {
        return { ok: false, error: "Некорректный статус подписки." };
      }
    } else if (parsedTier !== undefined && !hasPaddleSub) {
      patch.subscription_status = parsedTier === "free" ? null : "active";
      if (parsedTier === "free" && input.subscriptionEndsAt === undefined) {
        patch.subscription_ends_at = null;
      }
    }
  }

  if (Object.keys(patch).length === 0) {
    return { ok: false, error: "Нет изменений для сохранения." };
  }

  const touchesPaddleSubscription = Boolean(
    hasPaddleSub && ("tier_sites" in patch || "subscription_ends_at" in patch || "subscription_status" in patch),
  );

  patch.updated_at = now.toISOString();

  return {
    ok: true,
    userId,
    patch,
    touchesPaddleSubscription,
  };
}
