import "server-only";

import {
  dispatchCrmEvent,
  runDealCreatedAutomations,
  runStageTriggers,
} from "@/lib/crm/automation-server";
import { ingestLeadToCrmCore, type IngestLeadInput } from "@/lib/crm/core";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

/**
 * Единая безопасная точка приёма входящих лидов в новое ядро CRM (контакты + сделки).
 * Никогда не бросает исключение наружу, чтобы не ломать основной поток сайтов, квизов и агентов.
 */
export async function ingestLeadToCrm(input: IngestLeadInput): Promise<void> {
  try {
    const admin = createSupabaseAdminClient();
    const ingested = await ingestLeadToCrmCore(admin, input);
    if (
      ingested.dealId &&
      !ingested.updated &&
      !ingested.deduplicated &&
      ingested.pipelineId &&
      ingested.stageId
    ) {
      await Promise.allSettled([
        dispatchCrmEvent(input.userId, "deal.created", {
          dealId: ingested.dealId,
          contactId: ingested.contactId,
          pipelineId: ingested.pipelineId,
          stageId: ingested.stageId,
          source: input.source,
          sourceLabel: input.sourceLabel ?? null,
        }),
        runStageTriggers({
          userId: input.userId,
          dealId: ingested.dealId,
          pipelineId: ingested.pipelineId,
          stageId: ingested.stageId,
          dealTitle: input.title || input.name || input.sourceLabel || "Новая заявка",
          contactId: ingested.contactId,
          contactName: input.name ?? null,
        }),
        runDealCreatedAutomations({
          userId: input.userId,
          dealId: ingested.dealId,
        }),
      ]);
    }
  } catch (error) {
    console.error("[crm-ingest]", error instanceof Error ? error.message : error);
  }
}
