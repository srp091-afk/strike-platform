import assert from "node:assert/strict";

import {
  CURATED_ELEVENLABS_VOICES,
  CURATED_OPENAI_VOICES,
  findCuratedVoiceById,
  SAFE_VOICE_ID,
} from "../catalog";
import { resolveKnownVoiceGender } from "../fillers";
import { VOICE_AGENT_TEMPLATES } from "../templates";
import { DEFAULT_VOICE_CONFIG, VOICE_STYLE_LABELS, voiceConfigInputSchema } from "../types";

const USER_SUBMITTED_VOICE_IDS = [
  "LlfRWlOnd3NaQBSoUtnl",
  "GCJjzoSdli4nhmBTHdxv",
  "hU3rD0Yk7DoiYULTX1pD",
  "DhwIuljOm695yhWY4OpF",
  "xyu8HSCv1JYrhLx4m8UG",
  "ouyTiWqmHA5WI5bbX7zj",
  "0BcDz9UPwL3MpsnTeUlO",
  "hLjwV7lYzk15SWLUmhEH",
  "gelrownZgbRhxH6LI78J",
  "uZy6k5ZWEigWKQ7vOqbt",
  "ycbyWsnf4hqZgdpKHqiU",
  "HcaxAsrhw4ByUo4CBCBN",
] as const;

const RESOLVED_NEW_VOICES: ReadonlyArray<{
  id: string;
  name: string;
  gender: "female" | "male";
  language: string;
  style: "business" | "friendly" | "energetic" | "calm" | "deep" | "conversational";
}> = [
  { id: "hU3rD0Yk7DoiYULTX1pD", name: "Дмитрий — Динамичный (Dmitry)", gender: "male", language: "RU (нативный)", style: "energetic" },
  { id: "DhwIuljOm695yhWY4OpF", name: "Иван (Ivan)", gender: "male", language: "RU (нативный)", style: "conversational" },
  { id: "hLjwV7lYzk15SWLUmhEH", name: "Маруся (Marusya G)", gender: "female", language: "RU (нативный)", style: "calm" },
  { id: "ycbyWsnf4hqZgdpKHqiU", name: "Рина (Rina)", gender: "female", language: "RU (нативный)", style: "friendly" },
  { id: "HcaxAsrhw4ByUo4CBCBN", name: "Максим (Maxim)", gender: "male", language: "RU (нативный)", style: "calm" },
  { id: "LlfRWlOnd3NaQBSoUtnl", name: "Алексей (Alexey)", gender: "male", language: "RU (нативный)", style: "deep" },
  { id: "GCJjzoSdli4nhmBTHdxv", name: "Максимус (Maximus)", gender: "male", language: "RU (нативный)", style: "business" },
  { id: "ouyTiWqmHA5WI5bbX7zj", name: "Михаил (Mikhail)", gender: "male", language: "RU (нативный)", style: "conversational" },
  { id: "gelrownZgbRhxH6LI78J", name: "Вика Гриб (Vika Grib)", gender: "female", language: "RU (нативный)", style: "friendly" },
  { id: "uZy6k5ZWEigWKQ7vOqbt", name: "Анна (Anna)", gender: "female", language: "RU (нативный)", style: "conversational" },
  { id: "xyu8HSCv1JYrhLx4m8UG", name: "Ариана (Ariana)", gender: "female", language: "Мультиязычный", style: "energetic" },
];

const UPDATED_FIVE_IDS = [
  "LlfRWlOnd3NaQBSoUtnl",
  "GCJjzoSdli4nhmBTHdxv",
  "ouyTiWqmHA5WI5bbX7zj",
  "gelrownZgbRhxH6LI78J",
  "uZy6k5ZWEigWKQ7vOqbt",
] as const;

function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1. Zero duplicate IDs across ElevenLabs, OpenAI, and combined catalog
  {
    assert.equal(CURATED_ELEVENLABS_VOICES.length, 45, "Expected 45 curated ElevenLabs voices (34 existing + 11 new)");
    assert.equal(CURATED_OPENAI_VOICES.length, 5, "Expected 5 curated OpenAI voices");

    const seenElevenLabs = new Set<string>();
    for (const voice of CURATED_ELEVENLABS_VOICES) {
      assert.equal(seenElevenLabs.has(voice.id), false, `Duplicate ElevenLabs voice id: ${voice.id}`);
      seenElevenLabs.add(voice.id);
    }

    const seenOpenAi = new Set<string>();
    for (const voice of CURATED_OPENAI_VOICES) {
      assert.equal(seenOpenAi.has(voice.id), false, `Duplicate OpenAI voice id: ${voice.id}`);
      seenOpenAi.add(voice.id);
    }

    const all = [...CURATED_ELEVENLABS_VOICES, ...CURATED_OPENAI_VOICES];
    const seenAll = new Set(all.map((voice) => voice.id));
    assert.equal(seenAll.size, 50, "Expected 50 unique voice IDs across combined catalog");
    pass("No duplicate voice IDs in ElevenLabs, OpenAI, or combined catalog");
  }

  // 2. Zero duplicate display names within ElevenLabs catalog
  {
    const seenNames = new Set<string>();
    for (const voice of CURATED_ELEVENLABS_VOICES) {
      const key = voice.name.trim().toLowerCase();
      assert.equal(seenNames.has(key), false, `Duplicate ElevenLabs display name: ${voice.name}`);
      seenNames.add(key);
    }
    pass("No duplicate display names within ElevenLabs catalog");
  }

  // 3. Every catalog entry is schema-valid and has required metadata
  {
    const all = [...CURATED_ELEVENLABS_VOICES, ...CURATED_OPENAI_VOICES];
    for (const voice of all) {
      assert.ok(SAFE_VOICE_ID.test(voice.id), `Invalid Voice ID format: ${voice.id}`);
      assert.ok(voice.name.trim().length > 0 && voice.name.trim().length <= 120, `Invalid name for ${voice.id}`);
      assert.ok(voice.provider === "elevenlabs" || voice.provider === "openai", `Invalid provider for ${voice.id}`);
      assert.ok(
        voice.gender === "female" || voice.gender === "male" || voice.gender === "neutral",
        `Invalid gender for ${voice.id}`,
      );
      assert.ok(voice.accent.trim().length > 0, `Missing accent for ${voice.id}`);
      assert.ok(voice.description.trim().length > 0, `Missing description for ${voice.id}`);
      assert.equal(voice.source, "catalog", `Expected source=catalog for ${voice.id}`);
      if (voice.style !== undefined) {
        assert.ok(
          Object.prototype.hasOwnProperty.call(VOICE_STYLE_LABELS, voice.style),
          `Invalid style "${voice.style}" for ${voice.id}`,
        );
      }

      const validated = voiceConfigInputSchema.safeParse({
        voice_provider: voice.provider,
        voice_id: voice.id,
        voice_name: voice.name,
      });
      assert.equal(
        validated.success,
        true,
        `Schema validation failed for ${voice.id}: ${validated.success ? "" : JSON.stringify(validated.error.issues)}`,
      );
    }
    pass("All catalog entries pass field, style, and voiceConfigInputSchema validation");
  }

  // 4. All 12 user-submitted Voice IDs are present once with expected metadata or safe placeholders
  {
    for (const id of USER_SUBMITTED_VOICE_IDS) {
      const matches = CURATED_ELEVENLABS_VOICES.filter((voice) => voice.id === id);
      assert.equal(matches.length, 1, `Expected exactly 1 entry for ${id}, found ${matches.length}`);
    }

    const existingDenis = findCuratedVoiceById("0BcDz9UPwL3MpsnTeUlO", "elevenlabs");
    assert.ok(existingDenis);
    assert.equal(existingDenis.name, "Денис (Denis)");
    assert.equal(existingDenis.gender, "male");
    assert.equal(existingDenis.metadataPending, undefined);

    for (const expected of RESOLVED_NEW_VOICES) {
      const voice = findCuratedVoiceById(expected.id, "elevenlabs");
      assert.ok(voice, `Missing resolved voice ${expected.id}`);
      assert.equal(voice.name, expected.name);
      assert.equal(voice.gender, expected.gender);
      assert.equal(voice.language, expected.language);
      assert.equal(voice.style, expected.style);
      assert.equal(voice.metadataPending, undefined);
    }

    assert.equal(
      CURATED_ELEVENLABS_VOICES.some((voice) => voice.metadataPending === true),
      false,
      "Expected zero voices with metadataPending=true in CURATED_ELEVENLABS_VOICES",
    );

    for (const id of UPDATED_FIVE_IDS) {
      const voice = findCuratedVoiceById(id, "elevenlabs");
      assert.ok(voice, `Missing updated voice ${id}`);
      assert.equal(voice.language, "RU (нативный)");
      assert.equal(voice.metadataPending, undefined);
      assert.ok(/[а-яё]/i.test(voice.description), `Expected Russian description for ${id}`);
    }

    assert.equal(resolveKnownVoiceGender("LlfRWlOnd3NaQBSoUtnl"), "male");
    assert.equal(resolveKnownVoiceGender("GCJjzoSdli4nhmBTHdxv"), "male");
    assert.equal(resolveKnownVoiceGender("ouyTiWqmHA5WI5bbX7zj"), "male");
    assert.equal(resolveKnownVoiceGender("gelrownZgbRhxH6LI78J"), "female");
    assert.equal(resolveKnownVoiceGender("uZy6k5ZWEigWKQ7vOqbt"), "female");
    pass("All 12 submitted Voice IDs are deduplicated and have finalized metadata");
  }

  // 5. findCuratedVoiceById helper behavior
  {
    const padded = findCuratedVoiceById("  DhwIuljOm695yhWY4OpF  ", "elevenlabs");
    assert.equal(padded?.name, "Иван (Ivan)");
    assert.equal(findCuratedVoiceById("DhwIuljOm695yhWY4OpF", "openai"), null);
    assert.equal(findCuratedVoiceById("alloy", "openai")?.name, "Alloy");
    assert.equal(findCuratedVoiceById("alloy", "elevenlabs"), null);
    assert.equal(findCuratedVoiceById("alloy")?.provider, "openai");
    assert.equal(findCuratedVoiceById("nonexistent-voice-id"), null);
    assert.equal(findCuratedVoiceById("   "), null);
    pass("findCuratedVoiceById handles trimming, provider filtering, and unknown IDs");
  }

  // 6. resolveKnownVoiceGender stays in sync with every catalog entry
  {
    for (const voice of [...CURATED_ELEVENLABS_VOICES, ...CURATED_OPENAI_VOICES]) {
      assert.equal(
        resolveKnownVoiceGender(voice.id),
        voice.gender,
        `Gender mismatch in fillers.ts for ${voice.id}`,
      );
    }
    assert.equal(resolveKnownVoiceGender("unknown-voice-id"), "neutral");
    assert.equal(resolveKnownVoiceGender(undefined), "neutral");
    pass("resolveKnownVoiceGender matches every catalog voice and falls back to neutral");
  }

  // 7. Default voice config and all voice templates point to valid catalog entries
  {
    const defaultVoice = findCuratedVoiceById(DEFAULT_VOICE_CONFIG.voice_id, DEFAULT_VOICE_CONFIG.voice_provider);
    assert.ok(defaultVoice, `Default voice ${DEFAULT_VOICE_CONFIG.voice_id} not found in catalog`);
    assert.equal(defaultVoice.name, DEFAULT_VOICE_CONFIG.voice_name);

    for (const tpl of VOICE_AGENT_TEMPLATES) {
      const tplVoice = findCuratedVoiceById(tpl.voicePreset.voice_id, tpl.voicePreset.voice_provider);
      assert.ok(
        tplVoice,
        `Template ${tpl.id} references unknown voice ${tpl.voicePreset.voice_id}`,
      );
    }
    pass("DEFAULT_VOICE_CONFIG and all voice templates reference valid catalog voices");
  }

  console.log(`\nALL ${passed} VOICE CATALOG TESTS PASSED`);
}

runTests();
