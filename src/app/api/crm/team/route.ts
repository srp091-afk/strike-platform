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
    const { userId, canManageSettings } = await requireCrmContext();
    const admin = createSupabaseAdminClient();
    const [members, settings] = await Promise.all([
      loadAccountTeamMembers(admin, userId),
      readTeamSettingsCore(admin, userId),
    ]);

    return Response.json({ members, settings, canManageSettings });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось загрузить команду CRM.", 401);
  }
}

export async function PATCH(request: Request) {
  await connection();
  try {
    const { userId, canManageSettings } = await requireCrmContext();
    if (!canManageSettings) {
      return Response.json(
        { error: "Управлять настройками команды может только владелец аккаунта." },
        { status: 403 },
      );
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const roundRobinEnabled =
      typeof body?.roundRobinEnabled === "boolean" ? body.roundRobinEnabled : undefined;
    const roundRobinMembers = Array.isArray(body?.roundRobinMembers)
      ? (body.roundRobinMembers as CrmRoundRobinMember[])
      : undefined;

    const admin = createSupabaseAdminClient();
    const settings = await updateTeamSettingsCore(admin, userId, {
      roundRobinEnabled,
      roundRobinMembers,
    });

    return Response.json({ settings });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось сохранить настройки команды.");
  }
}
