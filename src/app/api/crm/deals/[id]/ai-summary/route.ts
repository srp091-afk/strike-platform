import { connection } from "next/server";

import { requireCrmUser } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import { isCrmUuid } from "@/lib/crm/normalize";
import { generateDealAiSummaryCore } from "@/lib/crm/timeline";
import {
  generateCrmAiSummaryJson,
  resolveCrmAuthor,
} from "@/lib/crm/timeline-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export const maxDuration = 30;

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const userId = await requireCrmUser();
    const { id } = await context.params;
    if (!isCrmUuid(id)) {
      return Response.json({ error: "Сделка не найдена." }, { status: 404 });
    }

    const admin = createSupabaseAdminClient();
    const author = await resolveCrmAuthor();
    const summary = await generateDealAiSummaryCore(admin, userId, id, author, {
      generateSummaryJson: generateCrmAiSummaryJson,
    });

    return Response.json({ summary }, { status: 201 });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось сформировать AI-сводку сделки.");
  }
}
