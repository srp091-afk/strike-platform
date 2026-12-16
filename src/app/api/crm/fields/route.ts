import { connection } from "next/server";

import { requireCrmContext, requireCrmUser } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import {
  createFieldDefinitionCore,
  listFieldDefinitionsCore,
} from "@/lib/crm/phase3";
import {
  CRM_FIELD_ENTITY_TYPES,
  type CrmFieldEntityType,
  type CrmFieldType,
} from "@/lib/crm/phase3-types";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET(request: Request) {
  await connection();
  try {
    const userId = await requireCrmUser();
    const rawEntity = new URL(request.url).searchParams.get("entityType")?.trim() ?? "all";
    const entityType =
      rawEntity === "all"
        ? "all"
        : CRM_FIELD_ENTITY_TYPES.includes(rawEntity as CrmFieldEntityType)
          ? (rawEntity as CrmFieldEntityType)
          : "all";

    const admin = createSupabaseAdminClient();
    const fields = await listFieldDefinitionsCore(admin, userId, entityType);
    return Response.json({ fields });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось загрузить кастомные поля.", 401);
  }
}

export async function POST(request: Request) {
  await connection();
  try {
    const { userId, canManageSettings } = await requireCrmContext();
    if (!canManageSettings) {
      return Response.json(
        { error: "Создавать кастомные поля может только владелец аккаунта." },
        { status: 403 },
      );
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const admin = createSupabaseAdminClient();

    const field = await createFieldDefinitionCore(admin, userId, {
      entityType:
        typeof body?.entityType === "string" ? (body.entityType as CrmFieldEntityType) : "deal",
      label: typeof body?.label === "string" ? body.label : "",
      fieldKey: typeof body?.fieldKey === "string" ? body.fieldKey : undefined,
      fieldType: typeof body?.fieldType === "string" ? (body.fieldType as CrmFieldType) : "text",
      options: Array.isArray(body?.options)
        ? body.options.filter((v): v is string => typeof v === "string")
        : undefined,
      isRequired: body?.isRequired === true,
    });

    return Response.json({ field }, { status: 201 });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось создать кастомное поле.");
  }
}
