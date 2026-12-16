import "server-only";

import { ingestLeadToCrmCore, type IngestLeadInput } from "@/lib/crm/core";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

/**
 * Единая безопасная точка приёма входящих лидов в новое ядро CRM (контакты + сделки).
 * Никогда не бросает исключение наружу, чтобы не ломать основной поток сайтов, квизов и агентов.
 */
export async function ingestLeadToCrm(input: IngestLeadInput): Promise<void> {
  try {
    const admin = createSupabaseAdminClient();
    await ingestLeadToCrmCore(admin, input);
  } catch (error) {
    console.error("[crm-ingest]", error instanceof Error ? error.message : error);
  }
}
