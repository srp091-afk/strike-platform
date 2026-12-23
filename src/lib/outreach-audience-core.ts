import { OUTREACH_MAX_ROWS, type OutreachStatus } from "@/lib/outreach-types";

export type AudienceSourceTab = "file" | "chats" | "crm";
export type ChatInitiatorFilter = "all" | "inbound" | "outbound";
export type ChatDateField = "firstMessageAt" | "lastMessageAt";
export type CrmRequireChannel = "phone" | "email" | "any";
export type CrmAudienceStatusFilter = "all" | "open" | "won" | "lost";
export type InternalImportMode = "replace" | "append";

export type AudiencePastCampaignOption = {
  id: string;
  name: string;
  status: OutreachStatus;
  total: number;
  createdAt: string;
};

export type ChatAudienceAgentOption = {
  id: string;
  name: string;
};

export type ChatAudienceFilterInput = {
  currentCampaignId?: string | null;
  agentId?: string | null;
  channel?: string | null;
  initiator?: ChatInitiatorFilter | null;
  dateField?: ChatDateField | null;
  dateFrom?: string | null;
  dateTo?: string | null;
  inactiveDays?: number | null;
  search?: string | null;
  excludeCampaignIds?: string[] | null;
  excludeAllPastCampaigns?: boolean | null;
};

export type ChatAudienceItem = {
  key: string;
  conversationId: string;
  name: string;
  phone: string;
  email: string;
  handle: string;
  channel: string;
  agentId: string | null;
  agentName: string;
  initiator: "inbound" | "outbound";
  firstMessageAt: string | null;
  lastMessageAt: string | null;
  firstMessagePreview: string;
  lastMessagePreview: string;
  contextNote: string;
};

export type ChatAudienceResponse = {
  items: ChatAudienceItem[];
  total: number;
  excludedCount: number;
  agents: ChatAudienceAgentOption[];
  channels: string[];
  pastCampaigns: AudiencePastCampaignOption[];
};

export type CrmAudienceStageOption = {
  id: string;
  name: string;
  color: string;
  stageType: "active" | "won" | "lost";
  position: number;
};

export type CrmAudiencePipelineOption = {
  id: string;
  name: string;
  isDefault: boolean;
  stages: CrmAudienceStageOption[];
};

export type CrmAudienceFilterInput = {
  currentCampaignId?: string | null;
  pipelineId?: string | null;
  stageIds?: string[] | null;
  status?: CrmAudienceStatusFilter | null;
  source?: string | null;
  dateFrom?: string | null;
  dateTo?: string | null;
  addressQuery?: string | null;
  requireChannel?: CrmRequireChannel | null;
  search?: string | null;
  excludeCampaignIds?: string[] | null;
  excludeAllPastCampaigns?: boolean | null;
};

export type CrmAudienceItem = {
  key: string;
  dealId: string;
  dealTitle: string;
  contactId: string | null;
  name: string;
  phone: string;
  email: string;
  address: string;
  pipelineId: string;
  stageId: string;
  stageName: string;
  stageColor: string;
  stageType: "active" | "won" | "lost";
  source: string;
  sourceLabel: string;
  createdAt: string;
  contextNote: string;
};

export type CrmAudienceResponse = {
  items: CrmAudienceItem[];
  total: number;
  excludedCount: number;
  pipelines: CrmAudiencePipelineOption[];
  sources: string[];
  pastCampaigns: AudiencePastCampaignOption[];
};

export type InternalImportContact = {
  name?: string | null;
  phone?: string | null;
  email?: string | null;
  handle?: string | null;
  sourceLabel?: string | null;
  contextNote?: string | null;
  extra?: Record<string, string | null | undefined>;
};

export type InternalImportRequest = {
  sourceType: "chats" | "crm";
  mode: InternalImportMode;
  contacts: InternalImportContact[];
};

export type InternalImportResponse = {
  ok: true;
  imported: number;
  skippedDuplicates: number;
  skippedLimit: number;
  total: number;
  columns: string[];
  mapping: {
    contact: string;
    website: string | null;
    name: string | null;
    social: string | null;
  };
};

const WA_GROUP_RE = /@g\.us$/i;
const WA_BROADCAST_RE = /^status@broadcast$/i;
const WA_JID_SUFFIX_RE = /@(s\.whatsapp\.net|c\.us|lid)$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_COLUMN_RE = /phone|тел|номер|whats|mobile|email|e-?mail|почт|контакт|contact/i;
const MAX_COLUMNS = 60;

export function stripDiacritics(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

export function normalizeTextPreview(value: string | null | undefined, maxLen = 120): string {
  if (!value) return "";
  const compact = value.replaceAll("\\n", " ").replace(/\s+/g, " ").trim();
  if (compact.length <= maxLen) return compact;
  return `${compact.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`;
}

export function matchesAddressKeywords(
  address: string | null | undefined,
  addressQuery: string | null | undefined,
): boolean {
  if (!addressQuery || !addressQuery.trim()) return true;
  const keywords = addressQuery
    .split(/[,;]/)
    .map((token) => stripDiacritics(token))
    .filter(Boolean);
  if (keywords.length === 0) return true;
  const haystack = stripDiacritics(address ?? "");
  if (!haystack) return false;
  return keywords.some((kw) => haystack.includes(kw));
}

export function matchesSearchQuery(
  haystacks: ReadonlyArray<string | null | undefined>,
  query: string | null | undefined,
): boolean {
  if (!query || !query.trim()) return true;
  const normalizedQuery = stripDiacritics(query);
  const compactDigits = query.replace(/\D/g, "");
  for (const raw of haystacks) {
    if (!raw) continue;
    if (stripDiacritics(raw).includes(normalizedQuery)) return true;
    if (compactDigits.length >= 4 && raw.replace(/\D/g, "").includes(compactDigits)) return true;
  }
  return false;
}

function stripWaJid(value: string): string {
  return value.trim().replace(WA_JID_SUFFIX_RE, "").replace(/:\d+$/, "");
}

function isDigitsPhone(value: string): boolean {
  if (!value) return false;
  if (/[a-z]/i.test(value)) return false;
  const digits = value.replace(/\D/g, "");
  return digits.length >= 8 && digits.length <= 15;
}

export function formatPhoneValue(raw: string | null | undefined): string {
  if (!raw) return "";
  const stripped = stripWaJid(raw);
  if (!isDigitsPhone(stripped)) return "";
  const digits = stripped.replace(/\D/g, "");
  return `+${digits}`;
}

export function extractChatContactFields(input: {
  contactHandle?: string | null;
  externalChatId?: string | null;
  provider?: string | null;
}): { phone: string; email: string; handle: string; isGroup: boolean } {
  const rawHandle = (input.contactHandle ?? "").trim();
  const rawExternal = (input.externalChatId ?? "").trim();
  const provider = (input.provider ?? "").trim().toLowerCase();

  if (
    WA_GROUP_RE.test(rawExternal) ||
    WA_GROUP_RE.test(rawHandle) ||
    WA_BROADCAST_RE.test(rawExternal) ||
    WA_BROADCAST_RE.test(rawHandle)
  ) {
    return { phone: "", email: "", handle: "", isGroup: true };
  }

  const handleHadWaSuffix = WA_JID_SUFFIX_RE.test(rawHandle);
  const externalHadWaSuffix = WA_JID_SUFFIX_RE.test(rawExternal);

  const cleanedHandle = stripWaJid(rawHandle);
  const cleanedExternal = stripWaJid(rawExternal);

  let email = "";
  if (provider === "email" || (!handleHadWaSuffix && EMAIL_RE.test(cleanedHandle))) {
    if (EMAIL_RE.test(cleanedHandle)) email = cleanedHandle.toLowerCase();
  }
  if (!email && (provider === "email" || (!externalHadWaSuffix && EMAIL_RE.test(cleanedExternal)))) {
    if (EMAIL_RE.test(cleanedExternal)) email = cleanedExternal.toLowerCase();
  }

  let phone = "";
  if (provider !== "email") {
    if (isDigitsPhone(cleanedHandle)) {
      phone = formatPhoneValue(cleanedHandle);
    } else if (isDigitsPhone(cleanedExternal)) {
      phone = formatPhoneValue(cleanedExternal);
    }
  }

  let handle = "";
  const candidate = cleanedHandle || cleanedExternal;
  if (candidate && candidate !== email) {
    if (phone && candidate.replace(/\D/g, "") === phone.replace(/\D/g, "")) {
      handle = phone;
    } else if (!handleHadWaSuffix && !externalHadWaSuffix) {
      handle = candidate;
    } else {
      handle = candidate.replace(/^@+/, "");
    }
  }

  return { phone, email, handle, isGroup: false };
}

export function extractContactDedupKeys(input: {
  phone?: string | null;
  email?: string | null;
  handle?: string | null;
}): string[] {
  const keys: string[] = [];
  const phoneDigits = (input.phone ?? "").replace(/\D/g, "");
  if (phoneDigits.length >= 7 && phoneDigits.length <= 20 && !/[a-z]/i.test((input.phone ?? "").replace(WA_JID_SUFFIX_RE, ""))) {
    keys.push(`phone:${phoneDigits}`);
  }
  const emailRaw = stripWaJid(input.email ?? "").toLowerCase();
  if (emailRaw && EMAIL_RE.test(emailRaw)) {
    keys.push(`email:${emailRaw}`);
  }
  if (keys.length === 0) {
    const cleanHandle = stripWaJid(input.handle ?? "").toLowerCase().replace(/^@+/, "");
    if (cleanHandle) {
      keys.push(`handle:${cleanHandle}`);
    }
  }
  return keys;
}

export function extractContactKeysFromLogRow(
  contactData: Record<string, string>,
  contactColumn: string | null,
): string[] {
  const seen = new Set<string>();

  const collectValue = (raw: string | undefined, allowHandle: boolean) => {
    const val = (raw ?? "").trim();
    if (!val) return;
    if (WA_JID_SUFFIX_RE.test(val)) {
      const stripped = stripWaJid(val);
      const digits = stripped.replace(/\D/g, "");
      if (digits.length >= 7 && digits.length <= 20) seen.add(`phone:${digits}`);
      return;
    }
    if (EMAIL_RE.test(val)) {
      seen.add(`email:${val.toLowerCase()}`);
      return;
    }
    if (!/[a-z]/i.test(val)) {
      const digits = val.replace(/\D/g, "");
      if (digits.length >= 7 && digits.length <= 20) {
        seen.add(`phone:${digits}`);
        return;
      }
    }
    if (allowHandle) {
      const handle = val.toLowerCase().replace(/^@+/, "");
      if (handle) seen.add(`handle:${handle}`);
    }
  };

  if (contactColumn && contactData[contactColumn]) {
    collectValue(contactData[contactColumn], true);
  }

  for (const [col, val] of Object.entries(contactData)) {
    if (col === contactColumn) continue;
    if (PHONE_COLUMN_RE.test(col)) {
      collectValue(val, false);
    } else if (EMAIL_RE.test((val ?? "").trim()) || (!/[a-z]/i.test(val ?? "") && (val ?? "").replace(/\D/g, "").length >= 8)) {
      collectValue(val, false);
    }
  }

  return [...seen];
}

export function buildChatContextNote(input: {
  channel: string;
  agentName?: string | null;
  initiator: "inbound" | "outbound";
  firstMessagePreview?: string | null;
  lastMessagePreview?: string | null;
}): string {
  const parts: string[] = [];
  const head = [
    input.channel ? input.channel : "",
    input.agentName ? `агент ${input.agentName}` : "",
    input.initiator === "inbound" ? "входящий" : "исходящий",
  ]
    .filter(Boolean)
    .join(" · ");
  if (head) parts.push(head);
  const first = normalizeTextPreview(input.firstMessagePreview, 90);
  const last = normalizeTextPreview(input.lastMessagePreview, 90);
  if (first) parts.push(`Первое: ${first}`);
  if (last && last !== first) parts.push(`Последнее: ${last}`);
  return normalizeTextPreview(parts.join(" | "), 240);
}

export function buildCrmContextNote(input: {
  dealTitle?: string | null;
  stageName?: string | null;
  source?: string | null;
  sourceLabel?: string | null;
  address?: string | null;
  notes?: string | null;
}): string {
  const parts: string[] = [];
  if (input.dealTitle?.trim()) parts.push(`Сделка: ${input.dealTitle.trim()}`);
  if (input.stageName?.trim()) parts.push(`Этап: ${input.stageName.trim()}`);
  const src = input.sourceLabel?.trim() || input.source?.trim();
  if (src) parts.push(`Источник: ${src}`);
  if (input.address?.trim()) parts.push(`Адрес: ${input.address.trim()}`);
  if (input.notes?.trim()) parts.push(normalizeTextPreview(input.notes, 80));
  return normalizeTextPreview(parts.join(" · "), 240);
}

export function deduplicateChatItems<
  T extends { phone: string; email: string; handle: string; conversationId: string },
>(items: readonly T[]): T[] {
  const seen = new Set<string>();
  const result: T[] = [];
  for (const item of items) {
    const keys = extractContactDedupKeys({ phone: item.phone, email: item.email, handle: item.handle });
    const effectiveKeys = keys.length > 0 ? keys : [`conv:${item.conversationId}`];
    if (effectiveKeys.some((k) => seen.has(k))) continue;
    for (const k of effectiveKeys) seen.add(k);
    result.push(item);
  }
  return result;
}

export function deduplicateCrmItems<
  T extends { phone: string; email: string; contactId: string | null; dealId: string },
>(items: readonly T[]): T[] {
  const seen = new Set<string>();
  const result: T[] = [];
  for (const item of items) {
    const keys = extractContactDedupKeys({ phone: item.phone, email: item.email });
    const effectiveKeys =
      keys.length > 0
        ? keys
        : item.contactId
          ? [`contact:${item.contactId}`]
          : [`deal:${item.dealId}`];
    if (effectiveKeys.some((k) => seen.has(k))) continue;
    for (const k of effectiveKeys) seen.add(k);
    result.push(item);
  }
  return result;
}

export type BuildImportPlanInput = {
  mode: InternalImportMode;
  sourceType: "chats" | "crm";
  contacts: readonly InternalImportContact[];
  existingColumns: readonly string[];
  existingContactColumn: string | null;
  existingNameColumn: string | null;
  existingWebsiteColumn: string | null;
  existingSocialColumn: string | null;
  existingCount: number;
  existingKeys?: ReadonlySet<string>;
  maxRows?: number;
};

export type BuildImportPlanResult = {
  columns: string[];
  contactColumn: string;
  nameColumn: string | null;
  websiteColumn: string | null;
  socialColumn: string | null;
  rows: Array<Record<string, string>>;
  skippedDuplicates: number;
  skippedLimit: number;
};

function clipCell(value: string | null | undefined, maxLen = 2000): string {
  return typeof value === "string" ? value.trim().slice(0, maxLen) : "";
}

export function buildInternalImportPlan(input: BuildImportPlanInput): BuildImportPlanResult {
  const maxRows = input.maxRows ?? OUTREACH_MAX_ROWS;
  const isAppendIntoExisting = input.mode === "append" && input.existingCount > 0 && input.existingColumns.length > 0;
  const seen = new Set<string>(isAppendIntoExisting && input.existingKeys ? input.existingKeys : []);
  const defaultSource = input.sourceType === "chats" ? "Чаты" : "CRM";

  const uniqueContacts: Array<{
    primary: string;
    phone: string;
    email: string;
    handle: string;
    name: string;
    sourceLabel: string;
    contextNote: string;
    extra: Record<string, string>;
  }> = [];

  let skippedDuplicates = 0;
  let skippedLimit = 0;
  const remainingCapacity = isAppendIntoExisting ? Math.max(0, maxRows - input.existingCount) : maxRows;

  for (const raw of input.contacts) {
    const phone = clipCell(raw.phone, 64);
    const email = clipCell(raw.email, 160).toLowerCase();
    const handle = clipCell(raw.handle, 120);
    const primary = phone || email || handle;
    if (!primary) {
      skippedDuplicates += 1;
      continue;
    }

    const keys = extractContactDedupKeys({ phone, email, handle });
    const effectiveKeys = keys.length > 0 ? keys : [`primary:${primary.toLowerCase()}`];
    if (effectiveKeys.some((k) => seen.has(k))) {
      skippedDuplicates += 1;
      continue;
    }

    if (uniqueContacts.length >= remainingCapacity) {
      skippedLimit += 1;
      continue;
    }

    for (const k of effectiveKeys) seen.add(k);
    const extra: Record<string, string> = {};
    if (raw.extra && typeof raw.extra === "object") {
      for (const [k, v] of Object.entries(raw.extra)) {
        const key = clipCell(k, 80);
        const val = clipCell(v, 2000);
        if (key && val) extra[key] = val;
      }
    }

    uniqueContacts.push({
      primary,
      phone,
      email,
      handle,
      name: clipCell(raw.name, 200),
      sourceLabel: clipCell(raw.sourceLabel, 120) || defaultSource,
      contextNote: clipCell(raw.contextNote, 2000),
      extra,
    });
  }

  let columns: string[];
  let contactColumn: string;
  let nameColumn: string | null;
  let websiteColumn: string | null = null;
  let socialColumn: string | null = null;

  if (isAppendIntoExisting) {
    columns = [...input.existingColumns].slice(0, MAX_COLUMNS);
    contactColumn =
      input.existingContactColumn && columns.includes(input.existingContactColumn)
        ? input.existingContactColumn
        : columns[0]!;
    nameColumn =
      input.existingNameColumn && columns.includes(input.existingNameColumn)
        ? input.existingNameColumn
        : null;
    websiteColumn =
      input.existingWebsiteColumn && columns.includes(input.existingWebsiteColumn)
        ? input.existingWebsiteColumn
        : null;
    socialColumn =
      input.existingSocialColumn && columns.includes(input.existingSocialColumn)
        ? input.existingSocialColumn
        : null;

    const ensureCol = (label: string) => {
      if (!columns.includes(label) && columns.length < MAX_COLUMNS) {
        columns.push(label);
      }
    };
    if (!nameColumn) {
      const existingName = columns.find((col) => /^(имя|name)$/i.test(col));
      if (existingName) {
        nameColumn = existingName;
      } else {
        ensureCol("Имя");
        if (columns.includes("Имя")) nameColumn = "Имя";
      }
    }
    if (uniqueContacts.some((c) => Boolean(c.email))) ensureCol("Email");
    ensureCol("Источник");
    ensureCol("Контекст");
  } else {
    const anyEmailOnly = uniqueContacts.some((c) => !c.phone && !c.handle && Boolean(c.email));
    const allEmailOnly = uniqueContacts.length > 0 && uniqueContacts.every((c) => !c.phone && !c.handle && Boolean(c.email));

    if (allEmailOnly) {
      columns = ["Email", "Имя", "Источник", "Контекст"];
      contactColumn = "Email";
      nameColumn = "Имя";
    } else if (anyEmailOnly) {
      columns = ["Контакт", "Телефон", "Email", "Имя", "Источник", "Контекст"];
      contactColumn = "Контакт";
      nameColumn = "Имя";
    } else {
      columns = ["Телефон", "Email", "Имя", "Источник", "Контекст"];
      contactColumn = "Телефон";
      nameColumn = "Имя";
    }
  }

  const rows = uniqueContacts.map((item) => {
    const record: Record<string, string> = {};
    for (const col of columns) {
      record[col] = "";
    }
    if (contactColumn === "Email") {
      record[contactColumn] = item.email || item.primary;
    } else if (contactColumn === "Телефон") {
      record[contactColumn] = item.phone || item.handle || item.primary;
    } else {
      record[contactColumn] = item.primary;
    }

    if (columns.includes("Телефон") && contactColumn !== "Телефон") {
      record["Телефон"] = item.phone || item.handle;
    }
    if (columns.includes("Email") && contactColumn !== "Email") {
      record["Email"] = item.email;
    }
    if (nameColumn && columns.includes(nameColumn)) {
      record[nameColumn] = item.name;
    }
    if (columns.includes("Источник")) {
      record["Источник"] = item.sourceLabel;
    }
    if (columns.includes("Контекст")) {
      record["Контекст"] = item.contextNote;
    }
    for (const [k, v] of Object.entries(item.extra)) {
      if (columns.includes(k) && !record[k]) {
        record[k] = v;
      }
    }
    return record;
  });

  return {
    columns,
    contactColumn,
    nameColumn,
    websiteColumn,
    socialColumn,
    rows,
    skippedDuplicates,
    skippedLimit,
  };
}

function escapeCsvCell(value: string): string {
  const safe = /^[=+\-@]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function buildAudienceCsv(
  headers: readonly string[],
  rows: ReadonlyArray<ReadonlyArray<string>>,
): string {
  const lines = [
    headers.map((cell) => escapeCsvCell(String(cell ?? ""))).join(","),
    ...rows.map((row) => row.map((cell) => escapeCsvCell(String(cell ?? ""))).join(",")),
  ];
  return `\uFEFF${lines.join("\r\n")}`;
}
