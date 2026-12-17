import { connection, NextResponse, type NextRequest } from "next/server";

import { ACCOUNT_COOKIE } from "@/lib/account-context";
import {
  assignSipExtensionIfActive,
  ensureMemberInRoundRobin,
  findAuthUserByEmail,
} from "@/lib/crm/team-server";
import { clientIp, isRateLimited } from "@/lib/demo-rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import {
  evaluateInviteStatus,
  hashInviteToken,
  normalizeCrmScope,
  normalizeInviteRole,
} from "@/lib/team-permissions";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ token: string }> },
) {
  await connection();
  if (isRateLimited("team-invite-accept", clientIp(request), 20)) {
    return Response.json({ error: "Слишком много попыток. Подождите несколько минут." }, { status: 429 });
  }

  const { token } = await context.params;
  if (!token || token.trim().length < 16) {
    return Response.json({ error: "Ссылка приглашения недействительна." }, { status: 404 });
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const fullNameInput = typeof body?.fullName === "string" ? body.fullName.trim().slice(0, 120) : "";
  const passwordInput = typeof body?.password === "string" ? body.password : "";

  const tokenHash = hashInviteToken(token);
  const admin = createSupabaseAdminClient();
  const { data: invite, error } = await admin
    .from("account_team_invites")
    .select(
      "id, owner_user_id, email, display_name, role, crm_scope, can_export_csv, add_to_round_robin, sip_extension, status, expires_at",
    )
    .eq("token_hash", tokenHash)
    .maybeSingle();

  if (error || !invite) {
    return Response.json({ error: "Приглашение не найдено." }, { status: 404 });
  }

  const statusCheck = evaluateInviteStatus(String(invite.status), String(invite.expires_at));
  if (!statusCheck.valid) {
    if (statusCheck.effectiveStatus === "expired" && invite.status === "pending") {
      await admin.from("account_team_invites").update({ status: "expired" }).eq("id", invite.id);
    }
    return Response.json(
      { error: statusCheck.effectiveStatus === "expired" ? "Срок действия приглашения истёк." : "Приглашение уже использовано или отозвано." },
      { status: 410 },
    );
  }

  const inviteEmail = String(invite.email).trim().toLowerCase();
  const ownerUserId = String(invite.owner_user_id);
  const role = normalizeInviteRole(invite.role);
  const crmScope = role === "rop" ? "all" : normalizeCrmScope(invite.crm_scope, "own_and_unassigned");
  const canExportCsv = Boolean(invite.can_export_csv);

  const existingUser = await findAuthUserByEmail(inviteEmail);
  let memberUserId: string;
  let memberDisplayName =
    fullNameInput ||
    (typeof invite.display_name === "string" && invite.display_name.trim() ? invite.display_name.trim() : "") ||
    inviteEmail;

  if (existingUser) {
    const supabaseServer = await createSupabaseServerClient();
    const {
      data: { user: sessionUser },
    } = await supabaseServer.auth.getUser();

    if (!sessionUser || sessionUser.email?.trim().toLowerCase() !== inviteEmail) {
      return Response.json(
        {
          ok: false,
          requiresLogin: true,
          email: inviteEmail,
          error: "Аккаунт с этим email уже зарегистрирован. Войдите в него, чтобы принять приглашение.",
        },
        { status: 401 },
      );
    }

    memberUserId = sessionUser.id;
    const { data: existingProfile } = await admin
      .from("profiles")
      .select("full_name")
      .eq("id", memberUserId)
      .maybeSingle();
    const existingName =
      typeof existingProfile?.full_name === "string" && existingProfile.full_name.trim()
        ? existingProfile.full_name.trim()
        : "";
    memberDisplayName =
      fullNameInput ||
      (typeof invite.display_name === "string" && invite.display_name.trim() ? invite.display_name.trim() : "") ||
      existingName ||
      inviteEmail;
  } else {
    if (fullNameInput.length < 2) {
      return Response.json({ error: "Введите ваше имя (минимум 2 символа)." }, { status: 400 });
    }
    if (passwordInput.length < 8) {
      return Response.json({ error: "Пароль должен содержать минимум 8 символов." }, { status: 400 });
    }

    const createdAuth = await admin.auth.admin.createUser({
      email: inviteEmail,
      password: passwordInput,
      email_confirm: true,
      user_metadata: { full_name: fullNameInput },
    });

    if (createdAuth.error || !createdAuth.data.user?.id) {
      return Response.json(
        { error: createdAuth.error?.message ?? "Не удалось создать учётную запись сотрудника." },
        { status: 400 },
      );
    }

    memberUserId = createdAuth.data.user.id;
    memberDisplayName = fullNameInput;

    await admin
      .from("profiles")
      .upsert(
        { id: memberUserId, full_name: memberDisplayName, is_seat_only: true },
        { onConflict: "id" },
      );
  }

  // Привязываем сотрудника к воркспейсу компании
  const { error: delegationError } = await admin.from("account_delegations").upsert(
    {
      owner_id: ownerUserId,
      delegate_email: inviteEmail,
      delegate_id: memberUserId,
      role,
      crm_scope: crmScope,
      can_export_csv: canExportCsv,
      display_name: memberDisplayName,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "owner_id,delegate_email" },
  );

  if (delegationError) {
    return Response.json({ error: delegationError.message }, { status: 500 });
  }

  const jobs: Array<PromiseLike<unknown>> = [
    admin
      .from("account_team_invites")
      .update({
        status: "accepted",
        accepted_by: memberUserId,
        accepted_at: new Date().toISOString(),
      })
      .eq("id", invite.id),
  ];

  if (invite.add_to_round_robin !== false) {
    jobs.push(
      ensureMemberInRoundRobin(admin, ownerUserId, {
        userId: memberUserId,
        name: memberDisplayName,
        email: inviteEmail,
      }),
    );
  }

  if (typeof invite.sip_extension === "string" && invite.sip_extension.trim()) {
    jobs.push(
      assignSipExtensionIfActive(admin, ownerUserId, invite.sip_extension, {
        userId: memberUserId,
        name: memberDisplayName,
      }),
    );
  }

  await Promise.all(jobs);

  const response = NextResponse.json({
    ok: true,
    redirectTo: "/crm",
    email: inviteEmail,
    isNewUser: !existingUser,
  });

  response.cookies.set(ACCOUNT_COOKIE, ownerUserId, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });

  return response;
}
