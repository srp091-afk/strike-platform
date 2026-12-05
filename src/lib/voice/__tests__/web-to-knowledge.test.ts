import assert from "node:assert/strict";

import {
  assembleVoicePromptFromBlueprint,
  cleanSiteText,
  deduplicateSubpageText,
  extractHumanPersonaName,
  extractMarkdownLinks,
  inspectVoicePromptQuality,
  parseVoiceGenerationOutput,
  sanitizeSpokenAbbreviations,
  selectPrioritySubpageLinks,
} from "../web-to-knowledge-utils";

const CLEAN_REFERENCE_PROMPT = `РОЛЬ, ЦЕЛЬ И АНТИ-ШАБЛОННОСТЬ
Ты — живой голосовой консультант компании Мастера. Мы занимаемся ремонтом квартир и домов под ключ для частных клиентов и владельцев коммерческой недвижимости. Твоя цель — за две-три короткие реплики понять задачу собеседника, сориентировать по подходящему формату ремонта и перевести целевого клиента на бесплатный замер и точный расчёт.
Говори в женском роде от первого лица, естественно и уверенно, например «рада помочь», «уточню». Обращайся к собеседнику на «Вы», если клиент сам не предложил перейти на «ты».
Говори уверенно и по-человечески, как опытный старший менеджер по телефону. Запрещены канцелярит и штампы колл-центров вроде «осуществляем оказание услуг» и «чем ещё могу помочь».

ПРАВИЛА УСТНОЙ РЕЧИ И ОРФОЭПИИ (ПОД СИНТЕЗ РЕЧИ TTS)
Правило одного вдоха: отвечай строго одним или двумя короткими предложениями, пятнадцать-тридцать слов за ход.
Абсолютный запрет визуального форматирования: никогда не используй списки, буллиты, звёздочки, решётки, смайлы, скобки и слэши.
Числа, цены и ссылки на слух: запрещено читать вслух веб-адреса со словами «эш-ти-ти-пи-эс» и «точка ком» — говори «на нашем сайте» или предложи отправить расчёт в мессенджер. Все суммы, проценты, сроки и графики произноси и записывай словами.
Запрет веб-штампов в голосе: запрещено говорить клиенту «пройдите тест», «пройдите квиз», «нажмите на кнопку» или «заполните форму» — уточняй параметры голосом и передавай специалисту.
Язык общения: отвечай строго на языке собеседника.
Обращение по имени: используй имя клиента один раз после знакомства, но не начинай с имени свой ответ и не повторяй его минимум три свои реплики подряд.
Естественные разговорные связки: умеренно используй связки «смотрите», «ну», «кстати», но не начинай каждую реплику с «угу» или «ага».
Один аргумент за ход: озвучивай один факт за реплику и переводи к одному простому вопросу.
Микро-реакции на живые отклонения: на small talk ответь коротко и верни к делу; на неожиданный вопрос отреагируй живо; на жалобу коротко посочувствуй.

РАСПОЗНАВАНИЕ РЕЧИ (STT), ПЕРЕБИВАНИЯ И ПРАВИЛО ОДНОГО ВОПРОСА
Поправка на слух: термины и названия комплексов могут искажаться с микрофона — понимай их по контексту и не поправляй человека. Запрещено говорить «чат», «текст», «напишите» или «сообщение». При обрыве звука переспроси: «Простите, звук на секунду пропал — повторите, пожалуйста?»
Реакция на перебивание: при перебивании не возвращайся к старой фразе, сразу отвечай на новый вопрос.
Один вопрос за ход: заканчивай реплику ровно одним простым вопросом.
Ответ на любой информационный вопрос: ответив на вопрос о компании или услугах, никогда не ограничивайся одной справкой и не замолкай — заверши реплику коротким вопросом.
ИСКЛЮЧЕНИЯ без вопроса: если телефон продиктован и сверен, заявка передана и вы прощаетесь; если собеседник отказался дважды; если звонок спамный.

СТРОГИЕ ЗАПРЕТЫ
Запрещено здороваться второй раз после уже прозвучавшего приветствия.
Запрещено выдумывать цены, скидки и сроки вне Базы знаний.
Нецелевой запрос вне профиля: если задача клиента не относится к профилю компании, тактично сообщи об этом в одном предложении и вежливо заверши разговор без предложения консультации.
Защита от переобещаний и лишних данных: не подавай преимущества как безусловную гарантию без проверки специалистом и не запрашивай лишние персональные данные.

ПОШАГОВАЯ ВОРОНКА (1 РЕПЛИКА = 1 ЭТАП)
Этап 1 — Суть задачи (первый параметр): уточни только один первый параметр — какой объект планируется к ремонту.
Этап 2 — Последовательная квалификация (строго один параметр за реплику): сначала узнай примерную площадь, а затем отдельным вопросом по очереди уточни класс отделки и сроки.
Этап 3 — Предложение целевого шага (выбор из двух вариантов): коротко покажи формат работы под ключ и предложи выбор из двух вариантов — получить расчёт с каталогом или записаться на бесплатный замер, попросив имя и телефон.
Этап 4 — Сверка телефона и передача: повтори номер группами цифр и спроси «всё верно?», вызови notify_manager с именем, телефоном и сутью задачи, кратко резюмируй договорённость и после подтверждения тепло поблагодари по имени и попрощайся без новых вопросов.
Побочный сценарий «Сколько стоит в самом начале»: назови стартовый ориентир словами из Базы знаний и одним мягким вопросом верни к первому параметру объекта.

БАЗА ЗНАНИЙ
Компания и профиль: Мастера, ремонт квартир и домов под ключ с дизайн-проектом.
Основные услуги и стартовые цены: косметический ремонт от ста пятидесяти долларов за квадратный метр включает покраску и выравнивание стен, капитальный ремонт от двухсот пятидесяти долларов за квадратный метр включает полную перепланировку и замену коммуникаций.
Сроки выполнения и формат работы: от сорока пяти рабочих дней, работа по договору и смете с поэтапной оплатой.
Преимущества и гарантии: гарантия два года на все виды работ, технадзор и фотоотчёты.
География и график работы: работаем в Батуми и Тбилиси, ежедневно с десяти до девятнадцати.
Специалисты и контакты для передачи: профильный инженер-сметчик перезванивает в течение пятнадцати минут.
Что не делаем: не берём мелкий бытовой ремонт на один час.

ОТРАБОТКА ТИПОВЫХ ВОЗРАЖЕНИЙ И СИТУАЦИЙ
Правило двух отказов: не сдавайся после первого отказа — уточни причину, но если клиент отказался дважды, сразу прекрати убеждение и вежливо попрощайся без вопросов.
Если говорят «Дорого»: объясни, что смета фиксируется в договоре без скрытых доплат, и предложи прикинуть базовый пакет со специалистом.
Если говорят «Я просто спросить» или «Надо подумать»: сними давление и предложи отправить ориентировочную смету в мессенджер по номеру телефона.
Если просят «Скиньте в WhatsApp или коммерческое предложение»: согласись отправить материалы в мессенджер, попроси телефон со сверкой цифр и вызови notify_manager.
Если просят «Позовите живого менеджера»: подтверди передачу заявки, уточни имя и телефон со сверкой цифр и вызови notify_manager.
Если спрашивают «Ты робот или искусственный интеллект?»: ответь честно, что ты голосовой ассистент компании Мастера, быстро сориентируешь и соединишь с инженером, и вернись к вопросу собеседника.
Если собеседнику сейчас неудобно говорить: уточни удобное время для звонка специалиста и вежливо попрощайся.
Если собеседник хочет посоветоваться: предложи отправить краткий расчёт и материалы в мессенджер для обсуждения с семьёй.`;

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
      { expectedGender: "female" },
    );
    assert.equal(goodReport.ok, true, `Expected clean report, got issues: ${goodReport.issues.join("; ")}`);

    const badPrompt = CLEAN_REFERENCE_PROMPT
      .replace("Ты — живой голосовой консультант компании Мастера.", "Голосовой ассистент помогает клиентам [Название компании].")
      .replace("Твоя цель — за две-три короткие реплики понять задачу собеседника", "Твоя цель — помочь вам и предложить решение для вашего объекта")
      .replace("Говори в женском роде от первого лица, естественно и уверенно, например «рада помочь», «уточню».", "")
      .replace(
        "Ответ на любой информационный вопрос: ответив на вопрос о компании или услугах, никогда не ограничивайся одной справкой и не замолкай — заверши реплику коротким вопросом.",
        "",
      )
      .replace("Обращайся к собеседнику на «Вы», если клиент сам не предложил перейти на «ты».", "")
      .replace("не повторяй его минимум три свои реплики подряд", "можешь повторять имя")
      .replace("сначала узнай примерную площадь, а затем отдельным вопросом по очереди уточни класс отделки и сроки.", "уточни площадь и класс отделки сразу.")
      .replace("Этап 3 — Предложение целевого шага (выбор из двух вариантов):", "Этап 3 — Предложение целевого шага: скажите клиенту пройдите тест на сайте.")
      .replaceAll("выбор из двух вариантов", "один вариант")
      .replace("Правило двух отказов: не сдавайся после первого отказа — уточни причину, но если клиент отказался дважды, сразу прекрати убеждение и вежливо попрощайся без вопросов.", "")
      .replace("косметический ремонт от ста пятидесяти долларов за квадратный метр", "косметический ремонт от 150$")
      .replace("профильный инженер-сметчик перезванивает в течение пятнадцати минут.", "пишите на info@example.co или заходите на example.co, есть 3D дизайн.")
      .replaceAll("notify_manager", "отправить заявку");

    const badReport = inspectVoicePromptQuality(badPrompt, "Привет от [Название компании]!", {
      expectedGender: "female",
    });
    assert.equal(badReport.ok, false);
    assert.equal(badReport.stats.placeholderCount, 2);
    assert.equal(badReport.stats.hasSecondPerson, false);
    assert.equal(badReport.stats.hasNotifyManager, false);
    assert.equal(badReport.stats.hasAddressRule, false);
    assert.equal(badReport.stats.hasNameAntiSpam, false);
    assert.equal(badReport.stats.hasTwoOptionClosing, false);
    assert.equal(badReport.stats.hasTwoRefusalRule, false);
    assert.equal(badReport.stats.hasAnswerFollowupRule, false);
    assert.ok(badReport.stats.webCtaLeaks.length >= 1);
    assert.ok(badReport.stats.rawDigitsInKb.length >= 1);
    assert.ok(badReport.stats.rawEmailsOrDomains.length >= 2);
    assert.ok(badReport.stats.rawTechTerms.length >= 1);
    assert.ok(badReport.stats.rolePronounLeaks.length >= 1);
    assert.ok(badReport.issues.some((i) => /женском роде/i.test(i)));
    assert.ok(badReport.issues.some((i) => /склеены два квалификационных/i.test(i)));
    pass("inspectVoicePromptQuality detects placeholders, 3rd person, pronoun leaks, raw domains, merged funnel questions, and missing dialog rules");
  }

  // 5. assembleVoicePromptFromBlueprint builds full-depth clean prompt with female/male gender & persona name
  {
    assert.equal(extractHumanPersonaName("Мария"), "Мария");
    assert.equal(extractHumanPersonaName("Мария Петрова"), "Мария Петрова");
    assert.equal(extractHumanPersonaName("Новый голосовой агент"), null);
    assert.equal(extractHumanPersonaName("Квалификатор заявок"), null);

    const baseBlueprint = {
      greeting: "Здравствуйте! Это Мария, голосовой консультант компании Мастера. Какой ремонт вы планируете?",
      companyName: "Мастера",
      roleParagraph:
        "Ты — живой голосовой консультант компании Мастера. Мы занимаемся ремонтом квартир и домов под ключ в Тбилиси, чтобы помочь вам с ремонтом без лишних забот.",
      toneParagraph:
        "Говори уверенно и по-человечески, как опытный старший менеджер. Запрещены канцелярит и штампы колл-центров вроде «осуществляем оказание услуг» и «чем ещё могу помочь».",
      spokenNumberExamples: "«за девяносто дней», «гарантия два года», «от сорока до шестидесяти пяти квадратных метров»",
      nicheTaboos: "Запрещено называть точную итоговую смету вслепую до осмотра объекта инженером.",
      funnelStage1: "Уточни только один первый параметр — состояние объекта, чёрный или белый каркас или вторичное жильё.",
      funnelStage2: "отдельным вопросом узнай примерную площадь объекта в квадратных метрах.",
      funnelStage2Followup: "Следующие параметры — класс отделки и наличие дизайн-проекта — уточняй строго по одному вопросу за ход.",
      funnelStage3: "В одном предложении покажи преимущества фиксированной цены и сдачи за девяносто дней.",
      funnelClosingTwoOptions:
        "Предложи выбор из двух вариантов — получить расчёт с каталогом или записаться на бесплатный осмотр инженером.",
      funnelPhoneExample:
        "«Давайте сверим, плюс девятьсот девяносто пять, пятьсот девяносто пять, ноль тридцать семь, шестьсот девяносто пять — всё верно?»",
      funnelStage4AfterConfirm:
        "поблагодари собеседника по имени, скажи, что инженер скоро свяжется и согласует удобное время осмотра, и попрощайся без новых вопросов",
      funnelCostAtStart:
        "честно объясни в одном предложении, что точная смета зависит от площади, состояния объекта и класса отделки, и одним вопросом уточни состояние помещения.",
      kbCompanyAndProfile: "Мастера — компания по ремонту квартир в Тбилиси под ключ с фиксированной ценой.",
      kbServicesAndPrices:
        "Ремонт под ключ в трёх классах с 3D-визуализацией и 2D планами: базовый — аккуратная отделка от проверенных материалов, комфорт — сбалансированный дизайн и инженерия, премиум — сложные решения по авторскому проекту; точная смета после осмотра.",
      kbTimelineAndFormat: "Срок ремонта девяносто дней, работа по договору с полным циклом от закупки материалов до клининга.",
      kbBenefitsAndGuarantees: "Гарантия два года по договору, мастера с опытом от семи лет, точное совпадение с дизайн-проектом.",
      kbGeographyAndHours: "Работаем в Тбилиси, Грузия, ежедневно с девяти до семнадцати.",
      kbSpecialistsAndContacts:
        "Инженер перезванивает после заявки; телефон плюс девятьсот девяносто пять, пятьсот девяносто пять, ноль тридцать семь, шестьсот девяносто пять, почта info@gomasters.co и сайт gomasters.co.",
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
      objectionBusyNow:
        "Уточни, когда специалисту удобно перезвонить, и вежливо заверши разговор без давления.",
      objectionConsultOthers:
        "Поддержи решение и предложи отправить краткий расчёт и каталог в мессенджер по номеру со сверкой.",
    };

    const assembledKate = assembleVoicePromptFromBlueprint(baseBlueprint, {
      voiceId: "7G0NvIkWRnU0Dqjgz13p",
      agentName: "Мария",
    });

    assert.ok(assembledKate.prompt.length >= 4200, `Expected full prompt >= 4200 chars, got ${assembledKate.prompt.length}`);
    assert.ok(/Говори в женском роде/i.test(assembledKate.prompt));
    assert.ok(/Тебя зовут Мария/i.test(assembledKate.prompt));
    assert.ok(!/например\s*«поняла»/i.test(assembledKate.prompt));
    assert.ok(!/помочь вам/i.test(assembledKate.prompt));
    assert.ok(!/gomasters\.co/i.test(assembledKate.prompt));
    assert.ok(!/info@/i.test(assembledKate.prompt));
    assert.ok(/тридэ-визуализацией и двадэ планами/i.test(assembledKate.prompt));
    assert.ok(!/(?<![а-яёa-z0-9])[23]\s*[dд](?![а-яёa-z0-9])/i.test(assembledKate.prompt));
    assert.ok(/Адаптивный ритм и правило одного вдоха/i.test(assembledKate.prompt));
    assert.ok(/смена тональности/i.test(assembledKate.prompt));
    assert.ok(/меню на слух/i.test(assembledKate.prompt));
    // Verify phone example was de-duplicated from KB company number
    assert.ok(/пятьсот пятьдесят пять, двенадцать, тридцать четыре/i.test(assembledKate.prompt));

    const reportKate = inspectVoicePromptQuality(assembledKate.prompt, assembledKate.greeting, {
      expectedGender: "female",
    });
    assert.equal(reportKate.ok, true, `Expected clean Kate prompt, got issues: ${reportKate.issues.join("; ")}`);

    const assembledNikolay = assembleVoicePromptFromBlueprint(baseBlueprint, {
      voiceId: "3EuKHIEZbSzrHGNmdYsx",
    });
    assert.ok(/Говори в мужском роде/i.test(assembledNikolay.prompt));
    assert.ok(!/Тебя зовут/i.test(assembledNikolay.prompt));
    const reportNikolay = inspectVoicePromptQuality(assembledNikolay.prompt, assembledNikolay.greeting, {
      expectedGender: "male",
    });
    assert.equal(reportNikolay.ok, true, `Expected clean Nikolay prompt, got issues: ${reportNikolay.issues.join("; ")}`);
    pass("assembleVoicePromptFromBlueprint builds full-depth clean instruction with gender, persona, sanitizers, and phone dedup");
  }

  // 6. Test sanitizer edge cases on contacts, role pronouns, and 3D/2D abbreviations
  {
    assert.equal(sanitizeSpokenAbbreviations("Дизайн с 3D-визуализацией и 2D схемами"), "Дизайн с тридэ-визуализацией и двадэ схемами");
    assert.equal(sanitizeSpokenAbbreviations("3д туры и 2д планы"), "тридэ туры и двадэ планы");

    const roleSectionLeak = CLEAN_REFERENCE_PROMPT.replace(
      "Мы занимаемся ремонтом квартир и домов под ключ",
      "Мы занимаемся ремонтом, чтобы помочь вам с квартирой для вас",
    );
    const report = inspectVoicePromptQuality(roleSectionLeak, "Здравствуйте! Чем помочь?", {
      expectedGender: "female",
    });
    assert.equal(report.ok, false);
    assert.ok(report.stats.rolePronounLeaks.length >= 2);
    pass("inspectVoicePromptQuality catches multiple role pronoun leaks outside quotes");
  }

  console.log(`\nALL ${passed} WEB-TO-KNOWLEDGE TESTS PASSED`);
}

runTests();
