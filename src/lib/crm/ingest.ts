import "server-only";

import {
  dispatchCrmEvent,
  runDealCreatedAutomations,
  runStageTriggers,
} from "@/lib/crm/automation-server";
import { ingestLeadToCrmCore, type IngestLeadInput } from "@/lib/crm/core";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function fireDealCreatedHooks(input: {
  userId: string;
  dealId: string;
  contactId: string | null;
  pipelineId: string;
  stageId: string;
  source: string;
  sourceLabel?: string | null;
  dealTitle?: string | null;
  contactName?: string | null;
  skipLegacyWhatsAppAutomation?: boolean;
}): Promise<void> {
  await Promise.allSettled([
    dispatchCrmEvent(input.userId, "deal.created", {
      dealId: input.dealId,
      contactId: input.contactId,
      pipelineId: input.pipelineId,
      stageId: input.stageId,
      source: input.source,
      sourceLabel: input.sourceLabel ?? null,
    }),
    runStageTriggers({
      userId: input.userId,
      dealId: input.dealId,
      pipelineId: input.pipelineId,
      stageId: input.stageId,
      dealTitle: input.dealTitle || input.contactName || input.sourceLabel || "Новая заявка",
      contactId: input.contactId,
      contactName: input.contactName ?? null,
    }),
    ...(input.skipLegacyWhatsAppAutomation
      ? []
      : [
          runDealCreatedAutomations({
            userId: input.userId,
            dealId: input.dealId,
          }),
        ]),
  ]);
}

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
      await fireDealCreatedHooks({
        userId: input.userId,
        dealId: ingested.dealId,
        contactId: ingested.contactId,
        pipelineId: ingested.pipelineId,
        stageId: ingested.stageId,
        source: input.source,
        sourceLabel: input.sourceLabel ?? null,
        dealTitle: input.title || input.name || input.sourceLabel || "Новая заявка",
        contactName: input.name ?? null,
      });
    }
  } catch (error) {
    console.error("[crm-ingest]", error instanceof Error ? error.message : error);
  }
}
