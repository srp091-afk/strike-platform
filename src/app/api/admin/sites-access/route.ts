import { connection } from "next/server";

import {
  buildAdminSitesProfileUpdate,
  isValidAdminUserId,
  type AdminSitesAccessPatchInput,
  type AdminSitesUserSummary,
} from "@/lib/admin/sites-access";
import {
  isManualSitesGrantExpired,
  resolveFreeSitesLeadLimit,
  resolveUserSitesPlan,
  SITES_PLANS,
} from "@/lib/billing/sites-plans";
import { tierLabel } from "@/lib/billing-catalog";
import { normalizeAgentTier } from "@/lib/config/pricing";
import { getSupabaseUrl } from "@/lib/supabase";
import { PlatformAdminError, requirePlatformAdmin } from "@/lib/support/admin-auth";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

type AuthUserLite = {
  id: string;
  email: string;
  fullName: string | null;
};

type ProfileRowLite = {
  id: string;
  full_name?: unknown;
  tier_sites?: unknown;
  tier_agents?: unknown;
  strike_credits?: unknown;
  sites_free_lead_limit?: unknown;
  subscription_status?: unknown;
  subscription_ends_at?: unknown;
  paddle_subscription_id?: unknown;
  is_bundle_active?: unknown;
  is_admin?: unknown;
  updated_at?: unknown;
};

function errorStatus(error: unknown): number {
  return error instanceof PlatformAdminError ? error.status : 500;
}

function asNullableString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function parseOptionalIntLimit(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && Number.isInteger(value) && value >= 0) {
    return value;
  }
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const parsed = Number(value.trim());
    if (Number.isSafeInteger(parsed) && parsed >= 0) return parsed;
  }
  return null;
}

function extractAuthName(user: { user_metadata?: Record<string, unknown> | null }): string | null {
  const meta = user.user_metadata ?? {};
  return asNullableString(meta.full_name) ?? asNullableString(meta.name);
}

async function searchAuthUsers(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  query: string,
): Promise<AuthUserLite[]> {
  const trimmed = query.trim();
  const byId = new Map<string, AuthUserLite>();

  const add = (user: AuthUserLite) => {
    if (!user.id || byId.has(user.id)) return;
    byId.set(user.id, user);
  };

  if (!trimmed) {
    const listed = await admin.auth.admin.listUsers({ page: 1, perPage: 20 });
    if (!listed.error && listed.data?.users) {
      for (const user of listed.data.users) {
        add({
          id: user.id,
          email: user.email ?? "",
          fullName: extractAuthName(user),
        });
      }
    }
    return Array.from(byId.values()).slice(0, 20);
  }

  if (isValidAdminUserId(trimmed as unknown)) {
    const direct = await admin.auth.admin.getUserById(trimmed);
    if (!direct.error && direct.data?.user) {
      add({
        id: direct.data.user.id,
        email: direct.data.user.email ?? "",
        fullName: extractAuthName(direct.data.user),
      });
    }
    return Array.from(byId.values());
  }

  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (serviceRoleKey) {
    const res = await fetch(
      `${getSupabaseUrl()}/auth/v1/admin/users?filter=${encodeURIComponent(trimmed)}&page=1&per_page=25`,
      {
        headers: {
          Authorization: `Bearer ${serviceRoleKey}`,
          apikey: serviceRoleKey,
        },
        cache: "no-store",
      },
    ).catch(() => null);

    if (res?.ok) {
      const payload = (await res.json().catch(() => null)) as {
        users?: Array<{ id?: string; email?: string; user_metadata?: Record<string, unknown> }>;
      } | null;
      for (const user of payload?.users ?? []) {
        if (typeof user.id === "string" && user.id) {
          add({
            id: user.id,
            email: typeof user.email === "string" ? user.email : "",
            fullName: extractAuthName(user),
          });
        }
      }
    }
  }

  if (byId.size < 25) {
    const pattern = `%${trimmed.replace(/[%_\\]/g, "\\$&")}%`;
    const profRes = await admin
      .from("profiles")
      .select("id, full_name")
      .ilike("full_name", pattern)
      .limit(20);

    if (!profRes.error && profRes.data) {
      const missingIds = profRes.data
        .map((row) => String(row.id ?? ""))
        .filter((id) => id && !byId.has(id));

      const fetched = await Promise.all(
        missingIds.slice(0, 15).map(async (id) => {
          const userRes = await admin.auth.admin.getUserById(id).catch(() => null);
          if (!userRes || userRes.error || !userRes.data?.user) return null;
          return {
            id: userRes.data.user.id,
            email: userRes.data.user.email ?? "",
            fullName: extractAuthName(userRes.data.user),
          } satisfies AuthUserLite;
        }),
      );
      for (const user of fetched) {
        if (user) add(user);
      }
    }
  }

  return Array.from(byId.values()).slice(0, 25);
}

async function readProfilesMap(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  userIds: string[],
): Promise<{ map: Map<string, ProfileRowLite>; migrationMissing: boolean }> {
  const map = new Map<string, ProfileRowLite>();
  if (userIds.length === 0) return { map, migrationMissing: false };

  const full = await admin
    .from("profiles")
    .select(
      "id, full_name, tier_sites, tier_agents, strike_credits, sites_free_lead_limit, subscription_status, subscription_ends_at, paddle_subscription_id, is_bundle_active, is_admin, updated_at",
    )
    .in("id", userIds);

  if (!full.error && full.data) {
    for (const row of full.data as ProfileRowLite[]) {
      if (typeof row.id === "string") map.set(row.id, row);
    }
    return { map, migrationMissing: false };
  }

  const missingLimit = Boolean(full.error && /sites_free_lead_limit/i.test(full.error.message));

  const fallback = await admin
    .from("profiles")
    .select(
      "id, full_name, tier_sites, tier_agents, strike_credits, subscription_status, subscription_ends_at, paddle_subscription_id, is_bundle_active, is_admin",
    )
    .in("id", userIds);

  if (!fallback.error && fallback.data) {
    for (const row of fallback.data as ProfileRowLite[]) {
      if (typeof row.id === "string") map.set(row.id, row);
    }
    return { map, migrationMissing: missingLimit };
  }

  const minimal = await admin
    .from("profiles")
    .select("id, full_name, tier_sites, subscription_status, is_bundle_active, is_admin")
    .in("id", userIds);

  if (!minimal.error && minimal.data) {
    for (const row of minimal.data as ProfileRowLite[]) {
      if (typeof row.id === "string") map.set(row.id, row);
    }
  }
  return { map, migrationMissing: missingLimit };
}

async function hydrateUsers(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  authUsers: AuthUserLite[],
): Promise<{ users: AdminSitesUserSummary[]; migrationMissing: boolean }> {
  const userIds = authUsers.map((u) => u.id);
  const { map: profiles, migrationMissing } = await readProfilesMap(admin, userIds);
  const now = new Date();

  const users = await Promise.all(
    authUsers.map(async (authUser): Promise<AdminSitesUserSummary> => {
      const profile = profiles.get(authUser.id);
      const rawTierSites = asNullableString(profile?.tier_sites);
      const customFreeLeadLimit = parseOptionalIntLimit(profile?.sites_free_lead_limit);
      const effectiveFreeLeadLimit = resolveFreeSitesLeadLimit(customFreeLeadLimit);
      const subscriptionStatus = asNullableString(profile?.subscription_status);
      const subscriptionEndsAt = asNullableString(profile?.subscription_ends_at);
      const paddleSubscriptionId = asNullableString(profile?.paddle_subscription_id);
      const isBundleActive = Boolean(profile?.is_bundle_active);
      const isAdmin = Boolean(profile?.is_admin);
      const updatedAt = asNullableString(profile?.updated_at);

      const grantExpired = isManualSitesGrantExpired(
        {
          isAdmin,
          isBundleActive,
          paddleSubscriptionId,
          subscriptionEndsAt,
        },
        now,
      );
      const effectivePlan = resolveUserSitesPlan(
        {
          tierSites: rawTierSites,
          isBundleActive,
          isAdmin,
          paddleSubscriptionId,
          subscriptionEndsAt,
        },
        now,
      );

      const [totalSitesRes, publishedSitesRes, totalLeadsRes] = await Promise.all([
        admin.from("landings").select("id", { count: "exact", head: true }).eq("user_id", authUser.id),
        admin
          .from("landings")
          .select("id", { count: "exact", head: true })
          .eq("user_id", authUser.id)
          .eq("status", "published"),
        admin.from("site_submissions").select("id", { count: "exact", head: true }).eq("user_id", authUser.id),
      ]);

      const rawCredits = Number(profile?.strike_credits ?? 0);
      const strikeCredits = Number.isFinite(rawCredits) ? Math.max(0, Math.round(rawCredits)) : 0;
      const tierAgents = normalizeAgentTier(profile?.tier_agents);
      const platformTierLabel = isBundleActive ? "STRIKE Business" : tierLabel(tierAgents);

      return {
        userId: authUser.id,
        email: authUser.email,
        fullName: asNullableString(profile?.full_name) ?? authUser.fullName,
        rawTierSites,
        effectivePlan,
        effectivePlanName: SITES_PLANS[effectivePlan].name,
        customFreeLeadLimit,
        effectiveFreeLeadLimit,
        subscriptionStatus,
        subscriptionEndsAt,
        paddleSubscriptionId,
        isBundleActive,
        isAdmin,
        isManualGrantExpired: grantExpired && rawTierSites !== null && !["free", "trial"].includes(rawTierSites.toLowerCase()),
        totalSites: totalSitesRes.error ? 0 : (totalSitesRes.count ?? 0),
        publishedSites: publishedSitesRes.error ? 0 : (publishedSitesRes.count ?? 0),
        maxSites: SITES_PLANS[effectivePlan].maxSites,
        totalLeads: totalLeadsRes.error ? 0 : (totalLeadsRes.count ?? 0),
        strikeCredits,
        tierAgents,
        platformTierLabel,
        updatedAt,
      };
    }),
  );

  return { users, migrationMissing };
}

export async function GET(request: Request) {
  await connection();
  try {
    await requirePlatformAdmin();
    const { searchParams } = new URL(request.url);
    const query = searchParams.get("q") ?? "";
    const admin = createSupabaseAdminClient();

    const authUsers = await searchAuthUsers(admin, query);
    const { users, migrationMissing } = await hydrateUsers(admin, authUsers);

    return Response.json(
      { ok: true, users, migrationMissing },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { ok: false, error: error instanceof Error ? error.message : "Не удалось загрузить пользователей." },
      { status: errorStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}

export async function PATCH(request: Request) {
  await connection();
  try {
    await requirePlatformAdmin();
    const body = (await request.json().catch(() => null)) as AdminSitesAccessPatchInput | null;
    if (!body) {
      return Response.json({ ok: false, error: "Некорректный JSON." }, { status: 400 });
    }
    if (!isValidAdminUserId(body.userId)) {
      return Response.json({ ok: false, error: "Некорректный UID пользователя." }, { status: 400 });
    }

    const userId = body.userId.trim();
    const admin = createSupabaseAdminClient();

    const { data: authData, error: authErr } = await admin.auth.admin.getUserById(userId);
    if (authErr || !authData?.user) {
      return Response.json({ ok: false, error: "Пользователь не найден." }, { status: 404 });
    }

    const { map: currentProfiles } = await readProfilesMap(admin, [userId]);
    const current = currentProfiles.get(userId);
    const built = buildAdminSitesProfileUpdate(body, {
      paddleSubscriptionId: asNullableString(current?.paddle_subscription_id),
      subscriptionStatus: asNullableString(current?.subscription_status),
    });

    if (!built.ok) {
      return Response.json({ ok: false, error: built.error }, { status: 400 });
    }

    let updateRes = await admin.from("profiles").update(built.patch).eq("id", userId);

    if (updateRes.error && /updated_at/i.test(updateRes.error.message)) {
      const retryPatch = { ...built.patch };
      delete retryPatch.updated_at;
      updateRes = await admin.from("profiles").update(retryPatch).eq("id", userId);
    }

    if (updateRes.error) {
      if (/sites_free_lead_limit/i.test(updateRes.error.message) && "sites_free_lead_limit" in built.patch) {
        return Response.json(
          {
            ok: false,
            error:
              "Сначала выполните SQL-миграцию supabase/migrations/20261228_sites_free_lead_limit.sql в Supabase.",
          },
          { status: 409, headers: { "Cache-Control": "no-store" } },
        );
      }
      return Response.json(
        { ok: false, error: updateRes.error.message },
        { status: 500, headers: { "Cache-Control": "no-store" } },
      );
    }

    const { users, migrationMissing } = await hydrateUsers(admin, [
      {
        id: authData.user.id,
        email: authData.user.email ?? "",
        fullName: extractAuthName(authData.user),
      },
    ]);

    return Response.json(
      {
        ok: true,
        user: users[0] ?? null,
        touchesPaddleSubscription: built.touchesPaddleSubscription,
        migrationMissing,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { ok: false, error: error instanceof Error ? error.message : "Не удалось обновить доступ." },
      { status: errorStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
