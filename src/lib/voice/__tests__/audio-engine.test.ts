import assert from "node:assert/strict";

import {
  AdaptiveVad,
  AudioPlaybackQueue,
  BackchannelTracker,
  NdjsonChatStreamParser,
  SentenceStreamSplitter,
  ThinkingFillerGate,
  UtteranceContinuationBuffer,
  VoiceTurnCoordinator,
  validateVoiceAudioBlobMeta,
} from "../audio-engine";
import { resolveBackchannelPhrases, resolveThinkingFillerPhrases, THINKING_FILLER_DELAY_MS } from "../fillers";
import { DEFAULT_VOICE_BACKCHANNELING, DEFAULT_VOICE_THINKING_FILLERS } from "../types";

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1. Streaming NDJSON parser + SentenceStreamSplitter + AudioPlaybackQueue
  {
    const parser = new NdjsonChatStreamParser("ndjson");
    const splitter = new SentenceStreamSplitter();
    const played: string[] = [];
    const disposed: string[] = [];
    const speakingEvents: boolean[] = [];

    const queue = new AudioPlaybackQueue<string>({
      playClip: async (clip) => {
        played.push(clip);
        await delay(5);
      },
      disposeClip: (clip) => {
        disposed.push(clip);
      },
      onSpeakingChange: (speaking) => {
        speakingEvents.push(speaking);
      },
    });

    const rawNdjson = [
      '{"type":"delta","text":"Привет! "}',
      '{"type":"delta","text":"Стоимость 10.5 тыс. руб. по адресу ул. Ленина 15. "}',
      '{"type":"delta","text":"Подробнее смотрите на https://example.com сразу. "}',
      '{"type":"delta","text":"Какой город вас интересует?"}\n',
    ].join("\n");

    // Режем поток на произвольные TCP-куски, включая середину JSON-строки
    const slices = [rawNdjson.slice(0, 28), rawNdjson.slice(28, 95), rawNdjson.slice(95, 160), rawNdjson.slice(160)];
    const emittedSentences: string[] = [];
    for (const slice of slices) {
      for (const ev of parser.push(slice)) {
        if (ev.type === "delta") {
          for (const s of splitter.push(ev.text)) {
            emittedSentences.push(s);
            queue.enqueue(Promise.resolve(`tts:${s}`));
          }
        }
      }
    }
    for (const s of splitter.flush()) {
      emittedSentences.push(s);
      queue.enqueue(Promise.resolve(`tts:${s}`));
    }

    assert.equal(emittedSentences.length, 3);
    assert.ok(emittedSentences[0]!.includes("10.5 тыс. руб. по адресу ул. Ленина 15."));
    assert.ok(emittedSentences[1]!.includes("https://example.com"));
    assert.equal(emittedSentences[2], "Какой город вас интересует?");

    await delay(50);
    assert.deepEqual(
      played,
      emittedSentences.map((s) => `tts:${s}`),
    );
    assert.equal(disposed.length, 3);
    assert.equal(queue.isSpeaking(), false);
    assert.deepEqual(speakingEvents, [true, false]);
    pass("NDJSON streaming + sentence splitting + AudioPlaybackQueue order");
  }

  // 2. Any STT / Chat / TTS timeout or error always returns coordinator to listening
  {
    const statuses: string[] = [];
    const errors: string[] = [];
    const coordinator = new VoiceTurnCoordinator((s) => statuses.push(s));
    const queue = new AudioPlaybackQueue<string>({
      playClip: async () => {
        throw new Error("audio.play blocked");
      },
      disposeClip: () => undefined,
      onSpeakingChange: () => undefined,
    });

    // 2a. STT timeout
    await coordinator.runVoicePipeline({
      hasMic: () => true,
      sttTimeoutMs: 25,
      recognize: async (signal) => {
        await new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));
        throw new DOMException("Aborted", "AbortError");
      },
      streamChatAndSynthesize: async () => undefined,
      queue,
      onError: (msg) => errors.push(msg),
    });
    assert.equal(coordinator.getStatus(), "listening");
    assert.ok(errors[0]!.includes("слишком много времени"));

    // 2b. Empty STT returns straight to listening without error
    await coordinator.runVoicePipeline({
      hasMic: () => true,
      recognize: async () => "   ",
      streamChatAndSynthesize: async () => {
        throw new Error("Should not call chat on empty STT");
      },
      queue,
      onError: (msg) => errors.push(msg),
    });
    assert.equal(coordinator.getStatus(), "listening");
    assert.equal(errors.length, 1);

    // 2c. Chat failure + audio.play() failure recover cleanly to listening
    await coordinator.runChatOnlyPipeline({
      hasMic: () => true,
      streamChatAndSynthesize: async () => {
        queue.enqueue(Promise.resolve("clip-fail"));
        await delay(10);
        throw new Error("502 Bad Gateway");
      },
      queue,
      onError: (msg) => errors.push(msg),
    });
    await delay(20);
    assert.equal(coordinator.getStatus(), "listening");
    assert.equal(queue.isPlaying(), false);
    assert.equal(queue.isSpeaking(), false);
    assert.equal(errors[1], "502 Bad Gateway");
    assert.ok(statuses.includes("thinking"));
    pass("Timeout/error/autoplay-reject recovery back to listening");
  }

  // 3. interruptAgent() aborts STT/Chat/TTS/Filler, clears AudioPlaybackQueue, and resumes listening
  {
    const coordinator = new VoiceTurnCoordinator();
    const aborted = { stt: false, chat: false, tts: false, filler: false, activeClip: false };
    const disposedClips: string[] = [];

    const queue = new AudioPlaybackQueue<string>({
      playClip: async (clip, signal) => {
        void clip;
        await new Promise<void>((resolve) => {
          signal.addEventListener(
            "abort",
            () => {
              aborted.activeClip = true;
              resolve();
            },
            { once: true },
          );
        });
      },
      disposeClip: (clip) => disposedClips.push(clip),
      onSpeakingChange: () => undefined,
    });

    // 3a. Interrupt during STT thinking
    const sttTurnPromise = coordinator.runVoicePipeline({
      hasMic: () => true,
      recognize: (signal) =>
        new Promise<string>((resolve) => {
          signal.addEventListener(
            "abort",
            () => {
              aborted.stt = true;
              resolve("");
            },
            { once: true },
          );
        }),
      streamChatAndSynthesize: async () => undefined,
      queue,
      onError: () => undefined,
    });
    await delay(10);
    assert.equal(coordinator.getStatus(), "thinking");
    coordinator.interrupt({ stopPlayback: () => queue.stop(), resumeListening: true });
    await sttTurnPromise;
    assert.equal(aborted.stt, true);
    assert.equal(coordinator.getStatus(), "listening");

    // 3b. Interrupt during Chat + TTS + Filler + Speaking
    const fillerAbort = new AbortController();
    fillerAbort.signal.addEventListener("abort", () => {
      aborted.filler = true;
    });
    coordinator.registerFillerAbort(fillerAbort);

    const chatTurnPromise = coordinator.runChatOnlyPipeline({
      hasMic: () => true,
      streamChatAndSynthesize: async ({ chatSignal, getTtsSignal }) => {
        const ttsSig = getTtsSignal();
        ttsSig.addEventListener("abort", () => {
          aborted.tts = true;
        });
        queue.enqueue(Promise.resolve("playing-clip-1"));
        queue.enqueue(
          new Promise((resolve) => {
            setTimeout(() => resolve("queued-clip-2"), 200);
          }),
        );
        await new Promise<void>((resolve) => {
          chatSignal.addEventListener(
            "abort",
            () => {
              aborted.chat = true;
              resolve();
            },
            { once: true },
          );
        });
      },
      queue,
      onError: () => undefined,
    });

    await delay(15);
    coordinator.interrupt({ stopPlayback: () => queue.stop(), resumeListening: true });
    await chatTurnPromise;
    await delay(15);
    assert.equal(aborted.chat, true);
    assert.equal(aborted.tts, true);
    assert.equal(aborted.filler, true);
    assert.equal(aborted.activeClip, true);
    assert.equal(queue.pendingCount(), 0);
    assert.equal(queue.isSpeaking(), false);
    assert.equal(coordinator.getStatus(), "listening");
    assert.ok(disposedClips.includes("playing-clip-1"));
    pass("interruptAgent() aborts STT/Chat/TTS/Filler & clears AudioPlaybackQueue");
  }

  // 4. BackchannelTracker tolerates 350ms breath pauses and fires at 3000ms (moderate) & 4500ms (rare)
  {
    const tracker = new BackchannelTracker(650);
    let now = 1000;
    let firedCount = 0;

    // 1600ms речи + 350ms пауза дыхания + 1500ms речи = 3100ms (>= 3000ms trigger)
    for (let i = 0; i < 40; i += 1) {
      now += 40;
      if (tracker.update({ isVoiceActive: true, dtMs: 40, nowMs: now, silenceTimeoutMs: 850, triggerMs: 3000, cooldownMs: 7000 })) {
        firedCount += 1;
      }
    }
    assert.equal(firedCount, 0);
    // 350ms пауза дыхания (< 650ms и < 850ms)
    for (let i = 0; i < 9; i += 1) {
      now += 40;
      tracker.update({ isVoiceActive: false, dtMs: 40, nowMs: now, silenceTimeoutMs: 850, triggerMs: 3000, cooldownMs: 7000 });
    }
    assert.equal(tracker.getAccumulatedSpeechMs(), 1600);

    // Ещё 1500ms речи -> триггер!
    for (let i = 0; i < 40; i += 1) {
      now += 40;
      if (tracker.update({ isVoiceActive: true, dtMs: 40, nowMs: now, silenceTimeoutMs: 850, triggerMs: 3000, cooldownMs: 7000 })) {
        firedCount += 1;
      }
    }
    assert.equal(firedCount, 1);

    // Во время кулдауна (7000ms) не должно срабатывать повторно
    for (let i = 0; i < 90; i += 1) {
      now += 40;
      if (tracker.update({ isVoiceActive: true, dtMs: 40, nowMs: now, silenceTimeoutMs: 850, triggerMs: 3000, cooldownMs: 7000 })) {
        firedCount += 1;
      }
    }
    assert.equal(firedCount, 1);

    // После длинной тишины > silenceTimeoutMs счётчик сбрасывается
    for (let i = 0; i < 25; i += 1) {
      now += 40;
      tracker.update({ isVoiceActive: false, dtMs: 40, nowMs: now, silenceTimeoutMs: 850, triggerMs: 3000, cooldownMs: 7000 });
    }
    assert.equal(tracker.getAccumulatedSpeechMs(), 0);
    pass("BackchannelTracker breath tolerance, trigger, cooldown, and silence reset");
  }

  // 5. AdaptiveVad noise floor calibration, spurious click rejection, and barge-in with tiny dip tolerance
  {
    const vad = new AdaptiveVad({ calibrationMs: 500, silenceTimeoutMs: 850 });
    // Калибруем 500 мс на постоянном шуме комнаты rms = 0.032
    for (let i = 0; i < 13; i += 1) {
      vad.processListeningTick(0.032, 40);
    }
    const { noiseFloor, speechThreshold, bargeInThreshold, isCalibrated } = vad.getThresholds();
    assert.equal(isCalibrated, true);
    assert.ok(noiseFloor >= 0.03 && noiseFloor <= 0.034);
    assert.ok(speechThreshold > 0.06);

    // Постоянный фоновый шум rms = 0.034 НЕ триггерит речь
    let noiseActions = 0;
    for (let i = 0; i < 25; i += 1) {
      const act = vad.processListeningTick(0.034, 40);
      if (act === "speech_start" || act === "commit") noiseActions += 1;
    }
    assert.equal(noiseActions, 0);

    // Короткий щелчок 240 мс (voicedMs < 350 мс) отбрасывается ("discard"), не отправляется в STT
    const vadClick = new AdaptiveVad({ calibrationMs: 100, silenceTimeoutMs: 850 });
    for (let i = 0; i < 3; i += 1) vadClick.processListeningTick(0.01, 40);
    for (let i = 0; i < 6; i += 1) vadClick.processListeningTick(0.06, 40);
    let clickResult = "";
    for (let i = 0; i < 25; i += 1) {
      const a = vadClick.processListeningTick(0.008, 40);
      if (a === "commit" || a === "discard") {
        clickResult = a;
        break;
      }
    }
    assert.equal(clickResult, "discard");

    // Настоящая речь rms = 0.095 -> speech_start -> тишина 880 мс -> commit
    assert.equal(vad.processListeningTick(0.095, 200), "speech_start");
    for (let i = 0; i < 5; i += 1) vad.processListeningTick(0.095, 40);
    let commitAction = "";
    for (let i = 0; i < 25; i += 1) {
      const act = vad.processListeningTick(0.015, 40);
      if (act === "commit") {
        commitAction = act;
        break;
      }
    }
    assert.equal(commitAction, "commit");

    // Barge-in при громкой речи > bargeInThreshold с короткой паузой 40 мс между слогами
    const loud = bargeInThreshold + 0.03;
    assert.equal(vad.processBargeInTick(loud, 80), false);
    assert.equal(vad.processBargeInTick(loud, 80), false);
    assert.equal(vad.processBargeInTick(0.01, 40), false); // лёгкое затухание не обнуляет hold на 0
    assert.equal(vad.processBargeInTick(loud, 80), true);
    pass("AdaptiveVad calibration, click discard, commit, and barge-in detection");
  }

  // 6. ThinkingFillerGate probability, anti-consecutive cooldown, and clean Russian filler phrases
  {
    const seq = [0.2, 0.2, 0.8, 0.2];
    let idx = 0;
    const gate = new ThinkingFillerGate({
      probability: 0.45,
      cooldownTurns: 1,
      cooldownMs: 12_000,
      random: () => seq[idx++] ?? 0.2,
    });

    // Ход 1: random=0.2 < 0.45 -> разрешён и реально проигран (markFired)
    assert.equal(gate.beginTurn(1_000), true);
    gate.markFired(1_000);

    // Ход 2 (подряд): запрещён кулдауном 1 хода (даже если random=0.2)
    assert.equal(gate.beginTurn(5_000), false);

    // Ход 3 (< 12s с последнего срабатывания): запрещён по cooldownMs
    assert.equal(gate.beginTurn(8_000), false);

    // Ход 4 (> 12s, random=0.2 < 0.45): разрешён, но отменён до проигрывания -> markFired не вызван
    assert.equal(gate.beginTurn(15_000), true);

    // Ход 5: по вероятности random=0.8 -> пропуск; Ход 6: random=0.2 -> разрешён без сгорания кулдауна на ходе 4
    assert.equal(gate.beginTurn(16_000), false);
    assert.equal(gate.beginTurn(17_000), true);

    // Быстрое разбиение 1-й клаузы (~30 символов) + отсутствие «Ага, понял» в фразах раздумья
    const fastSplitter = new SentenceStreamSplitter();
    const first = fastSplitter.push("Конечно, давайте посмотрим варианты, я всё подскажу.");
    assert.equal(first.length, 1);
    assert.equal(first[0], "Конечно, давайте посмотрим варианты,");

    assert.equal(THINKING_FILLER_DELAY_MS.moderate, 1500);
    assert.equal(THINKING_FILLER_DELAY_MS.long, 2300);

    const ruPhrases = resolveThinkingFillerPhrases({
      fillers: { ...DEFAULT_VOICE_THINKING_FILLERS, enabled: true, style: "friendly" },
      speechPreset: "friendly",
      language: "ru",
    });
    assert.ok(ruPhrases.every((p) => !/понял/i.test(p)));
    pass("ThinkingFillerGate cooldown, early first-clause split, and natural filler bank");
  }

  // 7. Zero-lag validated backchannel audio + clean non-garbled Russian interjections
  {
    assert.equal(validateVoiceAudioBlobMeta({ byteLength: 500, contentType: "audio/mpeg" }), false);
    assert.equal(validateVoiceAudioBlobMeta({ byteLength: 4200, contentType: "text/html" }), false);
    assert.equal(validateVoiceAudioBlobMeta({ byteLength: 4200, contentType: "audio/mpeg", durationSec: 0.08 }), false);
    assert.equal(validateVoiceAudioBlobMeta({ byteLength: 4200, contentType: "audio/mpeg", durationSec: 4.5 }), false);
    assert.equal(validateVoiceAudioBlobMeta({ byteLength: 4200, contentType: "audio/mpeg", durationSec: 0.72 }), true);

    for (const style of ["friendly", "business", "calm"] as const) {
      const bcPhrases = resolveBackchannelPhrases({
        backchanneling: { ...DEFAULT_VOICE_BACKCHANNELING, enabled: true, style },
        speechPreset: null,
        language: "ru",
      });
      assert.ok(bcPhrases.length >= 3);
      for (const phrase of bcPhrases) {
        assert.ok(phrase.length >= 8, `Expected crisp multi-syllable backchannel, got "${phrase}"`);
        assert.ok(!/^[а-яё]{1,4}…$/i.test(phrase), `Unexpected short interjection grunt: "${phrase}"`);
      }
    }
    pass("Backchannel audio blob validation and clean Russian phrases");
  }

  // 8. Long 12-sec monologue + backchanneling + continuation-safe thinking interrupt preserves full context
  {
    const tracker = new BackchannelTracker(650);
    const continuation = new UtteranceContinuationBuffer();
    const coordinator = new VoiceTurnCoordinator();
    const queue = new AudioPlaybackQueue<string>({
      playClip: async () => undefined,
      disposeClip: () => undefined,
      onSpeakingChange: () => undefined,
    });

    // Симулируем 14 секунд длинного монолога с паузами дыхания по 320 мс -> поддакивание срабатывает 2 раза
    let now = 1000;
    let bcFired = 0;
    for (let sec = 0; sec < 14; sec += 1) {
      for (let t = 0; t < 17; t += 1) {
        now += 40;
        if (tracker.update({ isVoiceActive: true, dtMs: 40, nowMs: now, silenceTimeoutMs: 500, triggerMs: 3000, cooldownMs: 7000 })) {
          bcFired += 1;
        }
      }
      for (let p = 0; p < 8; p += 1) {
        now += 40;
        tracker.update({ isVoiceActive: false, dtMs: 40, nowMs: now, silenceTimeoutMs: 500, triggerMs: 3000, cooldownMs: 7000 });
      }
    }
    assert.equal(bcFired, 2);

    // Клиент делает короткую паузу (часть 1 уходит в STT), и пока STT ещё идёт — клиент продолжает говорить!
    let resolveStt1!: (text: string) => void;
    let stt1Aborted = false;
    const stt1Promise = new Promise<string>((resolve) => {
      resolveStt1 = resolve;
    });

    let staleChatCalled = false;
    const turn1 = coordinator.runVoicePipeline({
      hasMic: () => true,
      recognize: (signal) => {
        signal.addEventListener("abort", () => {
          stt1Aborted = true;
        });
        return stt1Promise;
      },
      streamChatAndSynthesize: async () => {
        staleChatCalled = true;
      },
      queue,
      onError: () => undefined,
    });

    await delay(10);
    // Переход на дозапись во время thinking: keepSttAlive=true сохраняет stt1Promise без abort
    continuation.stashPendingStt(stt1Promise);
    coordinator.interrupt({ stopPlayback: () => queue.stop(), resumeListening: true, keepSttAlive: true });
    assert.equal(stt1Aborted, false);

    resolveStt1("Мы хотим подключить голосового бота для отдела продаж");
    await turn1;
    assert.equal(staleChatCalled, false);

    // Часть 2 завершается в новом ходе -> объединяется с частью 1 и уходит в Chat полным контекстом
    const sentToChat: string[] = [];
    await coordinator.runVoicePipeline({
      hasMic: () => true,
      recognize: async () => "на сто входящих звонков в день с передачей заявок в CRM.",
      streamChatAndSynthesize: async (segment2) => {
        const merged = await continuation.consumeMerged(segment2, 2000);
        sentToChat.push(merged);
      },
      queue,
      onError: () => undefined,
    });

    assert.equal(sentToChat.length, 1);
    assert.equal(
      sentToChat[0],
      "Мы хотим подключить голосового бота для отдела продаж на сто входящих звонков в день с передачей заявок в CRM.",
    );
    pass("Long monologue + backchannels + continuation-safe STT merge preserves 100% context");
  }

  // 9. silenceTimeoutMs = 500 commits near 500ms even with post-speech AGC hum and a single 40ms pop
  {
    const vad = new AdaptiveVad({ calibrationMs: 400, silenceTimeoutMs: 1300 });
    for (let i = 0; i < 10; i += 1) {
      vad.processListeningTick(0.006, 40);
    }
    const calibratedNoise = vad.getThresholds().noiseFloor;
    // Изменение настройки паузы на 500 мс НЕ сбрасывает калибровку комнаты
    vad.setSilenceTimeoutMs(500);
    assert.equal(vad.getThresholds().noiseFloor, calibratedNoise);

    // Клиент говорит уверенным голосом rms = 0.14 (~1.4 сек)
    let started = false;
    for (let i = 0; i < 35; i += 1) {
      const act = vad.processListeningTick(0.14, 40);
      if (act === "speech_start") started = true;
    }
    assert.equal(started, true);
    assert.ok(vad.getThresholds().speechEndThreshold > 0.025);

    // После фразы микрофонный AGC оставляет лёгкий гул 0.022 и проскакивает одиночный щелчок 40 мс (0.045)
    let elapsedSilenceMs = 0;
    let committed = false;
    for (let i = 0; i < 20; i += 1) {
      elapsedSilenceMs += 40;
      const rms = i === 4 ? 0.045 : 0.022;
      const act = vad.processListeningTick(rms, 40);
      if (act === "commit") {
        committed = true;
        break;
      }
    }
    assert.equal(committed, true);
    assert.ok(elapsedSilenceMs >= 480 && elapsedSilenceMs <= 560, `Expected ~500ms commit, got ${elapsedSilenceMs}ms`);
    pass("AdaptiveVad commits ~500ms under post-speech AGC hum and 40ms pop");
  }

  console.log(`\nALL ${passed} VOICE ENGINE TESTS PASSED`);
}

void runTests().catch((error) => {
  console.error(error);
  process.exit(1);
});
