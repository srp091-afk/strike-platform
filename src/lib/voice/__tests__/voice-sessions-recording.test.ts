import assert from "node:assert/strict";

import { selectSupportedRecordingMimeType } from "@/lib/voice/session-recorder";
import {
  buildRecordingDownloadFilename,
  calculateTodayUsedMinutes,
  filterVoiceSessions,
  formatRecordingBytes,
  formatVoiceMinutesValue,
  isVoiceSessionStaleActive,
  MAX_VOICE_RECORDING_BYTES,
  normalizeRecordingMimeType,
  resolveEffectiveSessionDurationSeconds,
  resolveVoiceSessionDisplayStatus,
  validateRecordingUpload,
  type VoiceSessionDurationInput,
} from "@/lib/voice/sessions-utils";
import type { VoiceSessionRecord } from "@/lib/voice/types";

function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1. calculateTodayUsedMinutes: multiple today UTC sessions, excludes yesterday, handles short <60s & fallback
  {
    const now = new Date("2026-12-12T15:30:00.000Z");
    const sessions: VoiceSessionDurationInput[] = [
      // Yesterday UTC — excluded
      {
        status: "completed",
        started_at: "2026-12-11T23:10:00.000Z",
        ended_at: "2026-12-11T23:15:00.000Z",
        duration_seconds: 300,
      },
      // Crossed UTC midnight: started 23:59:00 yesterday, ended 00:01:00 today -> 60s in today
      {
        status: "completed",
        started_at: "2026-12-11T23:59:00.000Z",
        ended_at: "2026-12-12T00:01:00.000Z",
        duration_seconds: 120,
      },
      // Short session (< 60s)
      {
        status: "completed",
        started_at: "2026-12-12T10:00:00.000Z",
        ended_at: "2026-12-12T10:00:25.000Z",
        duration_seconds: 25,
      },
      // Duration missing (0) but ended_at present -> fallback 45s
      {
        status: "completed",
        started_at: "2026-12-12T12:00:00.000Z",
        ended_at: "2026-12-12T12:00:45.000Z",
        duration_seconds: 0,
      },
      // Live active session started 40s ago -> 40s
      {
        status: "active",
        started_at: "2026-12-12T15:29:20.000Z",
        duration_seconds: 0,
      },
      // Stale active session from 2 hours ago with last transcript 110s after start
      {
        status: "active",
        started_at: "2026-12-12T13:00:00.000Z",
        updated_at: "2026-12-12T13:01:50.000Z",
        duration_seconds: 0,
        transcript: [{ ts: "2026-12-12T13:01:50.000Z" }],
      },
    ];

    // Total = 60 + 25 + 45 + 40 + 110 = 280s = 4.7 min
    const stats = calculateTodayUsedMinutes(sessions, {
      dailyMinutesLimit: 60,
      maxSessionSeconds: 300,
      now,
    });
    assert.equal(stats.todaySeconds, 280);
    assert.equal(stats.todayMinutes, 4.7);
    assert.equal(stats.percentOfLimit, 8);

    // Very short 2s call never rounds down to misleading 0
    const tiny = calculateTodayUsedMinutes(
      [{ status: "completed", started_at: "2026-12-12T14:00:00.000Z", duration_seconds: 2 }],
      { dailyMinutesLimit: 60, maxSessionSeconds: 300, now },
    );
    assert.equal(tiny.todaySeconds, 2);
    assert.equal(tiny.todayMinutes, 0.1);

    // Unlimited daily_minutes_limit = 0
    const unlimited = calculateTodayUsedMinutes(sessions, {
      dailyMinutesLimit: 0,
      maxSessionSeconds: 300,
      now,
    });
    assert.equal(unlimited.todaySeconds, 280);
    assert.equal(unlimited.percentOfLimit, 0);
    assert.equal(formatVoiceMinutesValue(2.0), "2");
    assert.equal(formatVoiceMinutesValue(4.7), "4.7");
    pass("calculateTodayUsedMinutes aggregates UTC day, short calls, fallback, and stale sessions");
  }

  // 2. Stale active detection & filtering
  {
    const nowMs = Date.parse("2026-12-12T15:30:00.000Z");
    const recentActive: VoiceSessionDurationInput = {
      status: "active",
      started_at: "2026-12-12T15:27:00.000Z",
      duration_seconds: 0,
    };
    const oldActive: VoiceSessionDurationInput = {
      status: "active",
      started_at: "2026-12-12T12:00:00.000Z",
      updated_at: "2026-12-12T12:02:00.000Z",
      duration_seconds: 0,
    };
    assert.equal(isVoiceSessionStaleActive(recentActive, 300, nowMs), false);
    assert.equal(resolveVoiceSessionDisplayStatus(recentActive, 300, nowMs), "active");
    assert.equal(isVoiceSessionStaleActive(oldActive, 300, nowMs), true);
    assert.equal(resolveVoiceSessionDisplayStatus(oldActive, 300, nowMs), "interrupted");
    assert.equal(resolveEffectiveSessionDurationSeconds(oldActive, 300, nowMs), 120);

    const mockRows: VoiceSessionRecord[] = [
      {
        id: "11111111-1111-4111-8111-111111111111",
        agent_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        user_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        visitor_id: "v1",
        source: "widget",
        origin_host: "example.com",
        page_url: null,
        language_detected: "ru",
        status: "completed",
        started_at: "2026-12-12T10:00:00.000Z",
        ended_at: "2026-12-12T10:02:00.000Z",
        duration_seconds: 120,
        turns_count: 4,
        tokens_used: 450,
        tts_chars_used: 320,
        sc_spent: 20,
        lead_captured: true,
        lead_submission_id: null,
        has_recording: true,
        transcript: [],
      },
      {
        id: "22222222-2222-4222-8222-222222222222",
        agent_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        user_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        visitor_id: "v2",
        source: "demo",
        origin_host: "demo",
        page_url: null,
        language_detected: "ru",
        status: "completed",
        started_at: "2026-12-12T11:00:00.000Z",
        ended_at: "2026-12-12T11:01:00.000Z",
        duration_seconds: 60,
        turns_count: 2,
        tokens_used: 180,
        tts_chars_used: 120,
        sc_spent: 10,
        lead_captured: false,
        lead_submission_id: null,
        transcript: [],
      },
    ];

    assert.equal(filterVoiceSessions(mockRows, "all").length, 2);
    assert.equal(filterVoiceSessions(mockRows, "with_recording").length, 1);
    assert.equal(filterVoiceSessions(mockRows, "with_leads").length, 1);
    assert.equal(filterVoiceSessions(mockRows, "widget").length, 1);
    assert.equal(filterVoiceSessions(mockRows, "demo").length, 1);
    assert.equal(Boolean(mockRows[1]!.has_recording), false);
    pass("Stale active status resolution, filters, and legacy sessions without recording work cleanly");
  }

  // 3. MIME selection, download filename, and upload validation
  {
    assert.equal(selectSupportedRecordingMimeType((m) => m === "audio/mp4"), "audio/mp4");
    assert.equal(
      selectSupportedRecordingMimeType((m) => m.includes("webm")),
      "audio/webm;codecs=opus",
    );
    assert.equal(selectSupportedRecordingMimeType(() => false), "");

    assert.equal(normalizeRecordingMimeType("audio/webm;codecs=opus"), "audio/webm");
    assert.equal(normalizeRecordingMimeType("audio/x-m4a"), "audio/mp4");

    const fname = buildRecordingDownloadFilename({
      sessionId: "ab12cd34-ef56-4789-8012-1234567890ab",
      startedAt: "2026-12-12T08:15:00.000Z",
      mimeType: "audio/mp4;codecs=mp4a.40.2",
    });
    assert.equal(fname, "voice-session-2026-12-12-ab12cd34.m4a");

    assert.equal(validateRecordingUpload({ size: 50, mimeType: "audio/webm" }).ok, false);
    assert.equal(validateRecordingUpload({ size: MAX_VOICE_RECORDING_BYTES + 1, mimeType: "audio/webm" }).ok, false);
    assert.equal(validateRecordingUpload({ size: 2048, mimeType: "video/mp4" }).ok, false);

    const valid = validateRecordingUpload({ size: 4096, mimeType: "audio/webm;codecs=opus" });
    assert.deepEqual(valid, { ok: true, mimeType: "audio/webm", ext: "webm" });
    assert.equal(formatRecordingBytes(1536), "2 КБ");
    assert.equal(formatRecordingBytes(2 * 1024 * 1024), "2.0 МБ");
    pass("Recording codec picker, upload validator, and download filenames behave deterministically");
  }

  console.log(`\nALL ${passed} VOICE SESSIONS & RECORDING TESTS PASSED`);
}

runTests();
