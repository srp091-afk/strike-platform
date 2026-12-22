import { normalizeAmount } from "@/lib/crm/normalize";
import type { CrmDeal, CrmDealAnswerItem, CrmImportColumnField, CrmImportRow } from "@/lib/crm/types";

export type CsvDelimiter = "," | ";" | "\t";

export function detectCsvDelimiter(text: string): CsvDelimiter {
  const clean = text.replace(/^\uFEFF/, "");
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? "";
  let inQuotes = false;
  const counts: Record<CsvDelimiter, number> = { ",": 0, ";": 0, "\t": 0 };

  for (let i = 0; i < firstLine.length; i += 1) {
    const ch = firstLine[i]!;
    if (ch === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (!inQuotes && (ch === "," || ch === ";" || ch === "\t")) {
      counts[ch] += 1;
    }
  }

  if (counts[";"] >= counts[","] && counts[";"] >= counts["\t"] && counts[";"] > 0) return ";";
  if (counts["\t"] >= counts[","] && counts["\t"] > counts[";"] && counts["\t"] > 0) return "\t";
  return ",";
}

export function parseCsvText(rawText: string): {
  headers: string[];
  rows: string[][];
  delimiter: CsvDelimiter;
} {
  const text = rawText.replace(/^\uFEFF/, "");
  const delimiter = detectCsvDelimiter(text);
  const parsedRows: string[][] = [];

  let currentRow: string[] = [];
  let currentCell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          currentCell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        currentCell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
      continue;
    }
    if (ch === delimiter) {
      currentRow.push(currentCell.trim());
      currentCell = "";
      continue;
    }
    if (ch === "\r") {
      if (text[i + 1] === "\n") i += 1;
      currentRow.push(currentCell.trim());
      if (currentRow.some((cell) => cell.length > 0)) parsedRows.push(currentRow);
      currentRow = [];
      currentCell = "";
      continue;
    }
    if (ch === "\n") {
      currentRow.push(currentCell.trim());
      if (currentRow.some((cell) => cell.length > 0)) parsedRows.push(currentRow);
      currentRow = [];
      currentCell = "";
      continue;
    }
    currentCell += ch;
  }

  currentRow.push(currentCell.trim());
  if (currentRow.some((cell) => cell.length > 0)) parsedRows.push(currentRow);

  if (parsedRows.length === 0) {
    return { headers: [], rows: [], delimiter };
  }

  const headers = parsedRows[0]!.map((header, idx) => header || `Колонка ${idx + 1}`);
  const rows = parsedRows.slice(1).filter((row) => row.some((cell) => cell.trim().length > 0));
  return { headers, rows, delimiter };
}

const HEADER_MATCHERS: Array<{ field: CrmImportColumnField; patterns: RegExp[] }> = [
  {
    field: "deal_date",
    patterns: [
      /^(дата(\s+(сделки|создания|лида))?|date\b|created(\s|_)?(at|time)?|d[aá]tum)/i,
    ],
  },
  {
    field: "address",
    patterns: [
      /^(адрес|город|локация|регион|область|address|location|city|region|street|adresa|kraj|mesto|ulica|bydlisko)/i,
    ],
  },
  {
    field: "details",
    patterns: [
      /^(детали(\s+заявки)?|q\s*&\s*a|qa\b|ответы(\s+(формы|квиза))?|details|application\s+details|form\s+answers|quiz\s+answers|detaily|odpovede)/i,
    ],
  },
  { field: "phone", patterns: [/^(phone|tel|mobile|телефон|тел|номер|whatsapp|моб)/i] },
  { field: "email", patterns: [/^(e-?mail|почта|мейл)/i] },
  { field: "company", patterns: [/^(company|org|компания|организация|фирма)/i] },
  { field: "title", patterns: [/^(deal|title|сделка|название|проект|заявка)/i] },
  { field: "amount", patterns: [/^(amount|sum|budget|price|сумма|бюджет|чек|стоимость)/i] },
  { field: "source", patterns: [/^(source|channel|utm|источник|канал)/i] },
  { field: "notes", patterns: [/^(note|notes|comment|desc|заметк|коммент|описание)/i] },
  { field: "name", patterns: [/^(name|client|contact|фио|имя|клиент|контакт)/i] },
];

export function humanizeDetailKey(rawKey: string): string {
  const cleaned = rawKey
    .trim()
    .replace(/:+$/, "")
    .replace(/_+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1970 || year > 2100) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > 31) return false;
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}

function normalizeTwoDigitYear(year: number): number {
  if (year >= 100) return year;
  return year <= 69 ? 2000 + year : 1900 + year;
}

function isValidTime(hour: number, minute: number, second: number): boolean {
  return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59 && second >= 0 && second <= 59;
}

function excelSerialToIso(serial: number): string | null {
  if (!Number.isFinite(serial) || serial < 25569 || serial > 73050) return null;
  const frac = serial - Math.floor(serial);
  if (frac < 1e-6) {
    const ms = (Math.floor(serial) - 25569) * 86_400_000;
    const d = new Date(ms);
    const y = d.getUTCFullYear();
    return y >= 1970 && y <= 2100 ? d.toISOString() : null;
  }
  const ms = Math.round((serial - 25569) * 86_400_000);
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  return y >= 1970 && y <= 2100 ? d.toISOString() : null;
}

export function parseImportedDealDate(value: unknown): string | null {
  if (value === null || value === undefined || typeof value === "boolean") return null;

  if (value instanceof Date) {
    const ms = value.getTime();
    if (!Number.isFinite(ms)) return null;
    const y = value.getUTCFullYear();
    if (y < 1970 || y > 2100) return null;
    return value.toISOString();
  }

  if (typeof value === "number") {
    return excelSerialToIso(value);
  }

  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (!raw) return null;

  if (/^\d{5}(?:[.,]\d+)?$/.test(raw)) {
    const serial = Number(raw.replace(",", "."));
    return excelSerialToIso(serial);
  }

  // European: DD.MM.YYYY, DD/MM/YYYY, DD-MM-YYYY [HH:mm[:ss]]
  const euroMatch = raw.match(
    /^(\d{1,2})[./-](\d{1,2})[./-](\d{2}|\d{4})(?:[,\sT]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/,
  );
  if (euroMatch) {
    const day = Number(euroMatch[1]);
    const month = Number(euroMatch[2]);
    const year = normalizeTwoDigitYear(Number(euroMatch[3]));
    const hour = euroMatch[4] ? Number(euroMatch[4]) : 0;
    const minute = euroMatch[5] ? Number(euroMatch[5]) : 0;
    const second = euroMatch[6] ? Number(euroMatch[6]) : 0;
    if (!isValidCalendarDate(year, month, day) || !isValidTime(hour, minute, second)) return null;
    return new Date(Date.UTC(year, month - 1, day, hour, minute, second)).toISOString();
  }

  // ISO-like without explicit timezone: YYYY-MM-DD, YYYY/MM/DD, YYYY.MM.DD [HH:mm[:ss]]
  const isoLocalMatch = raw.match(
    /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?:[,\sT]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/,
  );
  if (isoLocalMatch) {
    const year = Number(isoLocalMatch[1]);
    const month = Number(isoLocalMatch[2]);
    const day = Number(isoLocalMatch[3]);
    const hour = isoLocalMatch[4] ? Number(isoLocalMatch[4]) : 0;
    const minute = isoLocalMatch[5] ? Number(isoLocalMatch[5]) : 0;
    const second = isoLocalMatch[6] ? Number(isoLocalMatch[6]) : 0;
    if (!isValidCalendarDate(year, month, day) || !isValidTime(hour, minute, second)) return null;
    return new Date(Date.UTC(year, month - 1, day, hour, minute, second)).toISOString();
  }

  // Full ISO 8601 with explicit timezone offset or Z
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw)) {
    const ms = Date.parse(raw);
    if (!Number.isFinite(ms)) return null;
    const d = new Date(ms);
    const y = d.getUTCFullYear();
    if (y < 1970 || y > 2100) return null;
    return d.toISOString();
  }

  return null;
}

function splitKeyValueLine(line: string): { key: string; value: string } | null {
  const colonIdx = line.indexOf(":");
  if (colonIdx <= 0 || colonIdx > 180) return null;
  const left = line.slice(0, colonIdx).trim();
  const right = line.slice(colonIdx + 1).trim();
  if (!left || !right) return null;
  if (/^(https?|ftp)$/i.test(left)) return null;
  if (/(?:^|\s)\d{1,2}$/.test(left) && /^\d{2}(?:\D|$)/.test(right)) return null;
  return { key: left, value: right };
}

export function parseImportedDealDetails(raw: unknown): CrmDealAnswerItem[] {
  if (typeof raw !== "string") return [];
  const trimmed = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
  if (!trimmed) return [];

  let segments: string[];
  if (trimmed.includes("\n")) {
    segments = trimmed
      .split(/\n+/)
      .map((s) => s.trim())
      .filter(Boolean);
  } else if (trimmed.includes("|")) {
    const parts = trimmed
      .split("|")
      .map((s) => s.trim())
      .filter(Boolean);
    segments = parts.length >= 2 && parts.some((p) => splitKeyValueLine(p) !== null) ? parts : [trimmed];
  } else if (trimmed.includes(";")) {
    const parts = trimmed
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean);
    segments = parts.length >= 2 && parts.filter((p) => splitKeyValueLine(p) !== null).length >= 2
      ? parts
      : [trimmed];
  } else {
    segments = [trimmed];
  }

  const parsed: Array<{ key: string; value: string }> = [];
  let unmatchedPrefix: string[] = [];

  for (const segment of segments) {
    const kv = splitKeyValueLine(segment);
    if (kv) {
      if (unmatchedPrefix.length > 0 && parsed.length === 0) {
        parsed.push({ key: "", value: unmatchedPrefix.join("\n") });
        unmatchedPrefix = [];
      }
      parsed.push(kv);
    } else if (parsed.length > 0) {
      const prev = parsed[parsed.length - 1]!;
      prev.value = `${prev.value}\n${segment}`;
    } else {
      unmatchedPrefix.push(segment);
    }
  }

  const hasKeyValue = parsed.some((entry) => entry.key.length > 0);
  if (!hasKeyValue) {
    return [
      {
        questionId: "import_detail_1",
        questionTitle: "",
        answerText: trimmed.slice(0, 4000),
      },
    ];
  }

  return parsed.slice(0, 40).map((entry, idx) => ({
    questionId: `import_detail_${idx + 1}`,
    questionTitle: entry.key ? humanizeDetailKey(entry.key).slice(0, 240) : "",
    answerText: entry.value.slice(0, 4000),
  }));
}

export function suggestCsvMapping(headers: readonly string[]): Record<number, CrmImportColumnField> {
  const mapping: Record<number, CrmImportColumnField> = {};
  const used = new Set<CrmImportColumnField>();

  headers.forEach((header, index) => {
    const clean = header.trim();
    let matched: CrmImportColumnField = "skip";
    for (const candidate of HEADER_MATCHERS) {
      if (used.has(candidate.field)) continue;
      if (candidate.patterns.some((re) => re.test(clean))) {
        matched = candidate.field;
        used.add(candidate.field);
        break;
      }
    }
    mapping[index] = matched;
  });

  return mapping;
}

export function mapCsvRowsToImportPayload(
  rows: readonly string[][],
  mapping: Record<number, CrmImportColumnField>,
): CrmImportRow[] {
  const result: CrmImportRow[] = [];

  for (const row of rows) {
    const entry: CrmImportRow = {};
    for (const [colIdxStr, field] of Object.entries(mapping)) {
      if (field === "skip") continue;
      const idx = Number(colIdxStr);
      const raw = typeof row[idx] === "string" ? row[idx]!.trim() : "";
      if (!raw) continue;

      if (field === "amount") {
        entry.amount = normalizeAmount(raw);
      } else if (field === "name") {
        entry.name = raw.slice(0, 120);
      } else if (field === "phone") {
        entry.phone = raw.slice(0, 40);
      } else if (field === "email") {
        entry.email = raw.slice(0, 160);
      } else if (field === "company") {
        entry.company = raw.slice(0, 160);
      } else if (field === "address") {
        entry.address = entry.address ? `${entry.address}, ${raw}`.slice(0, 240) : raw.slice(0, 240);
      } else if (field === "title") {
        entry.title = raw.slice(0, 180);
      } else if (field === "deal_date") {
        entry.dealDate = parseImportedDealDate(raw) ?? raw.slice(0, 64);
      } else if (field === "source") {
        entry.source = raw.slice(0, 80);
      } else if (field === "details") {
        entry.details = entry.details ? `${entry.details}\n${raw}`.slice(0, 8000) : raw.slice(0, 8000);
      } else if (field === "notes") {
        entry.notes = entry.notes ? `${entry.notes}\n${raw}`.slice(0, 4000) : raw.slice(0, 4000);
      }
    }

    if (entry.name || entry.phone || entry.email || entry.title) {
      result.push(entry);
    }
  }

  return result;
}

function escapeCsvCell(value: unknown): string {
  const str = value === null || value === undefined ? "" : String(value);
  return `"${str.replace(/"/g, '""')}"`;
}

function formatCsvDealDate(iso: string): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const isUtcMidnight =
    date.getUTCHours() === 0 &&
    date.getUTCMinutes() === 0 &&
    date.getUTCSeconds() === 0 &&
    date.getUTCMilliseconds() === 0;
  if (isUtcMidnight) {
    return new Intl.DateTimeFormat("ru-RU", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      timeZone: "UTC",
    }).format(date);
  }
  return date.toLocaleString("ru-RU");
}

function formatDealDetailsForCsv(deal: CrmDeal): string {
  const items = deal.answers.items ?? [];
  if (items.length > 0) {
    return items
      .map((item) => {
        const title = item.questionTitle ? humanizeDetailKey(item.questionTitle) : "";
        return title ? `${title}: ${item.answerText}` : item.answerText;
      })
      .filter(Boolean)
      .join("\n");
  }
  const extracted = Object.entries(deal.answers.extractedData ?? {});
  if (extracted.length > 0) {
    return extracted
      .map(([key, value]) => `${humanizeDetailKey(key)}: ${value}`)
      .join("\n");
  }
  return "";
}

export function serializeDealsToCsv(
  deals: readonly CrmDeal[],
  stageNames: ReadonlyMap<string, string>,
): string {
  const header = [
    "Дата",
    "Название сделки",
    "Этап",
    "Сумма",
    "Валюта",
    "Имя контакта",
    "Телефон",
    "Email",
    "Компания",
    "Адрес",
    "Источник",
    "Метка источника",
    "Теги",
    "Причина отказа",
    "Детали заявки",
    "Заметка",
  ];

  const rows = deals.map((deal) => [
    formatCsvDealDate(deal.createdAt),
    deal.title,
    stageNames.get(deal.stageId) ?? "",
    deal.amount,
    deal.currency,
    deal.contact?.name ?? "",
    deal.contact?.phone ?? "",
    deal.contact?.email ?? "",
    deal.contact?.company ?? "",
    deal.contact?.address ?? "",
    deal.source,
    deal.sourceLabel ?? "",
    deal.tags.join(", "),
    deal.lostReason ?? "",
    formatDealDetailsForCsv(deal),
    deal.notes ?? "",
  ]);

  const body = [header, ...rows]
    .map((line) => line.map(escapeCsvCell).join(";"))
    .join("\r\n");

  return `\uFEFF${body}`;
}
