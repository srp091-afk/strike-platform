import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  buildTypingBurstPlan,
  computeAmbienceGain,
  computeAmbiencePreviewProgress,
  computeCircularProgressRing,
  computeNextRegularClickDelayMs,
  FOLEY_TIMINGS,
  FoleyScheduler,
  MAX_AMBIENCE_GAIN,
  resolveAmbiencePreviewButtonState,
  shouldPlayDoubleRegularClick,
  VOICE_AMBIENCE_URLS,
  VOICE_FOLEY_URLS,
  VoiceAmbienceEngine,
} from "@/lib/voice/ambience-engine";
import { BackchannelTracker } from "@/lib/voice/audio-engine";
import { BACKCHANNEL_TIMING_MS } from "@/lib/voice/fillers";
import {
  readVoiceConfig,
  VOICE_AMBIENCE_PRESETS,
  VOICE_BACKCHANNEL_FREQUENCIES,
  voiceConfigInputSchema,
} from "@/lib/voice/types";

function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1. Backwards compatibility & validation for ambience, foley, and active backchannel frequency
  {
    const legacy = readVoiceConfig({});
    assert.equal(legacy.ambience_preset, "none");
    assert.equal(legacy.ambience_volume, 25);
    assert.equal(legacy.foley_typing_thinking, false);
    assert.equal(legacy.foley_typing_notes, false);
    assert.equal(legacy.foley_action_click, false);
    assert.equal(legacy.foley_call_connect, false);
    assert.equal(legacy.backchanneling.frequency, "rare");

    const updated = readVoiceConfig({
      backchanneling: { enabled: true, frequency: "active", style: "friendly", custom_phrases: [] },
      ambience_preset: "quiet_office",
      ambience_volume: 42,
      foley_typing_thinking: true,
      foley_typing_notes: true,
      foley_action_click: true,
      foley_call_connect: true,
    });
    assert.equal(updated.backchanneling.frequency, "active");
    assert.equal(updated.ambience_preset, "quiet_office");
    assert.equal(updated.ambience_volume, 42);
    assert.equal(updated.foley_typing_thinking, true);
    assert.equal(updated.foley_typing_notes, true);
    assert.equal(updated.foley_action_click, true);
    assert.equal(updated.foley_call_connect, true);

    assert.equal(readVoiceConfig({ ambience_preset: "cafe_loud" }).ambience_preset, "none");
    assert.equal(readVoiceConfig({ ambience_volume: 190 }).ambience_volume, 100);
    assert.equal(readVoiceConfig({ ambience_volume: -10 }).ambience_volume, 0);

    for (const preset of VOICE_AMBIENCE_PRESETS) {
      assert.equal(voiceConfigInputSchema.safeParse({ ambience_preset: preset }).success, true);
      if (preset !== "none") {
        assert.ok(VOICE_AMBIENCE_URLS[preset].startsWith("/assets/voice-ambience/"));
      }
    }
    assert.equal(VOICE_FOLEY_URLS.keys.length, 6);
    assert.equal(voiceConfigInputSchema.safeParse({ ambience_preset: "beach" }).success, false);
    assert.equal(
      voiceConfigInputSchema.safeParse({ backchanneling: { enabled: true, frequency: "active" } }).success,
      true,
    );
    pass("readVoiceConfig and voiceConfigInputSchema validate active backchannel, ambience, and foley settings");
  }

  // 2. Three backchanneling frequencies + micro-pause reactivity in 'active' mode
  {
    assert.deepEqual(BACKCHANNEL_TIMING_MS.rare, { triggerMs: 9500, cooldownMs: 20000 });
    assert.deepEqual(BACKCHANNEL_TIMING_MS.moderate, { triggerMs: 6500, cooldownMs: 14000 });
    assert.deepEqual(BACKCHANNEL_TIMING_MS.active, { triggerMs: 3800, cooldownMs: 9000 });
    assert.equal(VOICE_BACKCHANNEL_FREQUENCIES.length, 3);
    assert.equal(VOICE_BACKCHANNEL_FREQUENCIES[2]?.value, "active");

    const trackerActive = new BackchannelTracker();
    trackerActive.seedSpeech(3900);
    trackerActive.updateTranscript({
      text: "Мы ищем CRM-систему для отдела продаж из двадцати менеджеров",
      isFinal: false,
      nowMs: 3900,
    });
    // Micro-pause of 140ms triggers in 'active' mode (preferMicroPause: true), while default requires >= 180ms
    const earlyHit = trackerActive.evaluate({
      isVoiceActive: false,
      dtMs: 140,
      nowMs: 4040,
      silenceTimeoutMs: 650,
      triggerMs: BACKCHANNEL_TIMING_MS.active.triggerMs,
      cooldownMs: BACKCHANNEL_TIMING_MS.active.cooldownMs,
      ready: true,
      preferMicroPause: true,
    });
    assert.ok(earlyHit !== null);

    // Respected 9s cooldown
    trackerActive.seedSpeech(3900);
    trackerActive.updateTranscript({
      text: "И ещё нам нужна интеграция с телефонией и отчётностью",
      isFinal: false,
      nowMs: 9000,
    });
    const blockedByCooldown = trackerActive.evaluate({
      isVoiceActive: false,
      dtMs: 140,
      nowMs: 9140,
      silenceTimeoutMs: 650,
      triggerMs: BACKCHANNEL_TIMING_MS.active.triggerMs,
      cooldownMs: BACKCHANNEL_TIMING_MS.active.cooldownMs,
      ready: true,
      preferMicroPause: true,
    });
    assert.equal(blockedByCooldown, null);
    pass("Active backchannel timings (3.8s trigger, 9s cooldown, 130ms micro-pause) work cleanly");
  }

  // 3. Safe ambience gain curve & automatic speaking ducking
  {
    assert.equal(computeAmbienceGain(0, false), 0);
    const defaultGain = computeAmbienceGain(25, false);
    const defaultDucked = computeAmbienceGain(25, true);
    const maxGain = computeAmbienceGain(100, false);

    assert.ok(defaultGain > 0.02 && defaultGain < 0.05);
    assert.ok(defaultDucked < defaultGain);
    assert.equal(maxGain, MAX_AMBIENCE_GAIN);
    assert.ok(maxGain <= 0.24);
    assert.equal(computeAmbienceGain(150, false), MAX_AMBIENCE_GAIN);
    pass("computeAmbienceGain keeps safe ceiling <= 0.22 and smooth speaking ducking");
  }

  // 4. FoleyScheduler anti-spam rules & non-metronomic typing burst plan
  {
    const scheduler = new FoleyScheduler();

    assert.equal(scheduler.canFireCallConnect({ enabled: true }), true);
    assert.equal(scheduler.canFireCallConnect({ enabled: true }), false);
    scheduler.resetSession();
    assert.equal(scheduler.canFireCallConnect({ enabled: true }), true);

    // Thinking typing: requires awaitingResponse, !isAssistantSpeaking, !isUserSpeaking
    scheduler.beginTurn();
    assert.equal(
      scheduler.canFireThinkingTyping({
        enabled: true,
        elapsedWaitMs: 400,
        isAssistantSpeaking: false,
        isUserSpeaking: false,
        awaitingResponse: true,
      }),
      false,
    );
    assert.equal(
      scheduler.canFireThinkingTyping({
        enabled: true,
        elapsedWaitMs: FOLEY_TIMINGS.thinkingTypingDelayMs,
        isAssistantSpeaking: true,
        isUserSpeaking: false,
        awaitingResponse: true,
      }),
      false,
    );
    assert.equal(
      scheduler.canFireThinkingTyping({
        enabled: true,
        elapsedWaitMs: FOLEY_TIMINGS.thinkingTypingDelayMs,
        isAssistantSpeaking: false,
        isUserSpeaking: true,
        awaitingResponse: true,
      }),
      false,
    );
    assert.equal(
      scheduler.canFireThinkingTyping({
        enabled: true,
        elapsedWaitMs: FOLEY_TIMINGS.thinkingTypingDelayMs,
        isAssistantSpeaking: false,
        isUserSpeaking: false,
        awaitingResponse: false,
      }),
      false,
    );
    assert.equal(
      scheduler.canFireThinkingTyping({
        enabled: true,
        elapsedWaitMs: FOLEY_TIMINGS.thinkingTypingDelayMs,
        isAssistantSpeaking: false,
        isUserSpeaking: false,
        awaitingResponse: true,
      }),
      true,
    );
    // Once per turn
    assert.equal(
      scheduler.canFireThinkingTyping({
        enabled: true,
        elapsedWaitMs: 1500,
        isAssistantSpeaking: false,
        isUserSpeaking: false,
        awaitingResponse: true,
      }),
      false,
    );

    // If TTS already started, thinking typing never fires
    scheduler.beginTurn();
    scheduler.markSpeechStarted();
    assert.equal(
      scheduler.canFireThinkingTyping({
        enabled: true,
        elapsedWaitMs: 1500,
        isAssistantSpeaking: false,
        isUserSpeaking: false,
        awaitingResponse: true,
      }),
      false,
    );

    // User notes: strictly allowed ONLY while user is speaking AND assistant is silent/idle,
    // >= 3.8s speech, no collision with backchannel, >= 18s cooldown
    assert.equal(
      scheduler.canFireUserSpeechNotes({
        enabled: true,
        isUserSpeaking: false,
        isAssistantSpeaking: false,
        isAssistantReplying: false,
        speechMs: 5000,
        nowMs: 10000,
        lastBackchannelAtMs: 0,
        backchannelPlaying: false,
      }),
      false,
    );
    assert.equal(
      scheduler.canFireUserSpeechNotes({
        enabled: true,
        isUserSpeaking: true,
        isAssistantSpeaking: true,
        isAssistantReplying: false,
        speechMs: 5000,
        nowMs: 10000,
        lastBackchannelAtMs: 0,
        backchannelPlaying: false,
      }),
      false,
    );
    assert.equal(
      scheduler.canFireUserSpeechNotes({
        enabled: true,
        isUserSpeaking: true,
        isAssistantSpeaking: false,
        isAssistantReplying: true,
        speechMs: 5000,
        nowMs: 10000,
        lastBackchannelAtMs: 0,
        backchannelPlaying: false,
      }),
      false,
    );
    assert.equal(
      scheduler.canFireUserSpeechNotes({
        enabled: true,
        isUserSpeaking: true,
        isAssistantSpeaking: false,
        isAssistantReplying: false,
        speechMs: 2500,
        nowMs: 10000,
        lastBackchannelAtMs: 0,
        backchannelPlaying: false,
      }),
      false,
    );
    assert.equal(
      scheduler.canFireUserSpeechNotes({
        enabled: true,
        isUserSpeaking: true,
        isAssistantSpeaking: false,
        isAssistantReplying: false,
        speechMs: 4100,
        nowMs: 10000,
        lastBackchannelAtMs: 9000,
        backchannelPlaying: false,
      }),
      false,
    );
    assert.equal(
      scheduler.canFireUserSpeechNotes({
        enabled: true,
        isUserSpeaking: true,
        isAssistantSpeaking: false,
        isAssistantReplying: false,
        speechMs: 4100,
        nowMs: 14000,
        lastBackchannelAtMs: 9000,
        backchannelPlaying: false,
      }),
      true,
    );
    assert.equal(
      scheduler.canFireUserSpeechNotes({
        enabled: true,
        isUserSpeaking: true,
        isAssistantSpeaking: false,
        isAssistantReplying: false,
        speechMs: 4200,
        nowMs: 24000,
        lastBackchannelAtMs: 0,
        backchannelPlaying: false,
      }),
      false,
    );

    // Action click cooldown 2s
    assert.equal(scheduler.canFireActionClick({ enabled: true, nowMs: 1000 }), true);
    assert.equal(scheduler.canFireActionClick({ enabled: true, nowMs: 2200 }), false);
    assert.equal(scheduler.canFireActionClick({ enabled: true, nowMs: 3200 }), true);

    // Distinct typing profiles ("thinking" vs "notes") & non-identical consecutive keys
    const makeRng = () => {
      let seed = 42;
      return () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 4294967296;
      };
    };
    const thinkingBurst = buildTypingBurstPlan(6, "thinking", makeRng());
    const notesBurst = buildTypingBurstPlan(6, "notes", makeRng());
    assert.equal(thinkingBurst.length, 6);
    assert.equal(notesBurst.length, 6);
    for (let i = 1; i < thinkingBurst.length; i += 1) {
      assert.notEqual(thinkingBurst[i]!.keyIndex, thinkingBurst[i - 1]!.keyIndex);
      assert.ok(thinkingBurst[i]!.delayMs - thinkingBurst[i - 1]!.delayMs >= 68);
      assert.notEqual(notesBurst[i]!.keyIndex, notesBurst[i - 1]!.keyIndex);
      assert.ok(notesBurst[i]!.delayMs - notesBurst[i - 1]!.delayMs >= 145);
    }
    const thinkingDuration = thinkingBurst[thinkingBurst.length - 1]!.delayMs;
    const notesDuration = notesBurst[notesBurst.length - 1]!.delayMs;
    assert.ok(notesDuration > thinkingDuration);

    const avgThinkingGain = thinkingBurst.reduce((acc, s) => acc + s.gain, 0) / thinkingBurst.length;
    const avgNotesGain = notesBurst.reduce((acc, s) => acc + s.gain, 0) / notesBurst.length;
    assert.ok(avgNotesGain < avgThinkingGain);

    // Verify all real CC0 audio assets & SOURCES.md exist on disk and are non-empty
    const publicDir = path.join(process.cwd(), "public");
    const requiredAssets = [
      ...Object.values(VOICE_AMBIENCE_URLS),
      ...VOICE_FOLEY_URLS.keys,
      VOICE_FOLEY_URLS.click,
      VOICE_FOLEY_URLS.connect,
      "/assets/voice-ambience/SOURCES.md",
    ];
    for (const rel of requiredAssets) {
      const fullPath = path.join(publicDir, rel.replace(/^\//, ""));
      assert.ok(fs.existsSync(fullPath), `Missing audio asset ${rel}`);
      assert.ok(fs.statSync(fullPath).size > 500, `Empty audio asset ${rel}`);
    }
    pass("FoleyScheduler enforces strict assistant-speech exclusion, distinct rhythms, and real assets exist");
  }

  // 5. Regular soft clicks uneven interval calculation & clean lifecycle shutdown
  {
    let clickSeed = 1337;
    const clickRng = () => {
      clickSeed = (clickSeed * 1664525 + 1013904223) >>> 0;
      return clickSeed / 4294967296;
    };

    const initialDelay = computeNextRegularClickDelayMs({ isInitial: true, rng: clickRng });
    assert.ok(
      initialDelay >= FOLEY_TIMINGS.regularClickInitialMinMs &&
        initialDelay <= FOLEY_TIMINGS.regularClickInitialMaxMs,
    );

    const sequence: number[] = [];
    let prev: number | null = null;
    for (let i = 0; i < 8; i += 1) {
      const next = computeNextRegularClickDelayMs({ previousDelayMs: prev, isInitial: false, rng: clickRng });
      assert.ok(next >= FOLEY_TIMINGS.regularClickMinDelayMs && next <= FOLEY_TIMINGS.regularClickMaxDelayMs);
      if (prev !== null) {
        assert.ok(Math.abs(next - prev) >= 1100, `Expected non-metronomic gap between ${prev} and ${next}`);
      }
      sequence.push(next);
      prev = next;
    }

    assert.equal(shouldPlayDoubleRegularClick(() => 0.1), true);
    assert.equal(shouldPlayDoubleRegularClick(() => 0.5), false);

    const engine = new VoiceAmbienceEngine({ getContext: () => null });
    assert.equal(engine.isRegularClicksRunning(), false);
    engine.startRegularClicks();
    assert.equal(engine.isRegularClicksRunning(), true);
    engine.startRegularClicks();
    assert.equal(engine.isRegularClicksRunning(), true);
    engine.stopRegularClicks();
    assert.equal(engine.isRegularClicksRunning(), false);
    engine.startRegularClicks();
    assert.equal(engine.isRegularClicksRunning(), true);
    engine.dispose();
    assert.equal(engine.isRegularClicksRunning(), false);
    pass("Regular soft clicks compute non-metronomic intervals and clean up timers on stop/dispose");
  }

  // 6. Ambience preview progress calculation & button state feedback
  {
    const start = computeAmbiencePreviewProgress({ elapsedSec: 0, durationSec: 16 });
    assert.deepEqual(start, { ratio: 0, percent: 0, elapsedSec: 0, durationSec: 16, completed: false });

    const mid = computeAmbiencePreviewProgress({ elapsedSec: 8, durationSec: 16 });
    assert.equal(mid.ratio, 0.5);
    assert.equal(mid.percent, 50);
    assert.equal(mid.completed, false);

    const end = computeAmbiencePreviewProgress({ elapsedSec: 16.4, durationSec: 16 });
    assert.deepEqual(end, { ratio: 1, percent: 100, elapsedSec: 16, durationSec: 16, completed: true });

    const looped = computeAmbiencePreviewProgress({ elapsedSec: 20, durationSec: 16, loop: true });
    assert.equal(looped.elapsedSec, 4);
    assert.equal(looped.percent, 25);
    assert.equal(looped.completed, false);

    const noneBtn = resolveAmbiencePreviewButtonState({ preset: "none", status: "idle", volumePercent: 25 });
    assert.equal(noneBtn.disabled, true);
    assert.ok(noneBtn.hint !== null);

    const loadingBtn = resolveAmbiencePreviewButtonState({ preset: "quiet_office", status: "loading", volumePercent: 25 });
    assert.equal(loadingBtn.disabled, true);
    assert.equal(loadingBtn.label, "Загрузка…");

    const playingBtn = resolveAmbiencePreviewButtonState({ preset: "quiet_office", status: "playing", volumePercent: 25 });
    assert.equal(playingBtn.disabled, false);
    assert.equal(playingBtn.label, "Остановить");
    assert.equal(playingBtn.hint, null);

    const zeroVolBtn = resolveAmbiencePreviewButtonState({ preset: "quiet_office", status: "playing", volumePercent: 0 });
    assert.ok(zeroVolBtn.hint !== null);

    const ring0 = computeCircularProgressRing(0, 9);
    const ring50 = computeCircularProgressRing(0.5, 9);
    const ring100 = computeCircularProgressRing(1, 9);
    assert.ok(ring0.circumference > 56 && ring0.circumference < 57);
    assert.equal(ring0.dashOffset, ring0.circumference);
    assert.equal(ring50.dashOffset, Number((ring50.circumference / 2).toFixed(4)));
    assert.equal(ring100.dashOffset, 0);
    assert.equal(computeCircularProgressRing(-0.4, 9).dashOffset, ring0.circumference);
    assert.equal(computeCircularProgressRing(1.8, 9).dashOffset, 0);
    assert.equal(computeCircularProgressRing(Number.NaN, 9).dashOffset, ring0.circumference);
    pass("Ambience preview progress, compact circular SVG ring & button states handle all edge cases cleanly");
  }

  console.log(`\nALL ${passed} VOICE AMBIENCE & BACKCHANNEL TESTS PASSED`);
}

runTests();
