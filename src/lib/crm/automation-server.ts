import "server-only";

import {
  handleAgentNotifyManagerCrmCore,
  type AgentNotifyManagerCrmInput,
} from "@/lib/crm/agent-routing";
import {
  dispatchCrmEventCore,
  runStageTriggersCore,
} from "@/lib/crm/automation";
import { runDealCreatedAutomations } from "@/lib/crm/whatsapp-lead-automation-server";
import { handleCrmStageChangeForEmailSequences } from "@/lib/leads/email-sequence-server";
import { handleCrmStageChangeForTelegramSequences } from "@/lib/leads/telegram-sequence-server";
import { handleCrmStageChangeForMetaCapi } from "@/lib/meta/capi-crm-server";
import {
  maybeCreateDealFromChannelMessageCore,
  type ChannelDealInput,
} from "@/lib/crm/phase4";
import type { CrmWebhookEventType } from "@/lib/crm/phase4-types";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { sendTelegramNotification } from "@/lib/telegram-notify";

export { runDealCreatedAutomations };

export async function dispatchCrmEvent(
  userId: string,
  eventType: CrmWebhookEventType,
  payload: Record<string, unknown>,
): Promise<void> {
  try {
    const admin = createSupabaseAdminClient();
    await dispatchCrmEventCore(admin, userId, eventType, payload);
  } catch (error) {
    console.error("[crm-webhook-dispatch]", error instanceof Error ? error.message : error);
  }
}

export async function runStageTriggers(input: {
  userId: string;
  dealId: string;
  pipelineId: string;
  stageId: string;
  previousStageId?: string | null;
  stageName?: string | null;
  dealTitle?: string | null;
  contactId?: string | null;
  contactName?: string | null;
  ownerId?: string | null;
  ownerName?: string | null;
  depth?: number;
}): Promise<void> {
  try {
    const admin = createSupabaseAdminClient();
    await Promise.allSettled([
      runStageTriggersCore(admin, input, {
        onTelegramNotify: async (chatId, text) => {
          await sendTelegramNotification(chatId, text);
        },
      }),
      handleCrmStageChangeForTelegramSequences({
        userId: input.userId,
        dealId: input.dealId,
        pipelineId: input.pipelineId,
        stageId: input.stageId,
        contactId: input.contactId ?? null,
      }),
      handleCrmStageChangeForEmailSequences({
        userId: input.userId,
        dealId: input.dealId,
        pipelineId: input.pipelineId,
        stageId: input.stageId,
        contactId: input.contactId ?? null,
      }),
      handleCrmStageChangeForMetaCapi({
        userId: input.userId,
        dealId: input.dealId,
        pipelineId: input.pipelineId,
        stageId: input.stageId,
        previousStageId: input.previousStageId ?? null,
      }),
    ]);
  } catch (error) {
    console.error("[crm-stage-triggers]", error instanceof Error ? error.message : error);
  }
}

export async function maybeCreateDealFromChannelMessage(input: ChannelDealInput): Promise<void> {
  try {
    const admin = createSupabaseAdminClient();
    const res = await maybeCreateDealFromChannelMessageCore(admin, input);
    if (res.created && res.dealId && res.pipelineId && res.stageId) {
      await Promise.allSettled([
        dispatchCrmEventCore(admin, input.userId, "deal.created", {
          dealId: res.dealId,
          contactId: res.contactId,
          pipelineId: res.pipelineId,
          stageId: res.stageId,
          source: "chat_agent",
          provider: input.provider,
          agentId: input.agentId ?? null,
          conversationId: input.conversationId,
        }),
        runStageTriggersCore(admin, {
          userId: input.userId,
          dealId: res.dealId,
          pipelineId: res.pipelineId,
          stageId: res.stageId,
          dealTitle: input.contactName || input.contactHandle || "Обращение из чата",
          contactId: res.contactId,
          contactName: input.contactName ?? null,
        }),
        handleCrmStageChangeForTelegramSequences({
          userId: input.userId,
          dealId: res.dealId,
          pipelineId: res.pipelineId,
          stageId: res.stageId,
          contactId: res.contactId,
        }),
        handleCrmStageChangeForEmailSequences({
          userId: input.userId,
          dealId: res.dealId,
          pipelineId: res.pipelineId,
          stageId: res.stageId,
          contactId: res.contactId,
        }),
        handleCrmStageChangeForMetaCapi({
          userId: input.userId,
          dealId: res.dealId,
          pipelineId: res.pipelineId,
          stageId: res.stageId,
          previousStageId: null,
        }),
      ]);
    }
  } catch (error) {
    console.error("[crm-channel-autodeal]", error instanceof Error ? error.message : error);
  }
}

export async function routeAgentNotifyManagerToCrm(
  input: AgentNotifyManagerCrmInput,
): Promise<void> {
  try {
    const admin = createSupabaseAdminClient();
    const res = await handleAgentNotifyManagerCrmCore(admin, input);
    if (res.skipped || !res.dealId || !res.pipelineId || !res.stageId) return;

    if (res.created) {
      await Promise.allSettled([
        dispatchCrmEventCore(admin, input.userId, "deal.created", {
          dealId: res.dealId,
          contactId: res.contactId,
          pipelineId: res.pipelineId,
          stageId: res.stageId,
          source: "chat_agent",
          sourceLabel: `ИИ-агент: ${input.agentName}`.slice(0, 160),
          agentId: input.agentId ?? null,
          conversationId: input.conversationId,
        }),
        runStageTriggersCore(admin, {
          userId: input.userId,
          dealId: res.dealId,
          pipelineId: res.pipelineId,
          stageId: res.stageId,
          stageName: res.stageName ?? null,
          dealTitle: res.dealTitle,
          contactId: res.contactId,
          contactName: input.name ?? null,
        }),
        runDealCreatedAutomations({
          userId: input.userId,
          dealId: res.dealId,
        }),
        handleCrmStageChangeForEmailSequences({
          userId: input.userId,
          dealId: res.dealId,
          pipelineId: res.pipelineId,
          stageId: res.stageId,
          contactId: res.contactId,
        }),
        handleCrmStageChangeForMetaCapi({
          userId: input.userId,
          dealId: res.dealId,
          pipelineId: res.pipelineId,
          stageId: res.stageId,
          previousStageId: null,
        }),
      ]);
      return;
    }

    if (res.stageChanged) {
      await Promise.allSettled([
        dispatchCrmEventCore(admin, input.userId, "deal.stage_changed", {
          dealId: res.dealId,
          contactId: res.contactId,
          pipelineId: res.pipelineId,
          stageId: res.stageId,
          previousStageId: res.previousStageId ?? null,
          source: "chat_agent",
          agentId: input.agentId ?? null,
          conversationId: input.conversationId,
        }),
        runStageTriggersCore(admin, {
          userId: input.userId,
          dealId: res.dealId,
          pipelineId: res.pipelineId,
          stageId: res.stageId,
          stageName: res.stageName ?? null,
          dealTitle: res.dealTitle,
          contactId: res.contactId,
          contactName: input.name ?? null,
        }),
        handleCrmStageChangeForTelegramSequences({
          userId: input.userId,
          dealId: res.dealId,
          pipelineId: res.pipelineId,
          stageId: res.stageId,
          contactId: res.contactId,
        }),
        handleCrmStageChangeForEmailSequences({
          userId: input.userId,
          dealId: res.dealId,
          pipelineId: res.pipelineId,
          stageId: res.stageId,
          contactId: res.contactId,
        }),
        handleCrmStageChangeForMetaCapi({
          userId: input.userId,
          dealId: res.dealId,
          pipelineId: res.pipelineId,
          stageId: res.stageId,
          previousStageId: res.previousStageId ?? null,
        }),
      ]);
    }
  } catch (error) {
    console.error("[crm-notify-routing]", error instanceof Error ? error.message : error);
  }
}
