import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  buildAiGreetingMessages,
  buildLeadAgentContext,
  computeAntiBanDelayMs,
  computeTypingDurationMs,
  DEFAULT_WA_TEMPLATE_VARIANT,
  formatFormAnswersSummary,
  formatLeadContextSystemBlock,
  matchesAddressKeywords,
  matchesGreetingRuleFilters,
  normalizeLeadPhone,
  normalizeWhatsAppGreetingConfig,
  parseAddressKeywords,
  parseLeadFormDetails,
  phoneToWhatsAppDigits,
  pickRandomTemplateVariant,
  renderGreetingTemplate,
} from "@/lib/crm/whatsapp-lead-automation";

describe("normalizeLeadPhone & phoneToWhatsAppDigits", () => {
  it("normalizes European & CIS numbers with spaces, brackets, dashes to E.164", () => {
    assert.equal(normalizeLeadPhone("+421 (901) 234-567"), "+421901234567");
    assert.equal(normalizeLeadPhone("00420 777 123 456"), "+420777123456");
    assert.equal(normalizeLeadPhone("+380 67 123 45 67"), "+380671234567");
    assert.equal(normalizeLeadPhone("8 (999) 123-45-67"), "+79991234567");
    assert.equal(normalizeLeadPhone("\u200E+421 905 111 222\u200F"), "+421905111222");
    assert.equal(phoneToWhatsAppDigits("+421 (901) 234-567"), "421901234567");
  });

  it("handles local leading-zero numbers when defaultCountryCode is given", () => {
    assert.equal(normalizeLeadPhone("0901 234 567"), null);
    assert.equal(
      normalizeLeadPhone("0901 234 567", { defaultCountryCode: "421" }),
      "+421901234567",
    );
    assert.equal(
      phoneToWhatsAppDigits("0901-234-567", { defaultCountryCode: "+421" }),
      "421901234567",
    );
  });

  it("rejects empty or too-short/too-long values", () => {
    assert.equal(normalizeLeadPhone(""), null);
    assert.equal(normalizeLeadPhone(null), null);
    assert.equal(normalizeLeadPhone("12345"), null);
    assert.equal(normalizeLeadPhone("12345678901234567890"), null);
  });
});

describe("parseLeadFormDetails", () => {
  it("parses array of { question, answer } and Meta field_data format", () => {
    const qa = parseLeadFormDetails([
      { question: "typ_prac", answer: "Zateplenie fasády" },
      { name: "plocha_m2", values: ["180 m2"] },
      { label: "budget_eur", value: 12000 },
    ]);
    assert.equal(qa.length, 3);
    assert.equal(qa[0]?.questionTitle, "Typ prac");
    assert.equal(qa[0]?.answerText, "Zateplenie fasády");
    assert.equal(qa[1]?.questionTitle, "Plocha m2");
    assert.equal(qa[1]?.answerText, "180 m2");
    assert.equal(qa[2]?.questionTitle, "Budget eur");
    assert.equal(qa[2]?.answerText, "12000");
  });

  it("parses plain object with snake_case cleanup", () => {
    const qa = parseLeadFormDetails({
      typ_prac: "Rekonštrukcia",
      plocha_m2: 140,
      options: ["A", "B"],
      empty_field: "",
    });
    assert.equal(qa.length, 3);
    assert.equal(qa[0]?.questionTitle, "Typ prac");
    assert.equal(qa[0]?.answerText, "Rekonštrukcia");
    assert.equal(qa[1]?.questionTitle, "Plocha m2");
    assert.equal(qa[1]?.answerText, "140");
    assert.equal(qa[2]?.questionTitle, "Options");
    assert.equal(qa[2]?.answerText, "A, B");
  });

  it("parses multiline key: value string reusing parseImportedDealDetails", () => {
    const qa = parseLeadFormDetails(
      "typ_prac: Zateplenie\nplocha_m2: 180\ntermin_realizacie: Jar 2027",
    );
    assert.equal(qa.length, 3);
    assert.equal(qa[0]?.questionTitle, "Typ prac");
    assert.equal(qa[0]?.answerText, "Zateplenie");
    assert.equal(qa[1]?.questionTitle, "Plocha m2");
    assert.equal(qa[1]?.answerText, "180");
    assert.equal(qa[2]?.questionTitle, "Termin realizacie");
    assert.equal(qa[2]?.answerText, "Jar 2027");
  });
});

describe("matchesGreetingRuleFilters & address keywords", () => {
  it("strips diacritics and enforces word boundaries for 2-letter region codes", () => {
    assert.equal(matchesAddressKeywords("Bratislava, BA", ["BA", "TT"]), true);
    assert.equal(matchesAddressKeywords("BA kraj", ["BA"]), true);
    assert.equal(matchesAddressKeywords("Banská Bystrica", ["BA"]), false);
    assert.equal(matchesAddressKeywords("Bratislavský kraj", ["bratislavsky"]), true);
    assert.equal(matchesAddressKeywords("Trnava", ["BA", "TT", "Trnava"]), true);
    assert.equal(matchesAddressKeywords("Košice", ["BA", "TT"]), false);
    assert.equal(matchesAddressKeywords("", ["BA"]), false);
    assert.equal(matchesAddressKeywords("", []), true);
  });

  it("matches pipeline, stage, source aliases (facebook_lead_ads <-> meta_lead_ads), and region", () => {
    const rule = {
      pipelineId: "pipe-1",
      stageId: "stage-new",
      config: normalizeWhatsAppGreetingConfig({
        agentId: "agent-1",
        sourceFilter: "facebook_lead_ads",
        addressKeywords: parseAddressKeywords("BA, TT, Bratislava"),
      }),
    };

    assert.deepEqual(
      matchesGreetingRuleFilters(rule, {
        pipelineId: "pipe-1",
        stageId: "stage-new",
        source: "meta_lead_ads",
        address: "Bratislava",
      }),
      { matched: true },
    );

    assert.deepEqual(
      matchesGreetingRuleFilters(rule, {
        pipelineId: "pipe-2",
        stageId: "stage-new",
        source: "facebook_lead_ads",
        address: "Bratislava",
      }),
      { matched: false, reason: "pipeline" },
    );

    assert.deepEqual(
      matchesGreetingRuleFilters(rule, {
        pipelineId: "pipe-1",
        stageId: "stage-other",
        source: "facebook_lead_ads",
        address: "Bratislava",
      }),
      { matched: false, reason: "stage" },
    );

    assert.deepEqual(
      matchesGreetingRuleFilters(rule, {
        pipelineId: "pipe-1",
        stageId: "stage-new",
        source: "manual",
        address: "Bratislava",
      }),
      { matched: false, reason: "source" },
    );

    assert.deepEqual(
      matchesGreetingRuleFilters(rule, {
        pipelineId: "pipe-1",
        stageId: "stage-new",
        source: "facebook_lead_ads",
        address: "Banská Bystrica",
      }),
      { matched: false, reason: "address" },
    );
  });

  it("matches rest_api alias to webhook / REST API", () => {
    const rule = {
      pipelineId: null,
      stageId: null,
      config: normalizeWhatsAppGreetingConfig({
        agentId: "agent-1",
        sourceFilter: "rest_api",
      }),
    };
    assert.equal(
      matchesGreetingRuleFilters(rule, {
        pipelineId: "any",
        stageId: "any",
        source: "webhook",
        sourceLabel: "REST API",
      }).matched,
      true,
    );
  });
});

describe("templates, randomization, timing & AI context builders", () => {
  it("renders greeting template variables cleanly", () => {
    const summary = formatFormAnswersSummary([
      { questionId: "1", questionTitle: "typ_prac", answerText: "Zateplenie" },
      { questionId: "2", questionTitle: "plocha_m2", answerText: "180" },
    ]);
    const text = renderGreetingTemplate(
      "Ahoj {{name}}! ({{address}}) — {{deal_title}} / {{form_name}}\n{{form_summary}}",
      {
        name: "Peter",
        address: "Trnava",
        dealTitle: "Peter — Lead Form",
        formName: "Lead Form SK",
        formSummary: summary,
      },
    );
    assert.ok(text.includes("Ahoj Peter!"));
    assert.ok(text.includes("(Trnava)"));
    assert.ok(text.includes("Peter — Lead Form"));
    assert.ok(text.includes("Lead Form SK"));
    assert.ok(text.includes("Typ prac: Zateplenie"));
    assert.ok(text.includes("Plocha m2: 180"));
  });

  it("picks random template variant deterministically and falls back safely", () => {
    assert.equal(pickRandomTemplateVariant(["One", "Two", "Three"], () => 0), "One");
    assert.equal(pickRandomTemplateVariant(["One", "Two", "Three"], () => 0.5), "Two");
    assert.equal(pickRandomTemplateVariant(["One", "Two", "Three"], () => 0.99), "Three");
    assert.equal(pickRandomTemplateVariant([], () => 0.5), DEFAULT_WA_TEMPLATE_VARIANT);
  });

  it("computes anti-ban delay and typing duration within clamped bounds", () => {
    assert.equal(computeAntiBanDelayMs(15, 45, () => 0), 15_000);
    assert.equal(computeAntiBanDelayMs(15, 45, () => 1), 45_000);
    assert.equal(computeAntiBanDelayMs(45, 15, () => 0.5), 30_000);
    assert.equal(computeAntiBanDelayMs(-5, 9999, () => 1), 600_000);

    assert.equal(computeTypingDurationMs(() => 0), 2000);
    assert.equal(computeTypingDurationMs(() => 0.5), 3000);
    assert.equal(computeTypingDurationMs(() => 1), 4000);
  });

  it("builds full lead context, system block, and AI greeting prompt messages", () => {
    const ctx = buildLeadAgentContext({
      name: "Ján Novák",
      phone: "+421901234567",
      email: "jan@example.sk",
      address: "Bratislava",
      source: "facebook_lead_ads",
      sourceLabel: "Zateplenie SK",
      formName: "Zateplenie SK",
      utm: { utm_source: "facebook", utm_campaign: "spring_2027", external_id: "lead_123" },
      answers: [
        { questionId: "1", questionTitle: "typ_prac", answerText: "Fasáda" },
        { questionId: "2", questionTitle: "plocha_m2", answerText: "200" },
      ],
    });
    assert.ok(ctx.includes("Ján Novák"));
    assert.ok(ctx.includes("+421901234567"));
    assert.ok(ctx.includes("jan@example.sk"));
    assert.ok(ctx.includes("Bratislava"));
    assert.ok(ctx.includes("Zateplenie SK"));
    assert.ok(ctx.includes("Typ prac → Fasáda"));
    assert.ok(ctx.includes("Plocha m2 → 200"));
    assert.ok(!ctx.includes("lead_123"));

    const block = formatLeadContextSystemBlock(ctx);
    assert.ok(block.includes("[КОНТЕКСТ ЗАЯВКИ КЛИЕНТА ИЗ CRM]"));
    assert.ok(block.includes("НЕ переспрашивай"));

    const msgs = buildAiGreetingMessages({
      agentSystemPrompt: "Si obchodný poradca pre zateplenie.",
      leadContext: ctx,
      stylePrompt: "Odpovedz po slovensky.",
    });
    assert.equal(msgs.length, 2);
    assert.equal(msgs[0]?.role, "system");
    assert.ok(msgs[0]!.content.includes("Odpovedz po slovensky."));
    assert.equal(msgs[1]?.role, "user");
    assert.ok(msgs[1]!.content.includes("Typ prac → Fasáda"));
  });
});
