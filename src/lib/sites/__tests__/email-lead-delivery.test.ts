import assert from "node:assert/strict";

import {
  DEFAULT_EMAIL_SUBJECT,
  DEFAULT_EMAIL_TEMPLATE,
  MAX_EMAIL_RECIPIENTS,
  isValidEmail,
  parseEmailRecipients,
  renderSiteLeadEmail,
  type SiteLeadEmailData,
} from "@/lib/sites/email-lead";
import { parseQuizSchema } from "@/lib/sites/quiz-schema";

function sampleLead(overrides: Partial<SiteLeadEmailData> = {}): SiteLeadEmailData {
  return {
    siteId: "site-123",
    siteTitle: "Ремонт квартир в Москве",
    name: "Алексей",
    phone: "+7 999 123-45-67",
    email: "alex@example.com",
    messenger: "Telegram",
    answers: [
      { questionTitle: "Площадь", answerText: "75 м²" },
      {
        questionTitle: "План",
        answerText: "Загружен",
        fileUrl: "https://cdn.example.com/plan.pdf",
        fileName: "plan.pdf",
      },
    ],
    bonus: "Смета за 15 минут",
    ...overrides,
  };
}

// 1. parseEmailRecipients: single, multi-separator, deduplication, invalid emails, limit 10
{
  const single = parseEmailRecipients("  Sales@Company.COM ");
  assert.deepEqual(single.valid, ["sales@company.com"]);
  assert.deepEqual(single.invalid, []);
  assert.equal(single.truncated, false);

  const multi = parseEmailRecipients(
    "one@company.com, two@company.com; THREE@company.com\nOne@company.com\r\nbad-email, @no-local.com, four@sub.domain.io",
  );
  assert.deepEqual(multi.valid, [
    "one@company.com",
    "two@company.com",
    "three@company.com",
    "four@sub.domain.io",
  ]);
  assert.deepEqual(multi.invalid, ["bad-email", "@no-local.com"]);
  assert.equal(multi.truncated, false);

  const twelve = Array.from({ length: 12 }, (_, idx) => `lead${idx + 1}@example.com`).join(", ");
  const limited = parseEmailRecipients(twelve);
  assert.equal(limited.valid.length, MAX_EMAIL_RECIPIENTS);
  assert.equal(limited.valid[0], "lead1@example.com");
  assert.equal(limited.valid[9], "lead10@example.com");
  assert.equal(limited.truncated, true);

  assert.equal(isValidEmail("user+tag@domain.co"), true);
  assert.equal(isValidEmail("bad..dots@domain.com"), false);
  assert.equal(isValidEmail("user@domain"), false);
}

// 2. renderSiteLeadEmail: full variable substitution, files, subject sanitization, test prefix
{
  const rendered = renderSiteLeadEmail({
    subject: DEFAULT_EMAIL_SUBJECT,
    template: DEFAULT_EMAIL_TEMPLATE,
    lead: sampleLead(),
  });

  assert.equal(rendered.subject, "Новая заявка — Ремонт квартир в Москве");
  assert.ok(rendered.text.includes("Имя: Алексей"));
  assert.ok(rendered.text.includes("Телефон: +7 999 123-45-67"));
  assert.ok(rendered.text.includes("Email: alex@example.com"));
  assert.ok(rendered.text.includes("Способ связи: Telegram"));
  assert.ok(rendered.text.includes("• Площадь: 75 м²"));
  assert.ok(rendered.text.includes("https://cdn.example.com/plan.pdf"));
  assert.ok(rendered.text.includes("Бонус: Смета за 15 минут"));
  assert.ok(rendered.text.includes("https://strikeplatform.io/crm?siteId=site-123"));

  assert.ok(rendered.html.includes("<!doctype html>"));
  assert.ok(rendered.html.includes("mailto:alex@example.com"));
  assert.ok(rendered.html.includes("tel:+79991234567"));
  assert.ok(rendered.html.includes("https://cdn.example.com/plan.pdf"));
  assert.ok(rendered.html.includes("Открыть заявку в CRM"));

  const injectedHeader = renderSiteLeadEmail({
    subject: "Лид {site}\r\nBcc: evil@attacker.com",
    lead: sampleLead({ siteTitle: "Сайт\nBcc: other@attacker.com", test: true }),
  });
  assert.equal(injectedHeader.subject.includes("\r"), false);
  assert.equal(injectedHeader.subject.includes("\n"), false);
  assert.ok(injectedHeader.subject.startsWith("[Тест] "));
  assert.ok(injectedHeader.text.startsWith("Тестовое письмо из Студии STRIKE."));
  assert.ok(injectedHeader.html.includes("Тестовое письмо из Студии STRIKE"));
}

// 3. HTML/XSS escaping
{
  const xssLead = sampleLead({
    siteTitle: `Quiz <script>alert("xss")</script> & 'Co'`,
    name: `<img src=x onerror="alert(1)">`,
    bonus: `"100% <b onclick='evil()'>скидка</b>"`,
    answers: [
      {
        questionTitle: `<script>q()</script>`,
        answerText: `a" & 'b' <svg onload=alert(1)>`,
        fileUrl: `javascript:alert(1)`,
        fileName: `<script>bad</script>`,
      },
    ],
  });

  const rendered = renderSiteLeadEmail({
    subject: `Заявка — {site}`,
    lead: xssLead,
  });

  assert.equal(rendered.html.includes("<script>"), false);
  assert.equal(rendered.html.includes("<img "), false);
  assert.equal(rendered.html.includes("<svg "), false);
  assert.equal(rendered.html.includes("javascript:alert"), false);
  assert.ok(rendered.html.includes("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;"));
  assert.ok(rendered.html.includes("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;"));
  assert.ok(rendered.html.includes("&#39;Co&#39;"));
}

// 4. Optional lines omission when fields & answers are empty
{
  const minimal = renderSiteLeadEmail({
    lead: sampleLead({
      phone: "",
      email: "",
      messenger: "",
      answers: [],
      bonus: "",
    }),
  });
  assert.equal(minimal.text.includes("Телефон:"), false);
  assert.equal(minimal.text.includes("Email:"), false);
  assert.equal(minimal.text.includes("Ответы квиза:"), false);
  assert.equal(minimal.text.includes("Бонус:"), false);
  assert.equal(minimal.html.includes("Ответы квиза:"), false);
}

// 5. replyTo behavior
{
  const withValidEmail = renderSiteLeadEmail({
    lead: sampleLead({ email: "  Client.Lead@gmail.com  " }),
  });
  assert.equal(withValidEmail.replyTo, "Client.Lead@gmail.com");

  const withInvalidEmail = renderSiteLeadEmail({
    lead: sampleLead({ email: "not-an-email" }),
  });
  assert.equal(withInvalidEmail.replyTo, undefined);

  const withEmptyEmail = renderSiteLeadEmail({
    lead: sampleLead({ email: "   " }),
  });
  assert.equal(withEmptyEmail.replyTo, undefined);
}

// 6. parseQuizSchema backward compatibility & integrations.email round-trip
{
  const legacy = parseQuizSchema({
    language: "ru",
    startScreen: { headline: "Старт" },
  });
  assert.equal(legacy.integrations, undefined);

  const telegramOnly = parseQuizSchema({
    integrations: {
      telegram: { enabled: true, chatId: "-1001234567" },
    },
  });
  assert.equal(telegramOnly.integrations?.telegram?.enabled, true);
  assert.equal(telegramOnly.integrations?.email, undefined);

  const withEmail = parseQuizSchema({
    integrations: {
      telegram: { enabled: false, chatId: "" },
      googleSheets: { enabled: false, webhookUrl: "" },
      email: {
        enabled: true,
        recipients: "sales@company.com, owner@company.com",
        subject: "Лид с квиза — {site}",
        template: "Имя: {name}\nТелефон: {phone}",
      },
    },
  });
  assert.deepEqual(withEmail.integrations?.email, {
    enabled: true,
    recipients: "sales@company.com, owner@company.com",
    subject: "Лид с квиза — {site}",
    template: "Имя: {name}\nТелефон: {phone}",
  });
}

console.log("All email-lead-delivery tests passed.");
