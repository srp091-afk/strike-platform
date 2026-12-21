import assert from "node:assert/strict";

import { DEFAULT_TELEGRAM_TEMPLATE, renderTelegramNotice } from "@/lib/sites/contact-channels";
import { renderSiteLeadEmail } from "@/lib/sites/email-lead";
import { blankQuiz, parseQuizSchema } from "@/lib/sites/quiz-schema";
import {
  MAX_SUBMITTED_BONUS_LENGTH,
  isBonusActive,
  resolveSubmittedBonus,
} from "@/lib/sites/thank-you";

function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1. Disabled via enabled: false with stale item and runtimeBonus
  {
    const raw = {
      giftsConfig: {
        enabled: false,
        showOnStart: true,
        showInProgress: true,
        showOnThankYou: true,
        items: [{ id: "g1", type: "discount", title: "Zľava na ďalšiu službu", subtitle: "", actionLabel: "OK" }],
      },
    };
    assert.equal(isBonusActive(raw), false);
    assert.equal(resolveSubmittedBonus(raw, "Zľava na ďalšiu službu"), "");

    const parsed = parseQuizSchema(raw);
    assert.equal(parsed.giftsConfig.showOnStart, false);
    assert.equal(parsed.giftsConfig.showInProgress, false);
    assert.equal(parsed.giftsConfig.showOnThankYou, false);
    assert.equal(isBonusActive(parsed), false);
    assert.equal(resolveSubmittedBonus(parsed, "Zľava na ďalšiu službu"), "");
    pass("disabled via enabled:false suppresses stale items and runtimeBonus (raw and parsed)");
  }

  // 2. All visibility flags off with stale item ("Zľava na ďalšiu službu")
  {
    const schema = blankQuiz("UB Club", "sk");
    schema.giftsConfig = {
      ...schema.giftsConfig,
      showOnStart: false,
      showInProgress: false,
      showOnThankYou: false,
      items: [
        {
          id: "g1",
          type: "discount",
          title: "Zľava na ďalšiu službu",
          subtitle: "",
          coverUrl: null,
          coverFileName: null,
          fileUrl: null,
          fileName: null,
          actionUrl: null,
          actionLabel: "Získať",
        },
      ],
    };
    assert.equal(isBonusActive(schema), false);
    assert.equal(resolveSubmittedBonus(schema), "");
    assert.equal(resolveSubmittedBonus(schema, "Zľava na ďalšiu službu"), "");

    const parsed = parseQuizSchema(schema);
    assert.equal(resolveSubmittedBonus(parsed, "Zľava na ďalšiu službu"), "");
    pass("all visibility flags false returns empty string even with stale items");
  }

  // 3. Visibility flags off with legacy bonus fields populated
  {
    const raw = {
      giftsConfig: {
        showOnStart: false,
        showInProgress: false,
        showOnThankYou: false,
        items: [{ title: "Zľava na ďalšiu službu" }],
      },
      leadScreen: { bonusText: "Старый бонус" },
      bonus: "Legacy bonus",
      discount: "10%",
      leadMagnet: "PDF guide",
    };
    assert.equal(resolveSubmittedBonus(raw, "Client bonus"), "");
    pass("legacy bonus/discount/leadMagnet/bonusText fields are ignored when disabled");
  }

  // 4. Enabled block with empty or whitespace-only items
  {
    const emptySchema = {
      giftsConfig: {
        showOnStart: true,
        showInProgress: false,
        showOnThankYou: true,
        items: [],
      },
    };
    assert.equal(isBonusActive(emptySchema), false);
    assert.equal(resolveSubmittedBonus(emptySchema, "Zľava na ďalšiu službu"), "");

    const blankItemsSchema = {
      giftsConfig: {
        showOnStart: true,
        showInProgress: true,
        showOnThankYou: true,
        items: [{ title: "   " }, { title: "\t\n" }],
      },
    };
    assert.equal(isBonusActive(blankItemsSchema), false);
    assert.equal(resolveSubmittedBonus(blankItemsSchema, "Stale bonus"), "");
    pass("enabled block with empty or whitespace-only items returns empty string");
  }

  // 5. Enabled block with any single visibility flag returns active item titles
  {
    for (const flag of ["showOnStart", "showInProgress", "showOnThankYou"] as const) {
      const schema = {
        giftsConfig: {
          showOnStart: flag === "showOnStart",
          showInProgress: flag === "showInProgress",
          showOnThankYou: flag === "showOnThankYou",
          items: [
            { title: "  Чек-лист  " },
            { title: "   " },
            { title: "Скидка 10%" },
          ],
        },
      };
      assert.equal(isBonusActive(schema), true);
      assert.equal(resolveSubmittedBonus(schema), "Чек-лист, Скидка 10%");
    }
    pass("enabled block with any visibility flag returns trimmed non-empty titles joined by comma");
  }

  // 6. Server sanitization prefers published schema over stale client bonus and enforces max length
  {
    const schema = {
      giftsConfig: {
        showOnStart: false,
        showInProgress: false,
        showOnThankYou: true,
        items: [{ title: "Актуальный бонус" }],
      },
    };
    assert.equal(resolveSubmittedBonus(schema, "Устаревший клиентский бонус"), "Актуальный бонус");

    const longSchema = {
      giftsConfig: {
        showOnStart: true,
        showInProgress: false,
        showOnThankYou: false,
        items: [{ title: "A".repeat(300) }],
      },
    };
    assert.equal(resolveSubmittedBonus(longSchema).length, MAX_SUBMITTED_BONUS_LENGTH);
    pass("server ignores stale client runtimeBonus and caps length at 240");
  }

  // 7. Downstream Telegram & Email omit bonus line when empty/whitespace and show when present
  {
    const baseLead = {
      siteId: "site-1",
      siteTitle: "UB Club",
      name: "Anna",
      phone: "+421900000000",
      email: "anna@example.com",
      messenger: "WhatsApp",
      answers: [{ questionTitle: "Service", answerText: "Cleaning" }],
    };

    const tgEmpty = renderTelegramNotice(DEFAULT_TELEGRAM_TEMPLATE, { ...baseLead, bonus: "" });
    assert.equal(tgEmpty.includes("Бонус"), false);
    assert.equal(tgEmpty.includes("🎁"), false);

    const tgSpaces = renderTelegramNotice(DEFAULT_TELEGRAM_TEMPLATE, { ...baseLead, bonus: "   " });
    assert.equal(tgSpaces.includes("Бонус"), false);
    assert.equal(tgSpaces.includes("🎁"), false);

    const tgActive = renderTelegramNotice(DEFAULT_TELEGRAM_TEMPLATE, { ...baseLead, bonus: "Скидка 10%" });
    assert.equal(tgActive.includes("Скидка 10%"), true);

    const emailEmpty = renderSiteLeadEmail({ lead: { ...baseLead, bonus: "" } });
    assert.equal(emailEmpty.text.includes("Бонус"), false);
    assert.equal(emailEmpty.html.includes("Бонус"), false);

    const emailActive = renderSiteLeadEmail({ lead: { ...baseLead, bonus: "Скидка 10%" } });
    assert.equal(emailActive.text.includes("Скидка 10%"), true);
    assert.equal(emailActive.html.includes("Скидка 10%"), true);
    pass("Telegram and Email omit bonus line when empty and render it when active");
  }

  console.log(`\nAll ${passed} bonus-export tests passed.`);
}

runTests();
