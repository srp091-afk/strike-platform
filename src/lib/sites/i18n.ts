export const SITE_LANGUAGES = [
  {
    code: "ru",
    nativeName: "Русский",
    studioLabel: "Русский",
    englishName: "Russian",
    shortLabel: "RU",
    intlLocale: "ru-RU",
    defaultCurrency: { symbol: "₽", position: "after" as const },
  },
  {
    code: "en",
    nativeName: "English",
    studioLabel: "English",
    englishName: "English",
    shortLabel: "EN",
    intlLocale: "en-US",
    defaultCurrency: { symbol: "$", position: "before" as const },
  },
  {
    code: "ka",
    nativeName: "ქართული",
    studioLabel: "ქართული (Грузинский)",
    englishName: "Georgian",
    shortLabel: "KA",
    intlLocale: "ka-GE",
    defaultCurrency: { symbol: "₾", position: "after" as const },
  },
  {
    code: "uk",
    nativeName: "Українська",
    studioLabel: "Українська",
    englishName: "Ukrainian",
    shortLabel: "UK",
    intlLocale: "uk-UA",
    defaultCurrency: { symbol: "₴", position: "after" as const },
  },
  {
    code: "de",
    nativeName: "Deutsch",
    studioLabel: "Deutsch",
    englishName: "German",
    shortLabel: "DE",
    intlLocale: "de-DE",
    defaultCurrency: { symbol: "€", position: "after" as const },
  },
  {
    code: "es",
    nativeName: "Español",
    studioLabel: "Español",
    englishName: "Spanish",
    shortLabel: "ES",
    intlLocale: "es-ES",
    defaultCurrency: { symbol: "€", position: "after" as const },
  },
  {
    code: "fr",
    nativeName: "Français",
    studioLabel: "Français",
    englishName: "French",
    shortLabel: "FR",
    intlLocale: "fr-FR",
    defaultCurrency: { symbol: "€", position: "after" as const },
  },
  {
    code: "tr",
    nativeName: "Türkçe",
    studioLabel: "Türkçe",
    englishName: "Turkish",
    shortLabel: "TR",
    intlLocale: "tr-TR",
    defaultCurrency: { symbol: "₺", position: "after" as const },
  },
  {
    code: "pl",
    nativeName: "Polski",
    studioLabel: "Polski",
    englishName: "Polish",
    shortLabel: "PL",
    intlLocale: "pl-PL",
    defaultCurrency: { symbol: "zł", position: "after" as const },
  },
  {
    code: "it",
    nativeName: "Italiano",
    studioLabel: "Italiano",
    englishName: "Italian",
    shortLabel: "IT",
    intlLocale: "it-IT",
    defaultCurrency: { symbol: "€", position: "after" as const },
  },
] as const;

export type SiteLanguageConfig = (typeof SITE_LANGUAGES)[number];
export type SiteLanguage = SiteLanguageConfig["code"];

export const DEFAULT_SITE_LANGUAGE: SiteLanguage = "ru";

const LANGUAGE_MAP = new Map<string, SiteLanguageConfig>(SITE_LANGUAGES.map((item) => [item.code, item]));

export function isSiteLanguage(value: unknown): value is SiteLanguage {
  return typeof value === "string" && LANGUAGE_MAP.has(value.trim().toLowerCase());
}

export function normalizeSiteLanguage(value: unknown): SiteLanguage {
  if (typeof value !== "string") return DEFAULT_SITE_LANGUAGE;
  const normalized = value.trim().toLowerCase().split(/[-_]/)[0] ?? "";
  return isSiteLanguage(normalized) ? normalized : DEFAULT_SITE_LANGUAGE;
}

export function getSiteLanguageConfig(language?: unknown): SiteLanguageConfig {
  const code = normalizeSiteLanguage(language);
  return LANGUAGE_MAP.get(code) ?? SITE_LANGUAGES[0];
}

export function getSiteLanguageOptions() {
  return SITE_LANGUAGES.map((item) => ({
    value: item.code,
    label: item.studioLabel,
    shortLabel: item.shortLabel,
    nativeName: item.nativeName,
  }));
}

export type PluralTriple = readonly [one: string, few: string, many: string];

export type SiteDictionary = {
  siteFallbackTitle: string;
  sitePaused: string;
  siteUnpublished: string;
  startCta: string;
  logoAlt: string;
  bonusSectionLabel: string;
  trustNoObligation: string;
  trustSecondaryB2B: string;
  trustSecondaryRating: string;
  trustSecondaryDefault: string;
  microDurationSuffix: string;
  questionForms: PluralTriple;
  stepForms: PluralTriple;
  stepOfTemplate: string;
  questionNumberTemplate: string;
  stepsLeftTemplate: string;
  lastStepPrefix: string;
  selectMultipleHint: string;
  next: string;
  back: string;
  skip: string;
  send: string;
  done: string;
  loading: string;
  submitting: string;
  openAction: string;
  downloadFile: string;
  openCatalog: string;
  openMessenger: string;
  closeAria: string;
  leadBonusPrefix: string;
  placeholderName: string;
  placeholderPhone: string;
  placeholderEmail: string;
  validationNameRequired: string;
  validationPhoneRequired: string;
  validationEmailRequired: string;
  validationFieldRequired: string;
  submitError: string;
  messengerPhone: string;
  privacyDefault: string;
  fileDropHint: string;
  fileInvalidFormat: string;
  fileTooLarge: string;
  filePreviewOnly: string;
  fileUploadError: string;
  fileUploading: string;
  fileRemoveAria: string;
  fileUpTo10Mb: string;
  bytesUnit: string;
  kbUnit: string;
  mbUnit: string;
  dateTomorrow: string;
  dateInWeek: string;
  dateThisMonth: string;
  dateFrom: string;
  dateTo: string;
  dateSelectPlaceholder: string;
  dateAria: string;
  calculatingTitle: string;
  calculatingSteps: readonly [string, string, string];
  resultUnlocked: string;
  resultReady: string;
  resultEyebrow: string;
  resultLockBadge: string;
  resultFootnote: string;
  millionShort: string;
  billionShort: string;
  resultSummaryProgram: string;
  resultSummaryLocked: string;
  consultantLabel: string;
  consultantPlaceholder: string;
  consultantVideoHint: string;
  unmuteVideo: string;
  consultantDefaultRole: string;
  deliveryStatusMessenger: string;
  deliveryStatusEmail: string;
  deliveryStatusPage: string;
  deliveryEmailFallback: string;
  deliveryMessengerFallback: string;
  thanksHeldMessenger: string;
  thanksHeldEmail: string;
  thanksHeldPage: string;
  thanksDefaultHeadline: string;
  thanksDefaultSubheadline: string;
  footerDocumentsAria: string;
  footerDocumentEmpty: string;
  footerDocumentFallbackLabel: string;
  landingAssistantLabel: string;
  landingChatWelcomeFallback: string;
  landingChatPlaceholder: string;
  landingChatError: string;
  landingChatRetry: string;
  landingQuizSteps: readonly [string, string, string];
  landingQuizSuccessFallback: string;
  landingDefaultPrimaryCta: string;
  blankQuizTitle: string;
  blankLandingTitle: string;
  blankEyebrow: string;
  blankSubheadline: string;
  blankBullets: readonly [string, string, string, string];
  blankGiftTitle: string;
  blankGiftSubtitle: string;
  blankSteps: readonly [
    { id: string; title: string; options: readonly [string, string, string, string] },
    { id: string; title: string; options: readonly [string, string, string] },
    { id: string; title: string; options: readonly [string, string, string, string] },
  ];
  blankCalculatorLabel: string;
  blankLeadHeadline: string;
  blankLeadSubheadline: string;
  blankLeadCta: string;
  yesLabel: string;
  noLabel: string;
  newQuestionTitle: string;
  optionPlaceholderPrefix: string;
};

export const SITE_DICTIONARIES: Record<SiteLanguage, SiteDictionary> = {
  ru: {
    siteFallbackTitle: "Сайт",
    sitePaused: "Сайт на паузе",
    siteUnpublished: "Сайт ещё не опубликован",
    startCta: "Начать",
    logoAlt: "Логотип",
    bonusSectionLabel: "Бонус после прохождения",
    trustNoObligation: "Без обязательств",
    trustSecondaryB2B: "без обязательств",
    trustSecondaryRating: "по отзывам клиентов",
    trustSecondaryDefault: "уже получили расчёт",
    microDurationSuffix: "займёт 45 сек",
    questionForms: ["вопрос", "вопроса", "вопросов"],
    stepForms: ["шаг", "шага", "шагов"],
    stepOfTemplate: "Шаг {current} из {total}",
    questionNumberTemplate: "Вопрос {n}",
    stepsLeftTemplate: "Ещё {steps} · ",
    lastStepPrefix: "Последний шаг · ",
    selectMultipleHint: "Выберите один или несколько вариантов",
    next: "Далее",
    back: "Назад",
    skip: "Пропустить",
    send: "Отправить",
    done: "Готово",
    loading: "Загрузка…",
    submitting: "Отправка",
    openAction: "Открыть",
    downloadFile: "Скачать файл",
    openCatalog: "Открыть каталог",
    openMessenger: "Открыть мессенджер",
    closeAria: "Закрыть",
    leadBonusPrefix: "Вместе с расчётом откроется: ",
    placeholderName: "Имя",
    placeholderPhone: "Телефон с кодом страны",
    placeholderEmail: "Email",
    validationNameRequired: "Укажите имя.",
    validationPhoneRequired: "Введите корректный номер телефона.",
    validationEmailRequired: "Укажите корректный email.",
    validationFieldRequired: "Обязательное поле.",
    submitError: "Не удалось отправить. Попробуйте ещё раз.",
    messengerPhone: "Звонок",
    privacyDefault: "Нажимая кнопку, вы соглашаетесь на обработку контакта.",
    fileDropHint: "Перетащите файл сюда или нажмите для выбора",
    fileInvalidFormat: "Этот формат не подходит.",
    fileTooLarge: "Файл больше 10 МБ.",
    filePreviewOnly: "Загрузка откроется на опубликованной странице.",
    fileUploadError: "Не удалось загрузить файл.",
    fileUploading: "Загружаем файл…",
    fileRemoveAria: "Удалить файл",
    fileUpTo10Mb: "до 10 МБ",
    bytesUnit: "Б",
    kbUnit: "КБ",
    mbUnit: "МБ",
    dateTomorrow: "Завтра",
    dateInWeek: "Через неделю",
    dateThisMonth: "В этом месяце",
    dateFrom: "С",
    dateTo: "По",
    dateSelectPlaceholder: "Выберите дату",
    dateAria: "Дата",
    calculatingTitle: "Готовим ваш персональный расчёт…",
    calculatingSteps: [
      "Анализируем ваши ответы",
      "Подбираем подходящие варианты",
      "Формируем расчёт и бонус",
    ],
    resultUnlocked: "Полный расчёт открыт",
    resultReady: "Расчёт готов",
    resultEyebrow: "Ваш результат",
    resultLockBadge: "Полный расчёт — в мессенджере",
    resultFootnote: "Предварительный расчёт. Точные условия зафиксируем после заявки.",
    millionShort: "млн",
    billionShort: "млрд",
    resultSummaryProgram: "Программа",
    resultSummaryLocked: "(скрыто до заявки)",
    consultantLabel: "Комментарий эксперта",
    consultantPlaceholder: "Добавьте комментарий эксперта в панели справа…",
    consultantVideoHint: "Подсказка",
    unmuteVideo: "Включить звук",
    consultantDefaultRole: "Эксперт",
    deliveryStatusMessenger: "Отправляем в мессенджер",
    deliveryStatusEmail: "Отправлено на email",
    deliveryStatusPage: "Доступ открыт",
    deliveryEmailFallback: "Проверьте «Входящие» или папку «Спам» — отправили расчёт и файл.",
    deliveryMessengerFallback: "Материал направляется в мессенджер, в котором вы оставили контакт.",
    thanksHeldMessenger: "Расчёт подготовлен для отправки в чат",
    thanksHeldEmail: "Расчёт отправлен на email",
    thanksHeldPage: "Полный расчёт зафиксирован и отправляется вам",
    thanksDefaultHeadline: "Заявка принята",
    thanksDefaultSubheadline: "Мы уже смотрим ответы и скоро напишем.",
    footerDocumentsAria: "Документы",
    footerDocumentEmpty: "Текст документа пока не добавлен.",
    footerDocumentFallbackLabel: "Документ",
    landingAssistantLabel: "ИИ-консультант",
    landingChatWelcomeFallback: "Расскажите, что хотите запустить.",
    landingChatPlaceholder: "Напишите сообщение",
    landingChatError: "Не удалось ответить.",
    landingChatRetry: "Уточните, пожалуйста, задачу.",
    landingQuizSteps: [
      "Как к вам обращаться?",
      "Какая задача сейчас важнее всего?",
      "Куда отправить следующий шаг?",
    ],
    landingQuizSuccessFallback: "Спасибо. Мы уже на связи.",
    landingDefaultPrimaryCta: "Написать",
    blankQuizTitle: "Новый квиз",
    blankLandingTitle: "Новый лендинг",
    blankEyebrow: "2 минуты",
    blankSubheadline: "Ответьте на несколько вопросов. Мы посчитаем ориентир и свяжемся с вами.",
    blankBullets: [
      "Ориентир **за 2 минуты**",
      "Без созвона, пока сами не попросите",
      "Цифра в ответе, не презентация",
      "Дальше пишет живой менеджер",
    ],
    blankGiftTitle: "Чек-лист перед решением",
    blankGiftSubtitle: "PDF · короткий разбор",
    blankSteps: [
      { id: "budget", title: "Какой бюджет вы рассматриваете?", options: ["До 1 млн", "1–3 млн", "3–8 млн", "От 8 млн"] },
      { id: "timing", title: "Когда планируете начать?", options: ["В этом месяце", "В этом квартале", "Просто сравниваю"] },
      { id: "goal", title: "Что для вас главное?", options: ["Цена", "Срок", "Качество", "Под ключ"] },
    ],
    blankCalculatorLabel: "Ориентир",
    blankLeadHeadline: "Куда отправить результат?",
    blankLeadSubheadline: "Менеджер напишет с конкретным следующим шагом.",
    blankLeadCta: "Получить расчёт",
    yesLabel: "Да",
    noLabel: "Нет",
    newQuestionTitle: "Новый вопрос",
    optionPlaceholderPrefix: "Вариант",
  },
  en: {
    siteFallbackTitle: "Site",
    sitePaused: "Site is paused",
    siteUnpublished: "Site is not published yet",
    startCta: "Start",
    logoAlt: "Logo",
    bonusSectionLabel: "Bonus after completion",
    trustNoObligation: "No obligation",
    trustSecondaryB2B: "no obligation",
    trustSecondaryRating: "based on client reviews",
    trustSecondaryDefault: "already got their estimate",
    microDurationSuffix: "takes 45 sec",
    questionForms: ["question", "questions", "questions"],
    stepForms: ["step", "steps", "steps"],
    stepOfTemplate: "Step {current} of {total}",
    questionNumberTemplate: "Question {n}",
    stepsLeftTemplate: "{steps} left · ",
    lastStepPrefix: "Final step · ",
    selectMultipleHint: "Select one or more options",
    next: "Next",
    back: "Back",
    skip: "Skip",
    send: "Send",
    done: "Done",
    loading: "Loading…",
    submitting: "Sending…",
    openAction: "Open",
    downloadFile: "Download file",
    openCatalog: "Open catalog",
    openMessenger: "Open messenger",
    closeAria: "Close",
    leadBonusPrefix: "Unlocked with your estimate: ",
    placeholderName: "Your name",
    placeholderPhone: "Phone with country code",
    placeholderEmail: "Email",
    validationNameRequired: "Please enter your name.",
    validationPhoneRequired: "Please enter a valid phone number.",
    validationEmailRequired: "Please enter a valid email address.",
    validationFieldRequired: "This field is required.",
    submitError: "Failed to submit. Please try again.",
    messengerPhone: "Call",
    privacyDefault: "By clicking the button, you agree to the processing of your contact details.",
    fileDropHint: "Drag and drop a file here or click to browse",
    fileInvalidFormat: "This file format is not supported.",
    fileTooLarge: "File exceeds 10 MB.",
    filePreviewOnly: "File upload is available on the published page.",
    fileUploadError: "Failed to upload file.",
    fileUploading: "Uploading file…",
    fileRemoveAria: "Remove file",
    fileUpTo10Mb: "up to 10 MB",
    bytesUnit: "B",
    kbUnit: "KB",
    mbUnit: "MB",
    dateTomorrow: "Tomorrow",
    dateInWeek: "In a week",
    dateThisMonth: "This month",
    dateFrom: "From",
    dateTo: "To",
    dateSelectPlaceholder: "Select a date",
    dateAria: "Date",
    calculatingTitle: "Preparing your personalized estimate…",
    calculatingSteps: [
      "Analyzing your answers",
      "Matching the best options",
      "Generating your estimate and bonus",
    ],
    resultUnlocked: "Full breakdown unlocked",
    resultReady: "Estimate ready",
    resultEyebrow: "Your result",
    resultLockBadge: "Full breakdown — in messenger",
    resultFootnote: "Preliminary estimate. Final terms will be confirmed after your request.",
    millionShort: "M",
    billionShort: "B",
    resultSummaryProgram: "Program",
    resultSummaryLocked: "(locked until request)",
    consultantLabel: "Expert note",
    consultantPlaceholder: "Add an expert note in the right panel…",
    consultantVideoHint: "Tip",
    unmuteVideo: "Unmute",
    consultantDefaultRole: "Expert",
    deliveryStatusMessenger: "Sending to messenger",
    deliveryStatusEmail: "Sent to email",
    deliveryStatusPage: "Access unlocked",
    deliveryEmailFallback: "Check your inbox or spam folder — we sent your estimate and file.",
    deliveryMessengerFallback: "Your materials are on their way to the messenger you selected.",
    thanksHeldMessenger: "Your estimate is ready to be sent to chat",
    thanksHeldEmail: "Your estimate has been sent via email",
    thanksHeldPage: "Your full estimate is locked in and on its way",
    thanksDefaultHeadline: "Request received",
    thanksDefaultSubheadline: "We are reviewing your answers and will reply shortly.",
    footerDocumentsAria: "Legal documents",
    footerDocumentEmpty: "Document text has not been added yet.",
    footerDocumentFallbackLabel: "Document",
    landingAssistantLabel: "AI Consultant",
    landingChatWelcomeFallback: "Tell us what you want to launch.",
    landingChatPlaceholder: "Write a message",
    landingChatError: "Could not reply.",
    landingChatRetry: "Could you clarify your goal?",
    landingQuizSteps: [
      "What is your name?",
      "What is your top priority right now?",
      "Where should we send the next step?",
    ],
    landingQuizSuccessFallback: "Thank you. We will get back to you shortly.",
    landingDefaultPrimaryCta: "Message us",
    blankQuizTitle: "New Quiz",
    blankLandingTitle: "New Landing Page",
    blankEyebrow: "2 minutes",
    blankSubheadline: "Answer a few quick questions to get an estimate and next steps.",
    blankBullets: [
      "Estimate **in 2 minutes**",
      "No calls unless you ask",
      "Clear numbers, zero fluff",
      "Followed up by a real specialist",
    ],
    blankGiftTitle: "Pre-decision checklist",
    blankGiftSubtitle: "PDF · quick breakdown",
    blankSteps: [
      { id: "budget", title: "What budget are you considering?", options: ["Under $10k", "$10k–$30k", "$30k–$80k", "$80k+"] },
      { id: "timing", title: "When do you plan to start?", options: ["This month", "This quarter", "Just comparing"] },
      { id: "goal", title: "What matters most to you?", options: ["Price", "Timeline", "Quality", "Turnkey"] },
    ],
    blankCalculatorLabel: "Estimate",
    blankLeadHeadline: "Where should we send your result?",
    blankLeadSubheadline: "A specialist will follow up with your tailored next step.",
    blankLeadCta: "Get Estimate",
    yesLabel: "Yes",
    noLabel: "No",
    newQuestionTitle: "New question",
    optionPlaceholderPrefix: "Option",
  },
  ka: {
    siteFallbackTitle: "საიტი",
    sitePaused: "საიტი დროებით შეჩერებულია",
    siteUnpublished: "საიტი ჯერ არ არის გამოქვეყნებული",
    startCta: "დაწყება",
    logoAlt: "ლოგო",
    bonusSectionLabel: "ბონუსი დასრულების შემდეგ",
    trustNoObligation: "ვალდებულების გარეშე",
    trustSecondaryB2B: "ვალდებულების გარეშე",
    trustSecondaryRating: "კლიენტების შეფასებით",
    trustSecondaryDefault: "უკვე მიიღო გათვლა",
    microDurationSuffix: "დასჭირდება 45 წმ",
    questionForms: ["კითხვა", "კითხვა", "კითხვა"],
    stepForms: ["ნაბიჯი", "ნაბიჯი", "ნაბიჯი"],
    stepOfTemplate: "ნაბიჯი {current} / {total}",
    questionNumberTemplate: "კითხვა {n}",
    stepsLeftTemplate: "დარჩა {steps} · ",
    lastStepPrefix: "ბოლო ნაბიჯი · ",
    selectMultipleHint: "აირჩიეთ ერთი ან რამდენიმე ვარიანტი",
    next: "შემდეგ",
    back: "უკან",
    skip: "გამოტოვება",
    send: "გაგზავნა",
    done: "მზადაა",
    loading: "იტვირთება…",
    submitting: "იგზავნება…",
    openAction: "გახსნა",
    downloadFile: "ფაილის ჩამოტვირთვა",
    openCatalog: "კატალოგის გახსნა",
    openMessenger: "მესენჯერის გახსნა",
    closeAria: "დახურვა",
    leadBonusPrefix: "გათვლასთან ერთად გაიხსნება: ",
    placeholderName: "სახელი",
    placeholderPhone: "ტელეფონი ქვეყნის კოდით",
    placeholderEmail: "ელფოსტა",
    validationNameRequired: "გთხოვთ მიუთითოთ სახელი.",
    validationPhoneRequired: "შეიყვანეთ სწორი ტელეფონის ნომერი.",
    validationEmailRequired: "შეიყვანეთ სწორი ელფოსტა.",
    validationFieldRequired: "სავალდებულო ველი.",
    submitError: "გაგზავნა ვერ მოხერხდა. სცადეთ თავიდან.",
    messengerPhone: "ზარი",
    privacyDefault: "ღილაკზე დაჭერით ეთანხმებით კონტაქტის დამუშავებას.",
    fileDropHint: "გადმოიტანეთ ფაილი აქ ან დააჭირეთ ასარჩევად",
    fileInvalidFormat: "ეს ფორმატი არ არის მხარდაჭერილი.",
    fileTooLarge: "ფაილი აღემატება 10 მბ-ს.",
    filePreviewOnly: "ატვირთვა ხელმისაწვდომია გამოქვეყნებულ გვერდზე.",
    fileUploadError: "ფაილის ატვირთვა ვერ მოხერხდა.",
    fileUploading: "ფაილი იტვირთება…",
    fileRemoveAria: "ფაილის წაშლა",
    fileUpTo10Mb: "10 მბ-მდე",
    bytesUnit: "ბ",
    kbUnit: "კბ",
    mbUnit: "მბ",
    dateTomorrow: "ხვალ",
    dateInWeek: "ერთ კვირაში",
    dateThisMonth: "ამ თვეში",
    dateFrom: "დან",
    dateTo: "მდე",
    dateSelectPlaceholder: "აირჩიეთ თარიღი",
    dateAria: "თარიღი",
    calculatingTitle: "ვამზადებთ თქვენს პერსონალურ გათვლას…",
    calculatingSteps: [
      "ვაანალიზებთ თქვენს პასუხებს",
      "ვარჩევთ საუკეთესო ვარიანტებს",
      "ვამზადებთ გათვლას და ბონუსს",
    ],
    resultUnlocked: "სრული გათვლა გახსნილია",
    resultReady: "გათვლა მზადაა",
    resultEyebrow: "თქვენი შედეგი",
    resultLockBadge: "სრული გათვლა — მესენჯერში",
    resultFootnote: "წინასწარი გათვლა. ზუსტ პირობებს დავაფიქსირებთ განაცხადის შემდეგ.",
    millionShort: "მლნ",
    billionShort: "მლრდ",
    resultSummaryProgram: "პროგრამა",
    resultSummaryLocked: "(დაფარულია განაცხადამდე)",
    consultantLabel: "ექსპერტის კომენტარი",
    consultantPlaceholder: "დაამატეთ ექსპერტის კომენტარი მარჯვენა პანელში…",
    consultantVideoHint: "მინიშნება",
    unmuteVideo: "ხმის ჩართვა",
    consultantDefaultRole: "ექსპერტი",
    deliveryStatusMessenger: "იგზავნება მესენჯერში",
    deliveryStatusEmail: "გაიგზავნა ელფოსტაზე",
    deliveryStatusPage: "წვდომა გახსნილია",
    deliveryEmailFallback: "შეამოწმეთ შემოსული წერილები ან სპამი — გათვლა და ფაილი გამოგზავნილია.",
    deliveryMessengerFallback: "მასალა იგზავნება იმ მესენჯერში, რომელიც მიუთითეთ.",
    thanksHeldMessenger: "გათვლა მზადაა ჩატში გასაგზავნად",
    thanksHeldEmail: "გათვლა გაიგზავნა ელფოსტაზე",
    thanksHeldPage: "სრული გათვლა დაფიქსირდა და გეგზავნებათ",
    thanksDefaultHeadline: "განაცხადი მიღებულია",
    thanksDefaultSubheadline: "უკვე განვიხილავთ თქვენს პასუხებს და მალე დაგიკავშირდებით.",
    footerDocumentsAria: "დოკუმენტები",
    footerDocumentEmpty: "დოკუმენტის ტექსტი ჯერ არ არის დამატებული.",
    footerDocumentFallbackLabel: "დოკუმენტი",
    landingAssistantLabel: "AI კონსულტანტი",
    landingChatWelcomeFallback: "გვითხარით, რისი გაშვება გსურთ.",
    landingChatPlaceholder: "დაწერეთ შეტყობინება",
    landingChatError: "პასუხის მიღება ვერ მოხერხდა.",
    landingChatRetry: "გთხოვთ დააზუსტოთ ამოცანა.",
    landingQuizSteps: [
      "როგორ მოგმართოთ?",
      "რა ამოცანაა ახლა ყველაზე მნიშვნელოვანი?",
      "სად გამოგიგზავნოთ შემდეგი ნაბიჯი?",
    ],
    landingQuizSuccessFallback: "გმადლობთ. ჩვენ უკვე ხაზზე ვართ.",
    landingDefaultPrimaryCta: "მოგვწერეთ",
    blankQuizTitle: "ახალი ქვიზი",
    blankLandingTitle: "ახალი ლენდინგი",
    blankEyebrow: "2 წუთი",
    blankSubheadline: "უპასუხეთ რამდენიმე კითხვას. ჩვენ გამოვთვლით ორიენტირს და დაგიკავშირდებით.",
    blankBullets: [
      "ორიენტირი **2 წუთში**",
      "ზარების გარეშე, სანამ თავად არ მოითხოვთ",
      "კონკრეტული ციფრები, ზედმეტი ტექსტის გარეშე",
      "შემდეგ გწერთ რეალური მენეჯერი",
    ],
    blankGiftTitle: "ჩეკ-ლისტი გადაწყვეტილებამდე",
    blankGiftSubtitle: "PDF · მოკლე გარჩევა",
    blankSteps: [
      { id: "budget", title: "რა ბიუჯეტს განიხილავთ?", options: ["20 000 ₾-მდე", "20–60 ათ. ₾", "60–150 ათ. ₾", "150 ათ. ₾-დან"] },
      { id: "timing", title: "როდის გეგმავთ დაწყებას?", options: ["ამ თვეში", "ამ კვარტალში", "ჯერ ვადარებ"] },
      { id: "goal", title: "რა არის თქვენთვის მთავარი?", options: ["ფასი", "ვადა", "ხარისხი", "სრული სერვისი"] },
    ],
    blankCalculatorLabel: "ორიენტირი",
    blankLeadHeadline: "სად გამოგიგზავნოთ შედეგი?",
    blankLeadSubheadline: "მენეჯერი მოგწერთ კონკრეტული შემდეგი ნაბიჯით.",
    blankLeadCta: "გათვლის მიღება",
    yesLabel: "დიახ",
    noLabel: "არა",
    newQuestionTitle: "ახალი კითხვა",
    optionPlaceholderPrefix: "ვარიანტი",
  },
  uk: {
    siteFallbackTitle: "Сайт",
    sitePaused: "Сайт на паузі",
    siteUnpublished: "Сайт ще не опубліковано",
    startCta: "Почати",
    logoAlt: "Логотип",
    bonusSectionLabel: "Бонус після проходження",
    trustNoObligation: "Без зобовʼязань",
    trustSecondaryB2B: "без зобовʼязань",
    trustSecondaryRating: "за відгуками клієнтів",
    trustSecondaryDefault: "вже отримали розрахунок",
    microDurationSuffix: "займе 45 сек",
    questionForms: ["питання", "питання", "питань"],
    stepForms: ["крок", "кроки", "кроків"],
    stepOfTemplate: "Крок {current} з {total}",
    questionNumberTemplate: "Питання {n}",
    stepsLeftTemplate: "Ще {steps} · ",
    lastStepPrefix: "Останній крок · ",
    selectMultipleHint: "Оберіть один або кілька варіантів",
    next: "Далі",
    back: "Назад",
    skip: "Пропустити",
    send: "Надіслати",
    done: "Готово",
    loading: "Завантаження…",
    submitting: "Надсилання…",
    openAction: "Відкрити",
    downloadFile: "Завантажити файл",
    openCatalog: "Відкрити каталог",
    openMessenger: "Відкрити месенджер",
    closeAria: "Закрити",
    leadBonusPrefix: "Разом із розрахунком відкриється: ",
    placeholderName: "Імʼя",
    placeholderPhone: "Телефон із кодом країни",
    placeholderEmail: "Email",
    validationNameRequired: "Вкажіть імʼя.",
    validationPhoneRequired: "Введіть коректний номер телефону.",
    validationEmailRequired: "Вкажіть коректний email.",
    validationFieldRequired: "Обовʼязкове поле.",
    submitError: "Не вдалося надіслати. Спробуйте ще раз.",
    messengerPhone: "Дзвінок",
    privacyDefault: "Натискаючи кнопку, ви погоджуєтеся на обробку контактних даних.",
    fileDropHint: "Перетягніть файл сюди або натисніть для вибору",
    fileInvalidFormat: "Цей формат не підходить.",
    fileTooLarge: "Файл перевищує 10 МБ.",
    filePreviewOnly: "Завантаження відкриється на опублікованій сторінці.",
    fileUploadError: "Не вдалося завантажити файл.",
    fileUploading: "Завантажуємо файл…",
    fileRemoveAria: "Видалити файл",
    fileUpTo10Mb: "до 10 МБ",
    bytesUnit: "Б",
    kbUnit: "КБ",
    mbUnit: "МБ",
    dateTomorrow: "Завтра",
    dateInWeek: "Через тиждень",
    dateThisMonth: "Цього місяця",
    dateFrom: "З",
    dateTo: "По",
    dateSelectPlaceholder: "Оберіть дату",
    dateAria: "Дата",
    calculatingTitle: "Готуємо ваш персональний розрахунок…",
    calculatingSteps: [
      "Аналізуємо ваші відповіді",
      "Підбираємо найкращі варіанти",
      "Формуємо розрахунок і бонус",
    ],
    resultUnlocked: "Повний розрахунок відкрито",
    resultReady: "Розрахунок готовий",
    resultEyebrow: "Ваш результат",
    resultLockBadge: "Повний розрахунок — у месенджері",
    resultFootnote: "Попередній розрахунок. Точні умови зафіксуємо після заявки.",
    millionShort: "млн",
    billionShort: "млрд",
    resultSummaryProgram: "Програма",
    resultSummaryLocked: "(приховано до заявки)",
    consultantLabel: "Коментар експерта",
    consultantPlaceholder: "Додайте коментар експерта у правій панелі…",
    consultantVideoHint: "Підказка",
    unmuteVideo: "Увімкнути звук",
    consultantDefaultRole: "Експерт",
    deliveryStatusMessenger: "Надсилаємо у месенджер",
    deliveryStatusEmail: "Надіслано на email",
    deliveryStatusPage: "Доступ відкрито",
    deliveryEmailFallback: "Перевірте «Вхідні» або папку «Спам» — надіслали розрахунок і файл.",
    deliveryMessengerFallback: "Матеріал прямує у месенджер, який ви обрали.",
    thanksHeldMessenger: "Розрахунок підготовлено для відправки в чат",
    thanksHeldEmail: "Розрахунок надіслано на email",
    thanksHeldPage: "Повний розрахунок зафіксовано і надсилається вам",
    thanksDefaultHeadline: "Заявку прийнято",
    thanksDefaultSubheadline: "Ми вже переглядаємо відповіді й скоро напишемо.",
    footerDocumentsAria: "Документи",
    footerDocumentEmpty: "Текст документа ще не додано.",
    footerDocumentFallbackLabel: "Документ",
    landingAssistantLabel: "AI-консультант",
    landingChatWelcomeFallback: "Розкажіть, що хочете запустити.",
    landingChatPlaceholder: "Напишіть повідомлення",
    landingChatError: "Не вдалося відповісти.",
    landingChatRetry: "Уточніть, будь ласка, задачу.",
    landingQuizSteps: [
      "Як до вас звертатися?",
      "Яка задача зараз найважливіша?",
      "Куди надіслати наступний крок?",
    ],
    landingQuizSuccessFallback: "Дякуємо. Ми вже на звʼязку.",
    landingDefaultPrimaryCta: "Написати",
    blankQuizTitle: "Новий квіз",
    blankLandingTitle: "Новий лендинг",
    blankEyebrow: "2 хвилини",
    blankSubheadline: "Дайте відповідь на кілька запитань. Ми порахуємо орієнтир і звʼяжемося з вами.",
    blankBullets: [
      "Орієнтир **за 2 хвилини**",
      "Без дзвінків, поки самі не попросите",
      "Конкретні цифри замість води",
      "Далі пише живий менеджер",
    ],
    blankGiftTitle: "Чек-лист перед рішенням",
    blankGiftSubtitle: "PDF · короткий розбір",
    blankSteps: [
      { id: "budget", title: "Який бюджет ви розглядаєте?", options: ["До 300 тис. ₴", "300–900 тис. ₴", "900 тис.–2 млн ₴", "Від 2 млн ₴"] },
      { id: "timing", title: "Коли плануєте почати?", options: ["Цього місяця", "У цьому кварталі", "Просто порівнюю"] },
      { id: "goal", title: "Що для вас головне?", options: ["Ціна", "Термін", "Якість", "Під ключ"] },
    ],
    blankCalculatorLabel: "Орієнтир",
    blankLeadHeadline: "Куди надіслати результат?",
    blankLeadSubheadline: "Менеджер напише з конкретним наступним кроком.",
    blankLeadCta: "Отримати розрахунок",
    yesLabel: "Так",
    noLabel: "Ні",
    newQuestionTitle: "Нове питання",
    optionPlaceholderPrefix: "Варіант",
  },
  de: {
    siteFallbackTitle: "Website",
    sitePaused: "Website ist pausiert",
    siteUnpublished: "Website ist noch nicht veröffentlicht",
    startCta: "Starten",
    logoAlt: "Logo",
    bonusSectionLabel: "Bonus nach Abschluss",
    trustNoObligation: "Unverbindlich",
    trustSecondaryB2B: "unverbindlich",
    trustSecondaryRating: "laut Kundenbewertungen",
    trustSecondaryDefault: "haben bereits kalkuliert",
    microDurationSuffix: "dauert 45 Sek.",
    questionForms: ["Frage", "Fragen", "Fragen"],
    stepForms: ["Schritt", "Schritte", "Schritte"],
    stepOfTemplate: "Schritt {current} von {total}",
    questionNumberTemplate: "Frage {n}",
    stepsLeftTemplate: "Noch {steps} · ",
    lastStepPrefix: "Letzter Schritt · ",
    selectMultipleHint: "Eine oder mehrere Optionen wählen",
    next: "Weiter",
    back: "Zurück",
    skip: "Überspringen",
    send: "Senden",
    done: "Fertig",
    loading: "Wird geladen…",
    submitting: "Wird gesendet…",
    openAction: "Öffnen",
    downloadFile: "Datei herunterladen",
    openCatalog: "Katalog öffnen",
    openMessenger: "Messenger öffnen",
    closeAria: "Schließen",
    leadBonusPrefix: "Mit Ihrer Auswertung freigeschaltet: ",
    placeholderName: "Ihr Name",
    placeholderPhone: "Telefon mit Ländervorwahl",
    placeholderEmail: "E-Mail",
    validationNameRequired: "Bitte geben Sie Ihren Namen an.",
    validationPhoneRequired: "Bitte geben Sie eine gültige Telefonnummer ein.",
    validationEmailRequired: "Bitte geben Sie eine gültige E-Mail-Adresse ein.",
    validationFieldRequired: "Pflichtfeld.",
    submitError: "Senden fehlgeschlagen. Bitte versuchen Sie es erneut.",
    messengerPhone: "Anruf",
    privacyDefault: "Mit dem Klick stimmen Sie der Verarbeitung Ihrer Kontaktdaten zu.",
    fileDropHint: "Datei hierher ziehen oder klicken zum Auswählen",
    fileInvalidFormat: "Dieses Dateiformat wird nicht unterstützt.",
    fileTooLarge: "Die Datei ist größer als 10 MB.",
    filePreviewOnly: "Der Upload ist auf der veröffentlichten Seite verfügbar.",
    fileUploadError: "Datei konnte nicht hochgeladen werden.",
    fileUploading: "Datei wird hochgeladen…",
    fileRemoveAria: "Datei entfernen",
    fileUpTo10Mb: "bis 10 MB",
    bytesUnit: "B",
    kbUnit: "KB",
    mbUnit: "MB",
    dateTomorrow: "Morgen",
    dateInWeek: "In einer Woche",
    dateThisMonth: "Diesen Monat",
    dateFrom: "Von",
    dateTo: "Bis",
    dateSelectPlaceholder: "Datum wählen",
    dateAria: "Datum",
    calculatingTitle: "Ihre persönliche Auswertung wird erstellt…",
    calculatingSteps: [
      "Antworten werden analysiert",
      "Passende Optionen werden ausgewählt",
      "Kalkulation und Bonus werden erstellt",
    ],
    resultUnlocked: "Vollständige Auswertung freigeschaltet",
    resultReady: "Auswertung bereit",
    resultEyebrow: "Ihr Ergebnis",
    resultLockBadge: "Vollständige Auswertung — im Messenger",
    resultFootnote: "Vorläufige Berechnung. Genaue Konditionen nach Ihrer Anfrage.",
    millionShort: "Mio.",
    billionShort: "Mrd.",
    resultSummaryProgram: "Programm",
    resultSummaryLocked: "(bis zur Anfrage verborgen)",
    consultantLabel: "Expertenhinweis",
    consultantPlaceholder: "Expertenhinweis im rechten Bereich hinzufügen…",
    consultantVideoHint: "Hinweis",
    unmuteVideo: "Ton einschalten",
    consultantDefaultRole: "Experte",
    deliveryStatusMessenger: "Wird an den Messenger gesendet",
    deliveryStatusEmail: "Per E-Mail gesendet",
    deliveryStatusPage: "Zugang freigeschaltet",
    deliveryEmailFallback: "Prüfen Sie Ihren Posteingang oder Spam-Ordner — Berechnung und Datei sind unterwegs.",
    deliveryMessengerFallback: "Die Unterlagen werden an Ihren gewählten Messenger gesendet.",
    thanksHeldMessenger: "Auswertung für den Chat vorbereitet",
    thanksHeldEmail: "Auswertung per E-Mail gesendet",
    thanksHeldPage: "Vollständige Auswertung ist gesichert und auf dem Weg",
    thanksDefaultHeadline: "Anfrage eingegangen",
    thanksDefaultSubheadline: "Wir prüfen bereits Ihre Antworten und melden uns in Kürze.",
    footerDocumentsAria: "Rechtliche Dokumente",
    footerDocumentEmpty: "Dokumenttext wurde noch nicht hinzugefügt.",
    footerDocumentFallbackLabel: "Dokument",
    landingAssistantLabel: "KI-Berater",
    landingChatWelcomeFallback: "Erzählen Sie kurz, was Sie starten möchten.",
    landingChatPlaceholder: "Nachricht schreiben",
    landingChatError: "Antwort fehlgeschlagen.",
    landingChatRetry: "Bitte präzisieren Sie Ihr Anliegen.",
    landingQuizSteps: [
      "Wie dürfen wir Sie ansprechen?",
      "Welche Aufgabe hat aktuell Priorität?",
      "Wohin dürfen wir den nächsten Schritt senden?",
    ],
    landingQuizSuccessFallback: "Vielen Dank. Wir melden uns in Kürze.",
    landingDefaultPrimaryCta: "Kontakt aufnehmen",
    blankQuizTitle: "Neues Quiz",
    blankLandingTitle: "Neue Landingpage",
    blankEyebrow: "2 Minuten",
    blankSubheadline: "Beantworten Sie ein paar kurze Fragen für eine erste Einschätzung.",
    blankBullets: [
      "Einschätzung **in 2 Minuten**",
      "Kein Anruf ohne Ihren Wunsch",
      "Klare Zahlen statt Floskeln",
      "Persönliche Rückmeldung vom Berater",
    ],
    blankGiftTitle: "Checkliste vor der Entscheidung",
    blankGiftSubtitle: "PDF · kurzer Leitfaden",
    blankSteps: [
      { id: "budget", title: "Welches Budget planen Sie ein?", options: ["Bis 10.000 €", "10.000–30.000 €", "30.000–80.000 €", "Ab 80.000 €"] },
      { id: "timing", title: "Wann möchten Sie starten?", options: ["Diesen Monat", "Dieses Quartal", "Ich vergleiche noch"] },
      { id: "goal", title: "Was ist Ihnen am wichtigsten?", options: ["Preis", "Zeitplan", "Qualität", "Komplettlösung"] },
    ],
    blankCalculatorLabel: "Richtwert",
    blankLeadHeadline: "Wohin sollen wir Ihr Ergebnis senden?",
    blankLeadSubheadline: "Unser Berater meldet sich mit dem nächsten konkreten Schritt.",
    blankLeadCta: "Ergebnis erhalten",
    yesLabel: "Ja",
    noLabel: "Nein",
    newQuestionTitle: "Neue Frage",
    optionPlaceholderPrefix: "Option",
  },
  es: {
    siteFallbackTitle: "Sitio",
    sitePaused: "El sitio está en pausa",
    siteUnpublished: "El sitio aún no está publicado",
    startCta: "Empezar",
    logoAlt: "Logotipo",
    bonusSectionLabel: "Bono al finalizar",
    trustNoObligation: "Sin compromiso",
    trustSecondaryB2B: "sin compromiso",
    trustSecondaryRating: "según reseñas de clientes",
    trustSecondaryDefault: "ya recibieron su cálculo",
    microDurationSuffix: "toma 45 seg",
    questionForms: ["pregunta", "preguntas", "preguntas"],
    stepForms: ["paso", "pasos", "pasos"],
    stepOfTemplate: "Paso {current} de {total}",
    questionNumberTemplate: "Pregunta {n}",
    stepsLeftTemplate: "Faltan {steps} · ",
    lastStepPrefix: "Último paso · ",
    selectMultipleHint: "Selecciona una o más opciones",
    next: "Siguiente",
    back: "Atrás",
    skip: "Omitir",
    send: "Enviar",
    done: "Listo",
    loading: "Cargando…",
    submitting: "Enviando…",
    openAction: "Abrir",
    downloadFile: "Descargar archivo",
    openCatalog: "Abrir catálogo",
    openMessenger: "Abrir mensajería",
    closeAria: "Cerrar",
    leadBonusPrefix: "Se desbloquea con tu cálculo: ",
    placeholderName: "Tu nombre",
    placeholderPhone: "Teléfono con código de país",
    placeholderEmail: "Correo electrónico",
    validationNameRequired: "Por favor, indica tu nombre.",
    validationPhoneRequired: "Introduce un número de teléfono válido.",
    validationEmailRequired: "Introduce un correo electrónico válido.",
    validationFieldRequired: "Campo obligatorio.",
    submitError: "No se pudo enviar. Inténtalo de nuevo.",
    messengerPhone: "Llamada",
    privacyDefault: "Al pulsar el botón, aceptas el tratamiento de tus datos de contacto.",
    fileDropHint: "Arrastra un archivo aquí o haz clic para seleccionarlo",
    fileInvalidFormat: "Este formato no es compatible.",
    fileTooLarge: "El archivo supera los 10 MB.",
    filePreviewOnly: "La carga estará disponible en la página publicada.",
    fileUploadError: "No se pudo subir el archivo.",
    fileUploading: "Subiendo archivo…",
    fileRemoveAria: "Eliminar archivo",
    fileUpTo10Mb: "hasta 10 MB",
    bytesUnit: "B",
    kbUnit: "KB",
    mbUnit: "MB",
    dateTomorrow: "Mañana",
    dateInWeek: "En una semana",
    dateThisMonth: "Este mes",
    dateFrom: "Desde",
    dateTo: "Hasta",
    dateSelectPlaceholder: "Selecciona una fecha",
    dateAria: "Fecha",
    calculatingTitle: "Preparando tu cálculo personalizado…",
    calculatingSteps: [
      "Analizando tus respuestas",
      "Seleccionando las mejores opciones",
      "Generando tu cálculo y bono",
    ],
    resultUnlocked: "Cálculo completo desbloqueado",
    resultReady: "Cálculo listo",
    resultEyebrow: "Tu resultado",
    resultLockBadge: "Cálculo completo — por mensajería",
    resultFootnote: "Cálculo preliminar. Confirmaremos las condiciones exactas tras tu solicitud.",
    millionShort: "M",
    billionShort: "mil M",
    resultSummaryProgram: "Programa",
    resultSummaryLocked: "(oculto hasta enviar solicitud)",
    consultantLabel: "Nota del experto",
    consultantPlaceholder: "Añade una nota del experto en el panel derecho…",
    consultantVideoHint: "Consejo",
    unmuteVideo: "Activar sonido",
    consultantDefaultRole: "Experto",
    deliveryStatusMessenger: "Enviando por mensajería",
    deliveryStatusEmail: "Enviado al correo",
    deliveryStatusPage: "Acceso desbloqueado",
    deliveryEmailFallback: "Revisa tu bandeja de entrada o spam — hemos enviado tu cálculo y archivo.",
    deliveryMessengerFallback: "El material se enviará al canal de mensajería que elegiste.",
    thanksHeldMessenger: "Tu cálculo está listo para enviarse al chat",
    thanksHeldEmail: "Tu cálculo se ha enviado por correo",
    thanksHeldPage: "Tu cálculo completo ha quedado registrado y está en camino",
    thanksDefaultHeadline: "Solicitud recibida",
    thanksDefaultSubheadline: "Ya estamos revisando tus respuestas y te escribiremos pronto.",
    footerDocumentsAria: "Documentos legales",
    footerDocumentEmpty: "El texto del documento aún no se ha añadido.",
    footerDocumentFallbackLabel: "Documento",
    landingAssistantLabel: "Consultor IA",
    landingChatWelcomeFallback: "Cuéntanos qué quieres lanzar.",
    landingChatPlaceholder: "Escribe un mensaje",
    landingChatError: "No se pudo responder.",
    landingChatRetry: "Por favor, detalla un poco más tu objetivo.",
    landingQuizSteps: [
      "¿Cómo te llamas?",
      "¿Cuál es tu prioridad ahora mismo?",
      "¿Dónde te enviamos el siguiente paso?",
    ],
    landingQuizSuccessFallback: "Gracias. Ya estamos en contacto.",
    landingDefaultPrimaryCta: "Escribir",
    blankQuizTitle: "Nuevo cuestionario",
    blankLandingTitle: "Nueva landing",
    blankEyebrow: "2 minutos",
    blankSubheadline: "Responde unas breves preguntas para obtener tu estimación.",
    blankBullets: [
      "Estimación **en 2 minutos**",
      "Sin llamadas salvo que lo pidas",
      "Cifras claras y directas",
      "Seguimiento por un especialista real",
    ],
    blankGiftTitle: "Checklist antes de decidir",
    blankGiftSubtitle: "PDF · guía rápida",
    blankSteps: [
      { id: "budget", title: "¿Qué presupuesto consideras?", options: ["Hasta 10.000 €", "10.000–30.000 €", "30.000–80.000 €", "Más de 80.000 €"] },
      { id: "timing", title: "¿Cuándo planeas empezar?", options: ["Este mes", "Este trimestre", "Solo comparo"] },
      { id: "goal", title: "¿Qué es lo más importante para ti?", options: ["Precio", "Plazo", "Calidad", "Llave en mano"] },
    ],
    blankCalculatorLabel: "Estimación",
    blankLeadHeadline: "¿Dónde enviamos tu resultado?",
    blankLeadSubheadline: "Un especialista te escribirá con el siguiente paso concreto.",
    blankLeadCta: "Obtener cálculo",
    yesLabel: "Sí",
    noLabel: "No",
    newQuestionTitle: "Nueva pregunta",
    optionPlaceholderPrefix: "Opción",
  },
  fr: {
    siteFallbackTitle: "Site",
    sitePaused: "Le site est en pause",
    siteUnpublished: "Le site n'est pas encore publié",
    startCta: "Commencer",
    logoAlt: "Logo",
    bonusSectionLabel: "Bonus après le quiz",
    trustNoObligation: "Sans engagement",
    trustSecondaryB2B: "sans engagement",
    trustSecondaryRating: "d'après les avis clients",
    trustSecondaryDefault: "ont déjà reçu leur estimation",
    microDurationSuffix: "45 sec",
    questionForms: ["question", "questions", "questions"],
    stepForms: ["étape", "étapes", "étapes"],
    stepOfTemplate: "Étape {current} sur {total}",
    questionNumberTemplate: "Question {n}",
    stepsLeftTemplate: "Encore {steps} · ",
    lastStepPrefix: "Dernière étape · ",
    selectMultipleHint: "Sélectionnez une ou plusieurs options",
    next: "Suivant",
    back: "Retour",
    skip: "Passer",
    send: "Envoyer",
    done: "Terminé",
    loading: "Chargement…",
    submitting: "Envoi…",
    openAction: "Ouvrir",
    downloadFile: "Télécharger le fichier",
    openCatalog: "Ouvrir le catalogue",
    openMessenger: "Ouvrir la messagerie",
    closeAria: "Fermer",
    leadBonusPrefix: "Débloqué avec votre estimation : ",
    placeholderName: "Votre nom",
    placeholderPhone: "Téléphone avec indicatif",
    placeholderEmail: "E-mail",
    validationNameRequired: "Veuillez indiquer votre nom.",
    validationPhoneRequired: "Veuillez saisir un numéro de téléphone valide.",
    validationEmailRequired: "Veuillez saisir une adresse e-mail valide.",
    validationFieldRequired: "Champ obligatoire.",
    submitError: "Échec de l'envoi. Veuillez réessayer.",
    messengerPhone: "Appel",
    privacyDefault: "En cliquant, vous acceptez le traitement de vos coordonnées.",
    fileDropHint: "Glissez un fichier ici ou cliquez pour choisir",
    fileInvalidFormat: "Ce format de fichier n'est pas pris en charge.",
    fileTooLarge: "Le fichier dépasse 10 Mo.",
    filePreviewOnly: "L'envoi de fichier est disponible sur la page publiée.",
    fileUploadError: "Impossible de téléverser le fichier.",
    fileUploading: "Téléversement…",
    fileRemoveAria: "Supprimer le fichier",
    fileUpTo10Mb: "jusqu'à 10 Mo",
    bytesUnit: "o",
    kbUnit: "Ko",
    mbUnit: "Mo",
    dateTomorrow: "Demain",
    dateInWeek: "Dans une semaine",
    dateThisMonth: "Ce mois-ci",
    dateFrom: "Du",
    dateTo: "Au",
    dateSelectPlaceholder: "Choisir une date",
    dateAria: "Date",
    calculatingTitle: "Préparation de votre estimation personnalisée…",
    calculatingSteps: [
      "Analyse de vos réponses",
      "Sélection des meilleures options",
      "Génération de votre estimation et bonus",
    ],
    resultUnlocked: "Estimation complète débloquée",
    resultReady: "Estimation prête",
    resultEyebrow: "Votre résultat",
    resultLockBadge: "Détail complet — par messagerie",
    resultFootnote: "Estimation préliminaire. Les conditions exactes seront confirmées après votre demande.",
    millionShort: "M",
    billionShort: "Md",
    resultSummaryProgram: "Programme",
    resultSummaryLocked: "(masqué avant demande)",
    consultantLabel: "Avis de l'expert",
    consultantPlaceholder: "Ajoutez un commentaire d'expert dans le panneau droit…",
    consultantVideoHint: "Astuce",
    unmuteVideo: "Activer le son",
    consultantDefaultRole: "Expert",
    deliveryStatusMessenger: "Envoi sur la messagerie",
    deliveryStatusEmail: "Envoyé par e-mail",
    deliveryStatusPage: "Accès débloqué",
    deliveryEmailFallback: "Vérifiez votre boîte de réception ou vos spams — nous avons envoyé votre estimation.",
    deliveryMessengerFallback: "Vos documents arrivent sur la messagerie choisie.",
    thanksHeldMessenger: "Votre estimation est prête pour le chat",
    thanksHeldEmail: "Votre estimation a été envoyée par e-mail",
    thanksHeldPage: "Votre estimation complète est enregistrée et arrive",
    thanksDefaultHeadline: "Demande reçue",
    thanksDefaultSubheadline: "Nous analysons vos réponses et revenons vers vous très vite.",
    footerDocumentsAria: "Documents légaux",
    footerDocumentEmpty: "Le contenu du document n'a pas encore été ajouté.",
    footerDocumentFallbackLabel: "Document",
    landingAssistantLabel: "Conseiller IA",
    landingChatWelcomeFallback: "Dites-nous ce que vous souhaitez lancer.",
    landingChatPlaceholder: "Écrire un message",
    landingChatError: "Impossible de répondre.",
    landingChatRetry: "Pouvez-vous préciser votre besoin ?",
    landingQuizSteps: [
      "Comment devons-nous vous appeler ?",
      "Quelle est votre priorité actuelle ?",
      "Où envoyer la prochaine étape ?",
    ],
    landingQuizSuccessFallback: "Merci. Nous sommes déjà sur le coup.",
    landingDefaultPrimaryCta: "Écrire",
    blankQuizTitle: "Nouveau quiz",
    blankLandingTitle: "Nouvelle landing",
    blankEyebrow: "2 minutes",
    blankSubheadline: "Répondez à quelques questions pour recevoir une estimation claire.",
    blankBullets: [
      "Estimation **en 2 minutes**",
      "Aucun appel sans votre accord",
      "Des chiffres clairs et concrets",
      "Suivi par un vrai conseiller",
    ],
    blankGiftTitle: "Check-list avant décision",
    blankGiftSubtitle: "PDF · guide express",
    blankSteps: [
      { id: "budget", title: "Quel budget envisagez-vous ?", options: ["Moins de 10 000 €", "10 000–30 000 €", "30 000–80 000 €", "Plus de 80 000 €"] },
      { id: "timing", title: "Quand souhaitez-vous démarrer ?", options: ["Ce mois-ci", "Ce trimestre", "Je compare"] },
      { id: "goal", title: "Qu'est-ce qui compte le plus ?", options: ["Prix", "Délai", "Qualité", "Clé en main"] },
    ],
    blankCalculatorLabel: "Estimation",
    blankLeadHeadline: "Où envoyer votre résultat ?",
    blankLeadSubheadline: "Un conseiller vous contactera avec la prochaine étape.",
    blankLeadCta: "Recevoir l'estimation",
    yesLabel: "Oui",
    noLabel: "Non",
    newQuestionTitle: "Nouvelle question",
    optionPlaceholderPrefix: "Option",
  },
  tr: {
    siteFallbackTitle: "Site",
    sitePaused: "Site duraklatıldı",
    siteUnpublished: "Site henüz yayınlanmadı",
    startCta: "Başla",
    logoAlt: "Logo",
    bonusSectionLabel: "Tamamlama bonusu",
    trustNoObligation: "Taahhütsüz",
    trustSecondaryB2B: "taahhütsüz",
    trustSecondaryRating: "müşteri yorumlarına göre",
    trustSecondaryDefault: "hesaplamasını aldı",
    microDurationSuffix: "45 sn sürer",
    questionForms: ["soru", "soru", "soru"],
    stepForms: ["adım", "adım", "adım"],
    stepOfTemplate: "Adım {current} / {total}",
    questionNumberTemplate: "Soru {n}",
    stepsLeftTemplate: "{steps} kaldı · ",
    lastStepPrefix: "Son adım · ",
    selectMultipleHint: "Bir veya daha fazla seçenek seçin",
    next: "İleri",
    back: "Geri",
    skip: "Atla",
    send: "Gönder",
    done: "Tamam",
    loading: "Yükleniyor…",
    submitting: "Gönderiliyor…",
    openAction: "Aç",
    downloadFile: "Dosyayı indir",
    openCatalog: "Kataloğu aç",
    openMessenger: "Mesajlaşmayı aç",
    closeAria: "Kapat",
    leadBonusPrefix: "Hesaplamanızla birlikte açılır: ",
    placeholderName: "Adınız",
    placeholderPhone: "Ülke koduyla telefon",
    placeholderEmail: "E-posta",
    validationNameRequired: "Lütfen adınızı girin.",
    validationPhoneRequired: "Lütfen geçerli bir telefon numarası girin.",
    validationEmailRequired: "Lütfen geçerli bir e-posta adresi girin.",
    validationFieldRequired: "Zorunlu alan.",
    submitError: "Gönderilemedi. Lütfen tekrar deneyin.",
    messengerPhone: "Arama",
    privacyDefault: "Butona tıklayarak iletişim bilgilerinizin işlenmesini kabul etmiş olursunuz.",
    fileDropHint: "Dosyayı buraya sürükleyin veya seçmek için tıklayın",
    fileInvalidFormat: "Bu dosya formatı desteklenmiyor.",
    fileTooLarge: "Dosya 10 MB sınırını aşıyor.",
    filePreviewOnly: "Dosya yükleme yayınlanan sayfada aktiftir.",
    fileUploadError: "Dosya yüklenemedi.",
    fileUploading: "Dosya yükleniyor…",
    fileRemoveAria: "Dosyayı kaldır",
    fileUpTo10Mb: "10 MB'a kadar",
    bytesUnit: "B",
    kbUnit: "KB",
    mbUnit: "MB",
    dateTomorrow: "Yarın",
    dateInWeek: "1 hafta içinde",
    dateThisMonth: "Bu ay",
    dateFrom: "Başlangıç",
    dateTo: "Bitiş",
    dateSelectPlaceholder: "Tarih seçin",
    dateAria: "Tarih",
    calculatingTitle: "Kişisel hesaplamanız hazırlanıyor…",
    calculatingSteps: [
      "Yanıtlarınız analiz ediliyor",
      "En uygun seçenekler eşleştiriliyor",
      "Hesaplama ve bonus hazırlanıyor",
    ],
    resultUnlocked: "Tam hesaplama açıldı",
    resultReady: "Hesaplama hazır",
    resultEyebrow: "Sonucunuz",
    resultLockBadge: "Tam hesaplama — mesajlaşmada",
    resultFootnote: "Ön hesaplamadır. Kesin koşullar talebinizden sonra netleştirilir.",
    millionShort: "Mn",
    billionShort: "Mr",
    resultSummaryProgram: "Program",
    resultSummaryLocked: "(talep öncesi gizli)",
    consultantLabel: "Uzman notu",
    consultantPlaceholder: "Sağ panelden uzman notu ekleyin…",
    consultantVideoHint: "İpucu",
    unmuteVideo: "Sesi aç",
    consultantDefaultRole: "Uzman",
    deliveryStatusMessenger: "Mesajlaşma uygulamasına gönderiliyor",
    deliveryStatusEmail: "E-posta ile gönderildi",
    deliveryStatusPage: "Erişim açıldı",
    deliveryEmailFallback: "Gelen kutunuzu veya spam klasörünü kontrol edin — hesaplama ve dosya gönderildi.",
    deliveryMessengerFallback: "Materyal seçtiğiniz mesajlaşma kanalına gönderiliyor.",
    thanksHeldMessenger: "Hesaplamanız sohbete gönderilmek üzere hazırlandı",
    thanksHeldEmail: "Hesaplamanız e-posta ile gönderildi",
    thanksHeldPage: "Tam hesaplamanız kaydedildi ve size ulaştırılıyor",
    thanksDefaultHeadline: "Talebiniz alındı",
    thanksDefaultSubheadline: "Yanıtlarınızı inceliyoruz, en kısa sürede yazacağız.",
    footerDocumentsAria: "Belgeler",
    footerDocumentEmpty: "Belge metni henüz eklenmedi.",
    footerDocumentFallbackLabel: "Belge",
    landingAssistantLabel: "AI Danışman",
    landingChatWelcomeFallback: "Neyi başlatmak istediğinizi paylaşın.",
    landingChatPlaceholder: "Mesaj yazın",
    landingChatError: "Yanıt verilemedi.",
    landingChatRetry: "Lütfen hedefinizi biraz daha netleştirin.",
    landingQuizSteps: [
      "Size nasıl hitap edelim?",
      "Şu an en önemli önceliğiniz nedir?",
      "Sonraki adımı nereye gönderelim?",
    ],
    landingQuizSuccessFallback: "Teşekkürler. Kısa sürede sizinle iletişime geçeceğiz.",
    landingDefaultPrimaryCta: "Mesaj gönder",
    blankQuizTitle: "Yeni Quiz",
    blankLandingTitle: "Yeni Landing",
    blankEyebrow: "2 dakika",
    blankSubheadline: "Birkaç kısa soruyu yanıtlayın, size özel ön hesaplamayı hemen paylaşalım.",
    blankBullets: [
      "**2 dakikada** net ön hesaplama",
      "Siz istemeden arama yapılmaz",
      "Karmaşa değil, somut rakamlar",
      "Gerçek uzman tarafından takip",
    ],
    blankGiftTitle: "Karar öncesi kontrol listesi",
    blankGiftSubtitle: "PDF · kısa özet",
    blankSteps: [
      { id: "budget", title: "Planladığınız bütçe nedir?", options: ["300 bin ₺ altı", "300–900 bin ₺", "900 bin–2 Mn ₺", "2 Mn ₺ üzeri"] },
      { id: "timing", title: "Ne zaman başlamayı planlıyorsunuz?", options: ["Bu ay", "Bu çeyrekte", "Sadece araştırıyorum"] },
      { id: "goal", title: "Sizin için en önemli kriter nedir?", options: ["Fiyat", "Süre", "Kalite", "Anahtar teslim"] },
    ],
    blankCalculatorLabel: "Tahmini tutar",
    blankLeadHeadline: "Sonucu nereye gönderelim?",
    blankLeadSubheadline: "Uzmanımız bir sonraki net adımla size ulaşacak.",
    blankLeadCta: "Hesaplamayı al",
    yesLabel: "Evet",
    noLabel: "Hayır",
    newQuestionTitle: "Yeni soru",
    optionPlaceholderPrefix: "Seçenek",
  },
  pl: {
    siteFallbackTitle: "Strona",
    sitePaused: "Strona jest wstrzymana",
    siteUnpublished: "Strona nie została jeszcze opublikowana",
    startCta: "Rozpocznij",
    logoAlt: "Logo",
    bonusSectionLabel: "Bonus po ukończeniu",
    trustNoObligation: "Bez zobowiązań",
    trustSecondaryB2B: "bez zobowiązań",
    trustSecondaryRating: "według opinii klientów",
    trustSecondaryDefault: "już otrzymało wycenę",
    microDurationSuffix: "zajmie 45 sek",
    questionForms: ["pytanie", "pytania", "pytań"],
    stepForms: ["krok", "kroki", "kroków"],
    stepOfTemplate: "Krok {current} z {total}",
    questionNumberTemplate: "Pytanie {n}",
    stepsLeftTemplate: "Jeszcze {steps} · ",
    lastStepPrefix: "Ostatni krok · ",
    selectMultipleHint: "Wybierz jedną lub kilka opcji",
    next: "Dalej",
    back: "Wstecz",
    skip: "Pomiń",
    send: "Wyślij",
    done: "Gotowe",
    loading: "Ładowanie…",
    submitting: "Wysyłanie…",
    openAction: "Otwórz",
    downloadFile: "Pobierz plik",
    openCatalog: "Otwórz katalog",
    openMessenger: "Otwórz komunikator",
    closeAria: "Zamknij",
    leadBonusPrefix: "Odblokujesz wraz z wyceną: ",
    placeholderName: "Imię",
    placeholderPhone: "Telefon z kodem kraju",
    placeholderEmail: "E-mail",
    validationNameRequired: "Podaj swoje imię.",
    validationPhoneRequired: "Wpisz poprawny numer telefonu.",
    validationEmailRequired: "Wpisz poprawny adres e-mail.",
    validationFieldRequired: "Pole wymagane.",
    submitError: "Nie udało się wysłać. Spróbuj ponownie.",
    messengerPhone: "Telefon",
    privacyDefault: "Klikając przycisk, wyrażasz zgodę na przetwarzanie danych kontaktowych.",
    fileDropHint: "Przeciągnij plik tutaj lub kliknij, aby wybrać",
    fileInvalidFormat: "Ten format pliku nie jest obsługiwany.",
    fileTooLarge: "Plik przekracza limit 10 MB.",
    filePreviewOnly: "Przesyłanie plików działa na opublikowanej stronie.",
    fileUploadError: "Nie udało się przesłać pliku.",
    fileUploading: "Przesyłanie pliku…",
    fileRemoveAria: "Usuń plik",
    fileUpTo10Mb: "do 10 MB",
    bytesUnit: "B",
    kbUnit: "KB",
    mbUnit: "MB",
    dateTomorrow: "Jutro",
    dateInWeek: "Za tydzień",
    dateThisMonth: "W tym miesiącu",
    dateFrom: "Od",
    dateTo: "Do",
    dateSelectPlaceholder: "Wybierz datę",
    dateAria: "Data",
    calculatingTitle: "Przygotowujemy Twoją spersonalizowaną wycenę…",
    calculatingSteps: [
      "Analizujemy Twoje odpowiedzi",
      "Dobieramy najlepsze opcje",
      "Przygotowujemy wycenę i bonus",
    ],
    resultUnlocked: "Pełna wycena odblokowana",
    resultReady: "Wycena gotowa",
    resultEyebrow: "Twój wynik",
    resultLockBadge: "Pełna wycena — w komunikatorze",
    resultFootnote: "Wstępna wycena. Dokładne warunki potwierdzimy po zgłoszeniu.",
    millionShort: "mln",
    billionShort: "mld",
    resultSummaryProgram: "Program",
    resultSummaryLocked: "(ukryte do wysłania zgłoszenia)",
    consultantLabel: "Komentarz eksperta",
    consultantPlaceholder: "Dodaj komentarz eksperta w panelu po prawej…",
    consultantVideoHint: "Wskazówka",
    unmuteVideo: "Włącz dźwięk",
    consultantDefaultRole: "Ekspert",
    deliveryStatusMessenger: "Wysyłamy do komunikatora",
    deliveryStatusEmail: "Wysłano na e-mail",
    deliveryStatusPage: "Dostęp odblokowany",
    deliveryEmailFallback: "Sprawdź skrzynkę odbiorczą lub folder spam — wysłaliśmy wycenę i plik.",
    deliveryMessengerFallback: "Materiał zostanie wysłany w wybranym komunikatorze.",
    thanksHeldMessenger: "Wycena jest gotowa do wysłania na czat",
    thanksHeldEmail: "Wycena została wysłana na e-mail",
    thanksHeldPage: "Pełna wycena została zapisana i jest w drodze",
    thanksDefaultHeadline: "Zgłoszenie przyjęte",
    thanksDefaultSubheadline: "Już analizujemy odpowiedzi i wkrótce się odezwiemy.",
    footerDocumentsAria: "Dokumenty",
    footerDocumentEmpty: "Treść dokumentu nie została jeszcze dodana.",
    footerDocumentFallbackLabel: "Dokument",
    landingAssistantLabel: "Konsultant AI",
    landingChatWelcomeFallback: "Napisz, co chcesz uruchomić.",
    landingChatPlaceholder: "Napisz wiadomość",
    landingChatError: "Nie udało się odpowiedzieć.",
    landingChatRetry: "Doprecyzuj proszę swoje pytanie.",
    landingQuizSteps: [
      "Jak się do Ciebie zwracać?",
      "Jaki cel jest teraz najważniejszy?",
      "Dokąd wysłać kolejny krok?",
    ],
    landingQuizSuccessFallback: "Dziękujemy. Jesteśmy już w kontakcie.",
    landingDefaultPrimaryCta: "Napisz",
    blankQuizTitle: "Nowy quiz",
    blankLandingTitle: "Nowy landing",
    blankEyebrow: "2 minuty",
    blankSubheadline: "Odpowiedz na kilka pytań, aby otrzymać orientacyjną wycenę.",
    blankBullets: [
      "Wycena **w 2 minuty**",
      "Bez telefonów, dopóki sam nie poprosisz",
      "Konkretne liczby zamiast ogólników",
      "Kontakt ze strony żywego opiekuna",
    ],
    blankGiftTitle: "Checklista przed decyzją",
    blankGiftSubtitle: "PDF · krótkie zestawienie",
    blankSteps: [
      { id: "budget", title: "Jaki budżet rozważasz?", options: ["Do 30 tys. zł", "30–100 tys. zł", "100–300 tys. zł", "Powyżej 300 tys. zł"] },
      { id: "timing", title: "Kiedy planujesz start?", options: ["W tym miesiącu", "W tym kwartale", "Na razie porównuję"] },
      { id: "goal", title: "Co jest dla Ciebie najważniejsze?", options: ["Cena", "Termin", "Jakość", "Pod klucz"] },
    ],
    blankCalculatorLabel: "Orientacja",
    blankLeadHeadline: "Dokąd wysłać wynik?",
    blankLeadSubheadline: "Opiekun odezwie się z konkretnym kolejnym krokiem.",
    blankLeadCta: "Odbierz wycenę",
    yesLabel: "Tak",
    noLabel: "Nie",
    newQuestionTitle: "Nowe pytanie",
    optionPlaceholderPrefix: "Opcja",
  },
  it: {
    siteFallbackTitle: "Sito",
    sitePaused: "Il sito è in pausa",
    siteUnpublished: "Il sito non è ancora pubblicato",
    startCta: "Inizia",
    logoAlt: "Logo",
    bonusSectionLabel: "Bonus al termine",
    trustNoObligation: "Senza impegno",
    trustSecondaryB2B: "senza impegno",
    trustSecondaryRating: "dalle recensioni dei clienti",
    trustSecondaryDefault: "hanno già ricevuto la stima",
    microDurationSuffix: "richiede 45 sec",
    questionForms: ["domanda", "domande", "domande"],
    stepForms: ["passaggio", "passaggi", "passaggi"],
    stepOfTemplate: "Passaggio {current} di {total}",
    questionNumberTemplate: "Domanda {n}",
    stepsLeftTemplate: "Mancano {steps} · ",
    lastStepPrefix: "Ultimo passaggio · ",
    selectMultipleHint: "Seleziona una o più opzioni",
    next: "Avanti",
    back: "Indietro",
    skip: "Salta",
    send: "Invia",
    done: "Fatto",
    loading: "Caricamento…",
    submitting: "Invio…",
    openAction: "Apri",
    downloadFile: "Scarica file",
    openCatalog: "Apri catalogo",
    openMessenger: "Apri messaggistica",
    closeAria: "Chiudi",
    leadBonusPrefix: "Sbloccato con la tua stima: ",
    placeholderName: "Il tuo nome",
    placeholderPhone: "Telefono con prefisso internazionale",
    placeholderEmail: "Email",
    validationNameRequired: "Inserisci il tuo nome.",
    validationPhoneRequired: "Inserisci un numero di telefono valido.",
    validationEmailRequired: "Inserisci un indirizzo email valido.",
    validationFieldRequired: "Campo obbligatorio.",
    submitError: "Invio non riuscito. Riprova.",
    messengerPhone: "Chiamata",
    privacyDefault: "Cliccando il pulsante accetti il trattamento dei tuoi dati di contatto.",
    fileDropHint: "Trascina un file qui o clicca per selezionarlo",
    fileInvalidFormat: "Questo formato non è supportato.",
    fileTooLarge: "Il file supera i 10 MB.",
    filePreviewOnly: "Il caricamento sarà disponibile sulla pagina pubblicata.",
    fileUploadError: "Impossibile caricare il file.",
    fileUploading: "Caricamento file…",
    fileRemoveAria: "Rimuovi file",
    fileUpTo10Mb: "fino a 10 MB",
    bytesUnit: "B",
    kbUnit: "KB",
    mbUnit: "MB",
    dateTomorrow: "Domani",
    dateInWeek: "Tra una settimana",
    dateThisMonth: "Questo mese",
    dateFrom: "Da",
    dateTo: "A",
    dateSelectPlaceholder: "Seleziona una data",
    dateAria: "Data",
    calculatingTitle: "Stiamo preparando la tua stima personalizzata…",
    calculatingSteps: [
      "Analizziamo le tue risposte",
      "Selezioniamo le opzioni migliori",
      "Generiamo stima e bonus",
    ],
    resultUnlocked: "Stima completa sbloccata",
    resultReady: "Stima pronta",
    resultEyebrow: "Il tuo risultato",
    resultLockBadge: "Stima completa — in chat",
    resultFootnote: "Stima preliminare. Confermeremo le condizioni esatte dopo la richiesta.",
    millionShort: "M",
    billionShort: "Mld",
    resultSummaryProgram: "Programma",
    resultSummaryLocked: "(nascosto fino alla richiesta)",
    consultantLabel: "Nota dell'esperto",
    consultantPlaceholder: "Aggiungi una nota dell'esperto nel pannello a destra…",
    consultantVideoHint: "Consiglio",
    unmuteVideo: "Attiva audio",
    consultantDefaultRole: "Esperto",
    deliveryStatusMessenger: "Invio su messaggistica",
    deliveryStatusEmail: "Inviato via email",
    deliveryStatusPage: "Accesso sbloccato",
    deliveryEmailFallback: "Controlla posta in arrivo o spam — abbiamo inviato stima e file.",
    deliveryMessengerFallback: "Il materiale verrà inviato sul canale scelto.",
    thanksHeldMessenger: "La stima è pronta per essere inviata in chat",
    thanksHeldEmail: "La stima è stata inviata via email",
    thanksHeldPage: "La stima completa è registrata ed è in arrivo",
    thanksDefaultHeadline: "Richiesta ricevuta",
    thanksDefaultSubheadline: "Stiamo già esaminando le risposte e ti scriveremo presto.",
    footerDocumentsAria: "Documenti",
    footerDocumentEmpty: "Il testo del documento non è ancora stato aggiunto.",
    footerDocumentFallbackLabel: "Documento",
    landingAssistantLabel: "Consulente IA",
    landingChatWelcomeFallback: "Raccontaci cosa vuoi lanciare.",
    landingChatPlaceholder: "Scrivi un messaggio",
    landingChatError: "Impossibile rispondere.",
    landingChatRetry: "Puoi chiarire meglio la tua esigenza?",
    landingQuizSteps: [
      "Come ti chiami?",
      "Qual è la tua priorità principale ora?",
      "Dove possiamo inviarti il prossimo passo?",
    ],
    landingQuizSuccessFallback: "Grazie. Ti contatteremo a breve.",
    landingDefaultPrimaryCta: "Scrivici",
    blankQuizTitle: "Nuovo quiz",
    blankLandingTitle: "Nuova landing",
    blankEyebrow: "2 minuti",
    blankSubheadline: "Rispondi a poche domande per ottenere una stima chiara.",
    blankBullets: [
      "Stima **in 2 minuti**",
      "Nessuna chiamata se non la richiedi",
      "Numeri concreti, zero fuffa",
      "Ti risponde uno specialista reale",
    ],
    blankGiftTitle: "Checklist prima di decidere",
    blankGiftSubtitle: "PDF · guida rapida",
    blankSteps: [
      { id: "budget", title: "Che budget stai considerando?", options: ["Fino a 10.000 €", "10.000–30.000 €", "30.000–80.000 €", "Oltre 80.000 €"] },
      { id: "timing", title: "Quando pensi di iniziare?", options: ["Questo mese", "Questo trimestre", "Sto confrontando"] },
      { id: "goal", title: "Cosa conta di più per te?", options: ["Prezzo", "Tempistiche", "Qualità", "Chiavi in mano"] },
    ],
    blankCalculatorLabel: "Stima",
    blankLeadHeadline: "Dove inviamo il risultato?",
    blankLeadSubheadline: "Uno specialista ti scriverà con il prossimo passo concreto.",
    blankLeadCta: "Ricevi la stima",
    yesLabel: "Sì",
    noLabel: "No",
    newQuestionTitle: "Nuova domanda",
    optionPlaceholderPrefix: "Opzione",
  },
};

export function getSiteDictionary(language?: unknown): SiteDictionary {
  return SITE_DICTIONARIES[normalizeSiteLanguage(language)];
}

function selectPluralForm(count: number, forms: PluralTriple, language: SiteLanguage): string {
  const abs = Math.abs(Math.trunc(count));
  if (language === "ru" || language === "uk") {
    const mod10 = abs % 10;
    const mod100 = abs % 100;
    if (mod10 === 1 && mod100 !== 11) return forms[0];
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return forms[1];
    return forms[2];
  }
  if (language === "pl") {
    if (abs === 1) return forms[0];
    const mod10 = abs % 10;
    const mod100 = abs % 100;
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return forms[1];
    return forms[2];
  }
  if (language === "ka" || language === "tr") {
    return forms[0];
  }
  // en, de, es, fr, it
  return abs === 1 ? forms[0] : forms[1];
}

export function formatQuestionCount(count: number, language?: unknown): string {
  const lang = normalizeSiteLanguage(language);
  const dict = getSiteDictionary(lang);
  return `${count} ${selectPluralForm(count, dict.questionForms, lang)}`;
}

export function formatStepsLeft(count: number, language?: unknown): string {
  const lang = normalizeSiteLanguage(language);
  const dict = getSiteDictionary(lang);
  return `${count} ${selectPluralForm(count, dict.stepForms, lang)}`;
}

export function formatStepsLeftPrefix(count: number, language?: unknown): string {
  const lang = normalizeSiteLanguage(language);
  const dict = getSiteDictionary(lang);
  return dict.stepsLeftTemplate.replace("{steps}", formatStepsLeft(count, lang));
}

export function formatStepOfTotal(current: number, total: number, language?: unknown): string {
  const dict = getSiteDictionary(language);
  return dict.stepOfTemplate.replace("{current}", String(current)).replace("{total}", String(total));
}

export function formatQuestionNumber(n: number, language?: unknown): string {
  const dict = getSiteDictionary(language);
  return dict.questionNumberTemplate.replace("{n}", String(n));
}

export function formatQuizMicroText(count: number, language?: unknown): string {
  const lang = normalizeSiteLanguage(language);
  const dict = getSiteDictionary(lang);
  return `${formatQuestionCount(count, lang)} · ${dict.microDurationSuffix}`;
}

const QUESTION_PHRASE_PATTERN = /\d+\s+(?:вопрос(?:а|ов)?|questions?|კითხვა|питан(?:ня|ь)|Fragen?|preguntas?|soru|pyta(?:nie|nia|ń)|domand(?:a|e))/i;

export function replaceMicroQuestionCount(text: string, count: number, language?: unknown): string {
  const lang = normalizeSiteLanguage(language);
  const replacement = formatQuestionCount(count, lang);
  if (QUESTION_PHRASE_PATTERN.test(text)) {
    return text.replace(QUESTION_PHRASE_PATTERN, replacement);
  }
  return text;
}

export function formatLocalizedBytes(size: number, language?: unknown): string {
  const dict = getSiteDictionary(language);
  if (size < 1024) return `${size} ${dict.bytesUnit}`;
  if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))} ${dict.kbUnit}`;
  const mb = size / (1024 * 1024);
  return `${mb.toFixed(mb >= 10 ? 0 : 1).replace(".0", "")} ${dict.mbUnit}`;
}

export function formatLocalizedDate(iso: string, language?: unknown): string {
  const [yearStr, monthStr, dayStr] = iso.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) return iso;
  const lang = normalizeSiteLanguage(language);
  if (lang === "en") {
    return `${String(month).padStart(2, "0")}/${String(day).padStart(2, "0")}/${year}`;
  }
  return `${String(day).padStart(2, "0")}.${String(month).padStart(2, "0")}.${year}`;
}

export function formatLocalizedFileSpec(accept: "any" | "images" | "documents", language?: unknown): string {
  const dict = getSiteDictionary(language);
  if (accept === "images") return `JPG, PNG, WEBP · ${dict.fileUpTo10Mb}`;
  if (accept === "documents") return `PDF, DOC, XLS · ${dict.fileUpTo10Mb}`;
  return `PDF, DOC, JPG, PNG · ${dict.fileUpTo10Mb}`;
}

const LATIN_STOPWORDS: Record<Exclude<SiteLanguage, "ru" | "uk" | "ka">, RegExp> = {
  de: /\b(und|für|mit|oder|der|die|das|ein|eine|ihr|ihre|wohnung|haus|kosten|rechner|immobilien)\b/gi,
  es: /\b(para|con|los|las|una|unos|sobre|presupuesto|casa|servicio|negocio|clientes)\b/gi,
  fr: /\b(pour|avec|les|des|une|votre|vous|devis|maison|projet|entreprise|calcul)\b/gi,
  tr: /\b(için|ile|bir|veya|nasıl|nedir|bütçe|müşteri|hizmet|teklif|hesaplama)\b/gi,
  pl: /\b(dla|oraz|jak|czy|jaki|koszt|wycena|budżet|usługi|klient|remont)\b/gi,
  it: /\b(per|con|gli|una|uno|vostro|preventivo|casa|servizio|clienti|calcolo)\b/gi,
  en: /\b(the|and|for|with|your|from|get|how|what|quiz|landing|estimate|calculate|lead|business|real|estate)\b/gi,
};

/**
 * Определяет язык текста промпта, если пользователь явно не выбрал язык вручную.
 * Для коротких или неоднозначных строк возвращает null (сохраняется текущий выбор/дефолт `ru`).
 */
export function detectPromptLanguage(prompt: string): SiteLanguage | null {
  const trimmed = prompt.trim();
  if (!trimmed) return null;

  if (/[\u10A0-\u10FF]/.test(trimmed)) return "ka";

  const cyrillic = trimmed.match(/[\u0400-\u04FF]/g)?.length ?? 0;
  if (cyrillic >= 3) {
    if (/[іїєґІЇЄҐ]/.test(trimmed)) return "uk";
    return "ru";
  }

  const latin = trimmed.match(/[A-Za-zÀ-ÖØ-öø-ÿĀ-žİıŞşĞğ]/g)?.length ?? 0;
  if (latin < 8) return null;

  if (/[ğĞşŞıİçÇöÖüÜ]/.test(trimmed) && /[ğĞşŞıİ]/.test(trimmed)) return "tr";
  if (/[ąĄćĆęĘłŁńŃóÓśŚźŹżŻ]/.test(trimmed) && /[ąĄćĆęĘłŁńŃśŚźŹżŻ]/.test(trimmed)) return "pl";
  if (/[ßäöüÄÖÜ]/.test(trimmed) && /ß/.test(trimmed)) return "de";
  if (/[ñÑ¿¡]/.test(trimmed)) return "es";
  if (/[àâçéèêëîïôùûüÿœæ]/i.test(trimmed) && !/[äöüß]/i.test(trimmed)) {
    const itHits = trimmed.match(LATIN_STOPWORDS.it)?.length ?? 0;
    const frHits = trimmed.match(LATIN_STOPWORDS.fr)?.length ?? 0;
    return itHits > frHits ? "it" : "fr";
  }

  let best: SiteLanguage | null = null;
  let bestScore = 0;
  for (const code of ["de", "es", "fr", "tr", "pl", "it", "en"] as const) {
    const hits = trimmed.match(LATIN_STOPWORDS[code])?.length ?? 0;
    if (hits > bestScore) {
      bestScore = hits;
      best = code;
    }
  }
  if (best && bestScore >= 1) return best;
  if (latin >= 14) return "en";
  return null;
}
