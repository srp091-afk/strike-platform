export const META_GRAPH_API_VERSION = "v21.0";

export const META_CRM_EVENT_PRESETS = [
  "QualifiedLead",
  "Schedule",
  "SubmitApplication",
  "Contact",
  "Purchase",
] as const;

export type MetaCrmEventPreset = (typeof META_CRM_EVENT_PRESETS)[number];

export const META_CRM_CURRENCIES = [
  "EUR",
  "USD",
  "CZK",
  "PLN",
  "GBP",
  "UAH",
  "RUB",
  "GEL",
] as const;

export const META_CUSTOM_EVENT_NAME_RE = /^[A-Za-z][A-Za-z0-9_-]{0,49}$/;

export type CrmMetaStageMapping = {
  id: string;
  pipelineId: string;
  stageId: string;
  eventName: string;
  includeDealValue: boolean;
  enabled: boolean;
};

export type MetaCapiClientSummary = {
  enabled: boolean;
  hasToken: boolean;
  tokenLast4: string | null;
  testEventCode: string;
  sendLead: boolean;
  sendSchedule: boolean;
};

export type CrmMetaCapiClientSummary = {
  enabled: boolean;
  pixelId: string;
  hasToken: boolean;
  tokenLast4: string | null;
  testEventCode: string;
  defaultCurrency: string;
  stageMappings: CrmMetaStageMapping[];
};

export type MetaCapiLogRow = {
  id: string;
  eventName: string;
  eventId: string;
  pixelId: string;
  isTest: boolean;
  status: "sent" | "failed" | "skipped";
  httpStatus: number | null;
  eventsReceived: number | null;
  fbtraceId: string | null;
  matchKeys: string[];
  errorMessage: string | null;
  createdAt: string;
  crmDealId?: string | null;
  crmStageId?: string | null;
  dealValue?: number | null;
  dealCurrency?: string | null;
  dealTitle?: string | null;
  stageName?: string | null;
};
