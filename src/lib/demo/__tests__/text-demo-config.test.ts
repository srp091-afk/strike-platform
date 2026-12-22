import assert from "node:assert/strict";
import { test } from "node:test";

import { DEFAULT_WIDGET_SETTINGS, type WidgetSettings } from "@/lib/agent-models";
import {
  buildTextDemoUrl,
  computeRevealStep,
  createSlidingWindowRateLimiter,
  DEFAULT_TEXT_DEMO_ACCENT,
  DEFAULT_TEXT_DEMO_CONFIG,
  normalizeSuggestedQuestions,
  normalizeTextDemoAccentColor,
  readTextDemoConfig,
  resolvePublicTextDemoConfig,
  sanitizeDemoChatMessages,
  type TextDemoConfig,
} from "@/lib/demo/text-demo-config";

function makeWidget(overrides: Partial<WidgetSettings> = {}): WidgetSettings {
  return { ...DEFAULT_WIDGET_SETTINGS, ...overrides };
}

function makeDemo(overrides: Partial<TextDemoConfig> = {}): TextDemoConfig {
  return { ...DEFAULT_TEXT_DEMO_CONFIG, slug: "sales-bot", enabled: true, ...overrides };
}

test("resolvePublicTextDemoConfig inherits Web Widget defaults and applies neutral accent fallback", () => {
  const resolved = resolvePublicTextDemoConfig({
    agentName: "UBClub Manager",
    widget: makeWidget({
      widget_avatar_agent: "https://cdn.example.com/avatar.png",
      widget_greeting: "Привет из виджета!",
      widget_color_header_bg: "#171717",
      widget_hide_branding: true,
    }),
    demo: makeDemo(),
    allowWhiteLabel: true,
    responseDelaySec: 12,
  });

  assert.equal(resolved.agentType, "text");
  assert.equal(resolved.slug, "sales-bot");
  // Default widget name falls back to agentName.
  assert.equal(resolved.displayName, "UBClub Manager");
  assert.equal(resolved.avatarUrl, "https://cdn.example.com/avatar.png");
  // Neutral #171717 widget header falls back to signature STRIKE #D91E48.
  assert.equal(resolved.accentColor, DEFAULT_TEXT_DEMO_ACCENT);
  assert.equal(resolved.greeting, "Привет из виджета!");
  assert.equal(resolved.showPoweredBy, false);
  // Demo response delay is capped at 3 seconds.
  assert.equal(resolved.responseDelaySec, 3);
});

test("resolvePublicTextDemoConfig inherits custom widget name and accent, respects explicit demo overrides", () => {
  const inherited = resolvePublicTextDemoConfig({
    agentName: "Raw Name",
    widget: makeWidget({
      widget_agent_name: "Консультант Анна",
      widget_color_header_bg: "#2563EB",
      widget_hide_branding: false,
    }),
    demo: makeDemo(),
    allowWhiteLabel: false,
  });

  assert.equal(inherited.displayName, "Консультант Анна");
  assert.equal(inherited.accentColor, "#2563EB");
  assert.equal(inherited.showPoweredBy, true);

  const overridden = resolvePublicTextDemoConfig({
    agentName: "Raw Name",
    widget: makeWidget({
      widget_agent_name: "Консультант Анна",
      widget_avatar_agent: "https://cdn.example.com/widget.png",
      widget_color_header_bg: "#2563EB",
      widget_greeting: "Widget greeting",
      widget_hide_branding: true,
    }),
    demo: makeDemo({
      title: "Demo Anna",
      subtitle: "AI assistant for UBClub",
      avatarCleared: true,
      accentColor: "#059669",
      greeting: "Demo greeting",
      suggestedQuestions: ["Pricing?", "How to start?"],
      hideBranding: true,
    }),
    // Even if hideBranding is true, white-label requires plan permission.
    allowWhiteLabel: false,
  });

  assert.equal(overridden.displayName, "Demo Anna");
  assert.equal(overridden.subtitle, "AI assistant for UBClub");
  assert.equal(overridden.avatarUrl, null);
  assert.equal(overridden.accentColor, "#059669");
  assert.equal(overridden.greeting, "Demo greeting");
  assert.deepEqual(overridden.suggestedQuestions, ["Pricing?", "How to start?"]);
  assert.equal(overridden.showPoweredBy, true);
});

test("readTextDemoConfig supports both DB columns and active_channels fallback", () => {
  const fromColumns = readTextDemoConfig({
    demo_enabled: true,
    demo_slug: "My-Demo",
    demo_config: {
      title: "Custom",
      accentColor: "#7c3aed",
      suggestedQuestions: ["A", "a", "B", "C", "D", "E"],
      typingAnimation: false,
      showLanguagePicker: false,
      hideBranding: true,
      avatarUrl: "javascript:alert(1)",
    },
  });
  assert.equal(fromColumns.enabled, true);
  assert.equal(fromColumns.slug, "my-demo");
  assert.equal(fromColumns.accentColor, "#7C3AED");
  assert.equal(fromColumns.avatarUrl, null);
  assert.deepEqual(fromColumns.suggestedQuestions, ["A", "B", "C", "D"]);
  assert.equal(fromColumns.typingAnimation, false);
  assert.equal(fromColumns.showLanguagePicker, false);
  assert.equal(fromColumns.voiceInputEnabled, true);
  assert.equal(fromColumns.hideBranding, true);

  const voiceDisabled = readTextDemoConfig({
    demo_enabled: true,
    demo_slug: "no-mic",
    demo_config: { voiceInputEnabled: false },
  });
  assert.equal(voiceDisabled.voiceInputEnabled, false);

  const resolvedDisabled = resolvePublicTextDemoConfig({
    agentName: "Bot",
    widget: makeWidget(),
    demo: voiceDisabled,
    allowWhiteLabel: false,
  });
  assert.equal(resolvedDisabled.voiceInputEnabled, false);

  const fromFallback = readTextDemoConfig({
    active_channels: {
      widget: true,
      text_demo: {
        enabled: true,
        slug: "fallback-slug",
        config: { subtitle: "Sub", accentColor: "#EA580C" },
      },
    },
  });
  assert.equal(fromFallback.enabled, true);
  assert.equal(fromFallback.slug, "fallback-slug");
  assert.equal(fromFallback.subtitle, "Sub");
  assert.equal(fromFallback.accentColor, "#EA580C");
  assert.equal(fromFallback.typingAnimation, true);
  assert.equal(fromFallback.showLanguagePicker, true);
  assert.equal(fromFallback.hideBranding, null);
});

test("buildTextDemoUrl builds URLs with optional ?lang= parameter", () => {
  assert.equal(buildTextDemoUrl("https://www.strikeplatform.io/", "abc123"), "https://www.strikeplatform.io/demo/abc123");
  assert.equal(buildTextDemoUrl("https://www.strikeplatform.io", "abc123", "auto"), "https://www.strikeplatform.io/demo/abc123");
  assert.equal(buildTextDemoUrl("https://www.strikeplatform.io", "abc123", "sk"), "https://www.strikeplatform.io/demo/abc123?lang=sk");
  assert.equal(buildTextDemoUrl("https://www.strikeplatform.io", "abc123", "ru"), "https://www.strikeplatform.io/demo/abc123?lang=ru");
  assert.equal(buildTextDemoUrl("https://www.strikeplatform.io", "abc123", "en"), "https://www.strikeplatform.io/demo/abc123?lang=en");
  assert.equal(buildTextDemoUrl("https://www.strikeplatform.io", ""), "");
});

test("normalizeSuggestedQuestions and normalizeTextDemoAccentColor clean edge cases", () => {
  assert.equal(normalizeTextDemoAccentColor("#d91e48"), "#D91E48");
  assert.equal(normalizeTextDemoAccentColor("invalid", "#CF0234"), "#CF0234");
  assert.deepEqual(
    normalizeSuggestedQuestions(["  Hello   world  ", "hello world", "", 123, "Q2", "Q3", "Q4", "Q5"]),
    ["Hello world", "Q2", "Q3", "Q4"],
  );
});

test("computeRevealStep scales speed adaptively and stays within bounds", () => {
  const shortStep = computeRevealStep(60, 0);
  const mediumStep = computeRevealStep(250, 0);
  const longStep = computeRevealStep(900, 0);

  assert.equal(shortStep.nextChars, 2);
  assert.equal(mediumStep.nextChars, 5);
  assert.equal(longStep.nextChars, 10);
  assert.ok(mediumStep.nextChars > shortStep.nextChars);
  assert.ok(longStep.nextChars > mediumStep.nextChars);
  assert.ok(longStep.intervalMs <= shortStep.intervalMs);

  // Word-boundary snap on short string ("Hello " -> 6 chars).
  const snapped = computeRevealStep(60, 0, "Hello world this is a short response.");
  assert.equal(snapped.nextChars, 6);

  const doneStep = computeRevealStep(42, 42);
  assert.equal(doneStep.nextChars, 42);

  // Monotonic progression reaches exact totalChars.
  let pos = 0;
  const text = "Привет! Это плавная анимация появления текста с аккуратным курсором и поддержкой Markdown.";
  let guard = 0;
  while (pos < text.length && guard < 100) {
    const step = computeRevealStep(text.length, pos, text);
    assert.ok(step.nextChars > pos);
    pos = step.nextChars;
    guard += 1;
  }
  assert.equal(pos, text.length);
});

test("sanitizeDemoChatMessages validates roles, truncates messages, and caps history", () => {
  assert.equal(sanitizeDemoChatMessages(null), null);
  assert.equal(sanitizeDemoChatMessages([]), null);
  assert.equal(sanitizeDemoChatMessages([{ role: "assistant", content: "hi" }]), null);
  assert.equal(sanitizeDemoChatMessages([{ role: "system", content: "hack" }]), null);

  const long = "a".repeat(2500);
  const many = Array.from({ length: 30 }, (_, idx) => ({
    role: idx % 2 === 0 ? "assistant" : "user",
    content: idx === 29 ? long : `msg ${idx}`,
  }));

  const cleaned = sanitizeDemoChatMessages(many);
  assert.ok(cleaned);
  assert.equal(cleaned.length, 20);
  assert.equal(cleaned[cleaned.length - 1]!.role, "user");
  assert.equal(cleaned[cleaned.length - 1]!.content.length, 2000);
});

test("createSlidingWindowRateLimiter enforces per-key limits and resets after window", () => {
  const limiter = createSlidingWindowRateLimiter({ maxRequests: 3, windowMs: 60_000 });
  const t0 = 1_000_000;

  assert.equal(limiter.check("ip:1", t0).allowed, true);
  assert.equal(limiter.check("ip:1", t0 + 100).allowed, true);
  assert.equal(limiter.check("ip:1", t0 + 200).allowed, true);

  const blocked = limiter.check("ip:1", t0 + 300);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);
  assert.ok(blocked.retryAfterSec >= 59 && blocked.retryAfterSec <= 60);

  // Separate key is unaffected.
  assert.equal(limiter.check("ip:2", t0 + 300).allowed, true);

  // After window expires, first key is allowed again.
  assert.equal(limiter.check("ip:1", t0 + 60_001).allowed, true);
});
