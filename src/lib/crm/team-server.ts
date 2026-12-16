import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { CrmTeamMember } from "@/lib/crm/phase3-types";

async function loadUserSummary(
  admin: SupabaseClient,
  userId: string,
  role: "owner" | "member",
): Promise<CrmTeamMember> {
  const [{ data: authData }, { data: profile }] = await Promise.all([
    admin.auth.admin.getUserById(userId).catch(() => ({ data: { user: null } })),
    admin.from("profiles").select("full_name").eq("id", userId).maybeSingle(),
  ]);

  const email = authData.user?.email?.trim() ?? "";
  const profileName = typeof profile?.full_name === "string" ? profile.full_name.trim() : "";
  const metaName =
    typeof authData.user?.user_metadata?.full_name === "string"
      ? authData.user.user_metadata.full_name.trim()
      : "";

  return {
    userId,
    name: profileName || metaName || email || (role === "owner" ? "Владелец" : "Менеджер"),
    email,
    role,
  };
}

export async function loadAccountTeamMembers(
  admin: SupabaseClient,
  ownerUserId: string,
): Promise<CrmTeamMember[]> {
  const [owner, delegationsRes] = await Promise.all([
    loadUserSummary(admin, ownerUserId, "owner"),
    admin
      .from("account_delegations")
      .select("delegate_id")
      .eq("owner_id", ownerUserId)
      .not("delegate_id", "is", null),
  ]);

  if (delegationsRes.error || !delegationsRes.data || delegationsRes.data.length === 0) {
    return [owner];
  }

  const delegateIds = [
    ...new Set(
      delegationsRes.data
        .map((row) => (typeof row.delegate_id === "string" ? row.delegate_id : ""))
        .filter((id) => id && id !== ownerUserId),
    ),
  ];

  const delegates = await Promise.all(
    delegateIds.map((id) => loadUserSummary(admin, id, "member")),
  );

  return [
    owner,
    ...delegates.sort((a, b) => a.name.localeCompare(b.name, "ru")),
  ];
}
