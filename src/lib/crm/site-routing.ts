import type { SupabaseClient } from "@supabase/supabase-js";

import {
  ensureDefaultPipelineCore,
  ingestLeadToCrmCore,
  type IngestLeadInput,
} from "@/lib/crm/core";
import { isCrmUuid } from "@/lib/crm/normalize";
import { filterPipelinesByKind } from "@/lib/crm/projects";
import type { CrmPipeline, CrmStage } from "@/lib/crm/types";
import { isMissingEmailSequenceTableError } from "@/lib/leads/email-sequences";

export type SiteCrmConfig = {
  enabled: boolean;
  pipelineId: string | null;
  stageId: string | null;
  dedupeOpenDeal: boolean;
  emailSequenceId: string | null;
};

export type SiteCrmConfigDb = {
  enabled: boolean;
  pipeline_id: string | null;
  stage_id: string | null;
  dedupe_open_deal: boolean;
  email_sequence_id: string | null;
};

export const DEFAULT_SITE_CRM_CONFIG: SiteCrmConfig = {
  enabled: true,
  pipelineId: null,
  stageId: null,
  dedupeOpenDeal: false,
  emailSequenceId: null,
};

function uuidOrNull(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed && isCrmUuid(trimmed) ? trimmed : null;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function isMissingLandingsCrmConfigColumnError(
  message: string | null | undefined,
): boolean {
  if (!message) return false;
  return (
    /\bcrm_config\b/i.test(message) &&
    /(does not exist|schema cache|Could not find|42703)/i.test(message)
  );
}

export function normalizeSiteCrmConfig(raw: unknown): SiteCrmConfig {
  const obj = asRecord(raw);
  const enabled = typeof obj.enabled === "boolean" ? obj.enabled : true;
  const pipelineId = uuidOrNull(obj.pipeline_id ?? obj.pipelineId);
  const rawStageId = uuidOrNull(obj.stage_id ?? obj.stageId);
  const stageId = pipelineId ? rawStageId : null;
  const rawDedupe =
    obj.dedupe_open_deal !== undefined ? obj.dedupe_open_deal : obj.dedupeOpenDeal;
  const dedupeOpenDeal = typeof rawDedupe === "boolean" ? rawDedupe : false;
  const emailSequenceId = uuidOrNull(obj.email_sequence_id ?? obj.emailSequenceId);

  return {
    enabled,
    pipelineId,
    stageId,
    dedupeOpenDeal,
    emailSequenceId,
  };
}

export function serializeSiteCrmConfig(config: SiteCrmConfig): SiteCrmConfigDb {
  const normalized = normalizeSiteCrmConfig(config);
  return {
    enabled: normalized.enabled,
    pipeline_id: normalized.pipelineId,
    stage_id: normalized.stageId,
    dedupe_open_deal: normalized.dedupeOpenDeal,
    email_sequence_id: normalized.emailSequenceId,
  };
}

export function resolveSiteCrmTarget(
  config: SiteCrmConfig,
  pipelines: readonly CrmPipeline[],
  defaultPipeline?: CrmPipeline | null,
): {
  enabled: boolean;
  pipeline: CrmPipeline | null;
  stage: CrmStage | null;
  dedupeOpenDeal: boolean;
} {
  const salesPipelines = filterPipelinesByKind(pipelines, "sales");
  const defaultSalesCandidate =
    defaultPipeline && defaultPipeline.kind !== "projects" ? defaultPipeline : null;
  const fallbackPipeline =
    defaultSalesCandidate ??
    salesPipelines.find((p) => p.isDefault) ??
    salesPipelines[0] ??
    defaultPipeline ??
    pipelines[0] ??
    null;

  const matchedPipeline =
    config.pipelineId
      ? pipelines.find((p) => p.id === config.pipelineId) ?? null
      : null;

  const pipeline = matchedPipeline ?? fallbackPipeline;
  if (!pipeline) {
    return {
      enabled: config.enabled,
      pipeline: null,
      stage: null,
      dedupeOpenDeal: config.dedupeOpenDeal,
    };
  }

  const matchedStage =
    matchedPipeline && config.stageId
      ? pipeline.stages.find((s) => s.id === config.stageId) ?? null
      : null;

  const stage =
    matchedStage ??
    pipeline.stages.find((s) => s.stageType === "active") ??
    pipeline.stages[0] ??
    null;

  return {
    enabled: config.enabled,
    pipeline,
    stage,
    dedupeOpenDeal: config.dedupeOpenDeal,
  };
}

export async function validateSiteCrmConfigForUser(
  supabase: SupabaseClient,
  userId: string,
  raw: unknown,
): Promise<SiteCrmConfig> {
  const cfg = normalizeSiteCrmConfig(raw);

  if (cfg.pipelineId) {
    const pipelineRes = await supabase
      .from("crm_pipelines")
      .select("id")
      .eq("id", cfg.pipelineId)
      .eq("user_id", userId)
      .maybeSingle();

    if (pipelineRes.error) {
      throw new Error(pipelineRes.error.message);
    }
    if (!pipelineRes.data) {
      throw new Error("Выбранная воронка CRM не найдена.");
    }
  }

  if (cfg.stageId) {
    if (!cfg.pipelineId) {
      return { ...cfg, stageId: null };
    }
    const stageRes = await supabase
      .from("crm_stages")
      .select("id, pipeline_id")
      .eq("id", cfg.stageId)
      .eq("user_id", userId)
      .maybeSingle();

    if (stageRes.error) {
      throw new Error(stageRes.error.message);
    }
    const row = stageRes.data as Record<string, unknown> | null;
    if (!row || String(row.pipeline_id ?? "") !== cfg.pipelineId) {
      throw new Error("Выбранный этап воронки CRM не найден.");
    }
  }

  if (cfg.emailSequenceId) {
    const seqRes = await supabase
      .from("email_sequences")
      .select("id")
      .eq("id", cfg.emailSequenceId)
      .eq("user_id", userId)
      .maybeSingle();

    if (seqRes.error) {
      if (!isMissingEmailSequenceTableError(seqRes.error)) {
        throw new Error(seqRes.error.message);
      }
    } else if (!seqRes.data) {
      throw new Error("Выбранная Email-цепочка не найдена.");
    }
  }

  return cfg;
}

export async function routeSiteLeadToCrmCore(
  supabase: SupabaseClient,
  input: {
    siteCrmConfig?: unknown;
    lead: Omit<IngestLeadInput, "pipelineId" | "stageId" | "dedupeOpenDeal">;
  },
): Promise<{
  skipped: boolean;
  dealId: string | null;
  contactId: string | null;
  pipelineId: string | null;
  stageId: string | null;
  updated: boolean;
  deduplicated: boolean;
}> {
  const cfg = normalizeSiteCrmConfig(input.siteCrmConfig);
  if (!cfg.enabled) {
    return {
      skipped: true,
      dealId: null,
      contactId: null,
      pipelineId: null,
      stageId: null,
      updated: false,
      deduplicated: false,
    };
  }

  const { pipelines, defaultPipeline } = await ensureDefaultPipelineCore(
    supabase,
    input.lead.userId,
    { skipLegacySync: true },
  );
  const target = resolveSiteCrmTarget(cfg, pipelines, defaultPipeline);

  const ingested = await ingestLeadToCrmCore(supabase, {
    ...input.lead,
    pipelineId: target.pipeline?.id ?? null,
    stageId: target.stage?.id ?? null,
    dedupeOpenDeal: target.dedupeOpenDeal,
  });

  return {
    skipped: false,
    dealId: ingested.dealId,
    contactId: ingested.contactId,
    pipelineId: ingested.pipelineId ?? target.pipeline?.id ?? null,
    stageId: ingested.stageId ?? target.stage?.id ?? null,
    updated: ingested.updated,
    deduplicated: Boolean(ingested.deduplicated),
  };
}
