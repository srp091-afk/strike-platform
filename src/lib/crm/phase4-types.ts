import { CRM_TASK_TYPES } from "@/lib/crm/phase3-types";

export const CRM_INBOUND_SOURCE_KINDS = [
  "js_snippet",
  "tilda",
  "webflow",
  "wordpress",
  "taplink",
  "custom_webhook",
] as const;

export type CrmInboundSourceKind = (typeof CRM_INBOUND_SOURCE_KINDS)[number];

export const CRM_CHANNEL_PROVIDERS = [
  "whatsapp",
  "telegram",
  "instagram",
  "widget",
  "messenger",
  "viber",
  "email",
  "sms",
  "all",
] as const;

export type CrmChannelProvider = (typeof CRM_CHANNEL_PROVIDERS)[number];

export const CRM_WEBHOOK_EVENTS = [
  "deal.created",
  "deal.stage_changed",
  "deal.won",
  "deal.lost",
  "task.created",
  "task.completed",
] as const;

export type CrmWebhookEventType = (typeof CRM_WEBHOOK_EVENTS)[number];

export const CRM_TRIGGER_ACTIONS = [
  "create_task",
  "notify",
  "webhook",
  "send_whatsapp_greeting",
] as const;

export type CrmTriggerActionType = (typeof CRM_TRIGGER_ACTIONS)[number];

export const CRM_TRIGGER_EVENTS = [
  "stage_entered",
  "deal_created",
] as const;

export type CrmTriggerEventType = (typeof CRM_TRIGGER_EVENTS)[number];

export type WhatsAppGreetingMode = "ai" | "template";

export type CrmWhatsAppAgentOption = {
  id: string;
  name: string;
  waPhoneNumber: string | null;
  waInstanceId: string | null;
  isQr: boolean;
  connected: boolean;
  status: "connected" | "offline";
  isActive: boolean;
};

export const MAX_STAGE_TRIGGERS_PER_STAGE = 3;
export const MAX_DEAL_CREATED_TRIGGERS = 10;

export type CrmFieldMapping = {
  name?: string | null;
  phone?: string | null;
  email?: string | null;
  company?: string | null;
  title?: string | null;
  amount?: string | null;
  note?: string | null;
  customFields?: Record<string, string>;
};

export type CrmInboundSource = {
  id: string;
  userId: string;
  name: string;
  kind: CrmInboundSourceKind;
  publicToken: string;
  allowedOrigins: string[];
  pipelineId: string;
  stageId: string;
  fieldMapping: CrmFieldMapping;
  lastSamplePayload: Record<string, unknown> | null;
  lastSampleAt: string | null;
  isActive: boolean;
  leadsCount: number;
  lastLeadAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CrmChannelRule = {
  id: string;
  userId: string;
  provider: CrmChannelProvider;
  agentId: string | null;
  agentName?: string | null;
  pipelineId: string;
  stageId: string;
  createOnFirstMessage: boolean;
  dedupeOpenDeal: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

export type CrmAgentOption = {
  id: string;
  name: string;
  agentType?: "text" | "voice";
  crmConfig?: {
    mode: "off" | "notify_manager" | "first_message" | "two_stage";
    pipelineId: string | null;
    stageId: string | null;
    qualifiedStageId: string | null;
    dedupeOpenDeal: boolean;
  };
};

export type CrmApiKey = {
  id: string;
  userId: string;
  name: string;
  keyPrefix: string;
  defaultPipelineId: string | null;
  defaultStageId: string | null;
  isActive: boolean;
  lastUsedAt: string | null;
  createdAt: string;
};

export type CrmOutgoingWebhook = {
  id: string;
  userId: string;
  name: string;
  targetUrl: string;
  secret: string;
  events: CrmWebhookEventType[];
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

export type CrmWebhookDelivery = {
  id: string;
  userId: string;
  webhookId: string;
  eventType: string;
  statusCode: number | null;
  ok: boolean;
  durationMs: number | null;
  errorMessage: string | null;
  payloadPreview: Record<string, unknown>;
  createdAt: string;
};

export type CrmStageTriggerConfig = {
  taskType?: (typeof CRM_TASK_TYPES)[number];
  titleTemplate?: string;
  dueOffsetHours?: number;
  webhookId?: string;
  telegramChatId?: string | null;
  // WhatsApp QR auto-greeting config (deal_created)
  agentId?: string;
  greetingMode?: WhatsAppGreetingMode;
  aiStylePrompt?: string;
  templateVariants?: string[];
  delayMinSec?: number;
  delayMaxSec?: number;
  skipIfExistingChat?: boolean;
  createFallbackTask?: boolean;
  sourceFilter?: string | null;
  addressKeywords?: string[];
};

export type CrmStageTrigger = {
  id: string;
  userId: string;
  pipelineId: string | null;
  stageId: string | null;
  triggerEvent?: CrmTriggerEventType;
  actionType: CrmTriggerActionType;
  config: CrmStageTriggerConfig;
  isActive: boolean;
  createdAt: string;
};
