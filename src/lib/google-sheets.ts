import "server-only";

import { createSign } from "node:crypto";

const SHEETS_SCOPE = "https://www.googleapis.com/auth/spreadsheets";
const OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token";
const SHEETS_API_BASE = "https://sheets.googleapis.com/v4/spreadsheets";
const DEFAULT_TIMEOUT_MS = 10_000;
const TOKEN_TTL_MS = 50 * 60 * 1000;

export class GoogleSheetsError extends Error {
  status: number;

  constructor(message: string, status = 500) {
    super(message);
    this.name = "GoogleSheetsError";
    this.status = status;
  }
}

export type SpreadsheetMeta = {
  spreadsheetId: string;
  title: string;
  sheets: Array<{ sheetId: number; title: string }>;
};

export type SheetHeader = {
  column: string;
  label: string;
};

export type SheetCellUpdate = {
  row: number;
  col: string;
  value: string;
};

let cachedToken: { email: string; token: string; expiresAt: number } | null = null;

function stripWrappingQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

export function getGoogleSheetsServiceAccountEmail(): string | null {
  const raw = process.env.GOOGLE_SHEETS_SERVICE_ACCOUNT_EMAIL;
  if (!raw) return null;
  const email = stripWrappingQuotes(raw).trim();
  return email || null;
}

export function getGoogleSheetsCredentials(): { email: string; privateKey: string } | null {
  const email = getGoogleSheetsServiceAccountEmail();
  const rawKey = process.env.GOOGLE_SHEETS_PRIVATE_KEY;
  if (!email || !rawKey) return null;
  const privateKey = stripWrappingQuotes(rawKey).replace(/\\n/g, "\n").replace(/\r\n/g, "\n").trim();
  if (!privateKey) return null;
  return { email, privateKey };
}

export function isGoogleSheetsConfigured(): boolean {
  return getGoogleSheetsCredentials() !== null;
}

export function normalizePhone(raw: unknown): string {
  return String(raw ?? "").replace(/\D/g, "");
}

export function columnIndexToLetter(index: number): string {
  let n = index;
  let result = "";
  while (n >= 0) {
    result = String.fromCharCode((n % 26) + 65) + result;
    n = Math.floor(n / 26) - 1;
  }
  return result;
}

export function normalizeColumnLetter(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const upper = raw.trim().toUpperCase();
  return /^[A-Z]{1,3}$/.test(upper) ? upper : null;
}

export function escapeSheetTitle(title: string): string {
  return `'${title.replace(/'/g, "''")}'`;
}

export function extractSpreadsheetId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const urlMatch = /\/spreadsheets\/d\/([a-zA-Z0-9-_]{10,})/.exec(trimmed);
  if (urlMatch?.[1]) return urlMatch[1];
  if (/^[a-zA-Z0-9-_]{20,}$/.test(trimmed)) return trimmed;
  return null;
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function createSignedJwt(email: string, privateKey: string): string {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64UrlEncode(
    JSON.stringify({
      iss: email,
      scope: SHEETS_SCOPE,
      aud: OAUTH_TOKEN_URL,
      iat: now,
      exp: now + 3600,
    }),
  );
  const unsigned = `${header}.${payload}`;
  try {
    const signer = createSign("RSA-SHA256");
    signer.update(unsigned);
    signer.end();
    const signature = base64UrlEncode(signer.sign(privateKey));
    return `${unsigned}.${signature}`;
  } catch (error) {
    const message = error instanceof Error ? error.message : "невалидный приватный ключ";
    throw new GoogleSheetsError(`Ошибка подписи JWT Google Service Account: ${message}`, 500);
  }
}

async function getAccessToken(timeoutMs = DEFAULT_TIMEOUT_MS): Promise<{ token: string; email: string }> {
  const creds = getGoogleSheetsCredentials();
  if (!creds) {
    throw new GoogleSheetsError("Интеграция с Google Таблицами не настроена на сервере.", 503);
  }

  if (cachedToken && cachedToken.email === creds.email && Date.now() < cachedToken.expiresAt) {
    return { token: cachedToken.token, email: creds.email };
  }

  const assertion = createSignedJwt(creds.email, creds.privateKey);
  const body = new URLSearchParams({
    grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
    assertion,
  });

  const response = await fetch(OAUTH_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    signal: AbortSignal.timeout(timeoutMs),
  });

  const payload = (await response.json().catch(() => ({}))) as {
    access_token?: unknown;
    expires_in?: unknown;
    error_description?: unknown;
    error?: unknown;
  };

  if (!response.ok || typeof payload.access_token !== "string") {
    const detail =
      typeof payload.error_description === "string"
        ? payload.error_description
        : typeof payload.error === "string"
          ? payload.error
          : `HTTP ${response.status}`;
    throw new GoogleSheetsError(`Не удалось авторизоваться в Google API: ${detail}`, 502);
  }

  const expiresInSec = typeof payload.expires_in === "number" ? payload.expires_in : 3600;
  const ttlMs = Math.min(TOKEN_TTL_MS, Math.max(60_000, (expiresInSec - 300) * 1000));
  cachedToken = {
    email: creds.email,
    token: payload.access_token,
    expiresAt: Date.now() + ttlMs,
  };
  return { token: payload.access_token, email: creds.email };
}

async function sheetsRequest<T>(
  path: string,
  options: { method?: "GET" | "POST"; body?: unknown; timeoutMs?: number } = {},
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const { token, email } = await getAccessToken(timeoutMs);
  const response = await fetch(`${SHEETS_API_BASE}${path}`, {
    method: options.method ?? "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (response.status === 401) {
    cachedToken = null;
  }

  const json = (await response.json().catch(() => ({}))) as {
    error?: { code?: number; message?: string; status?: string };
  };

  if (!response.ok) {
    if (response.status === 403 || response.status === 404) {
      throw new GoogleSheetsError(
        `Нет доступа к таблице. Выдайте права «Редактор» для ${email} в настройках доступа Google Таблицы`,
        response.status,
      );
    }
    const detail = json.error?.message ?? `Google Sheets API HTTP ${response.status}`;
    throw new GoogleSheetsError(detail, response.status);
  }

  return json as T;
}

export async function getSpreadsheetMeta(
  spreadsheetId: string,
  options?: { timeoutMs?: number },
): Promise<SpreadsheetMeta> {
  const encodedId = encodeURIComponent(spreadsheetId);
  const data = await sheetsRequest<{
    spreadsheetId?: string;
    properties?: { title?: string };
    sheets?: Array<{ properties?: { sheetId?: number; title?: string } }>;
  }>(`/${encodedId}?fields=spreadsheetId,properties.title,sheets.properties(sheetId,title)`, {
    timeoutMs: options?.timeoutMs,
  });

  const sheets = (data.sheets ?? [])
    .map((sheet) => ({
      sheetId: Number(sheet.properties?.sheetId ?? 0),
      title: String(sheet.properties?.title ?? "").trim(),
    }))
    .filter((sheet) => sheet.title.length > 0);

  return {
    spreadsheetId: String(data.spreadsheetId ?? spreadsheetId),
    title: String(data.properties?.title ?? "Без названия"),
    sheets,
  };
}

export async function getSheetHeaders(
  spreadsheetId: string,
  sheetTitle: string,
  options?: { timeoutMs?: number },
): Promise<SheetHeader[]> {
  const encodedId = encodeURIComponent(spreadsheetId);
  const range = encodeURIComponent(`${escapeSheetTitle(sheetTitle)}!1:1`);
  const data = await sheetsRequest<{
    values?: unknown[][];
  }>(`/${encodedId}/values/${range}?majorDimension=ROWS&valueRenderOption=FORMATTED_VALUE`, {
    timeoutMs: options?.timeoutMs,
  });

  const row = Array.isArray(data.values?.[0]) ? data.values[0] : [];
  const headers: SheetHeader[] = [];
  for (let index = 0; index < row.length; index += 1) {
    const column = columnIndexToLetter(index);
    const title = String(row[index] ?? "").trim();
    headers.push({
      column,
      label: title ? `${column} — ${title}` : `${column} — (Без названия)`,
    });
  }
  return headers;
}

export async function readSheetColumns(
  spreadsheetId: string,
  sheetTitle: string,
  colLetters: string[],
  options?: { timeoutMs?: number },
): Promise<Record<string, string[]>> {
  const uniqueCols = Array.from(
    new Set(colLetters.map((col) => normalizeColumnLetter(col)).filter((col): col is string => col !== null)),
  );
  if (uniqueCols.length === 0) return {};

  const encodedId = encodeURIComponent(spreadsheetId);
  const escaped = escapeSheetTitle(sheetTitle);
  const params = new URLSearchParams({
    majorDimension: "COLUMNS",
    valueRenderOption: "FORMATTED_VALUE",
  });
  for (const col of uniqueCols) {
    params.append("ranges", `${escaped}!${col}:${col}`);
  }

  const data = await sheetsRequest<{
    valueRanges?: Array<{ range?: string; values?: unknown[][] }>;
  }>(`/${encodedId}/values:batchGet?${params.toString()}`, {
    timeoutMs: options?.timeoutMs,
  });

  const result: Record<string, string[]> = {};
  const valueRanges = data.valueRanges ?? [];
  for (let index = 0; index < uniqueCols.length; index += 1) {
    const col = uniqueCols[index];
    const columnValues = valueRanges[index]?.values?.[0];
    result[col] = Array.isArray(columnValues) ? columnValues.map((cell) => String(cell ?? "")) : [];
  }
  return result;
}

export async function batchUpdateCells(
  spreadsheetId: string,
  sheetTitle: string,
  updates: SheetCellUpdate[],
  options?: { timeoutMs?: number },
): Promise<number> {
  const escaped = escapeSheetTitle(sheetTitle);
  const data = updates
    .map((item) => {
      const col = normalizeColumnLetter(item.col);
      if (!col || !Number.isInteger(item.row) || item.row < 2) return null;
      return {
        range: `${escaped}!${col}${item.row}`,
        values: [[item.value]],
      };
    })
    .filter((entry): entry is { range: string; values: string[][] } => entry !== null);

  if (data.length === 0) return 0;

  const encodedId = encodeURIComponent(spreadsheetId);
  const response = await sheetsRequest<{ totalUpdatedCells?: number }>(`/${encodedId}/values:batchUpdate`, {
    method: "POST",
    body: {
      valueInputOption: "USER_ENTERED",
      data,
    },
    timeoutMs: options?.timeoutMs,
  });

  return Number(response.totalUpdatedCells ?? data.length);
}
