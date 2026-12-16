import { normalizeAmount } from "@/lib/crm/normalize";
import type { CrmDeal, CrmImportColumnField, CrmImportRow } from "@/lib/crm/types";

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
  { field: "phone", patterns: [/^(phone|tel|mobile|телефон|тел|номер|whatsapp|моб)/i] },
  { field: "email", patterns: [/^(e-?mail|почта|мейл)/i] },
  { field: "company", patterns: [/^(company|org|компания|организация|фирма)/i] },
  { field: "title", patterns: [/^(deal|title|сделка|название|проект|заявка)/i] },
  { field: "amount", patterns: [/^(amount|sum|budget|price|сумма|бюджет|чек|стоимость)/i] },
  { field: "source", patterns: [/^(source|channel|utm|источник|канал)/i] },
  { field: "notes", patterns: [/^(note|notes|comment|desc|заметк|коммент|описание)/i] },
  { field: "name", patterns: [/^(name|client|contact|фио|имя|клиент|контакт)/i] },
];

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
      } else if (field === "title") {
        entry.title = raw.slice(0, 180);
      } else if (field === "source") {
        entry.source = raw.slice(0, 80);
      } else if (field === "notes") {
        entry.notes = raw.slice(0, 4000);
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
    "Источник",
    "Метка источника",
    "Теги",
    "Причина отказа",
    "Заметка",
  ];

  const rows = deals.map((deal) => [
    deal.createdAt ? new Date(deal.createdAt).toLocaleString("ru-RU") : "",
    deal.title,
    stageNames.get(deal.stageId) ?? "",
    deal.amount,
    deal.currency,
    deal.contact?.name ?? "",
    deal.contact?.phone ?? "",
    deal.contact?.email ?? "",
    deal.contact?.company ?? "",
    deal.source,
    deal.sourceLabel ?? "",
    deal.tags.join(", "),
    deal.lostReason ?? "",
    deal.notes ?? "",
  ]);

  const body = [header, ...rows]
    .map((line) => line.map(escapeCsvCell).join(";"))
    .join("\r\n");

  return `\uFEFF${body}`;
}
