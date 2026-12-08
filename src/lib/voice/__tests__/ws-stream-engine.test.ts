import assert from "node:assert/strict";

import { AdaptiveVad, AudioPlaybackQueue, VoiceTurnCoordinator } from "../audio-engine";
import {
  ElevenLabsMultiStreamTtsClient,
  PcmStreamAudioPlayer,
  RealtimeSttWsClient,
  StreamingTtsTextChunker,
  base64ToFloat32Pcm,
  buildElevenLabsPlsLexicon,
  decodeBase64Pcm16WithCarry,
  downsampleFloat32ToPcm16,
  isElevenLabsTtdModel,
  isSttHallucination,
  looksLikeIncompleteUtterance,
  normalizeTextForVoiceTts,
  pcm16ToBase64,
  resampleFloat32Continuous,
  resolveElevenLabsWsTtsModel,
  type WsLike,
} from "../ws-stream-engine";

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class MockWebSocket implements WsLike {
  readyState = 0;
  readonly url: string;
  readonly protocols?: string | string[];
  readonly sent: string[] = [];
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onclose: ((event: { code?: number; reason?: string }) => void) | null = null;

  constructor(url: string, protocols?: string | string[]) {
    this.url = url;
    this.protocols = protocols;
  }

  send(data: string) {
    this.sent.push(data);
  }

  close(code = 1000, reason = "") {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }

  emitOpen() {
    this.readyState = 1;
    this.onopen?.({});
  }

  emitJson(payload: unknown) {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }

  emitClose(code = 1006, reason = "abnormal") {
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }
}

async function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1. PCM resampling, base64 roundtrip, hallucination filter & ElevenLabs WS model mapping
  {
    const sine48 = new Float32Array(4800);
    for (let i = 0; i < sine48.length; i += 1) {
      sine48[i] = Math.sin((2 * Math.PI * 440 * i) / 48_000) * 0.5;
    }
    const pcm24 = downsampleFloat32ToPcm16(sine48, 48_000, 24_000);
    assert.equal(pcm24.length, 2400);

    const clipped = downsampleFloat32ToPcm16(new Float32Array([2.5, -2.5]), 24_000, 24_000);
    assert.equal(clipped[0], 32767);
    assert.equal(clipped[1], -32768);

    const b64 = pcm16ToBase64(pcm24);
    const decoded = base64ToFloat32Pcm(b64);
    assert.equal(decoded.length, pcm24.length);
    assert.ok(Math.abs(decoded[100]! - pcm24[100]! / 32768) < 1e-4);

    assert.equal(resolveElevenLabsWsTtsModel("eleven_flash_v2_5"), "eleven_flash_v2_5");
    assert.equal(resolveElevenLabsWsTtsModel("eleven_multilingual_v2"), "eleven_multilingual_v2");
    assert.equal(resolveElevenLabsWsTtsModel("eleven_turbo_v2_5"), "eleven_turbo_v2_5");
    assert.equal(resolveElevenLabsWsTtsModel("eleven_v4_turbo"), "eleven_v4_turbo");
    assert.equal(resolveElevenLabsWsTtsModel("eleven_v3_conversational"), "eleven_v3_conversational");
    assert.equal(resolveElevenLabsWsTtsModel(""), "eleven_v4_turbo");
    assert.equal(isElevenLabsTtdModel("eleven_v4_turbo"), true);
    assert.equal(isElevenLabsTtdModel("eleven_v3"), true);
    assert.equal(isElevenLabsTtdModel("eleven_multilingual_v2"), false);

    assert.equal(isSttHallucination("Спасибо за просмотр."), true);
    assert.equal(isSttHallucination("Спасибо за ответ, всё понятно."), false);
    assert.equal(isSttHallucination("Редактор субтитров А.Семкин"), true);
    assert.equal(isSttHallucination("好。"), true);
    assert.equal(isSttHallucination("Да."), false);
    assert.equal(isSttHallucination("Привет, расскажите про цены."), false);

    assert.equal(looksLikeIncompleteUtterance("Расскажи, как вы работаете и..."), true);
    assert.equal(looksLikeIncompleteUtterance("Более подробно получается."), true);
    assert.equal(looksLikeIncompleteUtterance("Я хочу поменять тариф, ну... подождите, дайте подумать."), true);
    assert.equal(looksLikeIncompleteUtterance("Привет, да, расскажи."), false);
    assert.equal(looksLikeIncompleteUtterance("How long wait engineer?"), false);
    assert.equal(looksLikeIncompleteUtterance("Какая у вас гарантия?"), false);

    assert.equal(
      normalizeTextForVoiceTts("В 2025 году мы закрыли отчет, а к 2026 г. все пересчитаем; замок на двери открыт, и это стоит дорого."),
      "В две тысячи двадцать пятом году мы закрыли отчёт, а к две тысячи двадцать шестому году всё пересчитаем; замо\u0301к на двери открыт, и это сто\u0301ит дорого.",
    );
    assert.equal(
      normalizeTextForVoiceTts("Запишите номер +7 (999) 123-45-67, код заказа A-4092, сумма 14 500 руб. под 12,5%."),
      "Запишите номер плюс семь, девятьсот девяносто девять, сто двадцать три, сорок пять, шестьдесят семь, код заказа Эй, четыре, ноль, девять, два, сумма четырнадцать тысяч пятьсот рублей под двенадцать с половиной процентов.",
    );
    assert.equal(
      normalizeTextForVoiceTts("Мы обновили backend на Python, но сначала проверь KPI в нашей CRM-системе и перезапусти pipeline."),
      "Мы обновили backend на Python, но сначала проверь кей пи ай в нашей си эр эм системе и перезапусти pipeline.",
    );
    assert.equal(
      normalizeTextForVoiceTts("Sure! We can arrange a free inspection for 2025."),
      "Sure! We can arrange a free inspection for 2025.",
    );
    const plsXml = buildElevenLabsPlsLexicon();
    assert.ok(plsXml.includes("<grapheme>KPI</grapheme>") && plsXml.includes("<grapheme>kpi</grapheme>"));
    assert.ok(plsXml.includes("<phoneme>zɐˈmok</phoneme>"));
    pass("PCM codec, hallucination filter, TTD model mapping, RU/EN normalizer, and PLS lexicon");
  }

  // 2. StreamingTtsTextChunker accumulates full sentences/syntagmas without breaking abbreviations or RU/EN pairs
  {
    const chunker = new StreamingTtsTextChunker();
    const out: string[] = [];
    for (const delta of [
      "В 2025 году мы закрыли отчёт, а к 2026 г. ",
      "всё пересчитаем. ",
      "Мы обновили backend на Python, но проверь KPI.",
    ]) {
      out.push(...chunker.push(delta));
    }
    out.push(...chunker.flush());
    assert.equal(out.length, 2);
    assert.equal(out[0]!.trim(), "В 2025 году мы закрыли отчёт, а к 2026 г. всё пересчитаем.");
    assert.equal(out[1]!.trim(), "Мы обновили backend на Python, но проверь KPI.");
    pass("StreamingTtsTextChunker accumulates full sentences without cutting abbreviations or RU/EN pairs");
  }

  // 3. RealtimeSttWsClient streaming, pre-buffer flush, interim/final dedup, mute/clear & reconnect
  {
    const sockets: MockWebSocket[] = [];
    let tokenFetches = 0;
    const events = {
      started: 0,
      stopped: 0,
      interims: [] as string[],
      finals: [] as Array<{ itemId: string; text: string }>,
      fallbacks: [] as string[],
    };

    const stt = new RealtimeSttWsClient({
      chunkSamples: 4,
      wsFactory: (url, protocols) => {
        const ws = new MockWebSocket(url, protocols);
        sockets.push(ws);
        return ws;
      },
      fetchToken: async () => {
        tokenFetches += 1;
        return {
          token: `ek_test_${tokenFetches}`,
          url: "wss://api.openai.com/v1/realtime?intent=transcription",
          sampleRate: 24_000,
        };
      },
      onSpeechStarted: () => {
        events.started += 1;
      },
      onSpeechStopped: () => {
        events.stopped += 1;
      },
      onInterimTranscript: (t) => events.interims.push(t),
      onFinalTranscript: ({ itemId, text }) => events.finals.push({ itemId, text }),
      onFallbackRequired: (reason) => events.fallbacks.push(reason),
    });

    // Предбуфер до session.created не теряется
    stt.sendPcm16(new Int16Array([100, 200, 300, 400]));
    const connectPromise = stt.connect();
    await delay(10);
    assert.equal(sockets.length, 1);
    const ws1 = sockets[0]!;
    assert.deepEqual(ws1.protocols, ["realtime", "openai-insecure-api-key.ek_test_1"]);
    ws1.emitOpen();
    ws1.emitJson({ type: "session.created" });
    assert.equal(await connectPromise, true);
    assert.equal(ws1.sent.length, 1);
    assert.equal(JSON.parse(ws1.sent[0]!).type, "input_audio_buffer.append");

    ws1.emitJson({ type: "input_audio_buffer.speech_started" });
    ws1.emitJson({ type: "conversation.item.input_audio_transcription.delta", item_id: "i1", delta: "Прив" });
    ws1.emitJson({ type: "conversation.item.input_audio_transcription.delta", item_id: "i1", delta: "ет" });
    ws1.emitJson({ type: "input_audio_buffer.speech_stopped" });
    ws1.emitJson({ type: "conversation.item.input_audio_transcription.completed", item_id: "i1", transcript: "Привет" });
    // Дубликат того же item_id игнорируется
    ws1.emitJson({ type: "conversation.item.input_audio_transcription.completed", item_id: "i1", transcript: "Привет" });
    // Артефакт тишины фильтруется
    ws1.emitJson({
      type: "conversation.item.input_audio_transcription.completed",
      item_id: "i2",
      transcript: "Продолжение следует...",
    });

    assert.equal(events.started, 1);
    assert.equal(events.stopped, 1);
    assert.deepEqual(events.interims, ["Прив", "Привет"]);
    assert.deepEqual(events.finals, [{ itemId: "i1", text: "Привет" }]);

    // Mute очищает серверный буфер и блокирует отправку новых фреймов
    stt.setMuted(true);
    assert.equal(JSON.parse(ws1.sent[ws1.sent.length - 1]!).type, "input_audio_buffer.clear");
    const sentAfterMute = ws1.sent.length;
    stt.sendPcm16(new Int16Array([1, 2, 3, 4]));
    assert.equal(ws1.sent.length, sentAfterMute);
    stt.clearInputBuffer();
    assert.equal(JSON.parse(ws1.sent[ws1.sent.length - 1]!).type, "input_audio_buffer.clear");
    stt.setMuted(false);

    // Обрыв соединения -> автопереподключение с новым эфемерным токеном
    ws1.emitClose(1006, "dropped");
    await delay(420);
    assert.equal(sockets.length, 2);
    sockets[1]!.emitOpen();
    sockets[1]!.emitJson({ type: "session.created" });
    assert.equal(tokenFetches, 2);
    assert.equal(events.fallbacks.length, 0);

    // Повторные обрывы сверх maxReconnects=2 -> мягкий откат на HTTP (onFallbackRequired)
    sockets[1]!.emitClose(1006, "drop1");
    await delay(420);
    sockets[2]!.emitClose(1006, "drop2");
    await delay(1020);
    sockets[3]!.emitClose(1006, "drop3");
    assert.equal(events.fallbacks.length, 1);
    stt.close();
    pass("RealtimeSttWsClient streaming, pre-buffer, dedup, mute/clear, reconnect, and HTTP fallback");
  }

  // 4. ElevenLabsMultiStreamTtsClient multi-turn reuse, barge-in cancelContext, language switch & error fallback
  {
    const sockets: MockWebSocket[] = [];
    const receivedChunks: Array<{ contextId: string; len: number; first: boolean }> = [];
    const doneContexts: string[] = [];
    const errorContexts: string[] = [];

    const tts = new ElevenLabsMultiStreamTtsClient({
      wsFactory: (url) => {
        const ws = new MockWebSocket(url);
        sockets.push(ws);
        return ws;
      },
      fetchToken: async (lang) => ({
        token: `el_tok_${lang ?? "auto"}`,
        voiceId: "7G0NvIkWRnU0Dqjgz13p",
        modelId: "eleven_flash_v2_5",
        outputFormat: "pcm_24000",
        sampleRate: 24_000,
        voiceSettings: { stability: 0.45, similarity_boost: 0.85, speed: 1.0 },
        languageCode: lang ?? "ru",
      }),
      onAudioChunk: ({ contextId, samples, isFirstChunk }) => {
        receivedChunks.push({ contextId, len: samples.length, first: isFirstChunk });
      },
      onContextDone: (cid) => doneContexts.push(cid),
      onContextError: (cid, err) => errorContexts.push(`${cid}:${err}`),
    });

    const p1 = tts.beginContext("c1", "ru");
    await delay(5);
    assert.equal(sockets.length, 1);
    assert.ok(sockets[0]!.url.includes("language_code=ru"));
    sockets[0]!.emitOpen();
    assert.equal(await p1, true);
    assert.equal(tts.pushText("c1", "Здравствуйте! "), true);
    tts.finishContext("c1");

    const fakePcmB64 = pcm16ToBase64(new Int16Array([1000, -1000, 500, -500]));
    sockets[0]!.emitJson({ contextId: "c1", audio: fakePcmB64 });
    sockets[0]!.emitJson({ contextId: "c1", isFinal: true });
    assert.equal(receivedChunks.length, 1);
    assert.equal(receivedChunks[0]!.first, true);
    assert.deepEqual(doneContexts, ["c1"]);

    // Ход 2 переиспользует ТОТ ЖЕ тёплый сокет при том же языке
    assert.equal(await tts.beginContext("c2", "ru"), true);
    assert.equal(sockets.length, 1);
    assert.equal(tts.pushText("c2", "Второй ответ. ", true), true);

    // Перебивание отменяет c2 — запоздавшие фреймы для c2 больше НЕ попадают в аудиоплеер!
    tts.cancelContext("c2");
    sockets[0]!.emitJson({ contextId: "c2", audio: fakePcmB64 });
    assert.equal(receivedChunks.length, 1);
    assert.ok(JSON.parse(sockets[0]!.sent[sockets[0]!.sent.length - 1]!).close_context === true);

    // Смена языка пересоздаёт WS с новым language_code
    const p3 = tts.beginContext("c3", "en");
    await delay(5);
    assert.equal(sockets.length, 2);
    assert.ok(sockets[1]!.url.includes("language_code=en"));
    sockets[1]!.emitOpen();
    assert.equal(await p3, true);

    // Внезапное падение сокета триггерит onContextError для авто-отката на HTTP TTS
    sockets[1]!.emitClose(1006, "socket_died");
    assert.deepEqual(errorContexts, ["c3:TTS WebSocket закрылся (1006)."]);
    tts.close();
    pass("ElevenLabsMultiStreamTtsClient multi-turn warm reuse, barge-in cancelContext, language switch & fallback");
  }

  // 5. VoiceTurnCoordinator preserves speaking state with external PCM player until playback ends or interrupts
  {
    const statuses: string[] = [];
    let externalSpeaking = false;
    const coordinator = new VoiceTurnCoordinator((s) => statuses.push(s));
    const queue = new AudioPlaybackQueue<string>({
      playClip: async () => undefined,
      disposeClip: () => undefined,
      onSpeakingChange: () => undefined,
    });

    await coordinator.runChatOnlyPipeline({
      hasMic: () => true,
      streamChatAndSynthesize: async () => {
        externalSpeaking = true;
      },
      queue,
      isExternalSpeaking: () => externalSpeaking,
      onError: () => undefined,
    });
    assert.equal(coordinator.getStatus(), "speaking");

    coordinator.interrupt({
      stopPlayback: () => {
        externalSpeaking = false;
      },
      resumeListening: true,
    });
    assert.equal(coordinator.getStatus(), "listening");
    pass("VoiceTurnCoordinator integrates cleanly with external WS PCM playback & barge-in");
  }

  // 6. RealtimeSttWsClient echo shield: blocks speaker audio during mute & flushes pre-roll ring on barge-in
  {
    const sockets: MockWebSocket[] = [];
    const finals: string[] = [];
    let speechStarts = 0;

    const client = new RealtimeSttWsClient({
      fetchToken: async () => ({
        token: "ek_echo",
        url: "wss://api.openai.com/v1/realtime?intent=transcription",
        sampleRate: 24_000,
      }),
      wsFactory: (url, protocols) => {
        const ws = new MockWebSocket(url, protocols);
        sockets.push(ws);
        return ws;
      },
      onSpeechStarted: () => {
        speechStarts += 1;
      },
      onFinalTranscript: (ev) => finals.push(ev.text),
      chunkSamples: 1200, // 50ms @ 24kHz
    });

    const p = client.connect();
    await delay(5);
    sockets[0]!.emitOpen();
    sockets[0]!.emitJson({ type: "session.created" });
    assert.equal(await p, true);

    // Во время речи агента STT ставится на mute: эхо НЕ летит в сокет, события от сервера игнорируются
    client.setMuted(true);
    const sentAfterMute = sockets[0]!.sent.length;
    for (let i = 0; i < 6; i += 1) {
      client.sendPcm16(new Int16Array(1200).fill(500));
    }
    assert.equal(sockets[0]!.sent.length, sentAfterMute);
    sockets[0]!.emitJson({ type: "input_audio_buffer.speech_started" });
    sockets[0]!.emitJson({
      type: "conversation.item.input_audio_transcription.completed",
      item_id: "echo_1",
      transcript: "Эхо агента",
    });
    assert.equal(speechStarts, 0);
    assert.deepEqual(finals, []);

    // При перебивании unmute(flushPreRollMs: 250) очищает буфер и сразу шлёт последние 5 фреймов предбуфера
    client.unmute({ flushPreRollMs: 250 });
    const afterBargeSent = sockets[0]!.sent.slice(sentAfterMute).map((s) => JSON.parse(s).type);
    assert.equal(afterBargeSent[0], "input_audio_buffer.clear");
    assert.equal(afterBargeSent.filter((t) => t === "input_audio_buffer.append").length, 5);

    // Обычное завершение речи агента (flushPreRollMs: 0) только очищает буфер без отправки эха
    client.setMuted(true);
    client.sendPcm16(new Int16Array(2400).fill(300));
    const beforeCleanUnmute = sockets[0]!.sent.length;
    client.unmute({ flushPreRollMs: 0 });
    const afterCleanSent = sockets[0]!.sent.slice(beforeCleanUnmute).map((s) => JSON.parse(s).type);
    assert.deepEqual(afterCleanSent, ["input_audio_buffer.clear"]);

    client.close();
    pass("RealtimeSttWsClient echo shield blocks playback bleed & flushes pre-roll on barge-in");
  }

  // 7. ElevenLabsMultiStreamTtsClient multilingual single-socket reuse (languageCode: null) + stale-socket auto-retry + is_final
  {
    const sockets: MockWebSocket[] = [];
    const doneContexts: string[] = [];
    let tokenCalls = 0;

    const tts = new ElevenLabsMultiStreamTtsClient({
      fetchToken: async () => {
        tokenCalls += 1;
        return {
          token: `multi_tok_${tokenCalls}`,
          voiceId: "YjESejviApN7SHrbfnA2",
          modelId: "eleven_flash_v2_5",
          outputFormat: "pcm_24000",
          sampleRate: 24_000,
          voiceSettings: { stability: 0.36, similarity_boost: 0.78, style: 0.32, speed: 1.02 },
          languageCode: null,
        };
      },
      wsFactory: (url) => {
        const ws = new MockWebSocket(url);
        sockets.push(ws);
        return ws;
      },
      onContextDone: (cid) => doneContexts.push(cid),
    });

    const pRu = tts.beginContext("m1", "ru");
    await delay(5);
    assert.equal(sockets.length, 1);
    assert.equal(sockets[0]!.url.includes("language_code="), false);
    sockets[0]!.emitOpen();
    assert.equal(await pRu, true);
    sockets[0]!.emitJson({ context_id: "m1", is_final: true });
    assert.deepEqual(doneContexts, ["m1"]);

    // Переключение на английский НЕ пересоздаёт сокет для мультиязычного агента!
    assert.equal(await tts.beginContext("m2", "en"), true);
    assert.equal(sockets.length, 1);
    assert.equal(tokenCalls, 1);

    // Имитируем протухший сокет (send бросает ошибку) — beginContext сам переподключается один раз
    sockets[0]!.send = () => {
      throw new Error("broken pipe");
    };
    const pRetry = tts.beginContext("m3", "en");
    await delay(10);
    assert.equal(sockets.length, 2);
    sockets[1]!.emitOpen();
    assert.equal(await pRetry, true);

    tts.close();
    pass("ElevenLabsMultiStreamTtsClient multilingual single-socket reuse, is_final, and stale-socket retry");
  }

  // 8. AdaptiveVad.updateAmbientNoiseFloor calibrates thresholds in WS mode
  {
    const vad = new AdaptiveVad();
    assert.equal(vad.getThresholds().isCalibrated, false);
    for (let i = 0; i < 15; i += 1) {
      vad.updateAmbientNoiseFloor(0.025, 40);
    }
    const calibrated = vad.getThresholds();
    assert.equal(calibrated.isCalibrated, true);
    assert.ok(calibrated.noiseFloor >= 0.02 && calibrated.bargeInThreshold >= 0.06);
    pass("AdaptiveVad.updateAmbientNoiseFloor calibrates barge-in thresholds in WS mode");
  }

  // 9. Odd-byte PCM carry-over & continuous 24kHz->48kHz resampling prevent audio clicks/static
  {
    const orig = new Int16Array([1000, -2500, 12000, -16000, 4096]);
    const raw = Buffer.from(orig.buffer);
    const part1 = raw.subarray(0, 5).toString("base64"); // 5 bytes (odd!)
    const part2 = raw.subarray(5).toString("base64"); // remaining 5 bytes
    const d1 = decodeBase64Pcm16WithCarry(part1, null);
    assert.equal(d1.samples.length, 2);
    assert.notEqual(d1.nextCarryByte, null);
    const d2 = decodeBase64Pcm16WithCarry(part2, d1.nextCarryByte);
    assert.equal(d2.samples.length, 3);
    assert.equal(d2.nextCarryByte, null);
    const merged = Float32Array.from([...d1.samples, ...d2.samples]);
    for (let i = 0; i < orig.length; i += 1) {
      assert.ok(Math.abs(merged[i]! - orig[i]! / 32768) < 1e-4);
    }

    const sine24k = new Float32Array(240);
    for (let i = 0; i < sine24k.length; i += 1) {
      sine24k[i] = Math.sin((2 * Math.PI * 440 * i) / 24_000) * 0.5;
    }
    const state = { lastSample: 0, initialized: false, phase: 0 };
    const r1 = resampleFloat32Continuous(sine24k.subarray(0, 120), 24_000, 48_000, state);
    const r2 = resampleFloat32Continuous(sine24k.subarray(120), 24_000, 48_000, state);
    const boundaryJump = Math.abs(r2[0]! - r1[r1.length - 1]!);
    assert.ok(boundaryJump < 0.06, `Expected smooth resampler seam, got jump=${boundaryJump}`);
    pass("Odd-byte PCM carry-over and continuous 24kHz->48kHz resampling produce click-free boundaries");
  }

  // 10. ElevenLabsMultiStreamTtsClient Text-to-Dialogue (TTD) protocol for eleven_v4_turbo + native-rate PcmStreamAudioPlayer
  {
    const sockets: MockWebSocket[] = [];
    const received: Array<{ cid: string; rate: number; len: number }> = [];
    const doneContexts: string[] = [];

    const tts = new ElevenLabsMultiStreamTtsClient({
      fetchToken: async () => ({
        token: "ttd_tok_1",
        voiceId: "YjESejviApN7SHrbfnA2",
        modelId: "eleven_v4_turbo",
        protocol: "ttd",
        outputFormat: "pcm_24000",
        sampleRate: 24_000,
        voiceSettings: { stability: 0.36, similarity_boost: 0.75, style: 0, speed: 1.0, use_speaker_boost: true },
        languageCode: null,
        applyTextNormalization: "off",
        pronunciationDictionaryLocators: [{ pronunciation_dictionary_id: "dict_123", version_id: "v1" }],
      }),
      wsFactory: (url) => {
        const ws = new MockWebSocket(url);
        sockets.push(ws);
        return ws;
      },
      onAudioChunk: ({ contextId, samples, sampleRate }) => {
        received.push({ cid: contextId, rate: sampleRate, len: samples.length });
      },
      onContextDone: (cid) => doneContexts.push(cid),
    });

    const p1 = tts.beginContext("t1", "ru");
    await delay(5);
    assert.equal(sockets.length, 1);
    assert.ok(sockets[0]!.url.startsWith("wss://api.elevenlabs.io/v1/text-to-dialogue/multi-stream-input?"));
    assert.ok(sockets[0]!.url.includes("model_id=eleven_v4_turbo"));
    assert.ok(sockets[0]!.url.includes("apply_text_normalization=off"));
    sockets[0]!.emitOpen();
    assert.equal(await p1, true);

    const initMsg = JSON.parse(sockets[0]!.sent[0]!);
    assert.deepEqual(initMsg.voices, ["YjESejviApN7SHrbfnA2"]);
    assert.equal(initMsg.generation_config, undefined);
    assert.deepEqual(initMsg.pronunciation_dictionary_locators, [{ pronunciation_dictionary_id: "dict_123", version_id: "v1" }]);

    assert.equal(tts.pushText("t1", "Проверь KPI и 14 500 руб.", true), true);
    const pushMsg = JSON.parse(sockets[0]!.sent[1]!);
    assert.equal(pushMsg.context_id, "t1");
    assert.equal(pushMsg.inputs[0].voice_id, "YjESejviApN7SHrbfnA2");
    assert.equal(pushMsg.inputs[0].text, "Проверь кей пи ай и четырнадцать тысяч пятьсот рублей.");
    assert.equal(pushMsg.flush, true);

    tts.finishContext("t1");
    const fakePcmB64 = pcm16ToBase64(new Int16Array([500, -500, 250, -250]));
    sockets[0]!.emitJson({ context_id: "t1", audio: fakePcmB64 });
    sockets[0]!.emitJson({ context_id: "t1", is_final: true });
    assert.deepEqual(received, [{ cid: "t1", rate: 24_000, len: 4 }]);
    assert.deepEqual(doneContexts, ["t1"]);
    tts.close();

    // Native-rate PcmStreamAudioPlayer: creates 24000 Hz buffers without resampling, schedules seamlessly, stops on barge-in
    const createdBuffers: Array<{ length: number; sampleRate: number }> = [];
    const startedAt: number[] = [];
    let stoppedCount = 0;
    const mockCtx = {
      sampleRate: 24_000,
      currentTime: 10.0,
      resume: async () => undefined,
      createBuffer: (_ch: number, len: number, sr: number) => {
        createdBuffers.push({ length: len, sampleRate: sr });
        return {
          duration: len / sr,
          getChannelData: () => new Float32Array(len),
        };
      },
      createBufferSource: () => ({
        buffer: null,
        onended: null as (() => void) | null,
        connect: () => undefined,
        disconnect: () => undefined,
        start: (when: number) => {
          startedAt.push(when);
        },
        stop: () => {
          stoppedCount += 1;
        },
      }),
    } as unknown as AudioContext;

    const speakingStates: boolean[] = [];
    const player = new PcmStreamAudioPlayer({
      getAudioContext: () => mockCtx,
      getOutputNode: () => ({}) as AudioNode,
      onSpeakingChange: (s) => speakingStates.push(s),
    });
    player.beginTurn();
    player.enqueuePcm(new Float32Array(2400), 24_000); // 0.1s
    player.enqueuePcm(new Float32Array(2400), 24_000); // 0.1s
    assert.deepEqual(createdBuffers, [
      { length: 2400, sampleRate: 24_000 },
      { length: 2400, sampleRate: 24_000 },
    ]);
    assert.ok(Math.abs(startedAt[1]! - (startedAt[0]! + 0.1)) < 1e-6);
    player.stopAll();
    assert.equal(stoppedCount, 2);
    assert.equal(player.isSpeaking(), false);
    assert.deepEqual(speakingStates, [true, false]);
    pass("TTD WS (eleven_v4_turbo) wire protocol and native-rate PcmStreamAudioPlayer without resampling");
  }

  console.log(`\nALL ${passed} WS STREAM ENGINE TESTS PASSED`);
}

void runTests().catch((error) => {
  console.error(error);
  process.exit(1);
});
