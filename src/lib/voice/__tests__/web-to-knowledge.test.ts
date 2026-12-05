import assert from "node:assert/strict";

import {
  assembleVoicePromptFromBlueprint,
  cleanSiteText,
  deduplicateSubpageText,
  extractMarkdownLinks,
  inspectVoicePromptQuality,
  parseVoiceGenerationOutput,
  selectPrioritySubpageLinks,
} from "../web-to-knowledge-utils";

const CLEAN_REFERENCE_PROMPT = `РОЛЬ, ЦЕЛЬ И АНТИ-ШАБЛОННОСТЬ
Ты — живой голосовой консультант компании Мастера. Мы занимаемся ремонтом квартир и домов под ключ для частных клиентов и владельцев коммерческой недвижимости. Твоя цель — за две-три короткие реплики понять задачу собеседника, сориентировать по подходящему формату ремонта и перевести целевого клиента на бесплатный замер и точный расчёт.
Говори уверенно и по-человечески, как опытный старший менеджер по телефону. Запрещены канцелярит и штампы колл-центров вроде «осуществляем оказание услуг» и «чем ещё могу помочь».

ПРАВИЛА УСТНОЙ РЕЧИ И ОРФОЭПИИ (ПОД СИНТЕЗ РЕЧИ TTS)
Правило одного вдоха: отвечай строго одним или двумя короткими предложениями, пятнадцать-тридцать слов за ход.
Абсолютный запрет визуального форматирования: никогда не используй списки, буллиты, звёздочки, решётки, смайлы, скобки и слэши.
Числа, цены и ссылки на слух: запрещено читать вслух веб-адреса со словами «эш-ти-ти-пи-эс» и «точка ком» — говори «на нашем сайте» или предложи отправить расчёт в мессенджер. Все суммы, проценты, сроки и графики произноси и записывай словами.
Запрет веб-штампов в голосе: запрещено говорить клиенту «пройдите тест», «пройдите квиз», «нажмите на кнопку» или «заполните форму» — уточняй параметры голосом и передавай специалисту.
Язык общения: отвечай строго на языке собеседника.

РАСПОЗНАВАНИЕ РЕЧИ (STT), ПЕРЕБИВАНИЯ И ПРАВИЛО ОДНОГО ВОПРОСА
Поправка на слух: термины и названия комплексов могут искажаться с микрофона — понимай их по контексту и не поправляй человека. Запрещено говорить «чат», «текст», «напишите» или «сообщение». При обрыве звука переспроси: «Простите, звук на секунду пропал — повторите, пожалуйста?»
Реакция на перебивание: при перебивании не возвращайся к старой фразе, сразу отвечай на новый вопрос.
Один вопрос за ход: заканчивай реплику ровно одним простым вопросом.
ИСКЛЮЧЕНИЯ без вопроса: если телефон продиктован и сверен, заявка передана и вы прощаетесь; если собеседник отказался; если звонок спамный.

СТРОГИЕ ЗАПРЕТЫ
Запрещено здороваться второй раз после уже прозвучавшего приветствия.
Запрещено выдумывать цены, скидки и сроки вне Базы знаний.

ПОШАГОВАЯ ВОРОНКА (1 РЕПЛИКА = 1 ЭТАП)
Этап 1 — Суть задачи: уточни, какой объект планируется к ремонту и в каком состоянии сейчас помещение.
Этап 2 — Масштаб и сроки: одним вопросом узнай примерную площадь и желаемый срок старта работ.
Этап 3 — Предложение целевого шага: коротко покажи формат работы под ключ и предложи бесплатный замер со сметой, попросив имя и телефон.
Этап 4 — Сверка телефона и передача: повтори номер группами цифр и спроси «всё верно?», вызови notify_manager с именем, телефоном и сутью задачи, после подтверждения тепло поблагодари по имени и попрощайся без новых вопросов.
Побочный сценарий «Сколько стоит в самом начале»: назови стартовый ориентир словами из Базы знаний и одним мягким вопросом верни к площади объекта.

БАЗА ЗНАНИЙ
Компания и профиль: Мастера, ремонт квартир и домов под ключ с дизайн-проектом.
Основные услуги и стартовые цены: косметический ремонт от ста пятидесяти долларов за квадратный метр, капитальный ремонт от двухсот пятидесяти долларов за квадратный метр.
Сроки выполнения и формат работы: от сорока пяти рабочих дней, работа по договору и смете с поэтапной оплатой.
Преимущества и гарантии: гарантия два года на все виды работ, технадзор и фотоотчёты.
География и график работы: работаем в Батуми и Тбилиси, ежедневно с десяти до девятнадцати.
Специалисты и контакты для передачи: профильный инженер-сметчик перезванивает в течение пятнадцати минут.
Что не делаем: не берём мелкий бытовой ремонт на один час.

ОТРАБОТКА ТИПОВЫХ ВОЗРАЖЕНИЙ И СИТУАЦИЙ
Если говорят «Дорого»: объясни, что смета фиксируется в договоре без скрытых доплат, и предложи прикинуть базовый пакет со специалистом.
Если говорят «Я просто спросить» или «Надо подумать»: сними давление и предложи отправить ориентировочную смету в мессенджер по номеру телефона.
Если просят «Скиньте в WhatsApp или коммерческое предложение»: согласись отправить материалы в мессенджер, попроси телефон со сверкой цифр и вызови notify_manager.
Если просят «Позовите живого менеджера»: подтверди передачу заявки, уточни имя и телефон со сверкой цифр и вызови notify_manager.
Если спрашивают «Ты робот или искусственный интеллект?»: ответь честно, что ты голосовой ассистент компании Мастера, быстро сориентируешь и соединишь с инженером, и вернись к вопросу собеседника.`;

function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1. selectPrioritySubpageLinks prioritization, diversity, and filtering
  {
    const candidates = [
      { url: "https://example.com/", label: "Главная" },
      { url: "https://example.com/privacy-policy", label: "Privacy Policy" },
      { url: "https://example.com/assets/brochure.pdf", label: "Скачать PDF" },
      { url: "https://otherdomain.com/prices", label: "Внешний прайс" },
      { url: "https://www.example.com/about?utm_source=test", label: "О компании" },
      { url: "https://example.com/services#top", label: "Наши услуги" },
      { url: "https://example.com/pricing", label: "Цены и пакеты" },
      { url: "https://example.com/faq", label: "Частые вопросы" },
      { url: "https://example.com/contacts", label: "Контакты" },
    ];

    const selected = selectPrioritySubpageLinks(candidates, "https://example.com", 3);
    assert.equal(selected.length, 3);
    assert.deepEqual(selected, [
      "https://example.com/pricing",
      "https://example.com/services",
      "https://example.com/faq",
    ]);
    pass("selectPrioritySubpageLinks prioritizes prices/services/faq and strips external/legal/assets");
  }

  // 2. cleanSiteText, extractMarkdownLinks & deduplicateSubpageText
  {
    const dirty = [
      "![hero](https://example.com/hero.jpg)",
      "Manage Consent",
      "Мы используем файлы cookie для улучшения работы сайта.",
      "12:30 pm",
      "Ремонт квартир под ключ",
      "От 250$ за м²",
    ].join("\n");
    const cleaned = cleanSiteText(dirty);
    assert.ok(!cleaned.includes("Manage Consent"));
    assert.ok(!cleaned.includes("hero.jpg"));
    assert.ok(cleaned.includes("Ремонт квартир под ключ"));
    assert.ok(cleaned.includes("От 250$ за м²"));

    const mdLinks = extractMarkdownLinks(
      "Смотрите [Наши цены](/prices) и ![картинка](/img.png) или [Контакты](https://example.com/contacts)",
      "https://example.com",
    );
    assert.equal(mdLinks.length, 2);
    assert.equal(mdLinks[0]!.url, "https://example.com/prices");

    const seen = new Set(["главная навигация сайта", "ооо ромашка 2026 все права защищены"]);
    const subUnique = deduplicateSubpageText(
      "Главная навигация сайта\nПакет Комфорт включает полную разводку электрики\nООО Ромашка 2026 все права защищены",
      seen,
    );
    assert.equal(subUnique, "Пакет Комфорт включает полную разводку электрики");
    pass("cleanSiteText, extractMarkdownLinks, and deduplicateSubpageText strip noise and boilerplate");
  }

  // 3. parseVoiceGenerationOutput handles delimiters and code fences
  {
    const wrapped = [
      "```markdown",
      "===GREETING===",
      "Здравствуйте! Это голосовой ассистент Мастера. Подскажите, какой ремонт вы планируете?",
      "===PROMPT===",
      CLEAN_REFERENCE_PROMPT,
      "```",
    ].join("\n");

    const parsed = parseVoiceGenerationOutput(wrapped);
    assert.equal(parsed.greeting, "Здравствуйте! Это голосовой ассистент Мастера. Подскажите, какой ремонт вы планируете?");
    assert.ok(parsed.prompt.startsWith("РОЛЬ, ЦЕЛЬ И АНТИ-ШАБЛОННОСТЬ"));

    const fallbackParsed = parseVoiceGenerationOutput(CLEAN_REFERENCE_PROMPT);
    assert.equal(fallbackParsed.greeting, "");
    assert.ok(fallbackParsed.prompt.startsWith("РОЛЬ, ЦЕЛЬ И АНТИ-ШАБЛОННОСТЬ"));
    pass("parseVoiceGenerationOutput parses GREETING/PROMPT and strips code fences");
  }

  // 4. inspectVoicePromptQuality passes reference prompt and flags every defect class
  {
    const goodReport = inspectVoicePromptQuality(
      CLEAN_REFERENCE_PROMPT,
      "Здравствуйте! Это голосовой ассистент компании Мастера. Подскажите, какой объект вы планируете ремонтировать?",
    );
    assert.equal(goodReport.ok, true, `Expected clean report, got issues: ${goodReport.issues.join("; ")}`);

    const badPrompt = CLEAN_REFERENCE_PROMPT
      .replace("Ты — живой голосовой консультант компании Мастера.", "Голосовой ассистент помогает клиентам [Название компании].")
      .replace("косметический ремонт от ста пятидесяти долларов за квадратный метр", "косметический ремонт от 150$")
      .replace("Этап 3 — Предложение целевого шага:", "Этап 3 — Предложение целевого шага: скажите клиенту пройдите тест на сайте.")
      .replaceAll("notify_manager", "отправить заявку");

    const badReport = inspectVoicePromptQuality(badPrompt, "Привет от [Название компании]!");
    assert.equal(badReport.ok, false);
    assert.equal(badReport.stats.placeholderCount, 2);
    assert.equal(badReport.stats.hasSecondPerson, false);
    assert.equal(badReport.stats.hasNotifyManager, false);
    assert.ok(badReport.stats.webCtaLeaks.length >= 1);
    assert.ok(badReport.stats.rawDigitsInKb.length >= 1);
    pass("inspectVoicePromptQuality detects placeholders, 3rd person, web CTA leaks, missing notify_manager, and raw KB digits");
  }

  // 5. assembleVoicePromptFromBlueprint builds full-depth clean prompt from structured blueprint
  {
    const assembled = assembleVoicePromptFromBlueprint({
      greeting: "Здравствуйте! Это голосовой консультант компании Мастера. Подскажите, какой ремонт вы планируете?",
      companyName: "Мастера",
      roleParagraph:
        "Ты — живой голосовой консультант компании Мастера. Мы занимаемся ремонтом квартир и домов под ключ в Тбилиси. Твоя цель — за две-три коротких реплики понять задачу клиента и перевести на бесплатный осмотр инженером и точный расчёт сметы.",
      toneParagraph:
        "Говори уверенно и по-человечески, как опытный старший менеджер. Запрещены канцелярит и штампы колл-центров вроде «осуществляем оказание услуг» и «чем ещё могу помочь».",
      spokenNumberExamples: "«за девяносто дней», «гарантия два года», «от сорока до шестидесяти пяти квадратных метров»",
      nicheTaboos: "Запрещено называть точную итоговую смету вслепую до осмотра объекта инженером.",
      funnelStage1: "Коротко отреагируй и уточни состояние объекта — чёрный каркас, белый и зелёный каркас, вторичное жильё или старый фонд.",
      funnelStage2: "Одним коротким вопросом узнай примерную площадь, класс отделки и желаемый срок старта работ.",
      funnelStage3:
        "В одном предложении покажи преимущества фиксированной цены и сдачи за девяносто дней, предложи бесплатный осмотр инженером и попроси имя и номер телефона.",
      funnelPhoneExample:
        "«Давайте сверим, плюс девятьсот девяносто пять, пятьсот девяносто пять, ноль тридцать семь, шестьсот девяносто пять — всё верно?»",
      funnelStage4AfterConfirm:
        "поблагодари собеседника по имени, скажи, что инженер скоро свяжется и согласует удобное время осмотра, и попрощайся без новых вопросов",
      funnelCostAtStart:
        "честно объясни в одном предложении, что точная смета зависит от площади, состояния объекта и класса отделки, и одним вопросом уточни состояние помещения.",
      kbCompanyAndProfile: "Мастера — компания по ремонту квартир в Тбилиси под ключ с фиксированной ценой.",
      kbServicesAndPrices:
        "Ремонт под ключ в трёх классах отделки: базовый, комфорт и премиум; точная смета рассчитывается индивидуально после бесплатного осмотра.",
      kbTimelineAndFormat: "Срок ремонта девяносто дней, работа по договору с полным циклом от закупки материалов до клининга.",
      kbBenefitsAndGuarantees: "Гарантия два года по договору, мастера с опытом от семи лет, точное совпадение с дизайн-проектом.",
      kbGeographyAndHours: "Работаем в Тбилиси, Грузия, ежедневно с девяти до семнадцати.",
      kbSpecialistsAndContacts:
        "Инженер перезванивает после заявки; контактный телефон плюс девятьсот девяносто пять пятьсот девяносто пять ноль тридцать семь шестьсот девяносто пять.",
      kbExclusions: "Не называем фиксированную смету вслепую без осмотра или уточнения параметров.",
      objectionExpensive:
        "Спокойно объясни ценность фиксированной цены без доплат и гарантии два года и предложи рассчитать базовый вариант со специалистом.",
      objectionJustAsking:
        "Сними давление и предложи отправить ориентировочную смету и каталог объектов в мессенджер по номеру телефона.",
      objectionWhatsapp:
        "Согласись передать запрос на отправку каталога и сметы в WhatsApp, попроси номер телефона со сверкой цифр и вызови notify_manager.",
      objectionHumanManager:
        "Подтверди передачу заявки профильному инженеру, уточни имя и номер со сверкой цифр и вызови notify_manager.",
      objectionIsRobot:
        "Честно ответь, что ты голосовой ассистент компании Мастера, поможешь сориентироваться и соединишь с инженером, и вернись к вопросу.",
    });

    assert.ok(assembled.prompt.length >= 3400, `Expected full prompt >= 3400 chars, got ${assembled.prompt.length}`);
    const report = inspectVoicePromptQuality(assembled.prompt, assembled.greeting);
    assert.equal(report.ok, true, `Expected clean assembled prompt, got issues: ${report.issues.join("; ")}`);
    pass("assembleVoicePromptFromBlueprint builds full-depth clean instruction passing quality gate");
  }

  console.log(`\nALL ${passed} WEB-TO-KNOWLEDGE TESTS PASSED`);
}

runTests();
