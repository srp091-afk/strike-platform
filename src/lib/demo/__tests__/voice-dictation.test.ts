import assert from "node:assert/strict";
import { test } from "node:test";

import {
  formatRecordingTimer,
  isWhisperHallucination,
  mergeDictatedText,
  resolveAudioUploadExtension,
  sanitizeFormattedDictation,
  selectSupportedRecordingMimeType,
  validateDictationAudioMeta,
  VOICE_DICTATION_MAX_BYTES,
} from "@/lib/demo/voice-dictation";

test("formatRecordingTimer formats durations cleanly as M:SS", () => {
  assert.equal(formatRecordingTimer(0), "0:00");
  assert.equal(formatRecordingTimer(-5), "0:00");
  assert.equal(formatRecordingTimer(5.9), "0:05");
  assert.equal(formatRecordingTimer(59), "0:59");
  assert.equal(formatRecordingTimer(60), "1:00");
  assert.equal(formatRecordingTimer(90), "1:30");
  assert.equal(formatRecordingTimer(Number.NaN), "0:00");
});

test("selectSupportedRecordingMimeType picks opus/webm first and falls back to mp4 for Safari", () => {
  assert.equal(
    selectSupportedRecordingMimeType((mime) => mime === "audio/webm;codecs=opus" || mime === "audio/mp4"),
    "audio/webm;codecs=opus",
  );
  assert.equal(
    selectSupportedRecordingMimeType((mime) => mime === "audio/mp4"),
    "audio/mp4",
  );
  assert.equal(
    selectSupportedRecordingMimeType(() => false),
    null,
  );
  assert.equal(selectSupportedRecordingMimeType(undefined), null);
});

test("resolveAudioUploadExtension strips codecs and falls back to filename extension", () => {
  assert.deepEqual(resolveAudioUploadExtension("audio/webm;codecs=opus"), {
    mime: "audio/webm",
    extension: "webm",
  });
  assert.deepEqual(resolveAudioUploadExtension("audio/mp4; codecs=mp4a.40.2"), {
    mime: "audio/mp4",
    extension: "mp4",
  });
  assert.deepEqual(resolveAudioUploadExtension("application/octet-stream", "voice.m4a"), {
    mime: "audio/mp4",
    extension: "m4a",
  });
  assert.equal(resolveAudioUploadExtension("image/png", "cat.png"), null);
});

test("validateDictationAudioMeta enforces size, duration, and MIME limits", () => {
  assert.deepEqual(
    validateDictationAudioMeta({ sizeBytes: 0, mimeType: "audio/webm" }),
    { ok: false, code: "empty" },
  );
  assert.deepEqual(
    validateDictationAudioMeta({ sizeBytes: VOICE_DICTATION_MAX_BYTES + 1, mimeType: "audio/webm" }),
    { ok: false, code: "too_large" },
  );
  assert.deepEqual(
    validateDictationAudioMeta({ sizeBytes: 2048, durationMs: 320, mimeType: "audio/webm" }),
    { ok: false, code: "too_short" },
  );
  assert.deepEqual(
    validateDictationAudioMeta({ sizeBytes: 2048, durationMs: 1500, mimeType: "video/avi" }),
    { ok: false, code: "unsupported_mime" },
  );
  assert.deepEqual(
    validateDictationAudioMeta({ sizeBytes: 4096, durationMs: 2400, mimeType: "audio/ogg;codecs=opus" }),
    { ok: true, mime: "audio/ogg", extension: "ogg" },
  );
});

test("mergeDictatedText joins drafts cleanly and respects maxLength", () => {
  assert.equal(mergeDictatedText("", "Привет, сколько стоит?"), "Привет, сколько стоит?");
  assert.equal(mergeDictatedText("Добрый день!", "Сколько стоит?"), "Добрый день! Сколько стоит?");
  assert.equal(mergeDictatedText("Первая строка\n", "Вторая строка"), "Первая строка\nВторая строка");
  assert.equal(mergeDictatedText("Hello ", "world"), "Hello world");
  assert.equal(mergeDictatedText("12345", "67890", 8), "12345 67");
});

test("isWhisperHallucination filters silence artifacts and preserves Slovak/Russian/English speech", () => {
  assert.equal(isWhisperHallucination(""), true);
  assert.equal(isWhisperHallucination("... ! ?"), true);
  assert.equal(isWhisperHallucination("Спасибо за просмотр!"), true);
  assert.equal(isWhisperHallucination("Thanks for watching"), true);
  assert.equal(isWhisperHallucination("Продолжение следует..."), true);

  assert.equal(isWhisperHallucination("Dobrý deň, koľko stojí váš balík?"), false);
  assert.equal(isWhisperHallucination("Привет, хочу узнать цену на тариф."), false);
  assert.equal(isWhisperHallucination("Hello, can you help me?"), false);
});

test("sanitizeFormattedDictation strips quotes/fences and guards against runaway LLM answers", () => {
  assert.equal(
    sanitizeFormattedDictation('"Сколько стоит подключение?"', "сколько стоит подключение"),
    "Сколько стоит подключение?",
  );
  assert.equal(
    sanitizeFormattedDictation("```\nKoľko to stojí?\n```", "kolko to stoji"),
    "Koľko to stojí?",
  );
  // Preserves intentional quotes if present in original text
  assert.equal(
    sanitizeFormattedDictation('«Тариф Про»', '«тариф про»'),
    '«Тариф Про»',
  );
  // Falls back to raw if LLM tried to reply with a long essay
  const runaway = "Sure! Here is a very detailed answer about our pricing plans. ".repeat(10);
  assert.equal(sanitizeFormattedDictation(runaway, "price?"), "price?");
  // Empty formatted falls back to raw
  assert.equal(sanitizeFormattedDictation("   ", "test message"), "test message");
});
