import { connection } from "next/server";

import { requireCrmContext } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import { readTeamSettingsCore, updateTeamSettingsCore } from "@/lib/crm/phase3";
import type { CrmRoundRobinMember } from "@/lib/crm/phase3-types";
import { loadAccountTeamMembers } from "@/lib/crm/team-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET() {
  await connection();
  try {
    const ctx = await requireCrmContext();
    const admin = createSupabaseAdminClient();
    const [members, settings] = await Promise.all([
      loadAccountTeamMembers(admin, ctx.userId),
      readTeamSettingsCore(admin, ctx.userId),
    ]);

    return Response.json({
      members,
      settings,
      canManageSettings: ctx.canManageSettings,
      canManageTeam: ctx.canManageTeam,
      isPlatformAdmin: ctx.isPlatformAdmin,
      actorId: ctx.actorId,
      permissions: ctx.permissions,
    });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось загрузить команду CRM.", 401);
  }
}

export async function PATCH(request: Request) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    if (!ctx.canManageTeam) {
      return Response.json(
        { error: "Управлять очередью Round-Robin могут только владелец аккаунта и РОП." },
        { status: 403 },
      );
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const roundRobinEnabled =
      typeof body?.roundRobinEnabled === "boolean" ? body.roundRobinEnabled : undefined;
    const roundRobinMembers = Array.isArray(body?.roundRobinMembers)
      ? (body.roundRobinMembers as CrmRoundRobinMember[])
      : undefined;
    const defaultCurrency =
      typeof body?.defaultCurrency === "string" ? body.defaultCurrency : undefined;

    if (defaultCurrency !== undefined && !ctx.canManageSettings) {
      return Response.json(
        { error: "Изменять валюту CRM по умолчанию может только владелец аккаунта." },
        { status: 403 },
      );
    }

    const admin = createSupabaseAdminClient();
    const settings = await updateTeamSettingsCore(admin, ctx.userId, {
      roundRobinEnabled,
      roundRobinMembers,
      defaultCurrency,
    });

    return Response.json({ settings });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось сохранить настройки команды.");
  }
}
