export const CRM_STAGE_TYPES = ["active", "won", "lost"] as const;
export type CrmStageType = (typeof CRM_STAGE_TYPES)[number];

export const CRM_PIPELINE_KINDS = ["sales", "projects"] as const;
export type CrmPipelineKind = (typeof CRM_PIPELINE_KINDS)[number];

export const CRM_HANDOFF_MODES = ["ask_if_multiple", "auto_default"] as const;
export type CrmHandoffMode = (typeof CRM_HANDOFF_MODES)[number];

export const CRM_PAYMENT_STATUSES = ["planned", "paid"] as const;
export type CrmPaymentStatus = (typeof CRM_PAYMENT_STATUSES)[number];

export const CRM_DEAL_STATUS_FILTERS = ["open", "won", "lost", "all"] as const;
export type CrmDealStatusFilter = (typeof CRM_DEAL_STATUS_FILTERS)[number];

export type CrmDealsStatusCounts = {
  open: number;
  won: number;
  lost: number;
};

export const CRM_CURRENCIES = [
  "EUR",
  "USD",
  "CZK",
  "PLN",
  "GEL",
  "UAH",
  "RUB",
  "GBP",
  "KZT",
  "BYN",
] as const;
export type CrmCurrency = (typeof CRM_CURRENCIES)[number] | (string & {});

export const CRM_SOURCES = [
  "site",
  "quiz",
  "voice_agent",
  "chat_agent",
  "import",
  "manual",
  "webhook",
  "facebook_lead_ads",
  "meta_lead_ads",
] as const;
export type CrmDealSource = (typeof CRM_SOURCES)[number] | (string & {});

export const DEFAULT_PIPELINE_NAME = "Основные продажи";

export const DEFAULT_LOST_REASONS = [
  "Дорого",
  "Выбрали конкурента",
  "Не отвечает",
  "Нецелевой лид",
  "Отложили покупку",
] as const;

export const DEFAULT_PIPELINE_STAGES: ReadonlyArray<{
  name: string;
  color: string;
  stageType: CrmStageType;
  position: number;
}> = [
  { name: "Новая", color: "#2563eb", stageType: "active", position: 0 },
  { name: "В работе", color: "#d97706", stageType: "active", position: 1 },
  { name: "Квалифицирован", color: "#7c3aed", stageType: "active", position: 2 },
  { name: "Предложение / КП", color: "#0891b2", stageType: "active", position: 3 },
  { name: "Сделка (Успешно)", color: "#059669", stageType: "won", position: 4 },
  { name: "Отказ", color: "#71717a", stageType: "lost", position: 5 },
];

export const CRM_STAGE_COLOR_PRESETS = [
  "#2563eb",
  "#d97706",
  "#7c3aed",
  "#0891b2",
  "#cf0234",
  "#059669",
  "#71717a",
  "#111113",
] as const;

export type CrmStage = {
  id: string;
  userId: string;
  pipelineId: string;
  name: string;
  color: string;
  stageType: CrmStageType;
  position: number;
  createdAt: string;
};

export type CrmPipeline = {
  id: string;
  userId: string;
  name: string;
  isDefault: boolean;
  position: number;
  lostReasons: string[];
  kind: CrmPipelineKind;
  handoffEnabled: boolean;
  handoffMode: CrmHandoffMode;
  handoffTargetPipelineId: string | null;
  handoffTargetStageId: string | null;
  handoffCopyFiles: boolean;
  defaultChecklist: string[];
  stages: CrmStage[];
  createdAt: string;
  updatedAt: string;
};

export type CrmChecklistItem = {
  id: string;
  userId: string;
  dealId: string;
  title: string;
  isDone: boolean;
  position: number;
  doneAt: string | null;
  createdAt: string;
};

export type CrmDealPayment = {
  id: string;
  userId: string;
  dealId: string;
  title: string;
  amount: number;
  status: CrmPaymentStatus;
  dueDate: string | null;
  paidAt: string | null;
  note: string | null;
  position: number;
  createdAt: string;
};

export type CrmPaymentSummary = {
  contractAmount: number;
  hasContractAmount: boolean;
  plannedTotal: number;
  paidTotal: number;
  remainingAmount: number;
  paidPct: number | null;
  overduePaymentsCount: number;
  unallocatedAmount: number;
};

export type CrmChecklistProgress = {
  done: number;
  total: number;
  pct: number;
};

export type CrmProjectDeadlineState = {
  state: "none" | "completed" | "overdue" | "due_soon" | "on_track";
  daysDelta: number | null;
};

export type CrmLinkedProjectRef = {
  id: string;
  title: string;
  pipelineId: string;
  pipelineName?: string | null;
  stageId: string;
  stageName: string | null;
  stageColor: string | null;
};

export type CrmProjectsKpi = {
  activeCount: number;
  contractAmount: number;
  paidAmount: number;
  remainingAmount: number;
  overdueCount: number;
  contractByCurrency?: Record<string, number>;
  paidByCurrency?: Record<string, number>;
  remainingByCurrency?: Record<string, number>;
};

export type CrmContact = {
  id: string;
  userId: string;
  name: string;
  phone: string | null;
  phoneNormalized: string | null;
  email: string | null;
  emailNormalized: string | null;
  company: string | null;
  address: string | null;
  telegramHandle: string | null;
  instagramHandle: string | null;
  tags: string[];
  customFields: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  isLockedByPlan?: boolean;
};

export type CrmContactWithStats = CrmContact & {
  dealsCount: number;
  totalAmount: number;
  totalByCurrency?: Record<string, number>;
};

export type CrmDealAnswerItem = {
  questionId: string;
  questionTitle: string;
  answerText: string;
  answerValue?: string | number | null;
  fileUrl?: string;
  fileName?: string;
  fileSize?: number;
};

export type CrmDealBookingMetadata = {
  provider: string;
  startAt?: string;
  endAt?: string | null;
  timezone?: string | null;
  meetUrl?: string | null;
  eventUrl?: string | null;
  title?: string | null;
};

export type CrmDealAnswersPayload = {
  items?: CrmDealAnswerItem[];
  bonusTitle?: string;
  resultText?: string;
  pageUrl?: string;
  messenger?: string;
  siteId?: string;
  extractedData?: Record<string, string>;
  eventReason?: string;
  booking?: CrmDealBookingMetadata;
};

export type CrmDeal = {
  id: string;
  userId: string;
  pipelineId: string;
  stageId: string;
  contactId: string | null;
  legacyLeadId: string | null;
  externalId?: string | null;
  agentId?: string | null;
  agentName?: string | null;
  title: string;
  amount: number;
  currency: string;
  position: number;
  source: string;
  sourceLabel: string | null;
  utm: Record<string, string>;
  answers: CrmDealAnswersPayload;
  notes: string | null;
  tags: string[];
  lostReason: string | null;
  closedAt: string | null;
  nextTaskAt: string | null;
  conversationId: string | null;
  ownerId: string | null;
  ownerName: string | null;
  customFields: Record<string, unknown>;
  sourceDealId?: string | null;
  sourceDealTitle?: string | null;
  linkedProject?: CrmLinkedProjectRef | null;
  projectStartDate?: string | null;
  projectDueDate?: string | null;
  checklistProgress?: CrmChecklistProgress | null;
  paymentSummary?: CrmPaymentSummary | null;
  createdAt: string;
  updatedAt: string;
  contact: CrmContact | null;
  isLockedByPlan?: boolean;
};

export type CrmStageStats = {
  count: number;
  totalAmount: number;
  amountsByCurrency?: Record<string, number>;
};

export type CrmDealsKpi = {
  totalActiveCount: number;
  totalActiveAmount: number;
  newCount: number;
  inProgressCount: number;
  wonCount: number;
  wonAmount: number;
  lostCount: number;
  activeAmountsByCurrency?: Record<string, number>;
  wonAmountsByCurrency?: Record<string, number>;
  paidAmount?: number;
  paidByCurrency?: Record<string, number>;
};

export type CrmWorkspaceAgent = {
  id: string;
  name: string;
  agentType: "text" | "voice";
};

export type CrmDealsPageResult = {
  pipeline: CrmPipeline;
  deals: CrmDeal[];
  stageStats: Record<string, CrmStageStats>;
  kpi: CrmDealsKpi;
  projectsKpi?: CrmProjectsKpi;
  counts: CrmDealsStatusCounts;
  hasMore: boolean;
  nextOffset: number | null;
  totalCount?: number;
  availableTags?: string[];
};

export type CrmContactsPageResult = {
  contacts: CrmContactWithStats[];
  hasMore: boolean;
  nextOffset: number | null;
};

export type CrmImportColumnField =
  | "skip"
  | "name"
  | "phone"
  | "email"
  | "company"
  | "address"
  | "title"
  | "amount"
  | "deal_date"
  | "source"
  | "details"
  | "notes";

export type CrmImportRow = {
  name?: string;
  phone?: string;
  email?: string;
  company?: string;
  address?: string;
  title?: string;
  amount?: number;
  dealDate?: string;
  source?: string;
  details?: string;
  notes?: string;
};

export type CrmImportResult = {
  created: number;
  contactsCreated: number;
  contactsLinked: number;
  skipped: number;
  errors: string[];
};
