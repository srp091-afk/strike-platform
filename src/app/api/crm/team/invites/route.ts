import { connection } from "next/server";

import { requireCrmContext } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import { readTeamSettingsCore } from "@/lib/crm/phase3";
import { listPendingTeamInvites, loadAccountTeamMembers } from "@/lib/crm/team-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import {
  canInviteRole,
  generateInviteToken,
  normalizeCrmScope,
  normalizeInviteRole,
} from "@/lib/team-permissions";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function resolveRequestOrigin(request: Request): string {
  const envOrigin = process.env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/$/, "");
  if (envOrigin) return envOrigin;
  try {
    return new URL(request.url).origin;
  } catch {
    return "";
  }
}

export async function GET() {
  await connection();
  try {
    const ctx = await requireCrmContext();
    if (!ctx.canManageTeam) {
      return Response.json({ error: "Недостаточно прав для просмотра приглашений." }, { status: 403 });
    }

    const admin = createSupabaseAdminClient();
    const [members, invites, settings] = await Promise.all([
      loadAccountTeamMembers(admin, ctx.userId),
      listPendingTeamInvites(admin, ctx.userId),
      readTeamSettingsCore(admin, ctx.userId),
    ]);

    return Response.json({
      members,
      invites,
      settings,
      permissions: ctx.permissions,
    });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось загрузить приглашения команды.", 401);
  }
}

export async function POST(request: Request) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    if (!ctx.canManageTeam) {
      return Response.json({ error: "Приглашать сотрудников могут только владелец и РОП." }, { status: 403 });
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    if (!EMAIL_PATTERN.test(email) || email.length > 180) {
      return Response.json({ error: "Укажите корректный email сотрудника." }, { status: 400 });
    }

    const requestedRole = normalizeInviteRole(body?.role);
    if (!canInviteRole(ctx.permissions.role, requestedRole)) {
      return Response.json(
        { error: "РОП может приглашать только сотрудников с ролью «Менеджер»." },
        { status: 403 },
      );
    }

    const displayName =
      typeof body?.displayName === "string" && body.displayName.trim()
        ? body.displayName.trim().slice(0, 120)
        : null;
    const crmScope =
      requestedRole === "rop"
        ? "all"
        : normalizeCrmScope(body?.crmScope, "own_and_unassigned");
    const canExportCsv =
      requestedRole === "rop" ? body?.canExportCsv !== false : body?.canExportCsv === true;
    const addToRoundRobin = body?.addToRoundRobin !== false;
    const sipExtension =
      typeof body?.sipExtension === "string" && body.sipExtension.trim()
        ? body.sipExtension.trim().slice(0, 32)
        : null;

    const admin = createSupabaseAdminClient();

    // Проверка, что не приглашаем владельца кабинета
    const { data: ownerAuth } = await admin.auth.admin.getUserById(ctx.userId);
    if (ownerAuth.user?.email?.trim().toLowerCase() === email) {
      return Response.json({ error: "Этот email уже принадлежит владельцу аккаунта." }, { status: 400 });
    }

    // Проверка, что email ещё не в активной команде
    const { data: existingMember } = await admin
      .from("account_delegations")
      .select("id, delegate_id")
      .eq("owner_id", ctx.userId)
      .eq("delegate_email", email)
      .maybeSingle();
    if (existingMember?.delegate_id) {
      return Response.json({ error: "Сотрудник с этим email уже состоит в команде." }, { status: 409 });
    }

    // Отзываем старые pending инвайты для этого email, чтобы ссылка всегда была свежей
    await admin
      .from("account_team_invites")
      .update({ status: "revoked" })
      .eq("owner_user_id", ctx.userId)
      .eq("email", email)
      .eq("status", "pending");

    const { rawToken, tokenHash } = generateInviteToken();
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    const { data: created, error } = await admin
      .from("account_team_invites")
      .insert({
        owner_user_id: ctx.userId,
        email,
        display_name: displayName,
        role: requestedRole,
        crm_scope: crmScope,
        can_export_csv: canExportCsv,
        add_to_round_robin: addToRoundRobin,
        sip_extension: sipExtension,
        token_hash: tokenHash,
        status: "pending",
        expires_at: expiresAt,
        created_by: ctx.actorId,
      })
      .select(
        "id, email, display_name, role, crm_scope, can_export_csv, add_to_round_robin, sip_extension, status, expires_at, created_at",
      )
      .single();

    if (error || !created) {
      if (error && /account_team_invites|schema cache/i.test(error.message)) {
        return Response.json(
          { error: "Примените миграцию 20261225_team_roles_invites_v1.sql в Supabase." },
          { status: 503 },
        );
      }
      throw new Error(error?.message ?? "Не удалось создать приглашение.");
    }

    const origin = resolveRequestOrigin(request);
    const invitePath = `/invite/${rawToken}`;
    const inviteUrl = origin ? `${origin}${invitePath}` : invitePath;

    return Response.json(
      {
        invite: {
          id: String(created.id),
          email: String(created.email),
          displayName: typeof created.display_name === "string" ? created.display_name : null,
          role: normalizeInviteRole(created.role),
          crmScope: normalizeCrmScope(created.crm_scope, "own_and_unassigned"),
          canExportCsv: Boolean(created.can_export_csv),
          addToRoundRobin: created.add_to_round_robin !== false,
          sipExtension: typeof created.sip_extension === "string" ? created.sip_extension : null,
          status: "pending",
          expiresAt: String(created.expires_at),
          createdAt: String(created.created_at),
        },
        inviteUrl,
      },
      { status: 201 },
    );
  } catch (error) {
    return crmErrorResponse(error, "Не удалось создать приглашение.");
  }
}
