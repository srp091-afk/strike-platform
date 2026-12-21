import assert from "node:assert/strict";

import { inferContactChannelIcon, resolveContactChannelIcon } from "@/lib/sites/contact-channel-icons";
import { defaultMessengerOptions, messengerPresets, resolveMessengerOptions, sameMessengerOptions } from "@/lib/sites/contact-channels";
import { getContactFormCopy } from "@/lib/sites/contact-form-copy";
import { SITE_LANGUAGES } from "@/lib/sites/i18n";
import {
  buildPhoneMaskPlaceholder,
  detectCountryByInput,
  filterPhoneCountries,
  formatPhoneByCountry,
  getPhoneCountryByIso,
  getPhoneCountryDisplayName,
  getPhonePickerLabels,
  isValidPhoneForCountry,
  normalizePhoneForSubmit,
  resolveDefaultPhoneCountry,
} from "@/lib/sites/phone-mask";
import { blankQuiz, emptyAnalytics, emptySeo, parseQuizSchema } from "@/lib/sites/quiz-schema";
import { buildClonedSitePayload } from "@/lib/sites/transfer-site";
import { applyQuizTranslations, extractQuizTranslatableFields } from "@/lib/sites/translate";

function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1. Backward compatibility & persistence of new leadScreen flags and channel icons
  {
    const legacy = parseQuizSchema({
      language: "sk",
      leadScreen: {
        headline: "Kam poslať rozpočet?",
        askPhone: true,
        phoneRequired: true,
        askMessenger: true,
        messengers: ["whatsapp", "telegram", "phone"],
      },
      steps: [],
    });
    assert.equal(legacy.leadScreen.phoneMaskEnabled, false);
    assert.equal(legacy.leadScreen.contactChannelIconsEnabled, false);
    assert.equal(legacy.leadScreen.phoneDefaultCountry, undefined);

    const enhanced = parseQuizSchema({
      language: "sk",
      leadScreen: {
        headline: "Kam poslať rozpočet?",
        phoneMaskEnabled: true,
        phoneDefaultCountry: "sk",
        contactChannelIconsEnabled: true,
        messengerOptions: [
          { id: "whatsapp", label: "WhatsApp" },
          { id: "phone", label: "Radšej telefonát", icon: "phone" },
          { id: "custom-1", label: "Môj kanál", icon: "none" },
        ],
      },
      steps: [],
    });
    assert.equal(enhanced.leadScreen.phoneMaskEnabled, true);
    assert.equal(enhanced.leadScreen.phoneDefaultCountry, "SK");
    assert.equal(enhanced.leadScreen.contactChannelIconsEnabled, true);
    assert.equal(enhanced.leadScreen.messengerOptions?.[1]?.icon, "phone");
    assert.equal(enhanced.leadScreen.messengerOptions?.[2]?.icon, "none");

    const invalidCountry = parseQuizSchema({
      leadScreen: { phoneMaskEnabled: true, phoneDefaultCountry: "ZZ" },
      steps: [],
    });
    assert.equal(invalidCountry.leadScreen.phoneDefaultCountry, undefined);

    assert.equal(
      sameMessengerOptions(
        [{ id: "whatsapp", label: "WhatsApp" }],
        [{ id: "whatsapp", label: "WhatsApp", icon: "whatsapp" }],
      ),
      false,
    );
    pass("parseQuizSchema keeps legacy defaults off and persists new phone mask, country, and channel icon fields");
  }

  // 2. Country search by code, ISO, EN/RU/local name
  {
    assert.equal(filterPhoneCountries("+421")[0]?.iso, "SK");
    assert.equal(filterPhoneCountries("421")[0]?.iso, "SK");
    assert.equal(filterPhoneCountries("995")[0]?.iso, "GE");
    assert.equal(filterPhoneCountries("SK")[0]?.iso, "SK");
    assert.equal(filterPhoneCountries("de")[0]?.iso, "DE");
    assert.equal(filterPhoneCountries("словак")[0]?.iso, "SK");
    assert.equal(filterPhoneCountries("slovak")[0]?.iso, "SK");
    assert.equal(filterPhoneCountries("slovensko")[0]?.iso, "SK");
    assert.equal(filterPhoneCountries("герм")[0]?.iso, "DE");
    assert.equal(filterPhoneCountries("deutsch")[0]?.iso, "DE");
    assert.equal(resolveDefaultPhoneCountry(undefined, "sk").iso, "SK");
    assert.equal(resolveDefaultPhoneCountry(undefined, "ka").iso, "GE");
    assert.equal(resolveDefaultPhoneCountry("CZ", "sk").iso, "CZ");
    assert.equal(getPhonePickerLabels("sk").popular, "Obľúbené");
    assert.equal(getPhoneCountryDisplayName(getPhoneCountryByIso("SK")!, "sk"), "Slovensko");
    assert.equal(getPhoneCountryDisplayName(getPhoneCountryByIso("SK")!, "ru"), "Словакия");
    pass("filterPhoneCountries and resolveDefaultPhoneCountry match codes, ISO, and RU/EN/local names accurately");
  }

  // 3. Country auto-detection, formatting, E.164 normalization, and validation
  {
    const sk = getPhoneCountryByIso("SK")!;
    const ge = getPhoneCountryByIso("GE")!;
    const de = getPhoneCountryByIso("DE")!;
    const ca = getPhoneCountryByIso("CA")!;
    const kz = getPhoneCountryByIso("KZ")!;

    const detSk = detectCountryByInput("+421 901 234 567");
    assert.equal(detSk?.country.iso, "SK");
    assert.equal(detSk?.nationalDigits, "901234567");

    const detGe = detectCountryByInput("+995555123456");
    assert.equal(detGe?.country.iso, "GE");
    assert.equal(detGe?.nationalDigits, "555123456");

    const detDe00 = detectCountryByInput("0049 (151) 2345-6789");
    assert.equal(detDe00?.country.iso, "DE");
    assert.equal(detDe00?.nationalDigits, "15123456789");

    // Preserves explicitly selected shared-code country (+1 CA / +7 KZ)
    assert.equal(detectCountryByInput("+14165550123", ca)?.country.iso, "CA");
    assert.equal(detectCountryByInput("+77012345678", kz)?.country.iso, "KZ");

    const formattedSk = formatPhoneByCountry("+421 (901) 234-567", de);
    assert.equal(formattedSk.country.iso, "SK");
    assert.equal(formattedSk.formatted, "901 234 567");

    // Prevents duplicate dial code when pasting 421901234567 without '+'
    assert.equal(normalizePhoneForSubmit("421901234567", sk), "+421901234567");
    assert.equal(normalizePhoneForSubmit("901 234 567", sk), "+421901234567");
    assert.equal(normalizePhoneForSubmit("+995 555 12 34 56", sk), "+995555123456");
    assert.equal(normalizePhoneForSubmit("555 12 34 56", ge), "+995555123456");

    // Keeps up to 15 E.164 digits without prematurely truncating long numbers
    assert.equal(normalizePhoneForSubmit("123456789012", sk), "+421123456789012");

    assert.equal(isValidPhoneForCountry("901 234 567", sk), true);
    assert.equal(isValidPhoneForCountry("901 23", sk), false);
    assert.equal(isValidPhoneForCountry("+995 555 12 34 56", sk), true);
    pass("detectCountryByInput, formatPhoneByCountry, normalizePhoneForSubmit, and validation work without double codes");
  }

  // 3b. Neutral underscore phone mask placeholder & trunk-prefix normalization
  {
    const sk = getPhoneCountryByIso("SK")!;
    const ru = getPhoneCountryByIso("RU")!;

    assert.equal(buildPhoneMaskPlaceholder(sk), "___ ___ ___");
    assert.equal(buildPhoneMaskPlaceholder(ru), "___ ___ __ __");
    assert.equal(/\d/.test(buildPhoneMaskPlaceholder(sk)), false);
    assert.equal(/\d/.test(buildPhoneMaskPlaceholder(ru)), false);

    assert.equal(formatPhoneByCountry("0901 234 567", sk).formatted, "901 234 567");
    assert.equal(normalizePhoneForSubmit("0901 234 567", sk), "+421901234567");

    assert.equal(formatPhoneByCountry("8 (999) 123-45-67", ru).formatted, "999 123 45 67");
    assert.equal(normalizePhoneForSubmit("8 (999) 123-45-67", ru), "+79991234567");
    pass("buildPhoneMaskPlaceholder emits digit-free masks and trunk prefixes normalize cleanly");
  }

  // 3c. Contact form copy covers all 16 languages with no Cyrillic leaks outside ru/uk
  {
    const cyrillicRe = /[\u0400-\u04FF]/;
    for (const lang of SITE_LANGUAGES) {
      const copy = getContactFormCopy(lang.code);
      for (const value of [copy.labelName, copy.labelPhone, copy.labelEmail, copy.labelMessenger]) {
        assert.ok(value.trim().length > 0, `Empty contact form copy for ${lang.code}`);
        if (lang.code !== "ru" && lang.code !== "uk") {
          assert.equal(cyrillicRe.test(value), false, `Cyrillic leak in contact form copy for ${lang.code}: ${value}`);
        }
      }
    }
    assert.equal(getContactFormCopy("sk").labelMessenger, "Kam vám máme poslať odhad?");
    assert.equal(getContactFormCopy("ru").labelMessenger, "Куда отправить расчёт?");
    pass("getContactFormCopy covers all 16 languages with no Cyrillic leaks outside ru/uk");
  }

  // 4. Channel icon inference & manual override
  {
    assert.equal(inferContactChannelIcon("WhatsApp"), "whatsapp");
    assert.equal(inferContactChannelIcon("Telegram"), "telegram");
    assert.equal(inferContactChannelIcon("Radšej telefonát"), "phone");
    assert.equal(inferContactChannelIcon("Viber"), "viber");
    assert.equal(inferContactChannelIcon("WeChat"), "wechat");
    assert.equal(inferContactChannelIcon("LINE"), "line");
    assert.equal(inferContactChannelIcon("Позвоните мне"), "phone");
    assert.equal(inferContactChannelIcon("Email"), "email");
    assert.equal(inferContactChannelIcon("SMS"), "sms");
    assert.equal(inferContactChannelIcon("Instagram"), "instagram");
    assert.equal(inferContactChannelIcon("Facebook Messenger"), "messenger");
    assert.equal(inferContactChannelIcon("Signal"), "signal");
    assert.equal(inferContactChannelIcon("Свой способ"), "none");

    assert.equal(resolveContactChannelIcon({ label: "Свой способ", icon: "telegram" }), "telegram");
    assert.equal(resolveContactChannelIcon({ label: "WhatsApp", icon: "none" }), "none");
    pass("inferContactChannelIcon and resolveContactChannelIcon handle localized channels and manual overrides");
  }

  // 5. translate.ts & transfer-site.ts preserve new leadScreen flags and manual channel icons
  {
    const base = blankQuiz("Test", "sk");
    base.leadScreen.phoneMaskEnabled = true;
    base.leadScreen.phoneDefaultCountry = "SK";
    base.leadScreen.contactChannelIconsEnabled = true;
    base.leadScreen.messengerOptions = [
      { id: "whatsapp", label: "WhatsApp" },
      { id: "phone", label: "Radšej telefonát", icon: "phone" },
      { id: "custom-x", label: "Kontakt", icon: "sms" },
    ];
    const seo = emptySeo("Test");
    const fields = extractQuizTranslatableFields({ title: "Test", seo, draft: base });
    const mockTranslated = Object.fromEntries(
      Object.entries(fields).map(([key, value]) => [key, value.includes("{{") ? value : `[EN] ${value}`]),
    );
    const translated = applyQuizTranslations({ title: "Test", seo, draft: base }, mockTranslated, "en");
    assert.equal(translated.draft.leadScreen.phoneMaskEnabled, true);
    assert.equal(translated.draft.leadScreen.phoneDefaultCountry, "SK");
    assert.equal(translated.draft.leadScreen.contactChannelIconsEnabled, true);
    assert.equal(translated.draft.leadScreen.messengerOptions?.[1]?.icon, "phone");
    assert.equal(translated.draft.leadScreen.messengerOptions?.[2]?.icon, "sms");

    const cloned = buildClonedSitePayload(
      {
        id: "site-1",
        user_id: "user-1",
        slug: "test",
        title: "Test",
        site_type: "quiz",
        draft_schema: base,
        analytics_config: emptyAnalytics(),
        seo_config: seo,
      },
      { recipientUserId: "user-2", newSlug: "test-copy", includeIntegrations: false },
    );
    const clonedParsed = parseQuizSchema(cloned.draft_schema, "sk");
    assert.equal(clonedParsed.leadScreen.phoneMaskEnabled, true);
    assert.equal(clonedParsed.leadScreen.phoneDefaultCountry, "SK");
    assert.equal(clonedParsed.leadScreen.contactChannelIconsEnabled, true);
    assert.equal(clonedParsed.leadScreen.messengerOptions?.[2]?.icon, "sms");
    pass("applyQuizTranslations and buildClonedSitePayload preserve phone mask and channel icon settings");
  }

  // 6. Reduced channel lists (delete in inspector): 2 and 1 options persist; removed presets return to quick-add; empty falls back to defaults
  {
    const two = parseQuizSchema({
      language: "sk",
      leadScreen: { askMessenger: true, messengerOptions: [{ id: "whatsapp", label: "WhatsApp" }, { id: "telegram", label: "Telegram" }] },
      steps: [],
    });
    assert.deepEqual(resolveMessengerOptions(two.leadScreen, "sk").map((item) => item.id), ["whatsapp", "telegram"]);
    const one = parseQuizSchema({ language: "sk", leadScreen: { askMessenger: true, messengerOptions: [{ id: "telegram", label: "Telegram" }] }, steps: [] });
    assert.deepEqual(resolveMessengerOptions(one.leadScreen, "sk").map((item) => item.id), ["telegram"]);
    assert.equal(sameMessengerOptions(resolveMessengerOptions(two.leadScreen, "sk"), defaultMessengerOptions("sk")), false);
    const used = new Set(resolveMessengerOptions(two.leadScreen, "sk").map((item) => item.id));
    const quickAdd = messengerPresets("sk").filter((preset) => !used.has(preset.id)).map((preset) => preset.id);
    assert.ok(quickAdd.includes("phone") && quickAdd.includes("viber") && !quickAdd.includes("whatsapp"));
    const emptied = parseQuizSchema({ language: "sk", leadScreen: { askMessenger: true, messengerOptions: [] }, steps: [] });
    assert.equal(resolveMessengerOptions(emptied.leadScreen, "sk").length, defaultMessengerOptions("sk").length);
    pass("Reduced messenger option lists (1-2) persist and removed presets are offered again");
  }
  console.log(`\nALL ${passed} CONTACT ENHANCEMENTS TESTS PASSED`);
}

runTests();
