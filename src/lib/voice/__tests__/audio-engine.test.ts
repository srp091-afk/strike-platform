import assert from "node:assert/strict";

import {
  AdaptiveVad,
  AudioPlaybackQueue,
  BackchannelTracker,
  NdjsonChatStreamParser,
  SentenceStreamSplitter,
  ThinkingFillerGate,
  UtteranceContinuationBuffer,
  VOICE_PLAYBACK_GAIN,
  VoiceTurnCoordinator,
  buildElevenLabsVoiceSettings,
  computeVoiceClipGainTrim,
  findVoiceClipTrimBounds,
  getBackchannelVoiceThreshold,
  selectElevenLabsCandidateModels,
  startsWithVoiceAck,
  stripRedundantLeadingAck,
  validateVoiceAudioBlobMeta,
} from "../audio-engine";
import {
  BACKCHANNEL_TIMING_MS,
  THINKING_FILLER_DELAY_MS,
  analyzeBackchannelTranscript,
  classifyBackchannelContext,
  computeThinkingFillerWaitMs,
  detectUtteranceLanguage,
  resolveBackchannelPhrases,
  resolveFillerLanguage,
  resolveKnownVoiceGender,
  resolveThinkingFillerPhrases,
  selectContextualBackchannelPhrase,
  shouldAllowThinkingFillerForUtterance,
  shouldSkipVoiceRagLookup,
} from "../fillers";
import {
  DEFAULT_VOICE_BACKCHANNELING,
  DEFAULT_VOICE_THINKING_FILLERS,
  VOICE_SPEECH_PRESETS,
} from "../types";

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

  // 4. BackchannelTracker requires completed transcript semantics, never fires blindly on silence or active speech
  {
    const tracker = new BackchannelTracker(650);
    let now = 1000;
    let firedCount = 0;

    // 4a. Даже после 3600мс речи БЕЗ транскрипта поддакивание НЕ стреляет на паузах дыхания!
    for (let i = 0; i < 90; i += 1) {
      now += 40;
      if (tracker.update({ isVoiceActive: true, dtMs: 40, nowMs: now, silenceTimeoutMs: 850, triggerMs: 3000, cooldownMs: 7000 })) {
        firedCount += 1;
      }
    }
    for (let i = 0; i < 6; i += 1) {
      now += 40;
      if (tracker.update({ isVoiceActive: false, dtMs: 40, nowMs: now, silenceTimeoutMs: 850, triggerMs: 3000, cooldownMs: 7000 })) {
        firedCount += 1;
      }
    }
    assert.equal(firedCount, 0);

    // 4b. Обрыв фразы на предлоге/союзе («и», «в») или прямой вопрос тоже НЕ триггерят
    tracker.updateTranscript({
      text: "Мы вчера пробовали настроить заявку сами и",
      isFinal: false,
      nowMs: now,
    });
    assert.equal(
      tracker.evaluate({ isVoiceActive: false, dtMs: 40, nowMs: now + 40, silenceTimeoutMs: 850, triggerMs: 3000, cooldownMs: 7000 }),
      null,
    );

    tracker.resetAll();
    now = 10_000;
    for (let i = 0; i < 40; i += 1) {
      now += 40;
      assert.equal(
        tracker.evaluate({ isVoiceActive: true, dtMs: 40, nowMs: now, silenceTimeoutMs: 850, triggerMs: 3000, cooldownMs: 7000 }),
        null,
      );
    }
    // 360мс пауза дыхания сохраняет накопление
    for (let i = 0; i < 9; i += 1) {
      now += 40;
      assert.equal(
        tracker.evaluate({ isVoiceActive: false, dtMs: 40, nowMs: now, silenceTimeoutMs: 850, triggerMs: 3000, cooldownMs: 7000 }),
        null,
      );
    }
    assert.equal(tracker.getAccumulatedSpeechMs(), 1600);

    // Завершённая мысль с переживанием/проблемой -> во время активной речи НЕ срабатывает
    tracker.updateTranscript({
      text: "Мы вчера столкнулись с проблемой при запуске новой рекламы в городе.",
      isFinal: true,
      nowMs: now,
    });
    for (let i = 0; i < 40; i += 1) {
      now += 40;
      assert.equal(
        tracker.evaluate({ isVoiceActive: true, dtMs: 40, nowMs: now, silenceTimeoutMs: 850, triggerMs: 3000, cooldownMs: 7000 }),
        null,
      );
    }

    // Естественная пауза 180-200мс -> срабатывает ровно один раз с контекстом empathy
    let decision = null;
    for (let i = 0; i < 5; i += 1) {
      now += 40;
      const res = tracker.evaluate({
        isVoiceActive: false,
        dtMs: 40,
        nowMs: now,
        silenceTimeoutMs: 850,
        triggerMs: 3000,
        cooldownMs: 7000,
      });
      if (res) decision = res;
    }
    assert.ok(decision !== null);
    assert.equal(decision.context, "empathy");

    // На уже подтверждённом фрагменте и внутри кулдауна (7000мс) повторно НЕ срабатывает
    for (let i = 0; i < 90; i += 1) {
      now += 40;
      assert.equal(
        tracker.evaluate({ isVoiceActive: true, dtMs: 40, nowMs: now, silenceTimeoutMs: 850, triggerMs: 3000, cooldownMs: 7000 }),
        null,
      );
    }
    for (let i = 0; i < 5; i += 1) {
      now += 40;
      assert.equal(
        tracker.evaluate({ isVoiceActive: false, dtMs: 40, nowMs: now, silenceTimeoutMs: 850, triggerMs: 3000, cooldownMs: 7000 }),
        null,
      );
    }

    // После длинной тишины > silenceTimeoutMs счётчик и транскрипт сбрасываются
    for (let i = 0; i < 25; i += 1) {
      now += 40;
      tracker.evaluate({ isVoiceActive: false, dtMs: 40, nowMs: now, silenceTimeoutMs: 850, triggerMs: 3000, cooldownMs: 7000 });
    }
    assert.equal(tracker.getAccumulatedSpeechMs(), 0);
    assert.equal(tracker.getUnacknowledgedSegment(), "");
    pass("BackchannelTracker semantic gating, breath tolerance, watermark, cooldown, and silence reset");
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

    // Цельная фраза с запятой не рвётся поперёк интонации на ~20 символах, но длинная >75 символов делится чисто
    const fastSplitter = new SentenceStreamSplitter();
    const shortCommaPush = fastSplitter.push("Отлично, расскажу подробнее, слушайте. ");
    assert.deepEqual(shortCommaPush, ["Отлично, расскажу подробнее, слушайте."]);

    const longSplitter = new SentenceStreamSplitter();
    const longClausePush = longSplitter.push(
      "Мы делаем комплексный ремонт квартир и домов в Тбилиси с фиксированной сметой в договоре, давайте уточним ваш объект.",
    );
    assert.equal(longClausePush.length, 1);
    assert.ok(longClausePush[0]!.endsWith(","));
    assert.deepEqual(longSplitter.flush(), ["давайте уточним ваш объект."]);

    assert.equal(THINKING_FILLER_DELAY_MS.moderate, 1450);
    assert.equal(THINKING_FILLER_DELAY_MS.long, 2400);
    assert.equal(computeThinkingFillerWaitMs("long", 800), 1600);
    assert.equal(computeThinkingFillerWaitMs("long", 1500), 1300);
    assert.equal(computeThinkingFillerWaitMs("moderate", 500), 950);
    assert.equal(computeThinkingFillerWaitMs("moderate", 1200), 550);

    assert.equal(shouldAllowThinkingFillerForUtterance("Привет"), false);
    assert.equal(shouldAllowThinkingFillerForUtterance("Спасибо, до свидания!"), false);
    assert.equal(shouldAllowThinkingFillerForUtterance("Привет, да, расскажи"), true);
    assert.equal(shouldAllowThinkingFillerForUtterance("Да, давай"), true);
    assert.equal(shouldAllowThinkingFillerForUtterance("Цена?"), true);
    assert.equal(shouldAllowThinkingFillerForUtterance("Сколько стоит ремонт квартиры в Тбилиси?"), true);

    assert.equal(shouldSkipVoiceRagLookup("Привет"), true);
    assert.equal(shouldSkipVoiceRagLookup("Да, давай"), true);
    assert.equal(shouldSkipVoiceRagLookup("Привет, да, расскажи"), true);
    assert.equal(shouldSkipVoiceRagLookup("Цена?"), false);
    assert.equal(shouldSkipVoiceRagLookup("Сколько стоит ремонт 150 метров?"), false);

    // Заявление -> в пуле есть «Поняла.»; прямой вопрос -> «Поняла.» исключается
    const ruStatementPhrases = resolveThinkingFillerPhrases({
      fillers: { ...DEFAULT_VOICE_THINKING_FILLERS, enabled: true, style: "friendly" },
      speechPreset: "friendly",
      language: "ru",
      lastUserText: "У меня квартира в новостройке, восемьдесят квадратных метров.",
      voiceId: "7G0NvIkWRnU0Dqjgz13p",
    });
    assert.ok(ruStatementPhrases.includes("Угу.") && ruStatementPhrases.includes("Так.") && ruStatementPhrases.includes("Поняла."));
    assert.ok(ruStatementPhrases.every((p) => !p.endsWith("…")));

    const ruQuestionPhrases = resolveThinkingFillerPhrases({
      fillers: { ...DEFAULT_VOICE_THINKING_FILLERS, enabled: true, style: "friendly" },
      speechPreset: "friendly",
      language: "ru",
      lastUserText: "Расскажите подробнее про компанию и как сделать дизайн-проект?",
      voiceId: "7G0NvIkWRnU0Dqjgz13p",
    });
    assert.ok(!ruQuestionPhrases.includes("Поняла."));
    assert.ok(ruQuestionPhrases.includes("Так."));
    pass("ThinkingFillerGate cooldown, prosody splitter thresholds, question bridge filtering, RAG skip guard");
  }

  // 7. Validated short crisp backchannel audio + clean non-distorted Russian responses
  {
    assert.equal(validateVoiceAudioBlobMeta({ byteLength: 500, contentType: "audio/mpeg" }), false);
    assert.equal(validateVoiceAudioBlobMeta({ byteLength: 4200, contentType: "text/html" }), false);
    assert.equal(validateVoiceAudioBlobMeta({ byteLength: 4200, contentType: "audio/mpeg", durationSec: 0.08 }), false);
    assert.equal(validateVoiceAudioBlobMeta({ byteLength: 4200, contentType: "audio/mpeg", durationSec: 4.5 }), false);
    assert.equal(validateVoiceAudioBlobMeta({ byteLength: 4200, contentType: "audio/mpeg", durationSec: 0.22 }), true);

    for (const style of ["friendly", "business", "calm"] as const) {
      const bcPhrases = resolveBackchannelPhrases({
        backchanneling: { ...DEFAULT_VOICE_BACKCHANNELING, enabled: true, style },
        speechPreset: null,
        language: "ru",
        voiceId: "7G0NvIkWRnU0Dqjgz13p",
      });
      assert.ok(bcPhrases.length >= 3);
      for (const phrase of bcPhrases) {
        assert.ok(phrase.length >= 3 && phrase.length <= 20, `Expected short natural backchannel, got "${phrase}"`);
        assert.ok(!/слушаю/i.test(phrase), `Unexpected pushy "слушаю" phrase: "${phrase}"`);
        assert.ok(!phrase.endsWith("…"), `Unexpected trailing ellipsis distortion: "${phrase}"`);
      }
    }
    pass("Backchannel audio blob validation and short crisp contextual Russian phrases");
  }

  // 8. Long 14-sec monologue + semantic backchanneling + continuation-safe thinking interrupt preserves full context
  {
    const tracker = new BackchannelTracker(650);
    const continuation = new UtteranceContinuationBuffer();
    const coordinator = new VoiceTurnCoordinator();
    const queue = new AudioPlaybackQueue<string>({
      playClip: async () => undefined,
      disposeClip: () => undefined,
      onSpeakingChange: () => undefined,
    });

    // Симулируем 14 секунд длинного монолога с двумя смысловыми частями
    let now = 1000;
    let bcFired = 0;
    const part1 = "У нас в прошлом месяце возникла проблема с обработкой входящих звонков клиентов.";
    const part2 = `${part1} Поэтому мы решили автоматизировать первичную консультацию и запись на приём.`;
    for (let sec = 0; sec < 14; sec += 1) {
      if (sec === 2) {
        tracker.updateTranscript({ text: part1, isFinal: true, nowMs: now });
      } else if (sec === 9) {
        tracker.updateTranscript({ text: part2, isFinal: true, nowMs: now });
      }
      for (let t = 0; t < 19; t += 1) {
        now += 40;
        if (tracker.update({ isVoiceActive: true, dtMs: 40, nowMs: now, silenceTimeoutMs: 500, triggerMs: 3000, cooldownMs: 7000 })) {
          bcFired += 1;
        }
      }
      for (let p = 0; p < 6; p += 1) {
        now += 40;
        if (tracker.update({ isVoiceActive: false, dtMs: 40, nowMs: now, silenceTimeoutMs: 500, triggerMs: 3000, cooldownMs: 7000 })) {
          bcFired += 1;
        }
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

  // 10. Realistic 3-minute monologue with semantic transcript segments: never fires without transcript or during speech
  {
    const semanticFragments = [
      "В прошлом месяце мы столкнулись с проблемой долгого ожидания клиентов на линии.",
      "Сейчас у нас каждый день поступает около сорока заявок с сайта и телефона.",
      "Поэтому мы решили подключить голосового помощника для первичной квалификации лидов.",
    ];

    const simulateMonologue = (frequency: "moderate" | "rare", withTranscript: boolean) => {
      const timing = BACKCHANNEL_TIMING_MS[frequency];
      const tracker = new BackchannelTracker();
      let now = 10_000;
      let fired = 0;
      let firedDuringSpeech = 0;
      let transcriptText = "";
      let cycle = 0;

      // 180 секунд живой речи: 3 словесных блока (360мс речь + 80мс межсловесный провал) + 240мс вдох
      const endAt = now + 180_000;
      while (now < endAt) {
        cycle += 1;
        if (withTranscript && cycle % 2 === 1) {
          const nextFrag = semanticFragments[cycle % semanticFragments.length]!;
          transcriptText = transcriptText ? `${transcriptText} ${nextFrag}` : nextFrag;
          tracker.updateTranscript({ text: transcriptText, isFinal: true, nowMs: now });
        }
        for (let word = 0; word < 3; word += 1) {
          for (let i = 0; i < 9; i += 1) {
            now += 40;
            if (
              tracker.update({
                isVoiceActive: true,
                dtMs: 40,
                nowMs: now,
                silenceTimeoutMs: 850,
                triggerMs: timing.triggerMs,
                cooldownMs: timing.cooldownMs,
              })
            ) {
              fired += 1;
              firedDuringSpeech += 1;
            }
          }
          for (let i = 0; i < 2; i += 1) {
            now += 40;
            if (
              tracker.update({
                isVoiceActive: false,
                dtMs: 40,
                nowMs: now,
                silenceTimeoutMs: 850,
                triggerMs: timing.triggerMs,
                cooldownMs: timing.cooldownMs,
              })
            ) {
              fired += 1;
            }
          }
        }
        // 240 мс пауза дыхания (внутри окна 140–360 мс)
        for (let i = 0; i < 6; i += 1) {
          now += 40;
          if (
            tracker.update({
              isVoiceActive: false,
              dtMs: 40,
              nowMs: now,
              silenceTimeoutMs: 850,
              triggerMs: timing.triggerMs,
              cooldownMs: timing.cooldownMs,
            })
          ) {
            fired += 1;
          }
        }
      }
      assert.equal(firedDuringSpeech, 0, "Backchannel must never fire while user is actively speaking");
      return fired;
    };

    assert.equal(simulateMonologue("moderate", false), 0, "Must not fire without transcript");
    const moderateCount = simulateMonologue("moderate", true);
    const rareCount = simulateMonologue("rare", true);
    assert.ok(moderateCount >= 7 && moderateCount <= 13, `Expected 7-13 moderate backchannels in 3m, got ${moderateCount}`);
    assert.ok(rareCount >= 4 && rareCount <= 9, `Expected 4-9 rare backchannels in 3m, got ${rareCount}`);

    // ready: false в паузе не сжигает накопленное время и кулдаун
    const readyTracker = new BackchannelTracker();
    let t = 5_000;
    readyTracker.updateTranscript({
      text: "Мы уже пробовали другие сервисы но там не хватало нормальной поддержки.",
      isFinal: true,
      nowMs: t,
    });
    for (let i = 0; i < 80; i += 1) {
      t += 40;
      assert.equal(
        readyTracker.update({
          isVoiceActive: true,
          dtMs: 40,
          nowMs: t,
          silenceTimeoutMs: 850,
          triggerMs: 3000,
          cooldownMs: 7000,
          ready: false,
        }),
        false,
      );
    }
    assert.ok(readyTracker.getAccumulatedSpeechMs() >= 3000);
    // Набираем 160мс паузу при ready=false -> не срабатывает, на 200мс при ready=true -> срабатывает!
    for (let i = 0; i < 4; i += 1) {
      t += 40;
      assert.equal(
        readyTracker.update({
          isVoiceActive: false,
          dtMs: 40,
          nowMs: t,
          silenceTimeoutMs: 850,
          triggerMs: 3000,
          cooldownMs: 7000,
          ready: false,
        }),
        false,
      );
    }
    t += 40;
    assert.equal(
      readyTracker.update({
        isVoiceActive: false,
        dtMs: 40,
        nowMs: t,
        silenceTimeoutMs: 850,
        triggerMs: 3000,
        cooldownMs: 7000,
        ready: true,
      }),
      true,
    );

    // seedSpeech сохраняет прогресс при склейке монолога
    readyTracker.resetAll();
    readyTracker.seedSpeech(2600);
    assert.equal(readyTracker.getAccumulatedSpeechMs(), 2600);
    assert.ok(getBackchannelVoiceThreshold({ noiseFloor: 0.012, speechThreshold: 0.0288 }) < 0.0288);
    pass("BackchannelTracker semantic 3-minute live cadence, zero blind triggers, ready guard, and seedSpeech");
  }

  // 11. Voice consistency across main speech & fillers/backchannels + RMS gain trim
  {
    for (const preset of VOICE_SPEECH_PRESETS) {
      for (const model of ["eleven_v4_turbo", "eleven_v3_conversational", "eleven_multilingual_v2", "eleven_v3"]) {
        assert.deepEqual(
          selectElevenLabsCandidateModels(model, false),
          selectElevenLabsCandidateModels(model, false),
        );
        const mainSettings = buildElevenLabsVoiceSettings(
          model,
          {
            stability: preset.voice_stability,
            similarity: preset.voice_similarity,
            style: preset.voice_style,
            speechRate: preset.speech_rate,
            filler: false,
          },
          false,
        );
        const fillerSettings = buildElevenLabsVoiceSettings(
          model,
          {
            stability: preset.voice_stability,
            similarity: preset.voice_similarity,
            style: preset.voice_style,
            speechRate: preset.speech_rate,
            filler: true,
          },
          false,
        );
        assert.deepEqual(
          fillerSettings,
          mainSettings,
          `Voice settings mismatch for preset=${preset.id} model=${model}`,
        );
      }
    }

    assert.ok(
      VOICE_PLAYBACK_GAIN.backchannelRelative >= 0.65 && VOICE_PLAYBACK_GAIN.backchannelRelative <= 0.8,
      `Expected backchannelRelative in [0.65, 0.8], got ${VOICE_PLAYBACK_GAIN.backchannelRelative}`,
    );
    assert.ok(
      VOICE_PLAYBACK_GAIN.thinkingFillerRelative >= 0.9 && VOICE_PLAYBACK_GAIN.thinkingFillerRelative <= 1.0,
      `Expected thinkingFillerRelative in [0.9, 1.0], got ${VOICE_PLAYBACK_GAIN.thinkingFillerRelative}`,
    );

    const quiet = new Float32Array(2000).fill(VOICE_PLAYBACK_GAIN.targetRms * 0.5);
    const loud = new Float32Array(2000).fill(VOICE_PLAYBACK_GAIN.targetRms * 2.0);
    const matched = new Float32Array(2000).fill(VOICE_PLAYBACK_GAIN.targetRms);
    assert.equal(computeVoiceClipGainTrim(quiet), VOICE_PLAYBACK_GAIN.maxRmsGainTrim);
    assert.equal(computeVoiceClipGainTrim(loud), VOICE_PLAYBACK_GAIN.minRmsGainTrim);
    assert.ok(Math.abs(computeVoiceClipGainTrim(matched) - 1.0) < 0.01);
    pass("Unified ElevenLabs model/settings, playback gain balance, and RMS gain trim");
  }

  // 12. Voice-gender-adapted Russian backchannels & multi-word thinking fillers
  {
    assert.equal(resolveKnownVoiceGender("7G0NvIkWRnU0Dqjgz13p"), "female");
    assert.equal(resolveKnownVoiceGender("3EuKHIEZbSzrHGNmdYsx"), "male");

    for (const style of ["friendly", "business", "calm"] as const) {
      const bcKate = resolveBackchannelPhrases({
        backchanneling: { ...DEFAULT_VOICE_BACKCHANNELING, enabled: true, style },
        speechPreset: null,
        language: "ru",
        voiceId: "7G0NvIkWRnU0Dqjgz13p",
      });
      assert.ok(bcKate.includes("Согласна."), `Expected "Согласна." for Kate in style=${style}`);
      assert.ok(
        bcKate.every((p) => !/понял|слушаю/i.test(p)),
        `Unexpected phrase in Kate backchannels: ${bcKate.join(", ")}`,
      );

      const bcNikolay = resolveBackchannelPhrases({
        backchanneling: { ...DEFAULT_VOICE_BACKCHANNELING, enabled: true, style },
        speechPreset: null,
        language: "ru",
        voiceId: "3EuKHIEZbSzrHGNmdYsx",
      });
      assert.ok(bcNikolay.includes("Согласен."), `Expected "Согласен." for Nikolay in style=${style}`);

      const fillersKate = resolveThinkingFillerPhrases({
        fillers: { ...DEFAULT_VOICE_THINKING_FILLERS, enabled: true, style },
        speechPreset: null,
        language: "ru",
        voiceId: "7G0NvIkWRnU0Dqjgz13p",
      });
      assert.ok(fillersKate.includes("Поняла."), `Expected "Поняла." for Kate in style=${style}`);
      assert.ok(
        fillersKate.every((p) => !/понял\./i.test(p) && !p.endsWith("…")),
        `Unexpected filler for Kate: ${fillersKate.join(", ")}`,
      );

      const fillersNikolay = resolveThinkingFillerPhrases({
        fillers: { ...DEFAULT_VOICE_THINKING_FILLERS, enabled: true, style },
        speechPreset: null,
        language: "ru",
        voiceId: "3EuKHIEZbSzrHGNmdYsx",
      });
      assert.ok(fillersNikolay.includes("Понял."), `Expected "Понял." for Nikolay in style=${style}`);

      const fillersNeutral = resolveThinkingFillerPhrases({
        fillers: { ...DEFAULT_VOICE_THINKING_FILLERS, enabled: true, style },
        speechPreset: null,
        language: "ru",
      });
      assert.ok(
        fillersNeutral.every((p) => !/понял/i.test(p) && !p.endsWith("…")),
        `Unexpected gendered/ellipsis neutral filler: ${fillersNeutral.join(", ")}`,
      );
    }
    pass("Voice-gender-adapted Russian backchannels and crisp post-speech bridges");
  }

  // 13. findVoiceClipTrimBounds trims leading/trailing MP3 silence cleanly including short crisp 160ms clips
  {
    const sampleRate = 1000;
    const samples = new Float32Array(1200);
    // 100ms leading silence, 600ms speech, 500ms trailing silence
    for (let i = 100; i < 700; i += 1) {
      samples[i] = 0.08;
    }
    const bounds = findVoiceClipTrimBounds(samples, sampleRate);
    assert.ok(bounds.trimStartSec >= 0.085 && bounds.trimStartSec <= 0.095, `Unexpected trimStartSec: ${bounds.trimStartSec}`);
    assert.ok(bounds.trimDurationSec >= 0.63 && bounds.trimDurationSec <= 0.66, `Unexpected trimDurationSec: ${bounds.trimDurationSec}`);

    const shortSamples = new Float32Array(500);
    for (let i = 80; i < 240; i += 1) {
      shortSamples[i] = 0.09;
    }
    const shortBounds = findVoiceClipTrimBounds(shortSamples, sampleRate);
    assert.ok(shortBounds.trimStartSec >= 0.065 && shortBounds.trimStartSec <= 0.075, `Unexpected short trimStartSec: ${shortBounds.trimStartSec}`);
    assert.ok(shortBounds.trimDurationSec >= 0.16 && shortBounds.trimDurationSec <= 0.22, `Unexpected short trimDurationSec: ${shortBounds.trimDurationSec}`);

    const silentBounds = findVoiceClipTrimBounds(new Float32Array(500), sampleRate);
    assert.equal(silentBounds.trimStartSec, 0);
    assert.equal(silentBounds.trimDurationSec, 0.5);
    pass("findVoiceClipTrimBounds removes leading/trailing silence and handles short/silent buffers");
  }

  // 14. Semantic completeness analyzer & contextual backchannel phrase selection
  {
    assert.equal(analyzeBackchannelTranscript("").ready, false);
    assert.equal(analyzeBackchannelTranscript("Да хорошо").ready, false);
    assert.equal(analyzeBackchannelTranscript("Мы вчера долго искали и").reason, "dangling_tail");
    assert.equal(analyzeBackchannelTranscript("Когда мы приехали на объект,").reason, "dangling_tail");
    assert.equal(analyzeBackchannelTranscript("Подскажите, сколько это примерно стоит?").reason, "direct_question");
    assert.equal(analyzeBackchannelTranscript("And then we decided to").reason, "dangling_tail");

    const empathyAnalysis = analyzeBackchannelTranscript(
      "В прошлом месяце мы столкнулись с проблемой при настройке рекламы на сайте.",
      { isFinal: true },
    );
    assert.equal(empathyAnalysis.ready, true);
    assert.equal(empathyAnalysis.context, "empathy");

    const statementAnalysis = analyzeBackchannelTranscript(
      "У нас три филиала в городе и около пятидесяти заявок каждый день без выходных",
      { isFinal: false },
    );
    assert.equal(statementAnalysis.ready, true);
    assert.equal(statementAnalysis.context, "statement");

    const conclusionAnalysis = analyzeBackchannelTranscript(
      "Поэтому мне кажется выгоднее автоматизировать ответы клиентам заранее.",
      { isFinal: true },
    );
    assert.equal(conclusionAnalysis.ready, true);
    assert.equal(conclusionAnalysis.context, "conclusion");
    assert.equal(classifyBackchannelContext("На самом деле важно, чтобы клиенту отвечали быстро."), "conclusion");

    const kateConclusion = selectContextualBackchannelPhrase({
      backchanneling: { ...DEFAULT_VOICE_BACKCHANNELING, enabled: true, style: "friendly" },
      speechPreset: "friendly",
      language: "ru",
      voiceId: "7G0NvIkWRnU0Dqjgz13p",
      context: "conclusion",
      lastPhrase: "Понимаю.",
    });
    assert.equal(kateConclusion, "Согласна.");

    const nikolayConclusion = selectContextualBackchannelPhrase({
      backchanneling: { ...DEFAULT_VOICE_BACKCHANNELING, enabled: true, style: "friendly" },
      speechPreset: "friendly",
      language: "ru",
      voiceId: "3EuKHIEZbSzrHGNmdYsx",
      context: "conclusion",
      lastPhrase: "Понимаю.",
    });
    assert.equal(nikolayConclusion, "Согласен.");

    const cachedOnlyFallback = selectContextualBackchannelPhrase({
      backchanneling: { ...DEFAULT_VOICE_BACKCHANNELING, enabled: true, style: "friendly" },
      speechPreset: null,
      language: "ru",
      context: "empathy",
      lastPhrase: null,
      allowedPhrases: ["Ага.", "Да."],
    });
    assert.ok(cachedOnlyFallback === "Ага." || cachedOnlyFallback === "Да.");

    const customPick = selectContextualBackchannelPhrase({
      backchanneling: {
        ...DEFAULT_VOICE_BACKCHANNELING,
        enabled: true,
        custom_phrases: ["Угу.", "Ясно."],
      },
      speechPreset: null,
      language: "ru",
      context: "empathy",
      lastPhrase: "Угу.",
      allowedPhrases: ["Угу.", "Ясно."],
    });
    assert.equal(customPick, "Ясно.");
    pass("Semantic completeness analyzer, context classifier, and contextual backchannel selector");
  }

  // 15. Runtime leading acknowledgement detection & deduplication («Поняла, ...»)
  {
    assert.equal(startsWithVoiceAck("Поняла, наша компания занимается ремонтом."), true);
    assert.equal(startsWithVoiceAck("Угу — давайте уточним площадь."), true);
    assert.equal(startsWithVoiceAck("Мы занимаемся ремонтом под ключ."), false);

    assert.equal(
      stripRedundantLeadingAck("Поняла, наша компания занимается ремонтом квартир.", "Поняла."),
      "Наша компания занимается ремонтом квартир.",
    );
    assert.equal(
      stripRedundantLeadingAck("Поняла! Расскажу про дизайн-проект.", "Так."),
      "Расскажу про дизайн-проект.",
    );
    assert.equal(
      stripRedundantLeadingAck("Поняла, наша компания занимается ремонтом.", null),
      "Поняла, наша компания занимается ремонтом.",
    );
    assert.equal(
      stripRedundantLeadingAck("Поняла, ок.", "Поняла."),
      "Поняла, ок.",
    );
    assert.equal(
      stripRedundantLeadingAck("Мы работаем в Тбилиси с гарантией два года.", "Поняла."),
      "Мы работаем в Тбилиси с гарантией два года.",
    );
    pass("startsWithVoiceAck and stripRedundantLeadingAck eliminate duplicate acknowledgements");
  }

  // 16. AdaptiveVad speaker-playback immunity, soft-voice safety, notifyExternalSpeechActivity, and sticky filler language
  {
    const vad = new AdaptiveVad({ calibrationMs: 200, silenceTimeoutMs: 650 });
    for (let i = 0; i < 6; i += 1) {
      vad.processListeningTick(0.01, 40);
    }
    const baseNoise = vad.getThresholds().noiseFloor;
    assert.ok(baseNoise <= 0.015);

    // Громкое эхо динамиков во время речи агента НЕ должно отравлять noiseFloor
    for (let i = 0; i < 30; i += 1) {
      vad.processBargeInTick(0.055, 40);
    }
    assert.equal(vad.getThresholds().noiseFloor, baseNoise);
    assert.equal(vad.processBargeInTick(0.032, 240, { thresholdOverride: 0.024 }), true);

    // Тихий голос ниже порога (0.018) не разгоняет noiseFloor до блокировки, а Web Speech wakeup включает speaking
    for (let i = 0; i < 20; i += 1) {
      vad.processListeningTick(0.017, 40);
    }
    assert.ok(vad.getThresholds().noiseFloor < 0.015);
    assert.equal(vad.isUserSpeaking(), false);
    vad.notifyExternalSpeechActivity();
    assert.equal(vad.isUserSpeaking(), true);

    // Англицизмы в русской речи не переключают филлеры на английский; явный английский переключает
    assert.equal(detectUtteranceLanguage("GoMasters", "ru"), "ru");
    assert.equal(detectUtteranceLanguage("WhatsApp", "ru"), "ru");
    assert.equal(detectUtteranceLanguage("OK CRM 3D", "ru"), "ru");
    assert.equal(resolveFillerLanguage("auto", "GoMasters", "ru"), "ru");
    assert.equal(detectUtteranceLanguage("How long wait engineer?", "ru"), "en");
    assert.equal(detectUtteranceLanguage("Great, let's continue in English", "ru"), "en");
    assert.equal(detectUtteranceLanguage("Отлично, продолжаем", "en"), "ru");

    const ruStickFillers = resolveThinkingFillerPhrases({
      fillers: { ...DEFAULT_VOICE_THINKING_FILLERS, enabled: true, style: "friendly" },
      speechPreset: "friendly",
      language: "auto",
      lastUserText: "WhatsApp",
      fallbackLanguage: "ru",
      voiceId: "7G0NvIkWRnU0Dqjgz13p",
    });
    assert.ok(ruStickFillers.includes("Так.") || ruStickFillers.includes("Угу."));
    assert.ok(!ruStickFillers.includes("Got it."));
    pass("AdaptiveVad noiseFloor immunity, external speech wakeup, and sticky filler language");
  }

  console.log(`\nALL ${passed} VOICE ENGINE TESTS PASSED`);
}

void runTests().catch((error) => {
  console.error(error);
  process.exit(1);
});
