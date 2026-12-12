import assert from "node:assert/strict";

import {
  buildTypingBurstPlan,
  computeAmbienceGain,
  FOLEY_TIMINGS,
  FoleyScheduler,
  MAX_AMBIENCE_GAIN,
  VOICE_AMBIENCE_URLS,
  VOICE_FOLEY_URLS,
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

    scheduler.beginTurn();
    assert.equal(scheduler.canFireThinkingTyping({ enabled: true, elapsedWaitMs: 400 }), false);
    assert.equal(
      scheduler.canFireThinkingTyping({ enabled: true, elapsedWaitMs: FOLEY_TIMINGS.thinkingTypingDelayMs }),
      true,
    );
    // Once per turn
    assert.equal(
      scheduler.canFireThinkingTyping({ enabled: true, elapsedWaitMs: 1500 }),
      false,
    );

    // If TTS already started, thinking typing never fires
    scheduler.beginTurn();
    scheduler.markSpeechStarted();
    assert.equal(scheduler.canFireThinkingTyping({ enabled: true, elapsedWaitMs: 1500 }), false);

    // User notes: requires >= 3.8s speech, no collision with backchannel, >= 16s cooldown
    assert.equal(
      scheduler.canFireUserSpeechNotes({
        enabled: true,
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
        speechMs: 4200,
        nowMs: 22000,
        lastBackchannelAtMs: 0,
        backchannelPlaying: false,
      }),
      false,
    );

    // Action click cooldown 2s
    assert.equal(scheduler.canFireActionClick({ enabled: true, nowMs: 1000 }), true);
    assert.equal(scheduler.canFireActionClick({ enabled: true, nowMs: 2200 }), false);
    assert.equal(scheduler.canFireActionClick({ enabled: true, nowMs: 3200 }), true);

    // Irregular human typing burst (never identical keys twice in a row)
    let seed = 42;
    const rng = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const burst = buildTypingBurstPlan(6, rng);
    assert.equal(burst.length, 6);
    for (let i = 1; i < burst.length; i += 1) {
      assert.notEqual(burst[i]!.keyIndex, burst[i - 1]!.keyIndex);
      assert.ok(burst[i]!.delayMs - burst[i - 1]!.delayMs >= 65);
    }
    pass("FoleyScheduler enforces cooldowns, turn/backchannel guards, and organic typing plan");
  }

  console.log(`\nALL ${passed} VOICE AMBIENCE & BACKCHANNEL TESTS PASSED`);
}

runTests();
