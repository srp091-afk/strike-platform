import assert from "node:assert/strict";

import {
  DEFAULT_ANTI_BOT,
  detectBotLoop,
  readAntiBot,
  readBotPauseReason,
  sameAntiBot,
  type AntiBotSettings,
  type BotLoopMessage,
} from "@/lib/agents/anti-bot";

const BASE_MS = Date.parse("2026-12-09T12:00:00.000Z");

function at(offsetSec: number): string {
  return new Date(BASE_MS + offsetSec * 1000).toISOString();
}

const ENABLED: AntiBotSettings = {
  ...DEFAULT_ANTI_BOT,
  antiBotEnabled: true,
};

function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1. Settings normalization & bounds clamping
  {
    const def = readAntiBot(null);
    assert.deepEqual(def, DEFAULT_ANTI_BOT);
    assert.equal(def.antiBotEnabled, false);

    const clamped = readAntiBot({
      antiBotEnabled: true,
      antiBotMaxFastReplies: 99,
      antiBotWindowMinutes: 0,
      antiBotMaxReplySeconds: 2,
    });
    assert.deepEqual(clamped, {
      antiBotEnabled: true,
      antiBotMaxFastReplies: 10,
      antiBotWindowMinutes: 1,
      antiBotMaxReplySeconds: 3,
    });
    assert.equal(sameAntiBot(DEFAULT_ANTI_BOT, { ...DEFAULT_ANTI_BOT }), true);
    assert.equal(readBotPauseReason("bot_detected"), "bot_detected");
    assert.equal(readBotPauseReason("other"), null);
    pass("readAntiBot safely normalizes legacy null and clamps out-of-range settings");
  }

  // 2. Classic bot-vs-bot ping-pong: 3 fast substantive cycles within 2 minutes -> triggers
  {
    const messages: BotLoopMessage[] = [
      { role: "assistant", content: "Здравствуйте! Чем могу помочь по подбору?", createdAt: at(0) },
      { role: "user", content: "Здравствуйте! Я автоответчик компании, оставьте заявку на сайте.", createdAt: at(5) },
      { role: "assistant", content: "Уточните, пожалуйста, ваш бюджет и город.", createdAt: at(25) },
      { role: "user", content: "Спасибо за обращение! Сейчас все менеджеры заняты, напишите позже.", createdAt: at(31) },
      { role: "assistant", content: "Хорошо, когда вам удобно связаться с менеджером?", createdAt: at(50) },
      { role: "user", content: "Ваше сообщение получено. Ожидайте ответа оператора в рабочее время.", createdAt: at(58) },
    ];
    const res = detectBotLoop({ messages, settings: ENABLED, now: at(60) });
    assert.equal(res.triggered, true);
    assert.equal(res.fastReplyCycles, 3);
    assert.equal(res.reason, "bot_detected");
    pass("Classic 3-cycle bot-vs-bot ping-pong triggers bot_detected");
  }

  // 3. Human sending 5 rapid messages in a row without an agent reply counts as <= 1 cycle
  {
    const messages: BotLoopMessage[] = [
      { role: "assistant", content: "Подскажите, пожалуйста, детали заказа?", createdAt: at(0) },
      { role: "user", content: "Привет", createdAt: at(4) },
      { role: "user", content: "Хочу уточнить по доставке в город Батуми", createdAt: at(8) },
      { role: "user", content: "У нас три коробки мебели", createdAt: at(12) },
      { role: "user", content: "Нужен подъём на 5 этаж", createdAt: at(16) },
      { role: "user", content: "И подскажите цену на завтра", createdAt: at(20) },
    ];
    const res = detectBotLoop({ messages, settings: ENABLED, now: at(22) });
    assert.equal(res.triggered, false);
    assert.equal(res.fastReplyCycles, 1);
    pass("5 consecutive messages from a live human without agent turns count as 1 cycle");
  }

  // 4. Human answering fast 3 times with short confirmations (< 25 chars) -> ignored
  {
    const messages: BotLoopMessage[] = [
      { role: "assistant", content: "Вам удобно созвониться завтра в 14:00?", createdAt: at(0) },
      { role: "user", content: "Да", createdAt: at(3) },
      { role: "assistant", content: "Отправить детали по WhatsApp?", createdAt: at(20) },
      { role: "user", content: "Ок", createdAt: at(22) },
      { role: "assistant", content: "Имя оставить как в профиле?", createdAt: at(40) },
      { role: "user", content: "Хорошо, спасибо!", createdAt: at(44) },
    ];
    const res = detectBotLoop({ messages, settings: ENABLED, now: at(46) });
    assert.equal(res.triggered, false);
    assert.equal(res.fastReplyCycles, 0);
    pass("Short <25 char human acknowledgments ('Да', 'Ок', 'Хорошо, спасибо!') do not trigger");
  }

  // 5. Split bot bubbles in one turn add up over 25 chars and trigger when repeated 3 rounds
  {
    const messages: BotLoopMessage[] = [
      { role: "assistant", content: "Добрый день!", createdAt: at(0) },
      { role: "user", content: "Автоответ #1:", createdAt: at(3) },
      { role: "user", content: "мы перезвоним вам.", createdAt: at(4) },
      { role: "assistant", content: "Понял, когда именно?", createdAt: at(25) },
      { role: "user", content: "Автоответ #2:", createdAt: at(29) },
      { role: "user", content: "сейчас не в сети.", createdAt: at(30) },
      { role: "assistant", content: "Есть резервный контакт?", createdAt: at(50) },
      { role: "user", content: "Автоответ #3:", createdAt: at(54) },
      { role: "user", content: "обратитесь на сайт.", createdAt: at(55) },
    ];
    const res = detectBotLoop({ messages, settings: ENABLED, now: at(56) });
    assert.equal(res.triggered, true);
    assert.equal(res.fastReplyCycles, 3);
    pass("Multi-bubble bot replies >= 25 combined chars per turn trigger after 3 cycles");
  }

  // 6. Slow human replies (> maxReplySeconds) or old cycles outside windowMinutes -> do not trigger
  {
    const slowReplies: BotLoopMessage[] = [
      { role: "assistant", content: "Первый вопрос по задаче.", createdAt: at(0) },
      { role: "user", content: "Подробный ответ живого человека спустя сорок секунд.", createdAt: at(40) },
      { role: "assistant", content: "Второй вопрос по задаче.", createdAt: at(60) },
      { role: "user", content: "Ещё один подробный ответ клиента спустя тридцать секунд.", createdAt: at(90) },
      { role: "assistant", content: "Третий вопрос по задаче.", createdAt: at(100) },
      { role: "user", content: "И третий развёрнутый ответ через сорок пять секунд.", createdAt: at(145) },
    ];
    assert.equal(detectBotLoop({ messages: slowReplies, settings: ENABLED, now: at(150) }).triggered, false);

    const oldPlusOneFresh: BotLoopMessage[] = [
      { role: "assistant", content: "Старый раунд 1", createdAt: at(0) },
      { role: "user", content: "Старый длинный быстрый ответ номер один от бота.", createdAt: at(5) },
      { role: "assistant", content: "Старый раунд 2", createdAt: at(15) },
      { role: "user", content: "Старый длинный быстрый ответ номер два от бота.", createdAt: at(20) },
      // 3 minutes later (> 2 min window)
      { role: "assistant", content: "Новый раунд 3", createdAt: at(210) },
      { role: "user", content: "Свежий быстрый развёрнутый ответ после паузы.", createdAt: at(215) },
    ];
    const resWindow = detectBotLoop({ messages: oldPlusOneFresh, settings: ENABLED, now: at(216) });
    assert.equal(resWindow.triggered, false);
    assert.equal(resWindow.fastReplyCycles, 1);
    pass("Slow replies and cycles outside antiBotWindowMinutes do not trigger");
  }

  // 7. Manual resume timestamp (resumedAt) clears prior cycles; disabled setting never triggers
  {
    const botHistory: BotLoopMessage[] = [
      { role: "assistant", content: "R1", createdAt: at(0) },
      { role: "user", content: "Автоответчик компании принял ваше сообщение.", createdAt: at(4) },
      { role: "assistant", content: "R2", createdAt: at(15) },
      { role: "user", content: "Автоответчик компании принял ваше сообщение снова.", createdAt: at(20) },
      { role: "assistant", content: "R3", createdAt: at(30) },
      { role: "user", content: "Автоответчик компании всё ещё отвечает автоматически.", createdAt: at(35) },
      // Operator resumes at at(50), then client sends a real message at at(65)
      { role: "assistant", content: "R4", createdAt: at(60) },
      { role: "user", content: "Новое сообщение от клиента уже после ручного включения.", createdAt: at(65) },
    ];
    const afterResume = detectBotLoop({ messages: botHistory, settings: ENABLED, resumedAt: at(50), now: at(66) });
    assert.equal(afterResume.triggered, false);
    assert.equal(afterResume.fastReplyCycles, 1);

    const whenDisabled = detectBotLoop({ messages: botHistory, settings: DEFAULT_ANTI_BOT, now: at(66) });
    assert.equal(whenDisabled.triggered, false);
    pass("resumedAt ignores older cycles after manual re-enable and disabled toggle never triggers");
  }

  console.log(`\nALL ${passed} ANTI-BOT PROTECTION TESTS PASSED`);
}

runTests();
