import { revalidatePath } from "next/cache";
import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { cancelOutreachCampaignPlan, getCampaign } from "@/lib/outreach";
import { fetchExistingCampaignLogKeys } from "@/lib/outreach-audience";
import {
  buildInternalImportPlan,
  type InternalImportContact,
  type InternalImportMode,
  type InternalImportResponse,
} from "@/lib/outreach-audience-core";
import { OUTREACH_MAX_ROWS } from "@/lib/outreach-types";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

const INSERT_CHUNK = 500;

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const userId = gate.access.userId;
    const { id } = await params;

    const campaign = await getCampaign(userId, id);
    if (!campaign) {
      return Response.json({ error: "Кампания не найдена." }, { status: 404, headers: { "Cache-Control": "no-store" } });
    }
    if (campaign.status === "active") {
      return Response.json(
        { error: "Остановите или поставьте кампанию на паузу перед изменением базы." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const sourceType = body?.sourceType === "crm" ? "crm" : body?.sourceType === "chats" ? "chats" : null;
    const mode: InternalImportMode = body?.mode === "append" ? "append" : "replace";
    const contacts = Array.isArray(body?.contacts) ? (body.contacts as InternalImportContact[]) : [];

    if (!sourceType) {
      return Response.json({ error: "Неверный источник контактов." }, { status: 400, headers: { "Cache-Control": "no-store" } });
    }
    if (contacts.length === 0) {
      return Response.json({ error: "Выберите хотя бы один контакт." }, { status: 400, headers: { "Cache-Control": "no-store" } });
    }

    const supabase = createSupabaseAdminClient();

    let existingKeys = new Set<string>();
    let existingCount = 0;
    let startRowIndex = 0;

    if (mode === "append") {
      const existing = await fetchExistingCampaignLogKeys(supabase, id, campaign.contact_column);
      existingKeys = existing.keys;
      existingCount = existing.count;
      startRowIndex = existing.maxRowIndex + 1;
      if (existingCount >= OUTREACH_MAX_ROWS) {
        return Response.json(
          { error: `Достигнут лимит базы (${OUTREACH_MAX_ROWS} контактов).` },
          { status: 400, headers: { "Cache-Control": "no-store" } },
        );
      }
    }

    const plan = buildInternalImportPlan({
      mode,
      sourceType,
      contacts,
      existingColumns: campaign.source_columns,
      existingContactColumn: campaign.contact_column,
      existingNameColumn: campaign.name_column,
      existingWebsiteColumn: campaign.website_column,
      existingSocialColumn: campaign.social_column,
      existingCount,
      existingKeys,
      maxRows: OUTREACH_MAX_ROWS,
    });

    if (mode === "replace") {
      if (plan.rows.length === 0) {
        return Response.json(
          { error: "Нет подходящих контактов с телефоном или email для импорта." },
          { status: 400, headers: { "Cache-Control": "no-store" } },
        );
      }
      await cancelOutreachCampaignPlan(id);
      const { error: deleteError } = await supabase.from("outreach_logs").delete().eq("campaign_id", id);
      if (deleteError) throw new Error(deleteError.message);

      const { error: updateError } = await supabase
        .from("outreach_campaigns")
        .update({
          source_columns: plan.columns,
          contact_column: plan.contactColumn,
          website_column: null,
          name_column: plan.nameColumn,
          social_column: null,
          status: "draft",
          updated_at: new Date().toISOString(),
        })
        .eq("id", id)
        .eq("user_id", userId);
      if (updateError) throw new Error(updateError.message);
    } else {
      const nextStatus = campaign.status === "completed" && plan.rows.length > 0 ? "paused" : campaign.status;
      const { error: updateError } = await supabase
        .from("outreach_campaigns")
        .update({
          source_columns: plan.columns,
          contact_column: plan.contactColumn,
          website_column: plan.websiteColumn,
          name_column: plan.nameColumn,
          social_column: plan.socialColumn,
          status: nextStatus,
          updated_at: new Date().toISOString(),
        })
        .eq("id", id)
        .eq("user_id", userId);
      if (updateError) throw new Error(updateError.message);
    }

    for (let i = 0; i < plan.rows.length; i += INSERT_CHUNK) {
      const chunk = plan.rows.slice(i, i + INSERT_CHUNK).map((row, offset) => ({
        campaign_id: id,
        row_index: startRowIndex + i + offset,
        contact_data: row,
        strike_status: "queued",
      }));
      const { error: insertError } = await supabase.from("outreach_logs").insert(chunk);
      if (insertError) throw new Error(insertError.message);
    }

    revalidatePath("/leads");
    revalidatePath(`/leads/${id}`);

    const response: InternalImportResponse = {
      ok: true,
      imported: plan.rows.length,
      skippedDuplicates: plan.skippedDuplicates,
      skippedLimit: plan.skippedLimit,
      total: mode === "replace" ? plan.rows.length : existingCount + plan.rows.length,
      columns: plan.columns,
      mapping: {
        contact: plan.contactColumn,
        website: plan.websiteColumn,
        name: plan.nameColumn,
        social: plan.socialColumn,
      },
    };
    return Response.json(response, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось импортировать контакты." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
