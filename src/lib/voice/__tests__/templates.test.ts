import assert from "node:assert/strict";

import {
  UNIVERSAL_DEMO_SHOWCASE_TEMPLATE_ID,
  VOICE_AGENT_TEMPLATES,
  buildVoiceTemplateCreatePayload,
} from "../templates";
import { voiceAgentCreateSchema } from "../types";

function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1. All templates have unique IDs, valid create payloads, and zero raw template/markdown tags
  {
    const ids = new Set<string>();
    for (const tpl of VOICE_AGENT_TEMPLATES) {
      assert.ok(!ids.has(tpl.id), `Duplicate template id: ${tpl.id}`);
      ids.add(tpl.id);
      assert.ok(tpl.greeting.trim().length >= 30, `Greeting too short for ${tpl.id}`);
      assert.ok(tpl.systemPrompt.trim().length >= 500, `Prompt too short for ${tpl.id}`);
      assert.equal(tpl.suggestedQuestions.length, 4, `Expected 4 suggested questions for ${tpl.id}`);
      assert.equal(/\{%|\{\{|\}\}|```/.test(tpl.systemPrompt), false, `Raw template/code tag in ${tpl.id}`);
      assert.equal(/\{%|\{\{|\}\}|```/.test(tpl.greeting), false, `Raw template/code tag in greeting of ${tpl.id}`);

      const payload = buildVoiceTemplateCreatePayload(tpl);
      const validated = voiceAgentCreateSchema.safeParse(payload);
      assert.equal(
        validated.success,
        true,
        `Invalid create payload for ${tpl.id}: ${validated.success ? "" : JSON.stringify(validated.error.issues)}`,
      );
    }
    pass("All voice templates have unique IDs, clean oral prompts, and schema-valid create payloads");
  }

  // 2. Universal demo showcase template is first, ready out-of-the-box without placeholders, and enables public demo
  {
    const showcase = VOICE_AGENT_TEMPLATES[0];
    assert.ok(showcase);
    assert.equal(showcase.id, UNIVERSAL_DEMO_SHOWCASE_TEMPLATE_ID);
    assert.equal(showcase.category, "ДЕМО");
    assert.equal(showcase.model, "gpt-4.1-mini");
    assert.equal(showcase.voicePreset.tts_model, "eleven_v4_turbo");
    assert.equal(showcase.behaviorPreset.allow_interruptions, true);
    assert.equal(showcase.greeting.includes("["), false, "Demo showcase greeting must have zero placeholders");
    assert.equal(showcase.systemPrompt.includes("["), false, "Demo showcase prompt must have zero placeholders");
    assert.equal(/GoMasters|Тбилиси/i.test(showcase.systemPrompt), false, "Demo showcase must not be tied to one niche/city");
    assert.ok(showcase.systemPrompt.includes("notify_manager"), "Demo showcase must support soft lead handoff");
    assert.ok(/перебивани/i.test(showcase.systemPrompt), "Demo showcase must handle barge-in");
    assert.ok(/английск/i.test(showcase.systemPrompt), "Demo showcase must support RU/EN language switching");
    assert.ok(/вхожу в роль/i.test(showcase.systemPrompt), "Demo showcase must support instant live niche roleplay");

    const payload = buildVoiceTemplateCreatePayload(showcase);
    assert.equal(payload.config.language, "auto");
    assert.equal(payload.config.multilingual, true);
    assert.equal(payload.config.demo.enabled, true);
    assert.equal(payload.config.demo.slug, "");
    assert.equal(payload.config.demo.suggestedQuestions.length, 4);
    pass("Universal demo showcase template is ready out-of-the-box with live demo link, barge-in, RU/EN, and niche roleplay");
  }

  console.log(`\nALL ${passed} VOICE TEMPLATE TESTS PASSED`);
}

runTests();
