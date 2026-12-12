import assert from "node:assert/strict";

import { normalizeTextForVoiceTts } from "@/lib/voice/tts-normalizer";
import {
  advanceHookDisplayPhase,
  buildApplyHookVariantPatch,
  parseGeneratedHooksPayload,
  resolveInitialHookDisplayPhase,
} from "@/lib/voice/hook-generator";
import { readSafeWidgetAvatarUrl, readVoiceConfig, voiceConfigInputSchema } from "@/lib/voice/types";
import {
  computeSpeechRevealState,
  estimateSpeechDurationSec,
  hasUnclosedMarkdownLink,
  messageHasLinks,
  parseWidgetMessageSegments,
  resolveMicButtonVisualState,
  sanitizeTextForTts,
  shouldShowVoiceStartPrompt,
  stripTrailingUnclosedMarkdownLink,
} from "@/lib/voice/widget-message";
import { StreamingTtsTextChunker } from "@/lib/voice/ws-stream-engine";

function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1. sanitizeTextForTts strips bare URLs & extracts readable Markdown link labels without breaking speech
  {
    assert.equal(
      sanitizeTextForTts("Актуальные цены смотрите в [нашем каталоге](https://strikeplatform.io/catalog?ref=1)."),
      "Актуальные цены смотрите в нашем каталоге.",
    );
    assert.equal(
      sanitizeTextForTts("Вот ссылка на прайс: https://example.com/price-2026.pdf! Жду ваш ответ."),
      "Вот ссылка на прайс! Жду ваш ответ.",
    );
    assert.equal(
      sanitizeTextForTts("Details on [https://example.com/demo](https://example.com/demo) or www.example.com/test."),
      "Details on or.",
    );
    assert.equal(
      sanitizeTextForTts("Обычная русская фраза — без ссылок, с ёлками и тире!"),
      "Обычная русская фраза — без ссылок, с ёлками и тире!",
    );
    assert.equal(sanitizeTextForTts("https://only-url.example.com/path"), "");

    const spoken = normalizeTextForVoiceTts("Отправил [прайс на 2025 год](https://example.com/price). ");
    assert.equal(spoken.includes("https"), false);
    assert.equal(spoken.includes("example"), false);
    assert.ok(spoken.includes("прайс"));
    assert.ok(spoken.endsWith(" "));
    pass("sanitizeTextForTts removes bare URLs, unwraps Markdown labels, and keeps speech clean");
  }

  // 2. parseWidgetMessageSegments parses valid http(s)/Markdown links and blocks XSS schemes
  {
    const segments = parseWidgetMessageSegments(
      "Откройте [Прайс-лист](https://strikeplatform.io/pricing?plan=pro) или https://docs.strikeplatform.io/guide.",
    );
    assert.deepEqual(segments, [
      { type: "text", text: "Откройте " },
      {
        type: "link",
        label: "Прайс-лист",
        url: "https://strikeplatform.io/pricing?plan=pro",
        domain: "strikeplatform.io",
      },
      { type: "text", text: " или " },
      {
        type: "link",
        label: "docs.strikeplatform.io/guide",
        url: "https://docs.strikeplatform.io/guide",
        domain: "docs.strikeplatform.io",
      },
      { type: "text", text: "." },
    ]);
    assert.equal(messageHasLinks("Смотрите [каталог](https://strikeplatform.io/catalog)"), true);
    assert.equal(messageHasLinks("Обычное сообщение без ссылок"), false);

    const xssMarkdown = parseWidgetMessageSegments("Нажмите [сюда](javascript:alert(1)) и [тут](data:text/html,<script>1</script>)");
    assert.equal(
      xssMarkdown.some((item) => item.type === "link"),
      false,
    );
    assert.deepEqual(xssMarkdown, [{ type: "text", text: "Нажмите сюда и тут" }]);

    const unsafeBare = parseWidgetMessageSegments("Тест javascript:alert(1) и vbscript:msgbox(1) <script>x</script>");
    assert.equal(
      unsafeBare.some((item) => item.type === "link"),
      false,
    );
    pass("parseWidgetMessageSegments validates http(s) links and neutralizes javascript:/data:/vbscript: schemes");
  }

  // 3. Backwards compatibility for legacy widget config rows + avatar_url validation
  {
    const legacy = readVoiceConfig({
      widget_title: "Старый агент",
      widget_theme: "light",
    });
    assert.equal(legacy.visual_mode, "orb");
    assert.equal(legacy.avatar_url, null);
    assert.equal(legacy.show_avatar_on_launcher, true);
    assert.equal(legacy.dialog_mode, "stage");
    assert.equal(legacy.allow_view_switch, true);
    assert.equal(legacy.bubble_style, "soft");
    assert.equal(legacy.sync_text_with_speech, true);
    assert.equal(legacy.launcher_style, "accent");
    assert.equal(legacy.launcher_animation, "none");
    assert.equal(legacy.hook_enabled, false);
    assert.equal(legacy.hook_style, "classic");
    assert.equal(legacy.hook_text, "");
    assert.equal(legacy.hook_subtext, "");
    assert.equal(legacy.hook_delay_sec, 4);
    assert.equal(legacy.hook_show_wave, true);
    assert.equal(legacy.hook_typing_intro, true);

    const updated = readVoiceConfig({
      visual_mode: "avatar",
      avatar_url: "/assets/avatars/elena.jpg",
      show_avatar_on_launcher: false,
      dialog_mode: "hybrid",
      allow_view_switch: false,
      bubble_style: "assistant_accent",
      sync_text_with_speech: false,
      launcher_style: "dark_glass",
      launcher_animation: "equalizer",
      hook_enabled: true,
      hook_style: "minimal",
      hook_text: "Подберу шины под вашу модель за 30 секунд",
      hook_subtext: "Голосом или текстом • ответ сразу",
      hook_delay_sec: 7,
      hook_show_wave: false,
      hook_typing_intro: false,
    });
    assert.equal(updated.visual_mode, "avatar");
    assert.equal(updated.avatar_url, "/assets/avatars/elena.jpg");
    assert.equal(updated.show_avatar_on_launcher, false);
    assert.equal(updated.dialog_mode, "hybrid");
    assert.equal(updated.allow_view_switch, false);
    assert.equal(updated.bubble_style, "assistant_accent");
    assert.equal(updated.sync_text_with_speech, false);
    assert.equal(updated.launcher_style, "dark_glass");
    assert.equal(updated.launcher_animation, "equalizer");
    assert.equal(updated.hook_enabled, true);
    assert.equal(updated.hook_style, "minimal");
    assert.equal(updated.hook_text, "Подберу шины под вашу модель за 30 секунд");
    assert.equal(updated.hook_subtext, "Голосом или текстом • ответ сразу");
    assert.equal(updated.hook_delay_sec, 7);
    assert.equal(updated.hook_show_wave, false);
    assert.equal(updated.hook_typing_intro, false);

    assert.equal(readVoiceConfig({ launcher_style: "invalid", launcher_animation: "flash" }).launcher_style, "accent");
    assert.equal(readVoiceConfig({ launcher_style: "invalid", launcher_animation: "flash" }).launcher_animation, "none");
    assert.equal(readVoiceConfig({ hook_style: "floating" }).hook_style, "classic");
    assert.equal(readVoiceConfig({ hook_delay_sec: 99 }).hook_delay_sec, 30);
    assert.equal(voiceConfigInputSchema.safeParse({ hook_style: "classic" }).success, true);
    assert.equal(voiceConfigInputSchema.safeParse({ hook_style: "minimal" }).success, true);
    assert.equal(voiceConfigInputSchema.safeParse({ hook_style: "bubble" }).success, false);
    assert.equal(voiceConfigInputSchema.safeParse({ launcher_style: "light", launcher_animation: "shimmer" }).success, true);
    assert.equal(voiceConfigInputSchema.safeParse({ launcher_style: "neon" }).success, false);
    assert.equal(voiceConfigInputSchema.safeParse({ hook_delay_sec: 31 }).success, false);

    assert.equal(readVoiceConfig({ bubble_style: "user_accent" }).bubble_style, "user_accent");
    assert.equal(readVoiceConfig({ bubble_style: "unexpected_value" }).bubble_style, "soft");

    assert.equal(readSafeWidgetAvatarUrl("/assets/avatars/alex.jpg"), "/assets/avatars/alex.jpg");
    assert.equal(readSafeWidgetAvatarUrl("https://cdn.example.com/avatar.webp"), "https://cdn.example.com/avatar.webp");
    assert.equal(readSafeWidgetAvatarUrl("/assets/avatars/../secret.jpg"), null);
    assert.equal(readSafeWidgetAvatarUrl("javascript:alert(1)"), null);
    assert.equal(voiceConfigInputSchema.safeParse({ avatar_url: "javascript:alert(1)" }).success, false);
    assert.equal(voiceConfigInputSchema.safeParse({ bubble_style: "soft" }).success, true);
    assert.equal(voiceConfigInputSchema.safeParse({ bubble_style: "user_accent" }).success, true);
    assert.equal(voiceConfigInputSchema.safeParse({ bubble_style: "assistant_accent" }).success, true);
    assert.equal(voiceConfigInputSchema.safeParse({ bubble_style: "neon" }).success, false);
    assert.equal(voiceConfigInputSchema.safeParse({ sync_text_with_speech: false }).success, true);
    assert.equal(voiceConfigInputSchema.safeParse({ sync_text_with_speech: "yes" }).success, false);
    assert.equal(
      voiceConfigInputSchema.safeParse({
        visual_mode: "avatar",
        avatar_url: "/assets/avatars/anna.jpg",
        dialog_mode: "hybrid",
        bubble_style: "soft",
        sync_text_with_speech: true,
      }).success,
      true,
    );
    pass("readVoiceConfig preserves backwards-compatible defaults and validates avatar URLs safely");
  }

  // 4. StreamingTtsTextChunker does not split open Markdown links mid-URL
  {
    assert.equal(hasUnclosedMarkdownLink("Вот ссылка [Каталог"), true);
    assert.equal(hasUnclosedMarkdownLink("Вот ссылка [Каталог](https://site.ru/price"), true);
    assert.equal(hasUnclosedMarkdownLink("Вот ссылка [Каталог](https://site.ru/price)."), false);

    const chunker = new StreamingTtsTextChunker();
    const first = chunker.push("Вот наш подробный каталог [Каталог услуг](https://example.com/a. ");
    assert.equal(first.length, 0);
    const second = chunker.push("b/catalog). Продолжим оформление заказа!");
    const combined = [...first, ...second, ...chunker.flush()].join("");
    assert.ok(combined.includes("[Каталог услуг](https://example.com/a. b/catalog)"));
    pass("StreamingTtsTextChunker keeps Markdown links intact before TTS normalization");
  }

  // 5. Speech-synchronized word & link reveal calculation
  {
    const sample = "Привет! Вот подробности в [нашем каталоге](https://strikeplatform.io/catalog) и дальше по тексту.";

    const atZero = computeSpeechRevealState(sample, 0);
    assert.equal(atZero.revealedWords, 0);
    assert.equal(atZero.visibleLinks.length, 0);
    assert.equal(atZero.isComplete, false);

    // At 30% of 9 tokens (ceil(2.7)=3): "Привет!", "Вот", "подробности" -> link is at index 4, not yet revealed
    const atEarly = computeSpeechRevealState(sample, 0.3);
    assert.equal(atEarly.totalWords, 9);
    assert.equal(atEarly.revealedWords, 3);
    assert.equal(atEarly.visibleLinks.length, 0);
    assert.equal(atEarly.isComplete, false);

    // At 60% (ceil(5.4)=6): covers link_inline at index 4 -> full intact link card appears
    const atMid = computeSpeechRevealState(sample, 0.6);
    assert.equal(atMid.revealedWords, 6);
    assert.equal(atMid.visibleLinks.length, 1);
    assert.deepEqual(atMid.visibleLinks[0], {
      label: "нашем каталоге",
      url: "https://strikeplatform.io/catalog",
      domain: "strikeplatform.io",
    });

    const atFull = computeSpeechRevealState(sample, 1);
    assert.equal(atFull.revealedWords, atFull.totalWords);
    assert.equal(atFull.visibleLinks.length, 1);
    assert.equal(atFull.isComplete, true);

    assert.equal(
      stripTrailingUnclosedMarkdownLink("Открывайте [наш каталог](https://strikeplatform.io/cat"),
      "Открывайте",
    );
    const streamingReveal = computeSpeechRevealState("Открывайте [наш каталог](https://strikeplatform.io/cat", 1, {
      streaming: true,
    });
    assert.equal(streamingReveal.totalWords, 1);
    assert.equal(streamingReveal.tokens[0]?.type, "word");

    const normalDur = estimateSpeechDurationSec("Это тестовая фраза для проверки скорости речи.", 1.0);
    const fastDur = estimateSpeechDurationSec("Это тестовая фраза для проверки скорости речи.", 1.3);
    assert.ok(normalDur > fastDur);
    pass("computeSpeechRevealState reveals words and atomic link cards cleanly across 0%, mid, and 100%");
  }

  // 6. AI Hook Generator response parser & schema validation
  {
    const fencedJson = [
      "```json",
      JSON.stringify({
        variants: [
          {
            angle: "Подбор",
            launcher_label: "Подобрать шины",
            hook_text: "👋 Подберу шины под вашу модель и сезон за 30 секунд",
            hook_subtext: "Голосом или текстом • ответ сразу",
          },
          {
            angle: "Цена и наличие",
            launcher_label: "Узнать цену",
            hook_text: "Подскажу наличие и точную цену по вашему размеру",
            hook_subtext: "Без номера телефона и ожидания",
          },
          {
            angle: "Экспертный совет",
            launcher_label: "Совет мастера",
            hook_text: "Сравню 2–3 подходящие модели шин без переплаты",
            hook_subtext: "Честный подбор за минуту",
          },
          {
            angle: "Быстрый старт",
            launcher_label: "Проверить склад",
            hook_text: "Сразу проверю остатки на складе и время доставки",
            hook_subtext: "Ответ за несколько секунд",
          },
        ],
      }),
      "```",
    ].join("\n");

    const variants = parseGeneratedHooksPayload(fencedJson);
    assert.equal(variants.length, 4);
    assert.equal(variants[0]!.hook_text, "Подберу шины под вашу модель и сезон за 30 секунд");
    assert.equal(variants[1]!.launcher_label, "Узнать цену");

    assert.throws(() => parseGeneratedHooksPayload('{"variants":[]}'));
    assert.throws(() => parseGeneratedHooksPayload("not json"));
    pass("parseGeneratedHooksPayload validates 4 variants and strips fences & leading emoji");
  }

  // 7. Applying hook variant preserves launcher label by default & typing phase transitions cleanly
  {
    const sampleVariant = {
      angle: "Подбор",
      launcher_label: "Подобрать шины",
      hook_text: "Подберу шины под вашу модель и сезон за 30 секунд",
      hook_subtext: "Голосом или текстом • ответ сразу",
    };

    const defaultPatch = buildApplyHookVariantPatch(sampleVariant);
    assert.deepEqual(defaultPatch, {
      hook_text: sampleVariant.hook_text,
      hook_subtext: sampleVariant.hook_subtext,
      hook_enabled: true,
    });
    assert.equal("widget_launcher_label" in defaultPatch, false);

    const patchWithLabel = buildApplyHookVariantPatch(sampleVariant, { applyLauncherLabel: true });
    assert.equal(patchWithLabel.widget_launcher_label, "Подобрать шины");

    assert.equal(resolveInitialHookDisplayPhase("", true), "none");
    assert.equal(resolveInitialHookDisplayPhase("   ", false), "none");
    assert.equal(resolveInitialHookDisplayPhase("Подберу шины", false), "revealed");
    const startTyping = resolveInitialHookDisplayPhase("Подберу шины", true);
    assert.equal(startTyping, "typing");
    assert.equal(advanceHookDisplayPhase(startTyping, "Подберу шины"), "revealed");
    assert.equal(advanceHookDisplayPhase(startTyping, "  "), "none");
    pass("buildApplyHookVariantPatch preserves launcher label by default and hook typing phase advances cleanly");
  }

  // 8. Unified mic button visual state & Option A voice start prompt visibility
  {
    const idle = resolveMicButtonVisualState({ supported: true, isRecording: false });
    assert.equal(idle.state, "idle");
    assert.equal(idle.showMicOffIcon, false);
    assert.equal(idle.tooltip, "Нажмите, чтобы говорить");

    const connecting = resolveMicButtonVisualState({
      supported: true,
      isConnecting: true,
      isRecording: false,
    });
    assert.equal(connecting.state, "connecting");
    assert.equal(connecting.showMicOffIcon, false);

    const active = resolveMicButtonVisualState({ supported: true, isRecording: true });
    assert.equal(active.state, "active");
    assert.equal(active.showMicOffIcon, false);

    const muted = resolveMicButtonVisualState({
      supported: true,
      isRecording: false,
      isMicPaused: true,
    });
    assert.equal(muted.state, "muted");
    assert.equal(muted.showMicOffIcon, true);

    const denied = resolveMicButtonVisualState({ supported: false, isRecording: false });
    assert.equal(denied.state, "denied");
    assert.equal(denied.showMicOffIcon, true);

    const permissionDenied = resolveMicButtonVisualState({
      supported: true,
      micDenied: true,
      isRecording: false,
    });
    assert.equal(permissionDenied.state, "denied");
    assert.equal(permissionDenied.showMicOffIcon, true);

    assert.equal(
      shouldShowVoiceStartPrompt({
        isChatView: true,
        hasUserMessages: false,
        isSessionActive: false,
        isConnecting: false,
        hasDraftText: false,
      }),
      true,
    );
    assert.equal(
      shouldShowVoiceStartPrompt({
        isChatView: false,
        hasUserMessages: false,
        isSessionActive: false,
        isConnecting: false,
        hasDraftText: false,
      }),
      false,
    );
    assert.equal(
      shouldShowVoiceStartPrompt({
        isChatView: true,
        hasUserMessages: true,
        isSessionActive: false,
        isConnecting: false,
        hasDraftText: false,
      }),
      false,
    );
    assert.equal(
      shouldShowVoiceStartPrompt({
        isChatView: true,
        hasUserMessages: false,
        isSessionActive: true,
        isConnecting: false,
        hasDraftText: false,
      }),
      false,
    );
    assert.equal(
      shouldShowVoiceStartPrompt({
        isChatView: true,
        hasUserMessages: false,
        isSessionActive: false,
        isConnecting: false,
        hasDraftText: true,
      }),
      false,
    );
    pass("resolveMicButtonVisualState and shouldShowVoiceStartPrompt handle all states consistently");
  }

  console.log(`\nALL ${passed} WIDGET CHAT & AVATAR TESTS PASSED`);
}

runTests();
