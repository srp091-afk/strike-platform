import assert from "node:assert/strict";

import { AudioPlaybackQueue, VoiceTurnCoordinator } from "../audio-engine";
import {
  ElevenLabsMultiStreamTtsClient,
  RealtimeSttWsClient,
  StreamingTtsTextChunker,
  base64ToFloat32Pcm,
  downsampleFloat32ToPcm16,
  isSttHallucination,
  pcm16ToBase64,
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
    assert.equal(resolveElevenLabsWsTtsModel("eleven_v4_turbo"), "eleven_flash_v2_5");
    assert.equal(resolveElevenLabsWsTtsModel("eleven_v3_conversational"), "eleven_flash_v2_5");

    assert.equal(isSttHallucination("Спасибо за просмотр."), true);
    assert.equal(isSttHallucination("Спасибо за ответ, всё понятно."), false);
    assert.equal(isSttHallucination("Редактор субтитров А.Семкин"), true);
    assert.equal(isSttHallucination("Привет, расскажите про цены."), false);
    pass("PCM resampling, roundtrip codec, hallucination filter, and ElevenLabs WS model mapping");
  }

  // 2. StreamingTtsTextChunker fast first burst & smooth streaming
  {
    const chunker = new StreamingTtsTextChunker();
    const out: string[] = [];
    for (const delta of ["Отлично, ", "сейчас ", "подскажу по ", "срокам ремонта. ", "У нас всё под ключ."]) {
      out.push(...chunker.push(delta));
    }
    out.push(...chunker.flush());
    assert.ok(out.length >= 2);
    assert.equal(out.join("").replace(/\s+/g, " ").trim(), "Отлично, сейчас подскажу по срокам ремонта. У нас всё под ключ.");
    pass("StreamingTtsTextChunker emits fast opening burst without losing text");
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

    // Mute блокирует отправку, clearInputBuffer посылает input_audio_buffer.clear
    const beforeClear = ws1.sent.length;
    stt.setMuted(true);
    stt.sendPcm16(new Int16Array([1, 2, 3, 4]));
    assert.equal(ws1.sent.length, beforeClear);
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

  console.log(`\nALL ${passed} WS STREAM ENGINE TESTS PASSED`);
}

void runTests().catch((error) => {
  console.error(error);
  process.exit(1);
});
