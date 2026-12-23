import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { normalizeAgentModel } from "@/lib/agent-models";
import { getDealByIdCore } from "@/lib/crm/core";
import { isCrmUuid } from "@/lib/crm/normalize";
import { createTaskCore } from "@/lib/crm/phase3";
import { isCrmPhase4MissingError } from "@/lib/crm/phase4";
import type {
  CrmWhatsAppAgentOption,
  WhatsAppGreetingMode,
} from "@/lib/crm/phase4-types";
import { recordDealActivityCore } from "@/lib/crm/timeline";
import {
  buildAiGreetingMessages,
  buildLeadAgentContext,
  computeAntiBanDelayMs,
  computeTypingDurationMs,
  formatFormAnswersSummary,
  formatLeadContextSystemBlock,
  matchesGreetingRuleFilters,
  normalizeWhatsAppGreetingConfig,
  parseLeadFormDetails,
  phoneToWhatsAppDigits,
  pickRandomTemplateVariant,
  renderGreetingTemplate,
  type LeadContextData,
  type WhatsAppGreetingConfig,
} from "@/lib/crm/whatsapp-lead-automation";
import {
  checkWhatsAppNumber,
  getConnectionState,
  isEvolutionInstance,
  sendConnectedWhatsApp,
  sendTypingPresence,
} from "@/lib/evolution-api";
import { markAgentReplied } from "@/lib/followup";
import { getOpenAI } from "@/lib/openai";
import { sleep } from "@/lib/reply";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { isMissingSystemRoleColumnError } from "@/lib/support/pure";

const FALLBACK_TASK_OFFSET_MS = 15 * 60 * 1000;
const IN_MEMORY_CLAIMED_RUNS = new Set<string>();

type AgentWaRow = {
  id: string;
  name: string;
  system_prompt: string | null;
  model: string | null;
  is_active: boolean | null;
  wa_instance_id: string | null;
  wa_api_token: string | null;
  wa_phone_number: string | null;
  wa_is_active: boolean | null;
};

type TriggerRow = {
  id: string;
  pipeline_id: string | null;
  stage_id: string | null;
  config: unknown;
};

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function strOrNull(value: unknown): string | null {
  const s = str(value);
  return s || null;
}

function isMissingAutomationRunsTable(message: string | null | undefined): boolean {
  if (!message) return false;
  return (
    /crm_automation_runs/i.test(message) &&
    /(does not exist|schema cache|Could not find)/i.test(message)
  );
}

function isMissingLeadContextColumn(message: string | null | undefined): boolean {
  if (!message) return false;
  return (
    /\blead_context\b/i.test(message) &&
    /(does not exist|schema cache|Could not find)/i.test(message)
  );
}

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    promise
      .then((value) => {
        clearTimeout(timer);
        resolve(value);
      })
      .catch(() => {
        clearTimeout(timer);
        resolve(fallback);
      });
  });
}

// ---------------------------------------------------------------------------
// Live WhatsApp QR agents listing for Automation settings UI
// ---------------------------------------------------------------------------

export async function listWhatsAppAutomationAgents(
  admin: SupabaseClient,
  userId: string,
): Promise<CrmWhatsAppAgentOption[]> {
  if (!isCrmUuid(userId)) return [];

  let res = await admin
    .from("agents")
    .select("id, name, wa_instance_id, wa_api_token, wa_phone_number, wa_is_active, is_active")
    .eq("user_id", userId)
    .is("system_role", null)
    .not("wa_instance_id", "is", null)
    .order("created_at", { ascending: false });

  if (res.error && isMissingSystemRoleColumnError(res.error.message)) {
    res = await admin
      .from("agents")
      .select("id, name, wa_instance_id, wa_api_token, wa_phone_number, wa_is_active, is_active")
      .eq("user_id", userId)
      .not("wa_instance_id", "is", null)
      .order("created_at", { ascending: false });
  }

  if (res.error || !res.data) return [];

  const rows = (res.data as Array<Record<string, unknown>>).filter(
    (r) => str(r.wa_instance_id).length > 0,
  );

  const options = await Promise.all(
    rows.map(async (row): Promise<CrmWhatsAppAgentOption> => {
      const instanceId = str(row.wa_instance_id);
      const isQr = isEvolutionInstance(instanceId);
      const dbActive = row.wa_is_active === true;
      let connected = dbActive;
      if (isQr) {
        const liveState = await withTimeout(getConnectionState(instanceId), 4000, dbActive ? "open" : "close");
        connected = liveState === "open";
      }
      return {
        id: str(row.id),
        name: str(row.name) || "Agent",
        waPhoneNumber: strOrNull(row.wa_phone_number),
        waInstanceId: instanceId || null,
        isQr,
        connected,
        status: connected ? "connected" : "offline",
        isActive: row.is_active !== false,
      };
    }),
  );

  return options.sort((a, b) => {
    if (a.connected !== b.connected) return a.connected ? -1 : 1;
    if (a.isQr !== b.isQr) return a.isQr ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

// ---------------------------------------------------------------------------
// Helpers: agent loading, integration, existing chat check, idempotency
// ---------------------------------------------------------------------------

async function loadAgentForGreeting(
  admin: SupabaseClient,
  userId: string,
  agentId: string,
): Promise<AgentWaRow | null> {
  if (!isCrmUuid(agentId)) return null;
  const res = await admin
    .from("agents")
    .select("id, name, system_prompt, model, is_active, wa_instance_id, wa_api_token, wa_phone_number, wa_is_active")
    .eq("id", agentId)
    .eq("user_id", userId)
    .maybeSingle();
  if (res.error || !res.data) return null;
  return res.data as AgentWaRow;
}

async function ensureWhatsAppIntegrationRow(
  admin: SupabaseClient,
  input: { userId: string; agentId: string; instanceId: string },
): Promise<string> {
  const externalId = isEvolutionInstance(input.instanceId)
    ? input.instanceId.toLowerCase()
    : input.instanceId.replace(/\D/g, "");

  const existing = await admin
    .from("integrations")
    .select("id")
    .eq("provider", "whatsapp")
    .eq("external_id", externalId)
    .limit(1)
    .maybeSingle();

  if (existing.data?.id) {
    await admin
      .from("integrations")
      .update({
        user_id: input.userId,
        agent_id: input.agentId,
        status: "connected",
      })
      .eq("id", existing.data.id);
    return String(existing.data.id);
  }

  const owned = await admin
    .from("integrations")
    .select("id, external_id")
    .eq("provider", "whatsapp")
    .eq("agent_id", input.agentId);

  const reusable = (owned.data ?? []).find((row) => {
    const stored = str((row as Record<string, unknown>).external_id);
    return !stored || stored.toLowerCase() === externalId.toLowerCase();
  });
  if (reusable?.id) {
    await admin
      .from("integrations")
      .update({
        user_id: input.userId,
        agent_id: input.agentId,
        external_id: externalId,
        status: "connected",
      })
      .eq("id", reusable.id);
    return String(reusable.id);
  }

  const inserted = await admin
    .from("integrations")
    .insert({
      user_id: input.userId,
      agent_id: input.agentId,
      provider: "whatsapp",
      name: "WhatsApp Business",
      status: "connected",
      external_id: externalId,
    })
    .select("id")
    .single();
  if (inserted.error || !inserted.data?.id) {
    throw new Error(inserted.error?.message || "Не удалось создать интеграцию WhatsApp.");
  }
  return String(inserted.data.id);
}

async function findExistingWhatsAppConversation(
  admin: SupabaseClient,
  input: {
    userId: string;
    agentId: string;
    integrationId: string;
    phoneDigits: string;
  },
): Promise<{ id: string; hasMessages: boolean } | null> {
  const candidates = [
    `${input.phoneDigits}@s.whatsapp.net`,
    `${input.phoneDigits}@c.us`,
  ];

  const byJid = await admin
    .from("conversations")
    .select("id, integration_id, agent_id, external_chat_id, contact_handle")
    .eq("user_id", input.userId)
    .in("external_chat_id", candidates)
    .limit(10);

  let matchedId: string | null = null;
  if (!byJid.error && byJid.data) {
    const exact = byJid.data.find(
      (r) =>
        String(r.integration_id ?? "") === input.integrationId ||
        String(r.agent_id ?? "") === input.agentId,
    );
    if (exact?.id) matchedId = String(exact.id);
  }

  if (!matchedId) {
    const tail = input.phoneDigits.slice(-9);
    const byHandle = await admin
      .from("conversations")
      .select("id, integration_id, agent_id, external_chat_id, contact_handle")
      .eq("user_id", input.userId)
      .or(`external_chat_id.ilike.%${tail}%,contact_handle.ilike.%${tail}%`)
      .limit(20);
    if (!byHandle.error && byHandle.data) {
      const match = byHandle.data.find((r) => {
        const sameAgent =
          String(r.integration_id ?? "") === input.integrationId ||
          String(r.agent_id ?? "") === input.agentId;
        if (!sameAgent) return false;
        const extDigits = str(r.external_chat_id).replace(/@.*/, "").replace(/\D/g, "");
        const handleDigits = str(r.contact_handle).replace(/@.*/, "").replace(/\D/g, "");
        return extDigits === input.phoneDigits || handleDigits === input.phoneDigits;
      });
      if (match?.id) matchedId = String(match.id);
    }
  }

  if (!matchedId) return null;

  const msgRes = await admin
    .from("messages")
    .select("id")
    .eq("conversation_id", matchedId)
    .in("role", ["user", "assistant"])
    .not("content", "in", "(strike:bot:on,strike:bot:off,strike:bot:off:bot_detected)")
    .limit(1);

  return {
    id: matchedId,
    hasMessages: Boolean(!msgRes.error && msgRes.data && msgRes.data.length > 0),
  };
}

async function claimAutomationRun(
  admin: SupabaseClient,
  input: { userId: string; ruleId: string; dealId: string },
): Promise<{ claimed: boolean; runId: string | null; usesTable: boolean }> {
  const memKey = `${input.ruleId}:${input.dealId}`;
  const insertRes = await admin
    .from("crm_automation_runs")
    .insert({
      user_id: input.userId,
      rule_id: input.ruleId,
      deal_id: input.dealId,
      action_type: "send_whatsapp_greeting",
      status: "pending",
    })
    .select("id")
    .single();

  if (!insertRes.error && insertRes.data?.id) {
    IN_MEMORY_CLAIMED_RUNS.add(memKey);
    return { claimed: true, runId: String(insertRes.data.id), usesTable: true };
  }

  if (insertRes.error?.code === "23505" || /duplicate key/i.test(insertRes.error?.message ?? "")) {
    return { claimed: false, runId: null, usesTable: true };
  }

  if (isMissingAutomationRunsTable(insertRes.error?.message)) {
    if (IN_MEMORY_CLAIMED_RUNS.has(memKey)) {
      return { claimed: false, runId: null, usesTable: false };
    }
    const existingAct = await admin
      .from("crm_activities")
      .select("id")
      .eq("user_id", input.userId)
      .eq("deal_id", input.dealId)
      .eq("type", "automation_notice")
      .contains("metadata", { automationRuleId: input.ruleId })
      .limit(1);
    if (!existingAct.error && existingAct.data && existingAct.data.length > 0) {
      return { claimed: false, runId: null, usesTable: false };
    }
    IN_MEMORY_CLAIMED_RUNS.add(memKey);
    return { claimed: true, runId: null, usesTable: false };
  }

  throw new Error(insertRes.error?.message || "Failed to claim automation run.");
}

async function finishAutomationRun(
  admin: SupabaseClient,
  runId: string | null,
  status: "sent" | "skipped" | "failed",
  extra?: { conversationId?: string | null; messagePreview?: string | null; errorMessage?: string | null },
): Promise<void> {
  if (!runId) return;
  await admin
    .from("crm_automation_runs")
    .update({
      status,
      conversation_id: extra?.conversationId ?? null,
      message_preview: extra?.messagePreview ? extra.messagePreview.slice(0, 300) : null,
      error_message: extra?.errorMessage ? extra.errorMessage.slice(0, 400) : null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", runId);
}

async function insertMessageCompat(
  admin: SupabaseClient,
  payload: {
    user_id: string;
    conversation_id: string;
    role: "assistant";
    content: string;
    status: "sent" | "failed";
    external_message_id: string | null;
  },
): Promise<{ id: string | null }> {
  let res = await admin.from("messages").insert(payload).select("id").maybeSingle();
  if (
    res.error &&
    /\buser_id\b/i.test(res.error.message) &&
    /(does not exist|schema cache)/i.test(res.error.message)
  ) {
    const { user_id: _omit, ...legacy } = payload;
    void _omit;
    res = await admin.from("messages").insert(legacy).select("id").maybeSingle();
  }
  return { id: res.data?.id ? String(res.data.id) : null };
}

async function upsertConversationWithLeadContext(
  admin: SupabaseClient,
  input: {
    userId: string;
    agentId: string;
    integrationId: string;
    externalChatId: string;
    contactName: string | null;
    contactHandle: string;
    preview: string;
    leadContext: LeadContextData;
  },
): Promise<string> {
  const nowIso = new Date().toISOString();
  const existing = await admin
    .from("conversations")
    .select("id")
    .eq("integration_id", input.integrationId)
    .eq("external_chat_id", input.externalChatId)
    .maybeSingle();

  const baseFields: Record<string, unknown> = {
    user_id: input.userId,
    agent_id: input.agentId,
    contact_handle: input.contactHandle,
    last_message_preview: input.preview.slice(0, 140),
    last_message_at: nowIso,
    is_bot_active: true,
    bot_paused_until: null,
    bot_paused_reason: null,
  };
  if (input.contactName) baseFields.contact_name = input.contactName.slice(0, 160);

  if (existing.data?.id) {
    const convId = String(existing.data.id);
    const upd = await admin
      .from("conversations")
      .update({ ...baseFields, lead_context: input.leadContext })
      .eq("id", convId);
    if (upd.error && isMissingLeadContextColumn(upd.error.message)) {
      const retry = await admin
        .from("conversations")
        .update(baseFields)
        .eq("id", convId);
      if (retry.error) {
        await admin
          .from("conversations")
          .update({
            user_id: input.userId,
            agent_id: input.agentId,
            contact_handle: input.contactHandle,
            last_message_preview: input.preview.slice(0, 140),
            last_message_at: nowIso,
            ...(input.contactName ? { contact_name: input.contactName.slice(0, 160) } : {}),
          })
          .eq("id", convId);
      }
    }
    return convId;
  }

  let inserted = await admin
    .from("conversations")
    .upsert(
      {
        ...baseFields,
        integration_id: input.integrationId,
        external_chat_id: input.externalChatId,
        lead_context: input.leadContext,
      },
      { onConflict: "integration_id,external_chat_id" },
    )
    .select("id")
    .single();

  if (inserted.error && isMissingLeadContextColumn(inserted.error.message)) {
    inserted = await admin
      .from("conversations")
      .upsert(
        {
          ...baseFields,
          integration_id: input.integrationId,
          external_chat_id: input.externalChatId,
        },
        { onConflict: "integration_id,external_chat_id" },
      )
      .select("id")
      .single();
  }

  if (inserted.error || !inserted.data?.id) {
    throw new Error(inserted.error?.message || "Не удалось создать диалог WhatsApp.");
  }
  return String(inserted.data.id);
}

// ---------------------------------------------------------------------------
// Greeting message generation (AI or rotating template)
// ---------------------------------------------------------------------------

async function generateGreetingText(input: {
  agent: AgentWaRow;
  config: WhatsAppGreetingConfig;
  leadContext: LeadContextData;
  formattedContext: string;
}): Promise<string> {
  if (input.config.greetingMode === "template") {
    const variant = pickRandomTemplateVariant(input.config.templateVariants);
    const rendered = renderGreetingTemplate(variant, {
      name: input.leadContext.name,
      address: input.leadContext.address,
      dealTitle: input.leadContext.dealTitle,
      formName: input.leadContext.formName || input.leadContext.sourceLabel,
      formSummary: formatFormAnswersSummary(input.leadContext.answers),
    });
    if (!rendered) {
      throw new Error("Шаблон приветствия оказался пустым.");
    }
    return rendered;
  }

  const openai = getOpenAI();
  const configuredModel = normalizeAgentModel(input.agent.model);
  const model = configuredModel.includes("gpt-6") ? configuredModel : "gpt-4o-mini";
  const messages = buildAiGreetingMessages({
    agentSystemPrompt: input.agent.system_prompt || "",
    leadContext: input.formattedContext,
    stylePrompt: input.config.aiStylePrompt,
  });

  const completion = await openai.chat.completions.create({
    model,
    temperature: model.includes("gpt-6") ? 1 : 0.7,
    max_completion_tokens: 320,
    messages,
  });

  const text = (completion.choices[0]?.message?.content ?? "")
    .trim()
    .replace(/^["«“]|["»”]$/g, "")
    .trim();
  if (!text) {
    throw new Error("AI не сгенерировал текст приветствия.");
  }
  return text.slice(0, 1500);
}

// ---------------------------------------------------------------------------
// Failure / fallback helper
// ---------------------------------------------------------------------------

async function handleGreetingFailure(
  admin: SupabaseClient,
  input: {
    userId: string;
    dealId: string;
    contactId: string | null;
    ownerId: string | null;
    ownerName: string | null;
    ruleId: string;
    runId: string | null;
    reason: string;
    createFallbackTask: boolean;
  },
): Promise<void> {
  await finishAutomationRun(admin, input.runId, "failed", { errorMessage: input.reason });

  await recordDealActivityCore(admin, {
    userId: input.userId,
    dealId: input.dealId,
    contactId: input.contactId,
    type: "automation_notice",
    body: `Авто-приветствие в WhatsApp не отправлено: ${input.reason}`,
    metadata: {
      automationRuleId: input.ruleId,
      channel: "whatsapp",
      status: "failed",
      reason: input.reason,
    },
    authorName: "Автоматизация WhatsApp",
  }).catch(() => {});

  if (input.createFallbackTask) {
    const dueAt = new Date(Date.now() + FALLBACK_TASK_OFFSET_MS).toISOString();
    await createTaskCore(admin, input.userId, {
      dealId: input.dealId,
      contactId: input.contactId,
      assigneeId: input.ownerId,
      assigneeName: input.ownerName,
      type: "call",
      title: `Позвонить клиенту: не удалось отправить приветствие в WhatsApp (${input.reason})`.slice(0, 220),
      dueAt,
      authorName: "Автоматизация WhatsApp",
    }).catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// Main trigger execution on deal_created
// ---------------------------------------------------------------------------

export async function runDealCreatedAutomations(input: {
  userId: string;
  dealId: string;
}): Promise<void> {
  try {
    if (!isCrmUuid(input.userId) || !isCrmUuid(input.dealId)) return;
    const admin = createSupabaseAdminClient();

    const rulesRes = await admin
      .from("crm_stage_triggers")
      .select("id, pipeline_id, stage_id, action_type, config")
      .eq("user_id", input.userId)
      .eq("action_type", "send_whatsapp_greeting")
      .eq("is_active", true)
      .order("created_at", { ascending: true });

    if (rulesRes.error) {
      if (isCrmPhase4MissingError(rulesRes.error.message)) return;
      console.error("[wa-lead-automation] rules query", rulesRes.error.message);
      return;
    }

    const rules = (rulesRes.data ?? []) as TriggerRow[];
    if (rules.length === 0) return;

    const deal = await getDealByIdCore(admin, input.userId, input.dealId);
    if (!deal) return;

    for (const rule of rules) {
      const config = normalizeWhatsAppGreetingConfig(rule.config);
      if (!config.agentId || !isCrmUuid(config.agentId)) continue;

      const filterMatch = matchesGreetingRuleFilters(
        {
          pipelineId: rule.pipeline_id,
          stageId: rule.stage_id,
          config,
        },
        {
          pipelineId: deal.pipelineId,
          stageId: deal.stageId,
          source: deal.source,
          sourceLabel: deal.sourceLabel,
          address: deal.contact?.address ?? null,
        },
      );
      if (!filterMatch.matched) continue;

      await executeSingleGreetingRule(admin, {
        userId: input.userId,
        ruleId: rule.id,
        config,
        deal,
      }).catch((err) => {
        console.error(
          "[wa-lead-automation] execute error",
          err instanceof Error ? err.message : err,
        );
      });
    }
  } catch (error) {
    console.error("[wa-lead-automation]", error instanceof Error ? error.message : error);
  }
}

async function executeSingleGreetingRule(
  admin: SupabaseClient,
  input: {
    userId: string;
    ruleId: string;
    config: WhatsAppGreetingConfig;
    deal: NonNullable<Awaited<ReturnType<typeof getDealByIdCore>>>;
  },
): Promise<void> {
  const { userId, ruleId, config, deal } = input;

  // 1. Strict idempotency claim (rule_id, deal_id)
  const claim = await claimAutomationRun(admin, {
    userId,
    ruleId,
    dealId: deal.id,
  });
  if (!claim.claimed) return;

  // 2. Validate & normalize phone
  const rawPhone = deal.contact?.phone ?? "";
  const phoneDigits = phoneToWhatsAppDigits(rawPhone);
  if (!phoneDigits) {
    await handleGreetingFailure(admin, {
      userId,
      dealId: deal.id,
      contactId: deal.contactId,
      ownerId: deal.ownerId,
      ownerName: deal.ownerName,
      ruleId,
      runId: claim.runId,
      reason: "У контакта нет корректного номера телефона",
      createFallbackTask: config.createFallbackTask,
    });
    return;
  }

  // 3. Load agent & verify live QR connection
  const agent = await loadAgentForGreeting(admin, userId, config.agentId);
  const instanceId = str(agent?.wa_instance_id);
  const apiToken = str(agent?.wa_api_token);
  if (!agent || !instanceId || !apiToken) {
    await handleGreetingFailure(admin, {
      userId,
      dealId: deal.id,
      contactId: deal.contactId,
      ownerId: deal.ownerId,
      ownerName: deal.ownerName,
      ruleId,
      runId: claim.runId,
      reason: "У выбранного агента не подключён канал WhatsApp",
      createFallbackTask: config.createFallbackTask,
    });
    return;
  }

  const isQr = isEvolutionInstance(instanceId);
  const online = isQr
    ? (await withTimeout(getConnectionState(instanceId), 6000, "close")) === "open"
    : agent.wa_is_active === true;

  if (!online) {
    await handleGreetingFailure(admin, {
      userId,
      dealId: deal.id,
      contactId: deal.contactId,
      ownerId: deal.ownerId,
      ownerName: deal.ownerName,
      ruleId,
      runId: claim.runId,
      reason: `QR-сессия агента «${agent.name}» офлайн`,
      createFallbackTask: config.createFallbackTask,
    });
    return;
  }

  // 4. Ensure WhatsApp integration record
  const integrationId = await ensureWhatsAppIntegrationRow(admin, {
    userId,
    agentId: agent.id,
    instanceId,
  });

  // 5. Anti-duplicate check for existing conversation
  if (config.skipIfExistingChat) {
    const existingChat = await findExistingWhatsAppConversation(admin, {
      userId,
      agentId: agent.id,
      integrationId,
      phoneDigits,
    });
    if (existingChat?.hasMessages) {
      if (!deal.conversationId) {
        await admin
          .from("crm_deals")
          .update({ conversation_id: existingChat.id, updated_at: new Date().toISOString() })
          .eq("id", deal.id)
          .eq("user_id", userId);
      }
      await finishAutomationRun(admin, claim.runId, "skipped", {
        conversationId: existingChat.id,
        errorMessage: "У агента уже есть переписка с этим номером",
      });
      await recordDealActivityCore(admin, {
        userId,
        dealId: deal.id,
        contactId: deal.contactId,
        type: "automation_notice",
        body: `Авто-приветствие в WhatsApp пропущено: с этим номером уже есть переписка у агента «${agent.name}»`,
        metadata: {
          automationRuleId: ruleId,
          channel: "whatsapp",
          status: "skipped",
          conversationId: existingChat.id,
        },
        authorName: "Автоматизация WhatsApp",
      }).catch(() => {});
      return;
    }
  }

  // 6. Verify number exists on WhatsApp (onWhatsApp)
  let externalChatId = `${phoneDigits}@s.whatsapp.net`;
  if (isQr) {
    const check = await checkWhatsAppNumber(instanceId, phoneDigits);
    if (check.supported && !check.exists) {
      await handleGreetingFailure(admin, {
        userId,
        dealId: deal.id,
        contactId: deal.contactId,
        ownerId: deal.ownerId,
        ownerName: deal.ownerName,
        ruleId,
        runId: claim.runId,
        reason: "Номер не найден в WhatsApp",
        createFallbackTask: config.createFallbackTask,
      });
      return;
    }
    if (check.jid) {
      externalChatId = check.jid;
    }
  }

  // 7. Build full lead context for greeting & subsequent AI replies
  const formName = strOrNull(deal.utm.form_name) ?? deal.sourceLabel;
  const leadContext: LeadContextData = {
    dealId: deal.id,
    dealTitle: deal.title,
    name: deal.contact?.name ?? null,
    phone: deal.contact?.phone ?? `+${phoneDigits}`,
    email: deal.contact?.email ?? null,
    address: deal.contact?.address ?? null,
    source: deal.source,
    sourceLabel: deal.sourceLabel,
    formName,
    campaignName: strOrNull(deal.utm.campaign_name),
    adName: strOrNull(deal.utm.ad_name),
    utm: deal.utm,
    answers: deal.answers.items ?? [],
    notes: deal.notes,
  };
  const formattedContext = buildLeadAgentContext(leadContext);
  leadContext.formatted = formattedContext;

  // 8. Generate greeting text (AI or template)
  let greetingText: string;
  try {
    greetingText = await generateGreetingText({
      agent,
      config,
      leadContext,
      formattedContext,
    });
  } catch (err) {
    await handleGreetingFailure(admin, {
      userId,
      dealId: deal.id,
      contactId: deal.contactId,
      ownerId: deal.ownerId,
      ownerName: deal.ownerName,
      ruleId,
      runId: claim.runId,
      reason: err instanceof Error ? err.message : "Ошибка генерации текста приветствия",
      createFallbackTask: config.createFallbackTask,
    });
    return;
  }

  // 9. Anti-ban random delay
  const delayMs = computeAntiBanDelayMs(config.delayMinSec, config.delayMaxSec);
  if (delayMs > 0) {
    await sleep(delayMs);
  }

  // 10. Re-check existing chat after delay (client might have texted us first)
  if (config.skipIfExistingChat) {
    const existingAfterDelay = await findExistingWhatsAppConversation(admin, {
      userId,
      agentId: agent.id,
      integrationId,
      phoneDigits,
    });
    if (existingAfterDelay?.hasMessages) {
      if (!deal.conversationId) {
        await admin
          .from("crm_deals")
          .update({ conversation_id: existingAfterDelay.id, updated_at: new Date().toISOString() })
          .eq("id", deal.id)
          .eq("user_id", userId);
      }
      await finishAutomationRun(admin, claim.runId, "skipped", {
        conversationId: existingAfterDelay.id,
        errorMessage: "Клиент начал диалог во время паузы",
      });
      return;
    }
  }

  // 11. Simulate typing ("composing") on QR bridge
  if (isQr) {
    const typingMs = computeTypingDurationMs();
    await sendTypingPresence(instanceId, phoneDigits, typingMs);
    await sleep(typingMs);
  }

  // 12. Create / update conversation & attach full lead context
  const conversationId = await upsertConversationWithLeadContext(admin, {
    userId,
    agentId: agent.id,
    integrationId,
    externalChatId,
    contactName: deal.contact?.name ?? null,
    contactHandle: `+${phoneDigits}`,
    preview: greetingText,
    leadContext,
  });

  // 13. Pre-insert message BEFORE send so Evolution fromMe echo never pauses the bot
  const placeholder = await insertMessageCompat(admin, {
    user_id: userId,
    conversation_id: conversationId,
    role: "assistant",
    content: greetingText,
    status: "sent",
    external_message_id: null,
  });

  // 14. Send message via WhatsApp QR / Green bridge
  let outboundId: string | null = null;
  try {
    outboundId = await sendConnectedWhatsApp(instanceId, apiToken, externalChatId, greetingText);
  } catch (err) {
    if (placeholder.id) {
      await admin.from("messages").delete().eq("id", placeholder.id);
    }
    await handleGreetingFailure(admin, {
      userId,
      dealId: deal.id,
      contactId: deal.contactId,
      ownerId: deal.ownerId,
      ownerName: deal.ownerName,
      ruleId,
      runId: claim.runId,
      reason: err instanceof Error ? err.message : "Ошибка отправки сообщения в WhatsApp",
      createFallbackTask: config.createFallbackTask,
    });
    return;
  }

  if (placeholder.id && outboundId) {
    await admin
      .from("messages")
      .update({ external_message_id: outboundId })
      .eq("id", placeholder.id);
  }

  // 15. Link conversation to CRM deal so it appears in Deal Card + /chats
  await admin
    .from("crm_deals")
    .update({
      conversation_id: conversationId,
      updated_at: new Date().toISOString(),
    })
    .eq("id", deal.id)
    .eq("user_id", userId);

  await markAgentReplied(admin, conversationId).catch(() => {});

  await finishAutomationRun(admin, claim.runId, "sent", {
    conversationId,
    messagePreview: greetingText,
  });

  await recordDealActivityCore(admin, {
    userId,
    dealId: deal.id,
    contactId: deal.contactId,
    type: "automation_notice",
    body: `Отправлено авто-приветствие в WhatsApp от агента «${agent.name}»`,
    metadata: {
      automationRuleId: ruleId,
      channel: "whatsapp",
      status: "sent",
      agentId: agent.id,
      agentName: agent.name,
      conversationId,
      messagePreview: greetingText.slice(0, 300),
    },
    authorName: "Автоматизация WhatsApp",
  }).catch(() => {});
}

// ---------------------------------------------------------------------------
// Immediate test send from Automation settings (no delay, no CRM deal)
// ---------------------------------------------------------------------------

export async function testSendWhatsAppGreeting(
  admin: SupabaseClient,
  userId: string,
  input: {
    agentId: string;
    phone: string;
    name?: string | null;
    address?: string | null;
    formName?: string | null;
    details?: unknown;
    greetingMode?: WhatsAppGreetingMode;
    aiStylePrompt?: string | null;
    templateVariants?: string[];
  },
): Promise<
  | { ok: true; phone: string; message: string; messageId: string | null }
  | { ok: false; error: string }
> {
  const phoneDigits = phoneToWhatsAppDigits(input.phone);
  if (!phoneDigits) {
    return {
      ok: false,
      error: "Укажите корректный номер телефона в международном формате (например, +421901234567).",
    };
  }

  const agent = await loadAgentForGreeting(admin, userId, input.agentId);
  const instanceId = str(agent?.wa_instance_id);
  const apiToken = str(agent?.wa_api_token);
  if (!agent || !instanceId || !apiToken) {
    return { ok: false, error: "У выбранного агента не подключён канал WhatsApp." };
  }

  const isQr = isEvolutionInstance(instanceId);
  const online = isQr
    ? (await withTimeout(getConnectionState(instanceId), 6000, "close")) === "open"
    : agent.wa_is_active === true;
  if (!online) {
    return {
      ok: false,
      error: `QR-сессия агента «${agent.name}» сейчас офлайн. Переподключите WhatsApp.`,
    };
  }

  let targetJid = `${phoneDigits}@s.whatsapp.net`;
  if (isQr) {
    const check = await checkWhatsAppNumber(instanceId, phoneDigits);
    if (check.supported && !check.exists) {
      return { ok: false, error: "Этот номер не зарегистрирован в WhatsApp." };
    }
    if (check.jid) targetJid = check.jid;
  }

  const config = normalizeWhatsAppGreetingConfig({
    agentId: input.agentId,
    greetingMode: input.greetingMode ?? "ai",
    aiStylePrompt: input.aiStylePrompt ?? "",
    templateVariants: input.templateVariants ?? [],
    delayMinSec: 0,
    delayMaxSec: 0,
  });

  const leadContext: LeadContextData = {
    dealTitle: `${str(input.name) || `+${phoneDigits}`} — ${str(input.formName) || "Test Lead Ads"}`,
    name: strOrNull(input.name) || "Тестовый клиент",
    phone: `+${phoneDigits}`,
    address: strOrNull(input.address) || "Bratislava",
    source: "facebook_lead_ads",
    sourceLabel: strOrNull(input.formName) || "Facebook Lead Ads (TEST)",
    formName: strOrNull(input.formName) || "Facebook Lead Ads (TEST)",
    answers: parseLeadFormDetails(input.details),
  };
  const formattedContext = buildLeadAgentContext(leadContext);

  let greetingText: string;
  try {
    greetingText = await generateGreetingText({
      agent,
      config,
      leadContext,
      formattedContext,
    });
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Не удалось сформировать текст приветствия.",
    };
  }

  try {
    if (isQr) {
      await sendTypingPresence(instanceId, phoneDigits, 1500);
    }
    const outboundId = await sendConnectedWhatsApp(instanceId, apiToken, targetJid, greetingText);
    return {
      ok: true,
      phone: `+${phoneDigits}`,
      message: greetingText,
      messageId: outboundId,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "WhatsApp не принял тестовое сообщение.",
    };
  }
}

// ---------------------------------------------------------------------------
// Load lead context for inbound WhatsApp AI replies
// ---------------------------------------------------------------------------

export async function loadConversationLeadContext(
  supabase: SupabaseClient,
  conversationId: string,
): Promise<string | null> {
  if (!isCrmUuid(conversationId)) return null;

  const convRes = await supabase
    .from("conversations")
    .select("lead_context")
    .eq("id", conversationId)
    .maybeSingle();

  if (!convRes.error && convRes.data?.lead_context) {
    const raw = convRes.data.lead_context as Record<string, unknown>;
    if (typeof raw.formatted === "string" && raw.formatted.trim()) {
      return formatLeadContextSystemBlock(raw.formatted);
    }
    const built = buildLeadAgentContext(raw as LeadContextData);
    if (built) return formatLeadContextSystemBlock(built);
  }

  // Fallback: look up CRM deal linked to this conversation
  const dealRes = await supabase
    .from("crm_deals")
    .select("id, title, source, source_label, utm, answers, notes, contact:crm_contacts(name, phone, email, address)")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (dealRes.error || !dealRes.data) return null;
  const row = dealRes.data as Record<string, unknown>;
  const contactRaw = Array.isArray(row.contact) ? row.contact[0] : row.contact;
  const contact = (contactRaw && typeof contactRaw === "object" ? contactRaw : {}) as Record<string, unknown>;
  const answersObj = (row.answers && typeof row.answers === "object" ? row.answers : {}) as Record<string, unknown>;
  const utmObj = (row.utm && typeof row.utm === "object" ? row.utm : {}) as Record<string, string>;

  const formatted = buildLeadAgentContext({
    dealId: strOrNull(row.id),
    dealTitle: strOrNull(row.title),
    name: strOrNull(contact.name),
    phone: strOrNull(contact.phone),
    email: strOrNull(contact.email),
    address: strOrNull(contact.address),
    source: strOrNull(row.source),
    sourceLabel: strOrNull(row.source_label),
    formName: strOrNull(utmObj.form_name) ?? strOrNull(row.source_label),
    campaignName: strOrNull(utmObj.campaign_name),
    adName: strOrNull(utmObj.ad_name),
    utm: utmObj,
    answers: Array.isArray(answersObj.items)
      ? parseLeadFormDetails(answersObj.items)
      : [],
    notes: strOrNull(row.notes),
  });

  return formatted ? formatLeadContextSystemBlock(formatted) : null;
}
