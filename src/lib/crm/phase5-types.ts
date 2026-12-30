export const CRM_TELEPHONY_PROVIDERS = [
  "zadarma",
  "twilio",
  "binotel",
  "mango",
  "sipuni",
  "custom_sip",
] as const;

export type CrmTelephonyProvider = (typeof CRM_TELEPHONY_PROVIDERS)[number];

export const CRM_CALL_DIRECTIONS = ["inbound", "outbound"] as const;
export type CrmCallDirection = (typeof CRM_CALL_DIRECTIONS)[number];

export const CRM_CALL_STATUSES = [
  "ringing",
  "answered",
  "completed",
  "missed",
  "failed",
] as const;
export type CrmCallStatus = (typeof CRM_CALL_STATUSES)[number];

export type CrmExtensionTarget = {
  userId: string;
  name: string;
};

export type CrmTelephonyCredentials = {
  apiKey?: string;
  apiSecret?: string;
  accountSid?: string;
  authToken?: string;
  callerNumber?: string;
  clickToCallUrl?: string;
  webhookSecret?: string;
};

export type CrmTelephonyConfigPublic = {
  id: string;
  userId: string;
  provider: CrmTelephonyProvider;
  name: string;
  publicToken: string;
  hasCredentials: boolean;
  callerNumber: string | null;
  clickToCallUrl: string | null;
  extensionMap: Record<string, CrmExtensionTarget>;
  autoCreateDeal: boolean;
  pipelineId: string | null;
  stageId: string | null;
  autoTranscribe: boolean;
  isActive: boolean;
  lastEventAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type NormalizedCallEvent = {
  externalCallId: string;
  direction: CrmCallDirection;
  status: CrmCallStatus;
  callerNumber: string;
  calleeNumber: string;
  internalExtension: string | null;
  durationSec: number;
  recordingUrl: string | null;
  startedAt: string;
  endedAt: string | null;
};

export type CrmCallAiSummary = {
  summary: string;
  sentiment: "positive" | "neutral" | "negative";
  nextStep: string;
};

export type CrmCallRecord = {
  id: string;
  userId: string;
  configId: string | null;
  dealId: string | null;
  contactId: string | null;
  activityId: string | null;
  externalCallId: string;
  provider: string;
  direction: CrmCallDirection;
  status: CrmCallStatus;
  callerNumber: string;
  calleeNumber: string;
  clientPhoneNormalized: string | null;
  internalExtension: string | null;
  ownerId: string | null;
  ownerName: string | null;
  durationSec: number;
  recordingUrl: string | null;
  storagePath: string | null;
  transcript: string | null;
  aiSummary: CrmCallAiSummary | null;
  startedAt: string;
  endedAt: string | null;
};

export type CrmActiveCallItem = {
  id: string;
  externalCallId: string;
  provider: string;
  status: CrmCallStatus;
  callerNumber: string;
  clientPhoneNormalized: string | null;
  contactId: string | null;
  contactName: string | null;
  dealId: string | null;
  dealTitle: string | null;
  stageName: string | null;
  startedAt: string;
};

export const CRM_ANALYTICS_PERIODS = ["7d", "30d", "90d", "all", "custom"] as const;
export type CrmAnalyticsPeriod = (typeof CRM_ANALYTICS_PERIODS)[number];

export type CrmAnalyticsStageRow = {
  stageId: string;
  name: string;
  color: string;
  stageType: string;
  currentCount: number;
  currentAmount: number;
  currentByCurrency: Record<string, number>;
  reachedCount: number;
  stepConversionPct: number;
};

export type CrmAnalyticsLostReasonRow = {
  reason: string;
  count: number;
  amount: number;
  byCurrency: Record<string, number>;
  sharePct: number;
};

export type CrmAnalyticsSourceRow = {
  source: string;
  label: string;
  total: number;
  won: number;
  wonAmount: number;
  wonByCurrency: Record<string, number>;
  conversionPct: number;
};

export type CrmAnalyticsOwnerRow = {
  ownerId: string | null;
  ownerName: string;
  openCount: number;
  wonCount: number;
  wonAmount: number;
  wonByCurrency: Record<string, number>;
  overdueTasksCount: number;
};

export type CrmAnalyticsAgentRow = {
  agentId: string;
  agentName: string;
  totalDeals: number;
  openDeals: number;
  wonDeals: number;
  lostDeals: number;
  conversionPct: number;
  wonAmount: number;
  wonByCurrency: Record<string, number>;
};

export type CrmAnalyticsResponse = {
  pipelineId: string;
  pipelineName: string;
  period: CrmAnalyticsPeriod;
  summary: {
    totalDeals: number;
    openDeals: number;
    openAmount: number;
    openByCurrency: Record<string, number>;
    wonDeals: number;
    wonAmount: number;
    wonByCurrency: Record<string, number>;
    lostDeals: number;
    lostAmount: number;
    lostByCurrency: Record<string, number>;
    conversionRate: number;
    wonVsClosedRate: number;
    avgCheck: number;
    avgCheckByCurrency: Record<string, number>;
    paidAmount: number;
    paidByCurrency: Record<string, number>;
    paidDealsCount: number;
    avgCycleDays: number;
    callsTotal: number;
    callsMissed: number;
    callsAvgDurationSec: number;
  };
  funnelStages: CrmAnalyticsStageRow[];
  lostReasons: CrmAnalyticsLostReasonRow[];
  bySource: CrmAnalyticsSourceRow[];
  byOwner: CrmAnalyticsOwnerRow[];
  byAgent: CrmAnalyticsAgentRow[];
};
