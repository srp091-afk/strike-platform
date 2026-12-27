import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  createDealCore,
  ensureDefaultPipelineCore,
  findOrCreateContactCore,
  importDealsBatchCore,
  ingestLeadToCrmCore,
  listDealsCore,
  syncLegacyLeadsToDealsCore,
  updateDealCore,
} from "@/lib/crm/core";
import {
  detectCsvDelimiter,
  humanizeDetailKey,
  mapCsvRowsToImportPayload,
  parseCsvText,
  parseImportedDealDate,
  parseImportedDealDetails,
  serializeDealsToCsv,
  suggestCsvMapping,
} from "@/lib/crm/csv";
import { formatDealDate } from "@/lib/i18n";
import {
  buildContactsSearchOr,
  buildDealsSearchOr,
  computeStageStatsAndKpi,
  computeStageTransition,
  escapeCrmIlikeTerm,
  formatMoney,
  normalizeEmail,
  normalizePhone,
} from "@/lib/crm/normalize";
import { DEFAULT_PIPELINE_STAGES } from "@/lib/crm/types";

type Row = Record<string, unknown>;

function createStatefulMockSupabase(initial?: Partial<Record<string, Row[]>>) {
  const db: Record<string, Row[]> = {
    crm_pipelines: [...(initial?.crm_pipelines ?? [])],
    crm_stages: [...(initial?.crm_stages ?? [])],
    crm_contacts: [...(initial?.crm_contacts ?? [])],
    crm_deals: [...(initial?.crm_deals ?? [])],
    site_submissions: [...(initial?.site_submissions ?? [])],
  };
  let seq = 1;
  const nextUuid = () => {
    const hex = String(seq++).padStart(12, "0");
    return `00000000-0000-4000-8000-${hex}`;
  };

  const client = {
    from(table: string) {
      let mode: "select" | "insert" | "update" | "delete" = "select";
      let payload: Row | Row[] | null = null;
      let selectCols = "*";
      const filters: Array<(row: Row) => boolean> = [];
      const orders: Array<{ col: string; asc: boolean }> = [];
      let limitVal: number | null = null;
      let rangeVal: [number, number] | null = null;
      let singleMode: "single" | "maybeSingle" | null = null;

      const applyFilters = (rows: Row[]) =>
        rows.filter((row) => filters.every((fn) => fn(row)));

      const hydrateRow = (row: Row) => {
        const copy: Row = { ...row };
        if (table === "crm_deals" && selectCols.includes("contact:crm_contacts")) {
          const contactId = typeof copy.contact_id === "string" ? copy.contact_id : null;
          copy.contact = contactId
            ? db.crm_contacts.find((c) => c.id === contactId) ?? null
            : null;
        }
        return copy;
      };

      const execute = async (): Promise<{ data: unknown; error: { message: string; code?: string } | null }> => {
        const tableRows = db[table] ?? (db[table] = []);

        if (mode === "insert") {
          const items = Array.isArray(payload) ? payload : payload ? [payload] : [];
          const inserted: Row[] = [];
          for (const item of items) {
            if (
              table === "crm_deals" &&
              typeof item.legacy_lead_id === "string" &&
              tableRows.some(
                (r) => r.user_id === item.user_id && r.legacy_lead_id === item.legacy_lead_id,
              )
            ) {
              return {
                data: null,
                error: { message: "duplicate key value violates unique constraint", code: "23505" },
              };
            }
            const row: Row = {
              id: typeof item.id === "string" ? item.id : nextUuid(),
              created_at: typeof item.created_at === "string" ? item.created_at : new Date().toISOString(),
              updated_at: typeof item.updated_at === "string" ? item.updated_at : new Date().toISOString(),
              ...item,
            };
            tableRows.push(row);
            inserted.push(hydrateRow(row));
          }
          if (singleMode === "single") return { data: inserted[0] ?? null, error: null };
          if (singleMode === "maybeSingle") return { data: inserted[0] ?? null, error: null };
          return { data: inserted, error: null };
        }

        if (mode === "update") {
          const matched = applyFilters(tableRows);
          const updated: Row[] = [];
          for (const row of matched) {
            Object.assign(row, payload ?? {});
            updated.push(hydrateRow(row));
          }
          if (singleMode === "maybeSingle" || singleMode === "single") {
            return { data: updated[0] ?? null, error: null };
          }
          return { data: updated, error: null };
        }

        if (mode === "delete") {
          const matched = new Set(applyFilters(tableRows));
          const removed = tableRows.filter((row) => matched.has(row)).map(hydrateRow);
          db[table] = tableRows.filter((row) => !matched.has(row));
          if (singleMode === "maybeSingle" || singleMode === "single") {
            return { data: removed[0] ?? null, error: null };
          }
          return { data: removed, error: null };
        }

        let rows = applyFilters(tableRows).map(hydrateRow);
        for (const ord of [...orders].reverse()) {
          rows = [...rows].sort((a, b) => {
            const av = a[ord.col];
            const bv = b[ord.col];
            const cmp =
              typeof av === "number" && typeof bv === "number"
                ? av - bv
                : String(av ?? "").localeCompare(String(bv ?? ""));
            return ord.asc ? cmp : -cmp;
          });
        }
        if (rangeVal !== null) rows = rows.slice(rangeVal[0], rangeVal[1] + 1);
        else if (limitVal !== null) rows = rows.slice(0, limitVal);
        if (singleMode === "single") return { data: rows[0] ?? null, error: null };
        if (singleMode === "maybeSingle") return { data: rows[0] ?? null, error: null };
        return { data: rows, error: null };
      };

      const builder: Record<string, unknown> = {
        select(cols = "*") {
          selectCols = cols;
          return builder;
        },
        insert(data: Row | Row[]) {
          mode = "insert";
          payload = data;
          return builder;
        },
        update(data: Row) {
          mode = "update";
          payload = data;
          return builder;
        },
        delete() {
          mode = "delete";
          return builder;
        },
        eq(col: string, val: unknown) {
          filters.push((row) => row[col] === val);
          return builder;
        },
        ilike(col: string, pattern: string) {
          const escaped = pattern
            .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
            .replace(/\\\\%/g, "%")
            .replace(/\\\\_/g, "_")
            .replace(/%/g, ".*")
            .replace(/_/g, ".");
          const re = new RegExp(`^${escaped}$`, "i");
          filters.push((row) => typeof row[col] === "string" && re.test(row[col]));
          return builder;
        },
        in(col: string, vals: unknown[]) {
          filters.push((row) => vals.includes(row[col]));
          return builder;
        },
        is(col: string, val: unknown) {
          filters.push((row) => (val === null ? row[col] === null || row[col] === undefined : row[col] === val));
          return builder;
        },
        lt(col: string, val: string) {
          filters.push((row) => typeof row[col] === "string" && row[col] < val);
          return builder;
        },
        gte(col: string, val: string) {
          filters.push((row) => typeof row[col] === "string" && row[col] >= val);
          return builder;
        },
        lte(col: string, val: string) {
          filters.push((row) => typeof row[col] === "string" && row[col] <= val);
          return builder;
        },
        not(col: string, op: string, val: unknown) {
          if (op === "is" && val === null) {
            filters.push((row) => row[col] !== null && row[col] !== undefined);
          }
          return builder;
        },
        order(col: string, opts?: { ascending?: boolean }) {
          orders.push({ col, asc: opts?.ascending !== false });
          return builder;
        },
        limit(val: number) {
          limitVal = val;
          return builder;
        },
        range(from: number, to: number) {
          rangeVal = [from, to];
          return builder;
        },
        single() {
          singleMode = "single";
          return execute();
        },
        maybeSingle() {
          singleMode = "maybeSingle";
          return execute();
        },
        then(onFulfilled: (val: unknown) => unknown, onRejected?: (err: unknown) => unknown) {
          return execute().then(onFulfilled, onRejected);
        },
      };

      return builder;
    },
  };

  return {
    supabase: client as unknown as SupabaseClient,
    db,
  };
}

const USER_ID = "11111111-1111-4111-8111-111111111111";
const LEGACY_1 = "22222222-2222-4222-8222-222222222222";
const LEGACY_2 = "33333333-3333-4333-8333-333333333333";

async function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1. Phone/email normalization & contact deduplication
  {
    assert.equal(normalizePhone("+7 (999) 123-45-67"), "79991234567");
    assert.equal(normalizePhone("123"), null);
    assert.equal(normalizeEmail("  Ivan@Example.COM "), "ivan@example.com");
    assert.equal(normalizeEmail("invalid-email"), null);

    const { supabase, db } = createStatefulMockSupabase();
    const first = await findOrCreateContactCore(supabase, USER_ID, {
      name: "",
      phone: "+7 (999) 111-22-33",
    });
    assert.equal(first.created, true);
    assert.ok(first.contact);
    assert.equal(first.contact.phoneNormalized, "79991112233");

    // Second call with same phone (different formatting) + email + name -> deduplicates & backfills
    const second = await findOrCreateContactCore(supabase, USER_ID, {
      name: "Иван Петров",
      phone: "79991112233",
      email: "IVAN@company.ru",
      company: "Acme",
    });
    assert.equal(second.created, false);
    assert.equal(second.contact?.id, first.contact.id);
    assert.equal(second.contact?.emailNormalized, "ivan@company.ru");
    assert.equal(second.contact?.company, "Acme");
    assert.equal(db.crm_contacts.length, 1);

    // Match by email when phone is missing
    const third = await findOrCreateContactCore(supabase, USER_ID, {
      email: "  ivan@company.ru ",
    });
    assert.equal(third.created, false);
    assert.equal(third.contact?.id, first.contact.id);
    assert.equal(db.crm_contacts.length, 1);
    pass("normalizes phone/email and deduplicates contacts with missing-field backfill");
  }

  // 2. Default pipeline creation & idempotent legacy site_submissions migration
  {
    const { supabase, db } = createStatefulMockSupabase({
      site_submissions: [
        {
          id: LEGACY_1,
          user_id: USER_ID,
          site_id: "44444444-4444-4444-8444-444444444444",
          site_type: "quiz",
          source_type: "site",
          source_title: "Квиз Ремонт",
          contact_name: "Анна",
          contact_phone: "+7 900 555-00-11",
          contact_email: "anna@test.ru",
          preferred_messenger: "whatsapp",
          answers: [{ questionTitle: "Бюджет", answerText: "500к" }],
          calculated_result: null,
          utm_params: { utm_source: "google" },
          bonus_title: "Скидка 10%",
          page_url: "https://example.com",
          status: "new",
          deal_amount: 500000,
          notes: "Срочно",
          created_at: "2026-12-01T10:00:00.000Z",
          updated_at: "2026-12-01T10:00:00.000Z",
        },
        {
          id: LEGACY_2,
          user_id: USER_ID,
          site_id: null,
          site_type: "voice",
          source_type: "voice",
          source_title: "Голосовой агент: Demo",
          contact_name: "Анна",
          contact_phone: "79005550011",
          contact_email: null,
          preferred_messenger: null,
          answers: [],
          calculated_result: null,
          utm_params: {},
          bonus_title: null,
          page_url: null,
          status: "won",
          deal_amount: 120000,
          notes: null,
          created_at: "2026-12-02T12:00:00.000Z",
          updated_at: "2026-12-03T12:00:00.000Z",
        },
      ],
    });

    const firstInit = await ensureDefaultPipelineCore(supabase, USER_ID);
    assert.equal(firstInit.created, true);
    assert.equal(firstInit.defaultPipeline.name, "Основные продажи");
    assert.equal(firstInit.defaultPipeline.stages.length, DEFAULT_PIPELINE_STAGES.length);
    assert.equal(db.crm_deals.length, 2);
    assert.equal(db.crm_contacts.length, 1);

    const wonStage = firstInit.defaultPipeline.stages.find((s) => s.stageType === "won")!;
    const deal2 = db.crm_deals.find((d) => d.legacy_lead_id === LEGACY_2)!;
    assert.equal(deal2.stage_id, wonStage.id);
    assert.equal(deal2.source, "voice_agent");
    assert.equal(deal2.currency, "USD");
    assert.ok(deal2.closed_at);

    // Verify ingestLeadToCrmCore defaults new leads to USD when currency is omitted
    const ingestedUsd = await ingestLeadToCrmCore(supabase, {
      userId: USER_ID,
      name: "Лид без валюты",
      phone: "+7 900 777-88-99",
      source: "site",
      amount: 250,
    });
    assert.ok(ingestedUsd.dealId);
    const ingestedRow = db.crm_deals.find((d) => d.id === ingestedUsd.dealId);
    assert.equal(ingestedRow?.currency, "USD");
    const dbCountAfterIngest = db.crm_deals.length;

    // Re-running legacy sync must be completely idempotent
    const secondSync = await syncLegacyLeadsToDealsCore(
      supabase,
      USER_ID,
      firstInit.defaultPipeline,
    );
    assert.equal(secondSync.synced, 0);
    assert.equal(secondSync.skipped, 2);
    assert.equal(db.crm_deals.length, dbCountAfterIngest);
    pass("creates default pipeline and migrates legacy site_submissions idempotently without duplicates");
  }

  // 3. Stage transitions: won / lost set closed_at & lost_reason, returning to active clears both
  {
    const tLost = computeStageTransition("lost", {
      requestedLostReason: "Дорого",
      nowIso: "2026-12-10T10:00:00.000Z",
    });
    assert.equal(tLost.closed_at, "2026-12-10T10:00:00.000Z");
    assert.equal(tLost.lost_reason, "Дорого");

    const tWon = computeStageTransition("won", {
      requestedLostReason: "ignored",
      nowIso: "2026-12-11T10:00:00.000Z",
    });
    assert.equal(tWon.closed_at, "2026-12-11T10:00:00.000Z");
    assert.equal(tWon.lost_reason, null);

    const tActive = computeStageTransition("active", {
      currentClosedAt: "2026-12-11T10:00:00.000Z",
      currentLostReason: "Дорого",
    });
    assert.equal(tActive.closed_at, null);
    assert.equal(tActive.lost_reason, null);

    const { supabase } = createStatefulMockSupabase();
    const { defaultPipeline } = await ensureDefaultPipelineCore(supabase, USER_ID, {
      skipLegacySync: true,
    });
    const activeStage = defaultPipeline.stages.find((s) => s.stageType === "active")!;
    const lostStage = defaultPipeline.stages.find((s) => s.stageType === "lost")!;
    const dealId = "55555555-5555-4555-8555-555555555555";
    await supabase.from("crm_deals").insert({
      id: dealId,
      user_id: USER_ID,
      pipeline_id: defaultPipeline.id,
      stage_id: activeStage.id,
      title: "Тестовая сделка",
      amount: 1000,
      currency: "USD",
    });

    const movedToLost = await updateDealCore(supabase, USER_ID, dealId, {
      stageId: lostStage.id,
      lostReason: "Не отвечает",
    });
    assert.ok(movedToLost?.closedAt);
    assert.equal(movedToLost?.lostReason, "Не отвечает");

    const movedBackToActive = await updateDealCore(supabase, USER_ID, dealId, {
      stageId: activeStage.id,
    });
    assert.equal(movedBackToActive?.closedAt, null);
    assert.equal(movedBackToActive?.lostReason, null);
    pass("computes closed_at and lost_reason across active/won/lost transitions");
  }

  // 4. CSV parsing, delimiter detection, mapping & serialization
  {
    const semiCsv = '\uFEFFИмя;Телефон;Сумма;Заметка\r\n"Иван; Иванов";+7 999 000-11-22;"12 500,50";"Перезвонить ""завтра"""\r\n;;;\r\nМария;+79001112233;3000;Ок';
    assert.equal(detectCsvDelimiter(semiCsv), ";");
    const parsedSemi = parseCsvText(semiCsv);
    assert.deepEqual(parsedSemi.headers, ["Имя", "Телефон", "Сумма", "Заметка"]);
    assert.equal(parsedSemi.rows.length, 2);
    assert.equal(parsedSemi.rows[0]![0], "Иван; Иванов");
    assert.equal(parsedSemi.rows[0]![3], 'Перезвонить "завтра"');

    const commaCsv = 'Name,Phone,Email,Deal Title,Budget\nAlice,+15550001122,alice@acme.io,"Enterprise, Plan",4500';
    assert.equal(detectCsvDelimiter(commaCsv), ",");
    const parsedComma = parseCsvText(commaCsv);
    const mapping = suggestCsvMapping(parsedComma.headers);
    assert.equal(mapping[0], "name");
    assert.equal(mapping[1], "phone");
    assert.equal(mapping[2], "email");
    assert.equal(mapping[3], "title");
    assert.equal(mapping[4], "amount");

    const rows = mapCsvRowsToImportPayload(parsedComma.rows, mapping);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.amount, 4500);
    assert.equal(rows[0]!.title, "Enterprise, Plan");

    const stageNames = new Map([["s1", "Новая"]]);
    const csvOut = serializeDealsToCsv(
      [
        {
          id: "d1",
          userId: USER_ID,
          pipelineId: "p1",
          stageId: "s1",
          contactId: "c1",
          legacyLeadId: null,
          title: 'Сделка "VIP"',
          amount: 1500,
          currency: "USD",
          position: 0,
          source: "manual",
          sourceLabel: null,
          utm: {},
          answers: {},
          notes: "Заметка",
          tags: ["VIP"],
          lostReason: null,
          closedAt: null,
          nextTaskAt: null,
          conversationId: null,
          ownerId: null,
          ownerName: null,
          customFields: {},
          createdAt: "2026-12-16T10:00:00.000Z",
          updatedAt: "2026-12-16T10:00:00.000Z",
          contact: {
            id: "c1",
            userId: USER_ID,
            name: "Алиса",
            phone: "+15550001122",
            phoneNormalized: "15550001122",
            email: "a@b.c",
            emailNormalized: "a@b.c",
            company: "Acme",
            address: "Bratislava, Hlavná 1",
            telegramHandle: null,
            instagramHandle: null,
            tags: [],
            customFields: {},
            createdAt: "2026-12-16T10:00:00.000Z",
            updatedAt: "2026-12-16T10:00:00.000Z",
          },
        },
      ],
      stageNames,
    );
    assert.ok(csvOut.startsWith("\uFEFF"));
    assert.ok(csvOut.includes('"Сделка ""VIP"""'));
    assert.ok(csvOut.includes('"Адрес"'));
    assert.ok(csvOut.includes('"Детали заявки"'));
    assert.ok(csvOut.includes('"Bratislava, Hlavná 1"'));
    pass("parses , and ; CSV files with quotes, skips blank rows, maps fields, and exports BOM CSV");
  }

  // 4b. Import date/details parsers, bilingual auto-mapping, formatDealDate & batch import
  {
    // parseImportedDealDate
    assert.equal(parseImportedDealDate(45952), "2025-10-22T00:00:00.000Z");
    assert.equal(parseImportedDealDate("45952"), "2025-10-22T00:00:00.000Z");
    const withTime = parseImportedDealDate(45952.475);
    assert.ok(withTime && withTime.startsWith("2025-10-22T11:24:"));
    assert.equal(parseImportedDealDate(new Date("2025-12-22T11:25:00.000Z")), "2025-12-22T11:25:00.000Z");
    assert.equal(parseImportedDealDate("15.10.2025"), "2025-10-15T00:00:00.000Z");
    assert.equal(parseImportedDealDate("15.10.2025 14:35"), "2025-10-15T14:35:00.000Z");
    assert.equal(parseImportedDealDate("15/10/2025"), "2025-10-15T00:00:00.000Z");
    assert.equal(parseImportedDealDate("2025-12-22"), "2025-12-22T00:00:00.000Z");
    assert.equal(parseImportedDealDate("2025-12-22T11:25:00Z"), "2025-12-22T11:25:00.000Z");
    assert.equal(parseImportedDealDate("31.02.2025"), null);
    assert.equal(parseImportedDealDate("not-a-date"), null);
    assert.equal(parseImportedDealDate(""), null);
    assert.equal(parseImportedDealDate(null), null);

    // formatDealDate omits 00:00 for UTC midnight and shows time when present
    const dateOnlyRu = formatDealDate("2025-10-15T00:00:00.000Z", "ru");
    assert.ok(!dateOnlyRu.includes("00:00"), `Expected no 00:00 in "${dateOnlyRu}"`);
    assert.ok(dateOnlyRu.includes("2025"));
    const dateOnlyEn = formatDealDate("2025-10-15T00:00:00.000Z", "en");
    assert.ok(dateOnlyEn.includes("Oct") && dateOnlyEn.includes("15") && !dateOnlyEn.includes("00:00"));
    const dateTimeSk = formatDealDate("2025-12-22T11:25:00.000Z", "sk");
    assert.ok(dateTimeSk.includes("2025") && dateTimeSk.includes(":"));

    // humanizeDetailKey & parseImportedDealDetails
    assert.equal(humanizeDetailKey("aký_rozsah_prác_potrebujete"), "Aký rozsah prác potrebujete");
    const qaItems = parseImportedDealDetails(
      "aký_rozsah_prác_potrebujete: Rekonštrukcia kúpeľne\nplocha_m2: 65 m²\nPoznámka: https://example.com/plan",
    );
    assert.equal(qaItems.length, 3);
    assert.equal(qaItems[0]!.questionTitle, "Aký rozsah prác potrebujete");
    assert.equal(qaItems[0]!.answerText, "Rekonštrukcia kúpeľne");
    assert.equal(qaItems[1]!.questionTitle, "Plocha m2");
    assert.equal(qaItems[1]!.answerText, "65 m²");
    assert.equal(qaItems[2]!.answerText, "https://example.com/plan");

    const pipeItems = parseImportedDealDetails("Rozpočet: 10000€ | Termín: Jeseň 2026");
    assert.equal(pipeItems.length, 2);
    assert.equal(pipeItems[0]!.questionTitle, "Rozpočet");
    assert.equal(pipeItems[1]!.answerText, "Jeseň 2026");

    const semiItems = parseImportedDealDetails("Город: Братислава; Площадь: 80 м2");
    assert.equal(semiItems.length, 2);
    assert.equal(semiItems[0]!.questionTitle, "Город");

    const plainItems = parseImportedDealDetails("Клиент просит перезвонить после 18:00");
    assert.equal(plainItems.length, 1);
    assert.equal(plainItems[0]!.questionTitle, "");
    assert.equal(plainItems[0]!.answerText, "Клиент просит перезвонить после 18:00");

    assert.deepEqual(parseImportedDealDetails("   "), []);

    // Auto-mapping for ru / en / sk / bilingual headers
    const mappedRuEn = suggestCsvMapping([
      "Дата (Date)",
      "Имя (Name)",
      "Телефон",
      "Адрес (Address)",
      "Детали заявки (Q&A)",
    ]);
    assert.equal(mappedRuEn[0], "deal_date");
    assert.equal(mappedRuEn[1], "name");
    assert.equal(mappedRuEn[2], "phone");
    assert.equal(mappedRuEn[3], "address");
    assert.equal(mappedRuEn[4], "details");

    const mappedSk = suggestCsvMapping(["Dátum", "Kraj", "Detaily", "E-mail"]);
    assert.equal(mappedSk[0], "deal_date");
    assert.equal(mappedSk[1], "address");
    assert.equal(mappedSk[2], "details");
    assert.equal(mappedSk[3], "email");

    // Batch import persists created_at, address (including backfill), answers.items, and deal_created activity
    const { supabase, db } = createStatefulMockSupabase();
    const { defaultPipeline } = await ensureDefaultPipelineCore(supabase, USER_ID, {
      skipLegacySync: true,
    });
    const firstStage = defaultPipeline.stages.find((s) => s.stageType === "active")!;
    const existing = await findOrCreateContactCore(supabase, USER_ID, {
      name: "Ján Novák",
      phone: "+421900111222",
    });
    assert.equal(existing.created, true);

    const importRes = await importDealsBatchCore(supabase, USER_ID, {
      pipelineId: defaultPipeline.id,
      stageId: firstStage.id,
      currency: "EUR",
      rows: [
        {
          name: "Ján Novák",
          phone: "+421 900 111 222",
          address: "Bratislava, Staré Mesto",
          dealDate: "15.10.2025",
          details: "aký_rozsah_prác_potrebujete: Kúpeľňa na kľúč\ntermín: O mesiac",
        },
        {
          name: "Mária Kováčová",
          phone: "+421900333444",
          address: "Košice",
          dealDate: "45952",
          details: "Потребуется замер в субботу",
        },
      ],
    });
    assert.equal(importRes.created, 2);
    assert.equal(importRes.contactsLinked, 1);
    assert.equal(importRes.contactsCreated, 1);

    const dealsRows = db.crm_deals ?? [];
    assert.equal(dealsRows.length, 2);
    const janDeal = dealsRows.find((d) => String(d.title).includes("Ján"))!;
    const mariaDeal = dealsRows.find((d) => String(d.title).includes("Mária"))!;
    assert.equal(janDeal.created_at, "2025-10-15T00:00:00.000Z");
    assert.equal(mariaDeal.created_at, "2025-10-22T00:00:00.000Z");
    const janAnswers = janDeal.answers as { items: Array<{ questionTitle: string; answerText: string }> };
    assert.equal(janAnswers.items.length, 2);
    assert.equal(janAnswers.items[0]!.questionTitle, "Aký rozsah prác potrebujete");

    // Existing contact backfilled with address
    const janContact = (db.crm_contacts ?? []).find((c) => c.id === existing.contact!.id)!;
    assert.equal(janContact.address, "Bratislava, Staré Mesto");

    // deal_created activities synced to imported deal dates
    const activities = db.crm_activities ?? [];
    const janAct = activities.find((a) => a.deal_id === janDeal.id && a.type === "deal_created")!;
    assert.equal(janAct.created_at, "2025-10-15T00:00:00.000Z");
    pass("parses deal dates, Q&A details, auto-maps bilingual/Slovak headers, and batch-imports with timeline sync");
  }

  // 5. Server search escaping & stageStats / KPI calculation
  {
    assert.equal(escapeCrmIlikeTerm('100%_test, (VIP)"'), "100\\%\\_test VIP");
    const contactOr = buildContactsSearchOr("+7 (999) 123-45-67");
    assert.ok(contactOr.includes("phone_normalized.ilike.%79991234567%"));
    const dealsOr = buildDealsSearchOr("50%_off, (test)", [LEGACY_1]);
    assert.ok(dealsOr.includes("title.ilike.%50\\%\\_off test%"));
    assert.ok(dealsOr.includes(`contact_id.in.(${LEGACY_1})`));

    const stages = DEFAULT_PIPELINE_STAGES.map((s, idx) => ({
      id: `stage-${idx}`,
      userId: USER_ID,
      pipelineId: "p1",
      name: s.name,
      color: s.color,
      stageType: s.stageType,
      position: s.position,
      createdAt: "",
    }));

    const { stageStats, kpi } = computeStageStatsAndKpi(
      [
        { stage_id: "stage-0", amount: 100.5 },
        { stage_id: "stage-0", amount: "200.25" },
        { stage_id: "stage-1", amount: 500 },
        { stage_id: "stage-4", amount: 1200 },
        { stage_id: "stage-5", amount: 300 },
      ],
      stages,
    );

    assert.deepEqual(stageStats["stage-0"], { count: 2, totalAmount: 300.75 });
    assert.deepEqual(stageStats["stage-1"], { count: 1, totalAmount: 500 });
    assert.equal(kpi.totalActiveCount, 3);
    assert.equal(kpi.totalActiveAmount, 800.75);
    assert.equal(kpi.newCount, 2);
    assert.equal(kpi.inProgressCount, 1);
    assert.equal(kpi.wonCount, 1);
    assert.equal(kpi.wonAmount, 1200);
    assert.equal(kpi.lostCount, 1);
    pass("escapes special characters in search builders and aggregates stageStats and KPI accurately");
  }

  // 6. Status filters (open / won / lost / all) with counts & 1-click reopen clearing closed_at/lost_reason
  {
    const { supabase, db } = createStatefulMockSupabase();
    const { defaultPipeline } = await ensureDefaultPipelineCore(supabase, USER_ID, {
      skipLegacySync: true,
    });
    const activeStage = defaultPipeline.stages.find((s) => s.stageType === "active")!;
    const wonStage = defaultPipeline.stages.find((s) => s.stageType === "won")!;
    const lostStage = defaultPipeline.stages.find((s) => s.stageType === "lost")!;
    const ACTOR_1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const ACTOR_2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

    const dOpen1 = await createDealCore(supabase, USER_ID, {
      pipelineId: defaultPipeline.id,
      stageId: activeStage.id,
      title: "Активная 1",
      amount: 500,
      source: "site",
      ownerId: ACTOR_1,
    });
    const dOpen2 = await createDealCore(supabase, USER_ID, {
      pipelineId: defaultPipeline.id,
      stageId: activeStage.id,
      title: "Активная 2",
      amount: 700,
      source: "manual",
      ownerId: ACTOR_2,
    });
    const dWon = await createDealCore(supabase, USER_ID, {
      pipelineId: defaultPipeline.id,
      stageId: activeStage.id,
      title: "Выигранная",
      amount: 1500,
      source: "site",
      ownerId: ACTOR_1,
    });
    await updateDealCore(supabase, USER_ID, dWon.id, { stageId: wonStage.id });

    const dLost = await createDealCore(supabase, USER_ID, {
      pipelineId: defaultPipeline.id,
      stageId: activeStage.id,
      title: "Проигранная",
      amount: 900,
      source: "manual",
      ownerId: ACTOR_2,
    });
    await updateDealCore(supabase, USER_ID, dLost.id, {
      stageId: lostStage.id,
      lostReason: "Дорого",
    });

    const openRes = await listDealsCore(supabase, USER_ID, {
      pipelineId: defaultPipeline.id,
      view: "kanban",
      status: "open",
    });
    assert.deepEqual(
      openRes.deals.map((d) => d.id).sort(),
      [dOpen1.id, dOpen2.id].sort(),
    );
    assert.deepEqual(openRes.counts, { open: 2, won: 1, lost: 1 });

    const wonRes = await listDealsCore(supabase, USER_ID, {
      pipelineId: defaultPipeline.id,
      view: "kanban",
      status: "won",
    });
    assert.deepEqual(
      wonRes.deals.map((d) => d.id),
      [dWon.id],
    );
    assert.deepEqual(wonRes.counts, { open: 2, won: 1, lost: 1 });

    const lostRes = await listDealsCore(supabase, USER_ID, {
      pipelineId: defaultPipeline.id,
      view: "kanban",
      status: "lost",
    });
    assert.deepEqual(
      lostRes.deals.map((d) => d.id),
      [dLost.id],
    );
    assert.equal(lostRes.deals[0]?.lostReason, "Дорого");
    assert.deepEqual(lostRes.counts, { open: 2, won: 1, lost: 1 });

    const allRes = await listDealsCore(supabase, USER_ID, {
      pipelineId: defaultPipeline.id,
      view: "list",
      status: "all",
    });
    assert.equal(allRes.deals.length, 4);

    // Scoped + source filtering combined with status
    const scopedOpen = await listDealsCore(supabase, USER_ID, {
      pipelineId: defaultPipeline.id,
      view: "list",
      status: "open",
      source: "site",
      scopeFilter: { crmScope: "own_only", actorId: ACTOR_1 },
    });
    assert.deepEqual(
      scopedOpen.deals.map((d) => d.id),
      [dOpen1.id],
    );
    assert.deepEqual(scopedOpen.counts, { open: 1, won: 1, lost: 0 });

    // Reopen won deal via status: "open" without passing stageId
    const reopenedWon = await updateDealCore(supabase, USER_ID, dWon.id, { status: "open" });
    assert.ok(reopenedWon);
    assert.equal(reopenedWon.stageId, activeStage.id);
    assert.equal(reopenedWon.closedAt, null);
    assert.equal(reopenedWon.lostReason, null);

    // Reopen lost deal via status: "open" without passing stageId
    const reopenedLost = await updateDealCore(supabase, USER_ID, dLost.id, { status: "open" });
    assert.ok(reopenedLost);
    assert.equal(reopenedLost.stageId, activeStage.id);
    assert.equal(reopenedLost.closedAt, null);
    assert.equal(reopenedLost.lostReason, null);

    const reopenEvents = (db.crm_activities ?? []).filter(
      (a) =>
        (a.deal_id === dWon.id || a.deal_id === dLost.id) &&
        a.type === "stage_change" &&
        (a.metadata as Record<string, unknown> | undefined)?.reopened === true,
    );
    assert.equal(reopenEvents.length, 2);

    const afterReopen = await listDealsCore(supabase, USER_ID, {
      pipelineId: defaultPipeline.id,
      view: "kanban",
      status: "open",
    });
    assert.deepEqual(afterReopen.counts, { open: 4, won: 0, lost: 0 });
    pass("filters closed deals accurately and reopens won/lost deals with activity logging");
  }

  // 7. formatMoney always renders currency even for zero / fallback inputs
  {
    assert.equal(formatMoney(0), "$0");
    assert.equal(formatMoney(0, ""), "$0");
    assert.equal(formatMoney(0, null), "$0");
    assert.equal(formatMoney(0, "RUB"), "0 ₽");
    assert.equal(formatMoney(0, "EUR"), "€0");
    assert.equal(formatMoney(1500, "USD").replace(/\s+/g, " "), "$1 500");
    assert.equal(formatMoney(-50, "USD"), "-$50");
    assert.equal(formatMoney(Number.NaN, "USD"), "$0");
    pass("formats amounts with explicit currency symbols including zero and NaN");
  }

  console.log(`\nALL ${passed} CRM CORE TESTS PASSED`);
}

void runTests();
