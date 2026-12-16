import { connection } from "next/server";

import { requireCrmContext } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import { isCrmUuid } from "@/lib/crm/normalize";
import {
  deleteFieldDefinitionCore,
  updateFieldDefinitionCore,
} from "@/lib/crm/phase3";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const { userId, canManageSettings } = await requireCrmContext();
    if (!canManageSettings) {
      return Response.json(
        { error: "Изменять кастомные поля может только владелец аккаунта." },
        { status: 403 },
      );
    }

    const { id } = await context.params;
    if (!isCrmUuid(id)) return Response.json({ error: "Поле не найдено." }, { status: 404 });

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const admin = createSupabaseAdminClient();

    const field = await updateFieldDefinitionCore(admin, userId, id, {
      label: typeof body?.label === "string" ? body.label : undefined,
      options: Array.isArray(body?.options)
        ? body.options.filter((v): v is string => typeof v === "string")
        : undefined,
      position: typeof body?.position === "number" ? body.position : undefined,
      isRequired: typeof body?.isRequired === "boolean" ? body.isRequired : undefined,
    });

    if (!field) return Response.json({ error: "Поле не найдено." }, { status: 404 });
    return Response.json({ field });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось обновить кастомное поле.");
  }
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const { userId, canManageSettings } = await requireCrmContext();
    if (!canManageSettings) {
      return Response.json(
        { error: "Удалять кастомные поля может только владелец аккаунта." },
        { status: 403 },
      );
    }

    const { id } = await context.params;
    if (!isCrmUuid(id)) return Response.json({ error: "Поле не найдено." }, { status: 404 });

    const admin = createSupabaseAdminClient();
    const removed = await deleteFieldDefinitionCore(admin, userId, id);
    if (!removed) return Response.json({ error: "Поле не найдено." }, { status: 404 });
    return Response.json({ ok: true });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось удалить кастомное поле.");
  }
}
