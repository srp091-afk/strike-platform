import { connection, type NextRequest } from "next/server";

import { findAuthUserByEmail } from "@/lib/crm/team-server";
import { clientIp, isRateLimited } from "@/lib/demo-rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import {
  evaluateInviteStatus,
  hashInviteToken,
  maskEmail,
  normalizeCrmScope,
  normalizeInviteRole,
} from "@/lib/team-permissions";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ token: string }> },
) {
  await connection();
  if (isRateLimited("team-invite-get", clientIp(request), 60)) {
    return Response.json({ error: "Слишком много запросов. Подождите несколько минут." }, { status: 429 });
  }

  const { token } = await context.params;
  if (!token || token.trim().length < 16) {
    return Response.json({ valid: false, status: "revoked", error: "Ссылка приглашения недействительна." }, { status: 404 });
  }

  const tokenHash = hashInviteToken(token);
  const admin = createSupabaseAdminClient();
  const { data: invite, error } = await admin
    .from("account_team_invites")
    .select("owner_user_id, email, display_name, role, crm_scope, status, expires_at")
    .eq("token_hash", tokenHash)
    .maybeSingle();

  if (error) {
    return Response.json({ valid: false, status: "revoked", error: "Не удалось проверить приглашение." }, { status: 500 });
  }
  if (!invite) {
    return Response.json({ valid: false, status: "revoked", error: "Приглашение не найдено." }, { status: 404 });
  }

  const statusCheck = evaluateInviteStatus(String(invite.status), String(invite.expires_at));
  if (!statusCheck.valid) {
    return Response.json({
      valid: false,
      status: statusCheck.effectiveStatus,
      emailMasked: maskEmail(String(invite.email)),
      expiresAt: String(invite.expires_at),
    });
  }

  const inviteEmail = String(invite.email).trim().toLowerCase();
  const ownerId = String(invite.owner_user_id);

  const [{ data: ownerProfile }, { data: ownerAuth }, existingUser, sessionResult] = await Promise.all([
    admin.from("profiles").select("full_name").eq("id", ownerId).maybeSingle(),
    admin.auth.admin.getUserById(ownerId).catch(() => ({ data: { user: null } })),
    findAuthUserByEmail(inviteEmail),
    createSupabaseServerClient()
      .then((sb) => sb.auth.getUser())
      .catch(() => ({ data: { user: null } })),
  ]);

  const ownerName =
    (typeof ownerProfile?.full_name === "string" && ownerProfile.full_name.trim()) ||
    (typeof ownerAuth.user?.user_metadata?.full_name === "string" && ownerAuth.user.user_metadata.full_name.trim()) ||
    ownerAuth.user?.email?.trim() ||
    "Команда STRIKE";

  const sessionEmail = sessionResult.data.user?.email?.trim().toLowerCase() ?? "";
  const sessionMatches = Boolean(sessionEmail && sessionEmail === inviteEmail);

  return Response.json(
    {
      valid: true,
      status: "pending",
      ownerName,
      role: normalizeInviteRole(invite.role),
      crmScope: normalizeCrmScope(invite.crm_scope, "own_and_unassigned"),
      emailMasked: maskEmail(inviteEmail),
      displayName: typeof invite.display_name === "string" ? invite.display_name : null,
      expiresAt: String(invite.expires_at),
      userExists: Boolean(existingUser),
      sessionMatches,
      sessionEmailMasked: sessionEmail ? maskEmail(sessionEmail) : null,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
