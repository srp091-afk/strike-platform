import { connection } from "next/server";

import { deniedStatus, getEffectiveUserId } from "@/lib/account-context";
import {
  extractSpreadsheetId,
  getSheetHeaders,
  getSpreadsheetMeta,
  GoogleSheetsError,
  isGoogleSheetsConfigured,
} from "@/lib/google-sheets";

export async function POST(request: Request) {
  await connection();
  try {
    await getEffectiveUserId();
    if (!isGoogleSheetsConfigured()) {
      return Response.json(
        { error: "Сервисный аккаунт Google Таблиц ещё не настроен администратором." },
        { status: 503, headers: { "Cache-Control": "no-store" } },
      );
    }

    const body = (await request.json().catch(() => ({}))) as {
      spreadsheetUrl?: unknown;
      sheetName?: unknown;
    };
    const spreadsheetUrl = typeof body.spreadsheetUrl === "string" ? body.spreadsheetUrl.trim() : "";
    const spreadsheetId = extractSpreadsheetId(spreadsheetUrl);
    if (!spreadsheetId) {
      return Response.json(
        { error: "Укажите корректную ссылку на Google Таблицу или её ID." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }

    const meta = await getSpreadsheetMeta(spreadsheetId);
    if (meta.sheets.length === 0) {
      return Response.json(
        { error: "В таблице не найдено ни одного листа." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }

    const requestedSheet = typeof body.sheetName === "string" ? body.sheetName.trim() : "";
    const matchedSheet = requestedSheet ? meta.sheets.find((sheet) => sheet.title === requestedSheet) : undefined;
    const selectedSheet = matchedSheet?.title ?? meta.sheets[0].title;
    const headers = await getSheetHeaders(meta.spreadsheetId, selectedSheet);

    return Response.json(
      {
        spreadsheetId: meta.spreadsheetId,
        title: meta.title,
        sheets: meta.sheets.map((sheet) => sheet.title),
        selectedSheet,
        headers,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    const status = error instanceof GoogleSheetsError ? error.status : deniedStatus(error);
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось загрузить Google Таблицу." },
      { status, headers: { "Cache-Control": "no-store" } },
    );
  }
}
