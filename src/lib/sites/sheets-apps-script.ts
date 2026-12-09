export type GoogleSheetsMode = "new_sheet" | "existing_sheet";

export const DEFAULT_NEW_SHEET_NAME = "Заявки STRIKE";
export const DEFAULT_EXISTING_SHEET_NAME = "Лист1";

export function normalizeGoogleSheetsMode(value: unknown): GoogleSheetsMode {
  return value === "existing_sheet" ? "existing_sheet" : "new_sheet";
}

export function normalizeSheetName(value: unknown, mode: GoogleSheetsMode): string {
  const fallback = mode === "existing_sheet" ? DEFAULT_EXISTING_SHEET_NAME : DEFAULT_NEW_SHEET_NAME;
  if (typeof value !== "string") return fallback;
  const cleaned = value.replace(/[\r\n\t]+/g, " ").trim().slice(0, 100);
  return cleaned || fallback;
}

/** Генерирует Google Apps Script для безопасной записи заявок в новый или действующий лист таблицы. */
export function buildSheetsAppsScript(options?: { mode?: GoogleSheetsMode; sheetName?: string }): string {
  const mode = normalizeGoogleSheetsMode(options?.mode);
  const sheetName = normalizeSheetName(options?.sheetName, mode);
  const serializedSheetName = JSON.stringify(sheetName);

  if (mode === "existing_sheet") {
    return `function doPost(e) {
  var SHEET_NAME = ${serializedSheetName};
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) {
    return ContentService.createTextOutput(
      JSON.stringify({ ok: false, error: 'Лист "' + SHEET_NAME + '" не найден в таблице' })
    ).setMimeType(ContentService.MimeType.JSON);
  }

  var data = JSON.parse(e.postData.contents);
  var lastCol = sheet.getLastColumn();
  var headers = lastCol > 0 ? sheet.getRange(1, 1, 1, lastCol).getValues()[0] : [];
  var hasHeaders = headers.some(function (cell) {
    return String(cell || '').trim() !== '';
  });

  if (sheet.getLastRow() === 0 || !hasHeaders) {
    sheet.appendRow(['Дата', 'Сайт', 'Имя', 'Телефон', 'Email', 'Мессенджер', 'Ответы квиза', 'Файлы', 'Бонус', 'UTM']);
    sheet.appendRow([
      data.date || '',
      data.site || '',
      data.name || '',
      data.phone || '',
      data.email || '',
      data.messenger || '',
      data.answers || '',
      data.files || data.fileUrl || '',
      data.bonus || '',
      data.utm || ''
    ]);
    return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
  }

  var row = headers.map(function (header) {
    return mapHeaderToValue(String(header || ''), data);
  });
  sheet.appendRow(row);
  return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
}

function mapHeaderToValue(header, data) {
  var h = header.toLowerCase().trim();
  if (!h) return '';
  if (h.indexOf('email') !== -1 || h.indexOf('e-mail') !== -1 || h.indexOf('почта') !== -1 || h.indexOf('mail') !== -1) {
    return data.email || '';
  }
  if (h.indexOf('мессенджер') !== -1 || h.indexOf('messenger') !== -1 || h.indexOf('канал') !== -1 || h.indexOf('channel') !== -1 || h.indexOf('telegram') !== -1 || h.indexOf('телеграм') !== -1 || h.indexOf('whatsapp') !== -1) {
    return data.messenger || '';
  }
  if (h.indexOf('телефон') !== -1 || h.indexOf('phone') !== -1 || h.indexOf('тел') !== -1 || h.indexOf('номер') !== -1) {
    return data.phone || '';
  }
  if (h.indexOf('дата') !== -1 || h.indexOf('date') !== -1 || h.indexOf('время') !== -1 || h.indexOf('time') !== -1 || h.indexOf('created') !== -1) {
    return data.date || '';
  }
  if (h.indexOf('ответы') !== -1 || h.indexOf('детали') !== -1 || h.indexOf('q&a') !== -1 || h.indexOf('заявк') !== -1 || h.indexOf('комментар') !== -1 || h.indexOf('details') !== -1 || h.indexOf('answers') !== -1 || h.indexOf('notes') !== -1) {
    return data.answers || '';
  }
  if (h.indexOf('сайт') !== -1 || h.indexOf('site') !== -1 || h.indexOf('источник') !== -1 || h.indexOf('source') !== -1 || h.indexOf('квиз') !== -1) {
    return data.site || '';
  }
  if (h.indexOf('имя') !== -1 || h.indexOf('name') !== -1 || h.indexOf('клиент') !== -1 || h.indexOf('фио') !== -1) {
    return data.name || '';
  }
  if (h.indexOf('файл') !== -1 || h.indexOf('file') !== -1 || h.indexOf('вложен') !== -1) {
    return data.files || data.fileUrl || '';
  }
  if (h.indexOf('бонус') !== -1 || h.indexOf('bonus') !== -1) {
    return data.bonus || '';
  }
  if (h.indexOf('utm') !== -1) {
    return data.utm || '';
  }
  return '';
}`;
  }

  return `function doPost(e) {
  var SHEET_NAME = ${serializedSheetName};
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(SHEET_NAME) || ss.insertSheet(SHEET_NAME);
  var data = JSON.parse(e.postData.contents);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(['Дата', 'Сайт', 'Имя', 'Телефон', 'Email', 'Мессенджер', 'Ответы квиза', 'Файлы', 'Бонус', 'UTM']);
  }
  sheet.appendRow([
    data.date || '',
    data.site || '',
    data.name || '',
    data.phone || '',
    data.email || '',
    data.messenger || '',
    data.answers || '',
    data.files || data.fileUrl || '',
    data.bonus || '',
    data.utm || ''
  ]);
  return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
}`;
}

/** Скрипт по умолчанию для нового отдельного листа («Заявки STRIKE»). */
export const SHEETS_APPS_SCRIPT = buildSheetsAppsScript({
  mode: "new_sheet",
  sheetName: DEFAULT_NEW_SHEET_NAME,
});
