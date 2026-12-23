import "server-only";

import {
  dispatchCrmEventCore,
  runStageTriggersCore,
} from "@/lib/crm/automation";
import { runDealCreatedAutomations } from "@/lib/crm/whatsapp-lead-automation-server";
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
    await runStageTriggersCore(admin, input, {
      onTelegramNotify: async (chatId, text) => {
        await sendTelegramNotification(chatId, text);
      },
    });
  } catch (error) {
    console.error("[crm-stage-triggers]", error instanceof Error ? error.message : error);
  }
}

export async function maybeCreateDealFromChannelMessage(input: ChannelDealInput): Promise<void> {
  try {
    const admin = createSupabaseAdminClient();
    const res = await maybeCreateDealFromChannelMessageCore(admin, input);
    if (res.created && res.dealId && res.pipelineId && res.stageId) {
      await Promise.all([
        dispatchCrmEventCore(admin, input.userId, "deal.created", {
          dealId: res.dealId,
          contactId: res.contactId,
          pipelineId: res.pipelineId,
          stageId: res.stageId,
          source: "chat_agent",
          provider: input.provider,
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
      ]);
    }
  } catch (error) {
    console.error("[crm-channel-autodeal]", error instanceof Error ? error.message : error);
  }
}
