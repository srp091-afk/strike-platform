import assert from "node:assert/strict";

import { parseQuizSchema } from "@/lib/sites/quiz-schema";
import {
  DEFAULT_EXISTING_SHEET_NAME,
  DEFAULT_NEW_SHEET_NAME,
  SHEETS_APPS_SCRIPT,
  buildSheetsAppsScript,
  normalizeGoogleSheetsMode,
  normalizeSheetName,
} from "@/lib/sites/sheets-apps-script";

type MockSheet = {
  name: string;
  rows: unknown[][];
  getLastRow: () => number;
  getLastColumn: () => number;
  getRange: (row: number, col: number, numRows: number, numCols: number) => { getValues: () => unknown[][] };
  appendRow: (row: unknown[]) => void;
};

function makeSheet(name: string, initialRows: unknown[][] = []): MockSheet {
  const rows = initialRows.map((r) => [...r]);
  return {
    name,
    rows,
    getLastRow: () => rows.length,
    getLastColumn: () => rows.reduce((max, r) => Math.max(max, r.length), 0),
    getRange: (row, col, numRows, numCols) => ({
      getValues: () => {
        const out: unknown[][] = [];
        for (let r = row - 1; r < row - 1 + numRows; r += 1) {
          const line = rows[r] ?? [];
          out.push(Array.from({ length: numCols }, (_, c) => line[col - 1 + c] ?? ""));
        }
        return out;
      },
    }),
    appendRow: (row) => {
      rows.push([...row]);
    },
  };
}

function invokeGeneratedScript(
  scriptSource: string,
  sheetsByName: Map<string, MockSheet>,
  payload: Record<string, string>,
) {
  const SpreadsheetApp = {
    getActiveSpreadsheet: () => ({
      getSheetByName: (name: string) => sheetsByName.get(name) ?? null,
      insertSheet: (name: string) => {
        const created = makeSheet(name);
        sheetsByName.set(name, created);
        return created;
      },
    }),
  };
  const ContentService = {
    MimeType: { JSON: "application/json" },
    createTextOutput: (text: string) => ({
      _text: text,
      setMimeType() {
        return JSON.parse(this._text) as { ok: boolean; error?: string };
      },
    }),
  };

  const runner = new Function(
    "SpreadsheetApp",
    "ContentService",
    `${scriptSource}\nreturn function(event) { return doPost(event); };`,
  ) as (app: unknown, cs: unknown) => (event: { postData: { contents: string } }) => { ok: boolean; error?: string };

  const doPost = runner(SpreadsheetApp, ContentService);
  return doPost({ postData: { contents: JSON.stringify(payload) } });
}

const SAMPLE_PAYLOAD = {
  date: "09.12.2026, 19:00:00",
  site: "Квиз Ремонт",
  name: "Мария Соколова",
  phone: "+421 900 111 222",
  email: "maria@example.com",
  messenger: "Telegram",
  answers: "Площадь: 65 м²",
  files: "https://cdn.example.com/plan.pdf",
  fileUrl: "https://cdn.example.com/plan.pdf",
  bonus: "Чек-лист",
  utm: "utm_source=meta",
};

function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1. Normalization & quote/backslash escaping in SHEET_NAME
  {
    assert.equal(normalizeGoogleSheetsMode("existing_sheet"), "existing_sheet");
    assert.equal(normalizeGoogleSheetsMode("other"), "new_sheet");
    assert.equal(normalizeSheetName(undefined, "new_sheet"), DEFAULT_NEW_SHEET_NAME);
    assert.equal(normalizeSheetName("   ", "existing_sheet"), DEFAULT_EXISTING_SHEET_NAME);

    const trickyName = `Leads "2026" 'VIP' \\ Tab\n1`;
    const script = buildSheetsAppsScript({ mode: "new_sheet", sheetName: trickyName });
    const sheets = new Map<string, MockSheet>([["OtherTab", makeSheet("OtherTab", [["Keep"]])]]);
    const res = invokeGeneratedScript(script, sheets, SAMPLE_PAYLOAD);
    assert.equal(res.ok, true);

    const expectedTabName = `Leads "2026" 'VIP' \\ Tab 1`;
    const created = sheets.get(expectedTabName);
    assert.ok(created, "Created sheet with escaped name");
    assert.equal(created.rows.length, 2); // header + data row
    assert.equal(created.rows[1]?.[2], "Мария Соколова");
    assert.deepEqual(sheets.get("OtherTab")?.rows, [["Keep"]]);
    assert.ok(SHEETS_APPS_SCRIPT.includes(JSON.stringify(DEFAULT_NEW_SHEET_NAME)));
    pass("buildSheetsAppsScript escapes quotes/backslashes/newlines and new_sheet leaves other tabs untouched");
  }

  // 2. Existing sheet maps RU headers accurately and preserves unrelated columns as empty
  {
    const script = buildSheetsAppsScript({ mode: "existing_sheet", sheetName: "Рабочие лиды" });
    const sheets = new Map<string, MockSheet>([
      [
        "Рабочие лиды",
        makeSheet("Рабочие лиды", [
          ["Интерес", "ФИО", "Телеграм", "Номер клиента", "Почта", "Адрес", "Источник", "Ответы и комментарии", "Статус", "Файлы", "Дата"],
          ["Квартира", "Иван", "@ivan", "+79990001122", "i@ex.ru", "Москва", "Сайт", "Тест", "В работе", "", "01.12.2026"],
        ]),
      ],
    ]);

    const res = invokeGeneratedScript(script, sheets, SAMPLE_PAYLOAD);
    assert.equal(res.ok, true);
    const tab = sheets.get("Рабочие лиды")!;
    assert.equal(tab.rows.length, 3);
    assert.deepEqual(tab.rows[1], ["Квартира", "Иван", "@ivan", "+79990001122", "i@ex.ru", "Москва", "Сайт", "Тест", "В работе", "", "01.12.2026"]);
    assert.deepEqual(tab.rows[2], [
      "", // Интерес (чужая колонка не трогается)
      "Мария Соколова", // ФИО -> name
      "Telegram", // Телеграм -> messenger (НЕ телефон!)
      "+421 900 111 222", // Номер клиента -> phone
      "maria@example.com", // Почта -> email
      "", // Адрес (чужая колонка)
      "Квиз Ремонт", // Источник -> site
      "Площадь: 65 м²", // Ответы и комментарии -> answers
      "", // Статус (чужая колонка)
      "https://cdn.example.com/plan.pdf", // Файлы -> files
      "09.12.2026, 19:00:00", // Дата -> date
    ]);
    pass("existing_sheet maps RU headers dynamically and leaves foreign columns blank without shifting");
  }

  // 3. Existing sheet maps EN headers, handles empty target sheet, and rejects missing sheet safely
  {
    const enScript = buildSheetsAppsScript({ mode: "existing_sheet", sheetName: "Pipeline" });
    const enSheets = new Map<string, MockSheet>([
      ["Pipeline", makeSheet("Pipeline", [["Created", "Source", "Full Name", "Phone", "Mail", "Channel", "Q&A Details", "Files", "Owner"]])],
    ]);
    assert.equal(invokeGeneratedScript(enScript, enSheets, SAMPLE_PAYLOAD).ok, true);
    assert.deepEqual(enSheets.get("Pipeline")?.rows[1], [
      "09.12.2026, 19:00:00",
      "Квиз Ремонт",
      "Мария Соколова",
      "+421 900 111 222",
      "maria@example.com",
      "Telegram",
      "Площадь: 65 м²",
      "https://cdn.example.com/plan.pdf",
      "",
    ]);

    // Empty sheet in existing_sheet mode appends standard header + row
    const emptySheetMap = new Map<string, MockSheet>([["Pipeline", makeSheet("Pipeline")]]);
    assert.equal(invokeGeneratedScript(enScript, emptySheetMap, SAMPLE_PAYLOAD).ok, true);
    assert.equal(emptySheetMap.get("Pipeline")?.rows.length, 2);
    assert.equal(emptySheetMap.get("Pipeline")?.rows[0]?.[0], "Дата");

    // Missing sheet returns ok: false without inserting or writing into active/other sheets
    const wrongSheets = new Map<string, MockSheet>([["Лист1", makeSheet("Лист1", [["Дата", "Имя"]])]]);
    const missRes = invokeGeneratedScript(enScript, wrongSheets, SAMPLE_PAYLOAD);
    assert.equal(missRes.ok, false);
    assert.ok(missRes.error?.includes("Pipeline"));
    assert.equal(wrongSheets.get("Лист1")?.rows.length, 1);
    pass("existing_sheet handles EN headers, empty sheet fallback, and missing tab errors safely");
  }

  // 4. Schema persistence & backward compatibility
  {
    const parsedNew = parseQuizSchema({
      integrations: {
        googleSheets: {
          enabled: true,
          webhookUrl: "https://script.google.com/macros/s/abc/exec",
          mode: "existing_sheet",
          sheetName: "Лиды 2026",
        },
      },
    });
    assert.equal(parsedNew.integrations?.googleSheets?.mode, "existing_sheet");
    assert.equal(parsedNew.integrations?.googleSheets?.sheetName, "Лиды 2026");

    const parsedLegacy = parseQuizSchema({
      integrations: {
        googleSheets: {
          enabled: true,
          webhookUrl: "https://script.google.com/macros/s/old/exec",
        },
      },
    });
    assert.equal(parsedLegacy.integrations?.googleSheets?.enabled, true);
    assert.equal(parsedLegacy.integrations?.googleSheets?.mode, undefined);
    assert.equal(parsedLegacy.integrations?.googleSheets?.sheetName, undefined);
    pass("QuizSchema parses new Google Sheets mode/sheetName fields with full legacy compatibility");
  }

  console.log(`\nALL ${passed} SHEETS APPS SCRIPT TESTS PASSED`);
}

runTests();
