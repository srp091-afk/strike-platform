import { connection } from "next/server";

import { requireCrmContext } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import { isCrmUuid } from "@/lib/crm/normalize";
import { assignSipExtensionIfActive, removeMemberFromRoundRobin } from "@/lib/crm/team-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import {
  canModifyTeamMember,
  normalizeCrmScope,
  normalizeTeamRole,
  type TeamRole,
} from "@/lib/team-permissions";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ memberUserId: string }> },
) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    if (!ctx.canManageTeam) {
      return Response.json({ error: "Управлять сотрудниками могут только владелец и РОП." }, { status: 403 });
    }

    const { memberUserId } = await context.params;
    if (!isCrmUuid(memberUserId) || memberUserId === ctx.userId) {
      return Response.json({ error: "Сотрудник не найден или не подлежит изменению." }, { status: 400 });
    }

    const admin = createSupabaseAdminClient();
    const { data: delegation, error: loadError } = await admin
      .from("account_delegations")
      .select("id, role, crm_scope, can_export_csv, display_name")
      .eq("owner_id", ctx.userId)
      .eq("delegate_id", memberUserId)
      .maybeSingle();

    if (loadError) throw new Error(loadError.message);
    if (!delegation) {
      return Response.json({ error: "Сотрудник не найден в команде." }, { status: 404 });
    }

    const currentRole = normalizeTeamRole(delegation.role, "full_delegate");
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const nextRole: TeamRole | undefined =
      typeof body?.teamRole === "string" ? normalizeTeamRole(body.teamRole, currentRole) : undefined;

    if (!canModifyTeamMember(ctx.permissions.role, currentRole, nextRole, ctx.isPlatformAdmin)) {
      return Response.json(
        { error: "Недостаточно прав для изменения этого участника команды." },
        { status: 403 },
      );
    }

    const effectiveRole = nextRole ?? currentRole;
    const patch: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };
    if (nextRole) patch.role = nextRole;
    if (effectiveRole === "rop" || effectiveRole === "full_delegate") {
      patch.crm_scope = "all";
    } else if (typeof body?.crmScope === "string") {
      patch.crm_scope = normalizeCrmScope(body.crmScope, "own_and_unassigned");
    }
    if (typeof body?.canExportCsv === "boolean") {
      patch.can_export_csv = body.canExportCsv;
    }
    if (typeof body?.displayName === "string") {
      patch.display_name = body.displayName.trim().slice(0, 120) || null;
    }

    const { error: updateError } = await admin
      .from("account_delegations")
      .update(patch)
      .eq("id", delegation.id)
      .eq("owner_id", ctx.userId);

    if (updateError) throw new Error(updateError.message);

    if (typeof body?.sipExtension === "string" && body.sipExtension.trim()) {
      const displayName =
        typeof patch.display_name === "string"
          ? patch.display_name
          : typeof delegation.display_name === "string" && delegation.display_name
            ? delegation.display_name
            : "Менеджер";
      await assignSipExtensionIfActive(admin, ctx.userId, body.sipExtension, {
        userId: memberUserId,
        name: displayName,
      });
    }

    return Response.json({ ok: true });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось обновить права сотрудника.");
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ memberUserId: string }> },
) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    if (!ctx.canManageTeam) {
      return Response.json({ error: "Удалять сотрудников могут только владелец и РОП." }, { status: 403 });
    }

    const { memberUserId } = await context.params;
    if (!isCrmUuid(memberUserId) || memberUserId === ctx.userId) {
      return Response.json({ error: "Нельзя удалить владельца аккаунта." }, { status: 400 });
    }

    const admin = createSupabaseAdminClient();
    const { data: delegation, error: loadError } = await admin
      .from("account_delegations")
      .select("id, role")
      .eq("owner_id", ctx.userId)
      .eq("delegate_id", memberUserId)
      .maybeSingle();

    if (loadError) throw new Error(loadError.message);
    if (!delegation) {
      return Response.json({ error: "Сотрудник не найден в команде." }, { status: 404 });
    }

    const targetRole = normalizeTeamRole(delegation.role, "full_delegate");
    if (!canModifyTeamMember(ctx.permissions.role, targetRole, undefined, ctx.isPlatformAdmin)) {
      return Response.json(
        { error: "Недостаточно прав для удаления этого участника команды." },
        { status: 403 },
      );
    }

    const { error: delError } = await admin
      .from("account_delegations")
      .delete()
      .eq("id", delegation.id)
      .eq("owner_id", ctx.userId);
    if (delError) throw new Error(delError.message);

    await removeMemberFromRoundRobin(admin, ctx.userId, memberUserId);

    return Response.json({ ok: true });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось удалить сотрудника из команды.");
  }
}
