export const DEMO_LANGUAGE_CODES = [
  "en",
  "ru",
  "de",
  "es",
  "pl",
  "sk",
  "cs",
  "ka",
  "pt",
  "it",
  "fr",
  "lt",
  "tr",
  "ar",
] as const;

export type DemoLanguageCode = (typeof DEMO_LANGUAGE_CODES)[number];

export type DemoTextDirection = "ltr" | "rtl";

export type DemoLanguageOption = {
  code: DemoLanguageCode;
  shortCode: string;
  nativeName: string;
  englishName: string;
  dir: DemoTextDirection;
  bcp47: string;
};

export const DEMO_LANGUAGES: readonly DemoLanguageOption[] = [
  { code: "en", shortCode: "EN", nativeName: "English", englishName: "English", dir: "ltr", bcp47: "en-US" },
  { code: "ru", shortCode: "RU", nativeName: "Русский", englishName: "Russian", dir: "ltr", bcp47: "ru-RU" },
  { code: "de", shortCode: "DE", nativeName: "Deutsch", englishName: "German", dir: "ltr", bcp47: "de-DE" },
  { code: "es", shortCode: "ES", nativeName: "Español", englishName: "Spanish", dir: "ltr", bcp47: "es-ES" },
  { code: "pl", shortCode: "PL", nativeName: "Polski", englishName: "Polish", dir: "ltr", bcp47: "pl-PL" },
  { code: "sk", shortCode: "SK", nativeName: "Slovenčina", englishName: "Slovak", dir: "ltr", bcp47: "sk-SK" },
  { code: "cs", shortCode: "CS", nativeName: "Čeština", englishName: "Czech", dir: "ltr", bcp47: "cs-CZ" },
  { code: "ka", shortCode: "KA", nativeName: "ქართული", englishName: "Georgian", dir: "ltr", bcp47: "ka-GE" },
  { code: "pt", shortCode: "PT", nativeName: "Português", englishName: "Portuguese", dir: "ltr", bcp47: "pt-PT" },
  { code: "it", shortCode: "IT", nativeName: "Italiano", englishName: "Italian", dir: "ltr", bcp47: "it-IT" },
  { code: "fr", shortCode: "FR", nativeName: "Français", englishName: "French", dir: "ltr", bcp47: "fr-FR" },
  { code: "lt", shortCode: "LT", nativeName: "Lietuvių", englishName: "Lithuanian", dir: "ltr", bcp47: "lt-LT" },
  { code: "tr", shortCode: "TR", nativeName: "Türkçe", englishName: "Turkish", dir: "ltr", bcp47: "tr-TR" },
  { code: "ar", shortCode: "AR", nativeName: "العربية", englishName: "Arabic", dir: "rtl", bcp47: "ar-SA" },
] as const;

export const DEFAULT_DEMO_LANGUAGE: DemoLanguageCode = "en";

const DEMO_LANGUAGE_SET = new Set<string>(DEMO_LANGUAGE_CODES);
const DEMO_LANGUAGE_BY_CODE = new Map<DemoLanguageCode, DemoLanguageOption>(
  DEMO_LANGUAGES.map((item) => [item.code, item]),
);

const DEMO_LANGUAGE_ALIASES: Readonly<Record<string, DemoLanguageCode>> = {
  cz: "cs",
  ge: "ka",
  eng: "en",
  rus: "ru",
  deu: "de",
  ger: "de",
  spa: "es",
  pol: "pl",
  slk: "sk",
  slo: "sk",
  ces: "cs",
  cze: "cs",
  kat: "ka",
  geo: "ka",
  por: "pt",
  ita: "it",
  fra: "fr",
  fre: "fr",
  lit: "lt",
  tur: "tr",
  ara: "ar",
};

export function isDemoLanguageCode(value: unknown): value is DemoLanguageCode {
  return typeof value === "string" && DEMO_LANGUAGE_SET.has(value);
}

export function getDemoLanguageOption(code: DemoLanguageCode): DemoLanguageOption {
  return DEMO_LANGUAGE_BY_CODE.get(code) ?? DEMO_LANGUAGES[0]!;
}

export function getDemoDirection(code: DemoLanguageCode): DemoTextDirection {
  return getDemoLanguageOption(code).dir;
}

/**
 * Нормализует параметр `?lang=` из URL или тела запроса.
 * Поддерживает регистронезависимость, региональные теги (`en-US`, `pt_BR`) и алиасы (`cz` → `cs`, `ge` → `ka`).
 * Возвращает `null` для неизвестных или неподдерживаемых кодов (например, `ua`, `uk`).
 */
export function parseDemoLangParam(raw: unknown): DemoLanguageCode | null {
  const candidate = Array.isArray(raw)
    ? raw.find((item): item is string => typeof item === "string" && item.trim().length > 0)
    : raw;

  if (typeof candidate !== "string") return null;
  const trimmed = candidate.trim().toLowerCase();
  if (!trimmed) return null;

  if (isDemoLanguageCode(trimmed)) return trimmed;
  if (trimmed in DEMO_LANGUAGE_ALIASES) return DEMO_LANGUAGE_ALIASES[trimmed]!;

  const primary = trimmed.split(/[-_]/)[0]?.trim() ?? "";
  if (!primary) return null;

  if (isDemoLanguageCode(primary)) return primary;
  if (primary in DEMO_LANGUAGE_ALIASES) return DEMO_LANGUAGE_ALIASES[primary]!;

  return null;
}

/** Выбирает первый поддерживаемый язык из заголовка `Accept-Language`. */
export function resolveDemoLangFromAcceptLanguage(header: string | null | undefined): DemoLanguageCode | null {
  if (!header || typeof header !== "string") return null;
  const candidates = header
    .split(",")
    .map((part) => {
      const [tagPart, ...params] = part.split(";");
      const qParam = params.find((p) => p.trim().startsWith("q="));
      const q = qParam ? Number(qParam.trim().slice(2)) : 1;
      return {
        tag: tagPart?.trim() ?? "",
        q: Number.isFinite(q) ? q : 0,
      };
    })
    .filter((item) => item.tag && item.tag !== "*" && item.q > 0)
    .sort((a, b) => b.q - a.q);

  for (const item of candidates) {
    const parsed = parseDemoLangParam(item.tag);
    if (parsed) return parsed;
  }
  return null;
}

export type DemoUiDictionary = {
  defaultBrandTitle: string;
  pageTitleSuffix: string;
  logoAltFallback: string;
  languagePickerTitle: string;
  languagePickerSubtitle: string;
  changeLanguageAriaLabel: string;
  closeLanguageMenuLabel: string;
  speaksAnyLanguage: string;
  inputPlaceholder: string;
  inputAriaLabel: string;
  sendAriaLabel: string;
  micTapHint: string;
  sphereStartAriaLabel: string;
  sphereInterruptAriaLabel: string;
  sphereActiveAriaLabel: string;
  statusConnecting: string;
  statusListening: string;
  statusThinking: string;
  statusSpeaking: string;
  statusEndedIdle: string;
  micLabelIdle: string;
  micLabelConnecting: string;
  micLabelActive: string;
  micLabelPaused: string;
  micLabelDenied: string;
  errorMicDenied: string;
  errorBrowserUnsupported: string;
  errorSessionFailed: string;
  errorSessionLimitReached: string;
  errorSttFailed: string;
  errorChatFailed: string;
  errorStreamTimeout: string;
  unavailableNotFoundTitle: string;
  unavailableNotFoundSubtitle: string;
  unavailableDisabledTitle: string;
  unavailableDisabledSubtitle: string;
  unavailableExpiredTitle: string;
  unavailableExpiredSubtitle: string;
  unavailableLimitReachedTitle: string;
  unavailableLimitReachedSubtitle: string;
};

export const DEMO_UI_DICTIONARIES: Record<DemoLanguageCode, DemoUiDictionary> = {
  en: {
    defaultBrandTitle: "Voice AI Agent Demo",
    pageTitleSuffix: "Voice AI Agent",
    logoAltFallback: "Company logo",
    languagePickerTitle: "Choose your language",
    languagePickerSubtitle: "Select a language to start the voice demo",
    changeLanguageAriaLabel: "Change language",
    closeLanguageMenuLabel: "Close language selector",
    speaksAnyLanguage: "I speak any language",
    inputPlaceholder: "Ask anything…",
    inputAriaLabel: "Message to agent",
    sendAriaLabel: "Send",
    micTapHint: "Tap to start speaking",
    sphereStartAriaLabel: "Start voice conversation",
    sphereInterruptAriaLabel: "Interrupt agent and start speaking",
    sphereActiveAriaLabel: "Voice assistant sphere",
    statusConnecting: "Connecting…",
    statusListening: "Listening…",
    statusThinking: "Thinking…",
    statusSpeaking: "Speaking…",
    statusEndedIdle: "Conversation ended due to silence. Tap the microphone to continue.",
    micLabelIdle: "Tap to speak",
    micLabelConnecting: "Connecting microphone…",
    micLabelActive: "Microphone on — tap to pause",
    micLabelPaused: "Microphone paused — tap to resume",
    micLabelDenied: "Microphone access unavailable",
    errorMicDenied: "Microphone access denied. Please allow it in your browser settings.",
    errorBrowserUnsupported: "Voice input is unavailable in this browser — use Chrome, Edge, or Safari, or type a message.",
    errorSessionFailed: "Failed to start the voice session.",
    errorSessionLimitReached: "Demo call time limit has been reached.",
    errorSttFailed: "Could not recognize speech.",
    errorChatFailed: "Failed to get a response from the agent.",
    errorStreamTimeout: "Response stream timed out.",
    unavailableNotFoundTitle: "Demo link not found",
    unavailableNotFoundSubtitle: "Check the address or request an up-to-date link from the agent owner.",
    unavailableDisabledTitle: "Public demo is disabled",
    unavailableDisabledSubtitle: "The owner has temporarily closed access to this demo page.",
    unavailableExpiredTitle: "Demo link has expired",
    unavailableExpiredSubtitle: "Contact the company representative or STRIKE manager for a new link.",
    unavailableLimitReachedTitle: "Demo time limit reached",
    unavailableLimitReachedSubtitle: "The allocated demo minutes for this link have been used.",
  },
  ru: {
    defaultBrandTitle: "Демо голосового ИИ-агента",
    pageTitleSuffix: "Голосовой ИИ-агент",
    logoAltFallback: "Логотип компании",
    languagePickerTitle: "Choose your language",
    languagePickerSubtitle: "Выберите язык для начала голосового диалога",
    changeLanguageAriaLabel: "Сменить язык",
    closeLanguageMenuLabel: "Закрыть выбор языка",
    speaksAnyLanguage: "Говорю на любом языке",
    inputPlaceholder: "Спросите о чём угодно…",
    inputAriaLabel: "Сообщение агенту",
    sendAriaLabel: "Отправить",
    micTapHint: "Нажмите, чтобы начать диалог",
    sphereStartAriaLabel: "Начать голосовой диалог",
    sphereInterruptAriaLabel: "Перебить агента и начать говорить",
    sphereActiveAriaLabel: "Сфера голосового ассистента",
    statusConnecting: "Подключаю…",
    statusListening: "Слушаю…",
    statusThinking: "Думаю…",
    statusSpeaking: "Говорю…",
    statusEndedIdle: "Разговор завершён из-за тишины. Нажмите на микрофон, чтобы продолжить.",
    micLabelIdle: "Нажмите, чтобы говорить",
    micLabelConnecting: "Подключаю микрофон…",
    micLabelActive: "Микрофон включён — нажмите, чтобы поставить на паузу",
    micLabelPaused: "Микрофон на паузе — нажмите, чтобы включить",
    micLabelDenied: "Нет доступа к микрофону",
    errorMicDenied: "Доступ к микрофону запрещён. Разрешите его в настройках браузера.",
    errorBrowserUnsupported: "Голосовой ввод недоступен в этом браузере — используйте Chrome, Edge или Safari, либо пишите текстом.",
    errorSessionFailed: "Не удалось запустить демо-сессию.",
    errorSessionLimitReached: "Лимит времени демо-звонка исчерпан.",
    errorSttFailed: "Не удалось распознать речь.",
    errorChatFailed: "Не удалось получить ответ агента.",
    errorStreamTimeout: "Превышено время ожидания потока ответа.",
    unavailableNotFoundTitle: "Демо-ссылка не найдена",
    unavailableNotFoundSubtitle: "Проверьте адрес или запросите актуальную ссылку у владельца агента.",
    unavailableDisabledTitle: "Публичное демо отключено",
    unavailableDisabledSubtitle: "Владелец временно закрыл доступ к этой демонстрационной странице.",
    unavailableExpiredTitle: "Срок действия демо-ссылки истёк",
    unavailableExpiredSubtitle: "Обратитесь к представителю компании или менеджеру STRIKE, чтобы получить новую ссылку.",
    unavailableLimitReachedTitle: "Лимит времени этого демо исчерпан",
    unavailableLimitReachedSubtitle: "Отведённый лимит демонстрационных минут для этой ссылки завершён.",
  },
  de: {
    defaultBrandTitle: "Sprach-KI-Agent Demo",
    pageTitleSuffix: "Sprach-KI-Agent",
    logoAltFallback: "Firmenlogo",
    languagePickerTitle: "Choose your language",
    languagePickerSubtitle: "Wählen Sie Ihre Sprache für das Sprachdemo",
    changeLanguageAriaLabel: "Sprache ändern",
    closeLanguageMenuLabel: "Sprachauswahl schließen",
    speaksAnyLanguage: "Ich spreche jede Sprache",
    inputPlaceholder: "Fragen Sie mich alles…",
    inputAriaLabel: "Nachricht an den Agenten",
    sendAriaLabel: "Senden",
    micTapHint: "Tippen, um das Gespräch zu starten",
    sphereStartAriaLabel: "Sprachgespräch starten",
    sphereInterruptAriaLabel: "Agenten unterbrechen und sprechen",
    sphereActiveAriaLabel: "Sphäre des Sprachassistenten",
    statusConnecting: "Verbindung wird hergestellt…",
    statusListening: "Ich höre zu…",
    statusThinking: "Ich denke nach…",
    statusSpeaking: "Ich spreche…",
    statusEndedIdle: "Das Gespräch wurde wegen Stille beendet. Tippen Sie auf das Mikrofon, um fortzufahren.",
    micLabelIdle: "Tippen zum Sprechen",
    micLabelConnecting: "Mikrofon wird verbunden…",
    micLabelActive: "Mikrofon aktiv — tippen zum Pausieren",
    micLabelPaused: "Mikrofon pausiert — tippen zum Fortsetzen",
    micLabelDenied: "Kein Mikrofonzugriff",
    errorMicDenied: "Mikrofonzugriff verweigert. Bitte erlauben Sie ihn in den Browsereinstellungen.",
    errorBrowserUnsupported: "Spracheingabe wird in diesem Browser nicht unterstützt — nutzen Sie Chrome, Edge oder Safari oder schreiben Sie Text.",
    errorSessionFailed: "Sprachsitzung konnte nicht gestartet werden.",
    errorSessionLimitReached: "Das Zeitlimit für diesen Demo-Anruf wurde erreicht.",
    errorSttFailed: "Sprache konnte nicht erkannt werden.",
    errorChatFailed: "Antwort des Agenten konnte nicht abgerufen werden.",
    errorStreamTimeout: "Zeitüberschreitung beim Antwort-Stream.",
    unavailableNotFoundTitle: "Demo-Link nicht gefunden",
    unavailableNotFoundSubtitle: "Prüfen Sie die Adresse oder fordern Sie einen aktuellen Link beim Besitzer an.",
    unavailableDisabledTitle: "Öffentliche Demo deaktiviert",
    unavailableDisabledSubtitle: "Der Besitzer hat den Zugriff auf diese Demo-Seite vorübergehend geschlossen.",
    unavailableExpiredTitle: "Demo-Link ist abgelaufen",
    unavailableExpiredSubtitle: "Wenden Sie sich an den Unternehmensvertreter oder STRIKE-Manager für einen neuen Link.",
    unavailableLimitReachedTitle: "Zeitlimit dieser Demo erreicht",
    unavailableLimitReachedSubtitle: "Das zugewiesene Minutenkontingent für diesen Demo-Link ist aufgebraucht.",
  },
  es: {
    defaultBrandTitle: "Demo de Agente de Voz IA",
    pageTitleSuffix: "Agente de Voz IA",
    logoAltFallback: "Logotipo de la empresa",
    languagePickerTitle: "Choose your language",
    languagePickerSubtitle: "Elige tu idioma para iniciar la demostración",
    changeLanguageAriaLabel: "Cambiar idioma",
    closeLanguageMenuLabel: "Cerrar selector de idioma",
    speaksAnyLanguage: "Hablo cualquier idioma",
    inputPlaceholder: "Pregunta lo que quieras…",
    inputAriaLabel: "Mensaje para el agente",
    sendAriaLabel: "Enviar",
    micTapHint: "Pulsa para iniciar la conversación",
    sphereStartAriaLabel: "Iniciar conversación de voz",
    sphereInterruptAriaLabel: "Interrumpir al agente y hablar",
    sphereActiveAriaLabel: "Esfera del asistente de voz",
    statusConnecting: "Conectando…",
    statusListening: "Escuchando…",
    statusThinking: "Pensando…",
    statusSpeaking: "Hablando…",
    statusEndedIdle: "La conversación finalizó por silencio. Pulsa el micrófono para continuar.",
    micLabelIdle: "Pulsa para hablar",
    micLabelConnecting: "Conectando micrófono…",
    micLabelActive: "Micrófono activo — pulsa para pausar",
    micLabelPaused: "Micrófono en pausa — pulsa para reanudar",
    micLabelDenied: "Sin acceso al micrófono",
    errorMicDenied: "Acceso al micrófono denegado. Permítelo en la configuración del navegador.",
    errorBrowserUnsupported: "La entrada de voz no está disponible en este navegador — usa Chrome, Edge o Safari, o escribe tu mensaje.",
    errorSessionFailed: "No se pudo iniciar la sesión de voz.",
    errorSessionLimitReached: "Se ha alcanzado el límite de tiempo de la demo.",
    errorSttFailed: "No se pudo reconocer la voz.",
    errorChatFailed: "No se pudo obtener respuesta del agente.",
    errorStreamTimeout: "Se agotó el tiempo de espera de la respuesta.",
    unavailableNotFoundTitle: "Enlace de demo no encontrado",
    unavailableNotFoundSubtitle: "Verifica la dirección o solicita un enlace actualizado al propietario del agente.",
    unavailableDisabledTitle: "Demo pública desactivada",
    unavailableDisabledSubtitle: "El propietario ha cerrado temporalmente el acceso a esta página de demostración.",
    unavailableExpiredTitle: "El enlace de la demo ha caducado",
    unavailableExpiredSubtitle: "Contacta con el representante de la empresa o con STRIKE para obtener un nuevo enlace.",
    unavailableLimitReachedTitle: "Límite de tiempo de la demo agotado",
    unavailableLimitReachedSubtitle: "Se han consumido todos los minutos asignados para este enlace de demostración.",
  },
  pl: {
    defaultBrandTitle: "Demo Agenta Głosowego AI",
    pageTitleSuffix: "Agent Głosowy AI",
    logoAltFallback: "Logo firmy",
    languagePickerTitle: "Choose your language",
    languagePickerSubtitle: "Wybierz język, aby rozpocząć rozmowę demo",
    changeLanguageAriaLabel: "Zmień język",
    closeLanguageMenuLabel: "Zamknij wybór języka",
    speaksAnyLanguage: "Mówię w każdym języku",
    inputPlaceholder: "Zapytaj o cokolwiek…",
    inputAriaLabel: "Wiadomość do agenta",
    sendAriaLabel: "Wyślij",
    micTapHint: "Kliknij, aby rozpocząć rozmowę",
    sphereStartAriaLabel: "Rozpocznij rozmowę głosową",
    sphereInterruptAriaLabel: "Przerwij agentowi i zacznij mówić",
    sphereActiveAriaLabel: "Sfera asystenta głosowego",
    statusConnecting: "Łączenie…",
    statusListening: "Słucham…",
    statusThinking: "Myślę…",
    statusSpeaking: "Mówię…",
    statusEndedIdle: "Rozmowa została zakończona z powodu ciszy. Kliknij mikrofon, aby kontynuować.",
    micLabelIdle: "Kliknij, aby mówić",
    micLabelConnecting: "Podłączanie mikrofonu…",
    micLabelActive: "Mikrofon włączony — kliknij, aby wstrzymać",
    micLabelPaused: "Mikrofon wstrzymany — kliknij, aby wznowić",
    micLabelDenied: "Brak dostępu do mikrofonu",
    errorMicDenied: "Odmówiono dostępu do mikrofonu. Zezwól na niego w ustawieniach przeglądarki.",
    errorBrowserUnsupported: "Wprowadzanie głosowe jest niedostępne w tej przeglądarce — użyj Chrome, Edge lub Safari albo napisz wiadomość.",
    errorSessionFailed: "Nie udało się uruchomić sesji głosowej.",
    errorSessionLimitReached: "Limit czasu połączenia demo został wyczerpany.",
    errorSttFailed: "Nie udało się rozpoznać mowy.",
    errorChatFailed: "Nie udało się uzyskać odpowiedzi agenta.",
    errorStreamTimeout: "Przekroczono czas oczekiwania na odpowiedź.",
    unavailableNotFoundTitle: "Nie znaleziono linku demo",
    unavailableNotFoundSubtitle: "Sprawdź adres lub poproś właściciela agenta o aktualny link.",
    unavailableDisabledTitle: "Publiczne demo jest wyłączone",
    unavailableDisabledSubtitle: "Właściciel tymczasowo zamknął dostęp do tej strony demonstracyjnej.",
    unavailableExpiredTitle: "Link demo wygasł",
    unavailableExpiredSubtitle: "Skontaktuj się z przedstawicielem firmy lub menedżerem STRIKE, aby otrzymać nowy link.",
    unavailableLimitReachedTitle: "Limit czasu tego demo został wyczerpany",
    unavailableLimitReachedSubtitle: "Przydzielony limit minut demonstracyjnych dla tego linku został wykorzystany.",
  },
  sk: {
    defaultBrandTitle: "Demo hlasového AI agenta",
    pageTitleSuffix: "Hlasový AI agent",
    logoAltFallback: "Logo spoločnosti",
    languagePickerTitle: "Choose your language",
    languagePickerSubtitle: "Vyberte jazyk na spustenie hlasového dema",
    changeLanguageAriaLabel: "Zmeniť jazyk",
    closeLanguageMenuLabel: "Zavrieť výber jazyka",
    speaksAnyLanguage: "Hovorím akýmkoľvek jazykom",
    inputPlaceholder: "Opýtajte sa na čokoľvek…",
    inputAriaLabel: "Správa pre agenta",
    sendAriaLabel: "Odoslať",
    micTapHint: "Ťuknutím začnete rozhovor",
    sphereStartAriaLabel: "Spustiť hlasový rozhovor",
    sphereInterruptAriaLabel: "Prerušiť agenta a začať hovoriť",
    sphereActiveAriaLabel: "Sféra hlasového asistenta",
    statusConnecting: "Pripájam sa…",
    statusListening: "Počúvam…",
    statusThinking: "Premýšľam…",
    statusSpeaking: "Hovorím…",
    statusEndedIdle: "Rozhovor bol ukončený kvôli tichu. Ťuknite na mikrofón pre pokračovanie.",
    micLabelIdle: "Ťuknutím začnite hovoriť",
    micLabelConnecting: "Pripájam mikrofón…",
    micLabelActive: "Mikrofón zapnutý — ťuknutím pozastavíte",
    micLabelPaused: "Mikrofón pozastavený — ťuknutím obnovíte",
    micLabelDenied: "Prístup k mikrofónu nie je dostupný",
    errorMicDenied: "Prístup k mikrofónu bol zamietnutý. Povoľte ho v nastaveniach prehliadača.",
    errorBrowserUnsupported: "Hlasový vstup nie je v tomto prehliadači dostupný — použite Chrome, Edge alebo Safari, alebo napíšte správu.",
    errorSessionFailed: "Nepodarilo sa spustiť hlasovú reláciu.",
    errorSessionLimitReached: "Časový limit demo hovoru bol vyčerpaný.",
    errorSttFailed: "Nepodarilo sa rozpoznať reč.",
    errorChatFailed: "Nepodarilo sa získať odpoveď agenta.",
    errorStreamTimeout: "Časový limit odpovede vypršal.",
    unavailableNotFoundTitle: "Demo odkaz sa nenašiel",
    unavailableNotFoundSubtitle: "Skontrolujte adresu alebo si vyžiadajte aktuálny odkaz od vlastníka agenta.",
    unavailableDisabledTitle: "Verejné demo je vypnuté",
    unavailableDisabledSubtitle: "Vlastník dočasne uzavrel prístup na túto ukážkovú stránku.",
    unavailableExpiredTitle: "Platnosť demo odkazu vypršala",
    unavailableExpiredSubtitle: "Obráťte sa na zástupcu spoločnosti alebo manažéra STRIKE pre nový odkaz.",
    unavailableLimitReachedTitle: "Časový limit tohto dema vypršal",
    unavailableLimitReachedSubtitle: "Vyhradený limit minút pre tento demo odkaz bol vyčerpaný.",
  },
  cs: {
    defaultBrandTitle: "Demo hlasového AI agenta",
    pageTitleSuffix: "Hlasový AI agent",
    logoAltFallback: "Logo společnosti",
    languagePickerTitle: "Choose your language",
    languagePickerSubtitle: "Vyberte jazyk pro spuštění hlasového dema",
    changeLanguageAriaLabel: "Změnit jazyk",
    closeLanguageMenuLabel: "Zavřít výběr jazyka",
    speaksAnyLanguage: "Mluvím jakýmkoli jazykem",
    inputPlaceholder: "Zeptejte se na cokoli…",
    inputAriaLabel: "Zpráva pro agenta",
    sendAriaLabel: "Odeslat",
    micTapHint: "Klepnutím zahájíte hovor",
    sphereStartAriaLabel: "Zahájit hlasový hovor",
    sphereInterruptAriaLabel: "Přerušit agenta a začít mluvit",
    sphereActiveAriaLabel: "Sféra hlasového asistenta",
    statusConnecting: "Připojování…",
    statusListening: "Poslouchám…",
    statusThinking: "Přemýšlím…",
    statusSpeaking: "Mluvím…",
    statusEndedIdle: "Rozhovor byl ukončen kvůli tichu. Klepnutím na mikrofon pokračujte.",
    micLabelIdle: "Klepnutím začněte mluvit",
    micLabelConnecting: "Připojování mikrofonu…",
    micLabelActive: "Mikrofon zapnutý — klepnutím pozastavíte",
    micLabelPaused: "Mikrofon pozastaven — klepnutím obnovíte",
    micLabelDenied: "Přístup k mikrofonu není k dispozici",
    errorMicDenied: "Přístup k mikrofonu byl odepřen. Povolte jej v nastavení prohlížeče.",
    errorBrowserUnsupported: "Hlasový vstup není v tomto prohlížeči podporován — použijte Chrome, Edge nebo Safari, nebo napište text.",
    errorSessionFailed: "Nepodařilo se spustit hlasovou relaci.",
    errorSessionLimitReached: "Časový limit demo hovoru byl vyčerpán.",
    errorSttFailed: "Nepodařilo se rozpoznat řeč.",
    errorChatFailed: "Nepodařilo se získat odpověď agenta.",
    errorStreamTimeout: "Vypršel časový limit odpovědi.",
    unavailableNotFoundTitle: "Demo odkaz nenalezen",
    unavailableNotFoundSubtitle: "Zkontrolujte adresu nebo požádejte vlastníka agenta o aktuální odkaz.",
    unavailableDisabledTitle: "Veřejné demo je vypnuto",
    unavailableDisabledSubtitle: "Vlastník dočasně uzavřel přístup na tuto ukázkovou stránku.",
    unavailableExpiredTitle: "Platnost demo odkazu vypršela",
    unavailableExpiredSubtitle: "Obraťte se na zástupce společnosti nebo manažera STRIKE pro nový odkaz.",
    unavailableLimitReachedTitle: "Časový limit tohoto dema vypršel",
    unavailableLimitReachedSubtitle: "Vyhrazený limit minut pro tento demo odkaz byl vyčerpán.",
  },
  ka: {
    defaultBrandTitle: "ხმოვანი AI აგენტის დემო",
    pageTitleSuffix: "ხმოვანი AI აგენტი",
    logoAltFallback: "კომპანიის ლოგო",
    languagePickerTitle: "Choose your language",
    languagePickerSubtitle: "აირჩიეთ ენა ხმოვანი დემოს დასაწყებად",
    changeLanguageAriaLabel: "ენის შეცვლა",
    closeLanguageMenuLabel: "ენის არჩევის დახურვა",
    speaksAnyLanguage: "ვსაუბრობ ნებისმიერ ენაზე",
    inputPlaceholder: "იკითხეთ ნებისმიერი რამ…",
    inputAriaLabel: "შეტყობინება აგენტისთვის",
    sendAriaLabel: "გაგზავნა",
    micTapHint: "დააჭირეთ საუბრის დასაწყებად",
    sphereStartAriaLabel: "ხმოვანი დიალოგის დაწყება",
    sphereInterruptAriaLabel: "აგენტის შეწყვეტინება და საუბრის დაწყება",
    sphereActiveAriaLabel: "ხმოვანი ასისტენტის სფერო",
    statusConnecting: "ვუკავშირდები…",
    statusListening: "გისმენთ…",
    statusThinking: "ვფიქრობ…",
    statusSpeaking: "ვსაუბრობ…",
    statusEndedIdle: "საუბარი სიჩუმის გამო დასრულდა. გასაგრძელებლად დააჭირეთ მიკროფონს.",
    micLabelIdle: "დააჭირეთ სასაუბროდ",
    micLabelConnecting: "მიკროფონი უერთდება…",
    micLabelActive: "მიკროფონი ჩართულია — დააჭირეთ პაუზისთვის",
    micLabelPaused: "მიკროფონი პაუზაზეა — დააჭირეთ გასაგრძელებლად",
    micLabelDenied: "მიკროფონზე წვდომა შეუძლებელია",
    errorMicDenied: "მიკროფონზე წვდომა აკრძალულია. გთხოვთ დაუშვათ ბრაუზერის პარამეტრებში.",
    errorBrowserUnsupported: "ხმოვანი შეყვანა ამ ბრაუზერში მიუწვდომელია — გამოიყენეთ Chrome, Edge ან Safari, ან მოგვწერეთ ტექსტით.",
    errorSessionFailed: "ხმოვანი სესიის გაშვება ვერ მოხერხდა.",
    errorSessionLimitReached: "დემო ზარის დროის ლიმიტი ამოიწურა.",
    errorSttFailed: "მეტყველების ამოცნობა ვერ მოხერხდა.",
    errorChatFailed: "აგენტისგან პასუხის მიღება ვერ მოხერხდა.",
    errorStreamTimeout: "პასუხის მოლოდინის დრო ამოიწურა.",
    unavailableNotFoundTitle: "დემო ბმული ვერ მოიძებნა",
    unavailableNotFoundSubtitle: "შეამოწმეთ მისამართი ან მოითხოვეთ აქტუალური ბმული აგენტის მფლობელისგან.",
    unavailableDisabledTitle: "საჯარო დემო გამორთულია",
    unavailableDisabledSubtitle: "მფლობელმა დროებით დახურა წვდომა ამ სადემონსტრაციო გვერდზე.",
    unavailableExpiredTitle: "დემო ბმულის ვადა ამოიწურა",
    unavailableExpiredSubtitle: "ახალი ბმულის მისაღებად დაუკავშირდით კომპანიის წარმომადგენელს ან STRIKE-ის მენეჯერს.",
    unavailableLimitReachedTitle: "ამ დემოს დროის ლიმიტი ამოიწურა",
    unavailableLimitReachedSubtitle: "ამ ბმულისთვის გამოყოფილი სადემონსტრაციო წუთების ლიმიტი დასრულებულია.",
  },
  pt: {
    defaultBrandTitle: "Demo do Agente de Voz IA",
    pageTitleSuffix: "Agente de Voz IA",
    logoAltFallback: "Logótipo da empresa",
    languagePickerTitle: "Choose your language",
    languagePickerSubtitle: "Escolha o seu idioma para iniciar a demonstração",
    changeLanguageAriaLabel: "Alterar idioma",
    closeLanguageMenuLabel: "Fechar seletor de idioma",
    speaksAnyLanguage: "Falo qualquer idioma",
    inputPlaceholder: "Pergunte qualquer coisa…",
    inputAriaLabel: "Mensagem para o agente",
    sendAriaLabel: "Enviar",
    micTapHint: "Toque para iniciar a conversa",
    sphereStartAriaLabel: "Iniciar conversa por voz",
    sphereInterruptAriaLabel: "Interromper o agente e falar",
    sphereActiveAriaLabel: "Esfera do assistente de voz",
    statusConnecting: "A ligar…",
    statusListening: "A ouvir…",
    statusThinking: "A pensar…",
    statusSpeaking: "A falar…",
    statusEndedIdle: "A conversa terminou por silêncio. Toque no microfone para continuar.",
    micLabelIdle: "Toque para falar",
    micLabelConnecting: "A ligar microfone…",
    micLabelActive: "Microfone ativo — toque para pausar",
    micLabelPaused: "Microfone em pausa — toque para retomar",
    micLabelDenied: "Sem acesso ao microfone",
    errorMicDenied: "Acesso ao microfone negado. Permita-o nas definições do navegador.",
    errorBrowserUnsupported: "A entrada de voz não está disponível neste navegador — use Chrome, Edge ou Safari, ou escreva uma mensagem.",
    errorSessionFailed: "Não foi possível iniciar a sessão de voz.",
    errorSessionLimitReached: "O limite de tempo da chamada de demonstração foi atingido.",
    errorSttFailed: "Não foi possível reconhecer a fala.",
    errorChatFailed: "Não foi possível obter resposta do agente.",
    errorStreamTimeout: "Tempo limite de resposta excedido.",
    unavailableNotFoundTitle: "Ligação de demo não encontrada",
    unavailableNotFoundSubtitle: "Verifique o endereço ou solicite uma ligação atualizada ao proprietário do agente.",
    unavailableDisabledTitle: "Demo pública desativada",
    unavailableDisabledSubtitle: "O proprietário encerrou temporariamente o acesso a esta página de demonstração.",
    unavailableExpiredTitle: "A ligação da demo expirou",
    unavailableExpiredSubtitle: "Contacte o representante da empresa ou o gestor da STRIKE para obter uma nova ligação.",
    unavailableLimitReachedTitle: "Limite de tempo desta demo atingido",
    unavailableLimitReachedSubtitle: "Os minutos de demonstração atribuídos a esta ligação foram esgotados.",
  },
  it: {
    defaultBrandTitle: "Demo Agente Vocale IA",
    pageTitleSuffix: "Agente Vocale IA",
    logoAltFallback: "Logo aziendale",
    languagePickerTitle: "Choose your language",
    languagePickerSubtitle: "Scegli la tua lingua per avviare la demo vocale",
    changeLanguageAriaLabel: "Cambia lingua",
    closeLanguageMenuLabel: "Chiudi selezione lingua",
    speaksAnyLanguage: "Parlo qualsiasi lingua",
    inputPlaceholder: "Chiedi qualsiasi cosa…",
    inputAriaLabel: "Messaggio per l'agente",
    sendAriaLabel: "Invia",
    micTapHint: "Tocca per iniziare a parlare",
    sphereStartAriaLabel: "Avvia conversazione vocale",
    sphereInterruptAriaLabel: "Interrompi l'agente e parla",
    sphereActiveAriaLabel: "Sfera dell'assistente vocale",
    statusConnecting: "Connessione…",
    statusListening: "In ascolto…",
    statusThinking: "Sto pensando…",
    statusSpeaking: "Sto parlando…",
    statusEndedIdle: "Conversazione terminata per silenzio. Tocca il microfono per continuare.",
    micLabelIdle: "Tocca per parlare",
    micLabelConnecting: "Connessione microfono…",
    micLabelActive: "Microfono attivo — tocca per mettere in pausa",
    micLabelPaused: "Microfono in pausa — tocca per riprendere",
    micLabelDenied: "Accesso al microfono non disponibile",
    errorMicDenied: "Accesso al microfono negato. Consentilo nelle impostazioni del browser.",
    errorBrowserUnsupported: "L'input vocale non è disponibile in questo browser — usa Chrome, Edge o Safari oppure scrivi un messaggio.",
    errorSessionFailed: "Impossibile avviare la sessione vocale.",
    errorSessionLimitReached: "È stato raggiunto il limite di tempo della chiamata demo.",
    errorSttFailed: "Impossibile riconoscere il parlato.",
    errorChatFailed: "Impossibile ottenere una risposta dall'agente.",
    errorStreamTimeout: "Tempo di attesa della risposta scaduto.",
    unavailableNotFoundTitle: "Link demo non trovato",
    unavailableNotFoundSubtitle: "Controlla l'indirizzo o richiedi un link aggiornato al proprietario dell'agente.",
    unavailableDisabledTitle: "Demo pubblica disattivata",
    unavailableDisabledSubtitle: "Il proprietario ha temporaneamente chiuso l'accesso a questa pagina dimostrativa.",
    unavailableExpiredTitle: "Il link demo è scaduto",
    unavailableExpiredSubtitle: "Contatta il rappresentante dell'azienda o il manager STRIKE per ricevere un nuovo link.",
    unavailableLimitReachedTitle: "Limite di tempo della demo raggiunto",
    unavailableLimitReachedSubtitle: "I minuti dimostrativi assegnati a questo link sono terminati.",
  },
  fr: {
    defaultBrandTitle: "Démo d'Agent Vocal IA",
    pageTitleSuffix: "Agent Vocal IA",
    logoAltFallback: "Logo de l'entreprise",
    languagePickerTitle: "Choose your language",
    languagePickerSubtitle: "Choisissez votre langue pour démarrer la démo vocale",
    changeLanguageAriaLabel: "Changer de langue",
    closeLanguageMenuLabel: "Fermer le sélecteur de langue",
    speaksAnyLanguage: "Je parle toutes les langues",
    inputPlaceholder: "Demandez n'importe quoi…",
    inputAriaLabel: "Message pour l'agent",
    sendAriaLabel: "Envoyer",
    micTapHint: "Appuyez pour démarrer l'échange",
    sphereStartAriaLabel: "Démarrer la conversation vocale",
    sphereInterruptAriaLabel: "Interrompre l'agent et parler",
    sphereActiveAriaLabel: "Sphère de l'assistant vocal",
    statusConnecting: "Connexion…",
    statusListening: "J'écoute…",
    statusThinking: "Je réfléchis…",
    statusSpeaking: "Je parle…",
    statusEndedIdle: "Conversation terminée suite au silence. Appuyez sur le micro pour continuer.",
    micLabelIdle: "Appuyez pour parler",
    micLabelConnecting: "Connexion du micro…",
    micLabelActive: "Micro activé — appuyez pour mettre en pause",
    micLabelPaused: "Micro en pause — appuyez pour reprendre",
    micLabelDenied: "Accès au micro indisponible",
    errorMicDenied: "Accès au micro refusé. Veuillez l'autoriser dans les paramètres de votre navigateur.",
    errorBrowserUnsupported: "La saisie vocale est indisponible dans ce navigateur — utilisez Chrome, Edge ou Safari, ou écrivez un message.",
    errorSessionFailed: "Impossible de démarrer la session vocale.",
    errorSessionLimitReached: "La limite de durée de l'appel démo est atteinte.",
    errorSttFailed: "Impossible de reconnaître la parole.",
    errorChatFailed: "Impossible d'obtenir une réponse de l'agent.",
    errorStreamTimeout: "Délai d'attente de la réponse dépassé.",
    unavailableNotFoundTitle: "Lien de démo introuvable",
    unavailableNotFoundSubtitle: "Vérifiez l'adresse ou demandez un lien à jour au propriétaire de l'agent.",
    unavailableDisabledTitle: "Démo publique désactivée",
    unavailableDisabledSubtitle: "Le propriétaire a temporairement fermé l'accès à cette page de démonstration.",
    unavailableExpiredTitle: "Le lien de démo a expiré",
    unavailableExpiredSubtitle: "Contactez le représentant de l'entreprise ou votre responsable STRIKE pour obtenir un nouveau lien.",
    unavailableLimitReachedTitle: "Limite de durée de cette démo atteinte",
    unavailableLimitReachedSubtitle: "Le crédit de minutes de démonstration pour ce lien est épuisé.",
  },
  lt: {
    defaultBrandTitle: "Balso AI agento demo",
    pageTitleSuffix: "Balso AI agentas",
    logoAltFallback: "Įmonės logotipas",
    languagePickerTitle: "Choose your language",
    languagePickerSubtitle: "Pasirinkite kalbą balso demonstracijai pradėti",
    changeLanguageAriaLabel: "Keisti kalbą",
    closeLanguageMenuLabel: "Uždaryti kalbos pasirinkimą",
    speaksAnyLanguage: "Kalbu bet kuria kalba",
    inputPlaceholder: "Klauskite bet ko…",
    inputAriaLabel: "Žinutė agentui",
    sendAriaLabel: "Siųsti",
    micTapHint: "Spustelėkite, kad pradėtumėte pokalbį",
    sphereStartAriaLabel: "Pradėti balso pokalbį",
    sphereInterruptAriaLabel: "Pertraukti agentą ir kalbėti",
    sphereActiveAriaLabel: "Balso asistento sfera",
    statusConnecting: "Jungiamasi…",
    statusListening: "Klausau…",
    statusThinking: "Galvoju…",
    statusSpeaking: "Kalbu…",
    statusEndedIdle: "Pokalbis baigtas dėl tylos. Norėdami tęsti, spustelėkite mikrofoną.",
    micLabelIdle: "Spustelėkite ir kalbėkite",
    micLabelConnecting: "Jungiamas mikrofonas…",
    micLabelActive: "Mikrofonas įjungtas — spustelėkite pauzei",
    micLabelPaused: "Mikrofonas pristabdytas — spustelėkite tęsti",
    micLabelDenied: "Nėra prieigos prie mikrofono",
    errorMicDenied: "Prieiga prie mikrofono uždrausta. Leiskite ją naršyklės nustatymuose.",
    errorBrowserUnsupported: "Balso įvestis šioje naršyklėje nepalaikoma — naudokite Chrome, Edge arba Safari, arba rašykite tekstą.",
    errorSessionFailed: "Nepavyko paleisti balso sesijos.",
    errorSessionLimitReached: "Demo skambučio laiko limitas pasiektas.",
    errorSttFailed: "Nepavyko atpažinti kalbos.",
    errorChatFailed: "Nepavyko gauti agento atsakymo.",
    errorStreamTimeout: "Baigėsi atsakymo laukimo laikas.",
    unavailableNotFoundTitle: "Demo nuoroda nerasta",
    unavailableNotFoundSubtitle: "Patikrinkite adresą arba paprašykite agento savininko aktualios nuorodos.",
    unavailableDisabledTitle: "Vieša demo išjungta",
    unavailableDisabledSubtitle: "Savininkas laikinai uždarė prieigą prie šio demonstracinio puslapio.",
    unavailableExpiredTitle: "Demo nuorodos galiojimas baigėsi",
    unavailableExpiredSubtitle: "Susisiekite su įmonės atstovu arba STRIKE vadybininku dėl naujos nuorodos.",
    unavailableLimitReachedTitle: "Šios demo laiko limitas išnaudotas",
    unavailableLimitReachedSubtitle: "Šiai nuorodai skirtas demonstracinių minučių limitas baigėsi.",
  },
  tr: {
    defaultBrandTitle: "Sesli Yapay Zeka Ajan Demosu",
    pageTitleSuffix: "Sesli Yapay Zeka Ajanı",
    logoAltFallback: "Şirket logosu",
    languagePickerTitle: "Choose your language",
    languagePickerSubtitle: "Sesli demoyu başlatmak için dilinizi seçin",
    changeLanguageAriaLabel: "Dili değiştir",
    closeLanguageMenuLabel: "Dil seçicisini kapat",
    speaksAnyLanguage: "Her dilde konuşuyorum",
    inputPlaceholder: "İstediğinizi sorun…",
    inputAriaLabel: "Ajana mesaj",
    sendAriaLabel: "Gönder",
    micTapHint: "Konuşmayı başlatmak için dokunun",
    sphereStartAriaLabel: "Sesli görüşmeyi başlat",
    sphereInterruptAriaLabel: "Ajanı durdurup konuşmaya başla",
    sphereActiveAriaLabel: "Sesli asistan küresi",
    statusConnecting: "Bağlanıyor…",
    statusListening: "Dinliyorum…",
    statusThinking: "Düşünüyorum…",
    statusSpeaking: "Konuşuyorum…",
    statusEndedIdle: "Sessizlik nedeniyle görüşme sonlandı. Devam etmek için mikrofona dokunun.",
    micLabelIdle: "Konuşmak için dokunun",
    micLabelConnecting: "Mikrofon bağlanıyor…",
    micLabelActive: "Mikrofon açık — duraklatmak için dokunun",
    micLabelPaused: "Mikrofon duraklatıldı — devam etmek için dokunun",
    micLabelDenied: "Mikrofon erişimi yok",
    errorMicDenied: "Mikrofon erişimi reddedildi. Lütfen tarayıcı ayarlarından izin verin.",
    errorBrowserUnsupported: "Bu tarayıcıda sesli giriş kullanılamıyor — Chrome, Edge veya Safari kullanın ya da mesaj yazın.",
    errorSessionFailed: "Sesli oturum başlatılamadı.",
    errorSessionLimitReached: "Demo görüşme süre sınırına ulaşıldı.",
    errorSttFailed: "Konuşma tanınamadı.",
    errorChatFailed: "Ajandan yanıt alınamadı.",
    errorStreamTimeout: "Yanıt akışı zaman aşımına uğradı.",
    unavailableNotFoundTitle: "Demo bağlantısı bulunamadı",
    unavailableNotFoundSubtitle: "Adresi kontrol edin veya ajan sahibinden güncel bir bağlantı isteyin.",
    unavailableDisabledTitle: "Herkese açık demo devre dışı",
    unavailableDisabledSubtitle: "Sahibi bu demo sayfasına erişimi geçici olarak kapattı.",
    unavailableExpiredTitle: "Demo bağlantısının süresi doldu",
    unavailableExpiredSubtitle: "Yeni bir bağlantı için şirket temsilcisiyle veya STRIKE yöneticisiyle iletişime geçin.",
    unavailableLimitReachedTitle: "Bu demonun süre sınırı doldu",
    unavailableLimitReachedSubtitle: "Bu bağlantı için ayrılan demo dakikaları tükendi.",
  },
  ar: {
    defaultBrandTitle: "عرض الوكيل الصوتي بالذكاء الاصطناعي",
    pageTitleSuffix: "الوكيل الصوتي الذكي",
    logoAltFallback: "شعار الشركة",
    languagePickerTitle: "Choose your language",
    languagePickerSubtitle: "اختر لغتك لبدء العرض التوضيحي الصوتي",
    changeLanguageAriaLabel: "تغيير اللغة",
    closeLanguageMenuLabel: "إغلاق قائمة اللغات",
    speaksAnyLanguage: "أتحدث أي لغة",
    inputPlaceholder: "اسأل عن أي شيء…",
    inputAriaLabel: "رسالة إلى الوكيل",
    sendAriaLabel: "إرسال",
    micTapHint: "اضغط لبدء المحادثة",
    sphereStartAriaLabel: "بدء المحادثة الصوتية",
    sphereInterruptAriaLabel: "مقاطعة الوكيل والتحدث",
    sphereActiveAriaLabel: "كرة المساعد الصوتي",
    statusConnecting: "جارٍ الاتصال…",
    statusListening: "أستمع إليك…",
    statusThinking: "أفكر…",
    statusSpeaking: "أتحدث…",
    statusEndedIdle: "انتهت المحادثة بسبب الصمت. اضغط على الميكروفون للمتابعة.",
    micLabelIdle: "اضغط للتحدث",
    micLabelConnecting: "جارٍ توصيل الميكروفون…",
    micLabelActive: "الميكروفون قيد التشغيل — اضغط للإيقاف المؤقت",
    micLabelPaused: "الميكروفون متوقف مؤقتاً — اضغط للاستئناف",
    micLabelDenied: "لا يمكن الوصول إلى الميكروفون",
    errorMicDenied: "تم رفض الوصول إلى الميكروفون. يرجى السماح به من إعدادات المتصفح.",
    errorBrowserUnsupported: "الإدخال الصوتي غير متاح في هذا المتصفح — استخدم Chrome أو Edge أو Safari، أو اكتب رسالتك.",
    errorSessionFailed: "تعذر بدء الجلسة الصوتية.",
    errorSessionLimitReached: "تم بلوغ الحد الزمني للمكالمة التجريبية.",
    errorSttFailed: "تعذر التعرف على الكلام.",
    errorChatFailed: "تعذر الحصول على رد من الوكيل.",
    errorStreamTimeout: "انتهت مهلة تدفق الاستجابة.",
    unavailableNotFoundTitle: "رابط العرض التجريبي غير موجود",
    unavailableNotFoundSubtitle: "تحقق من العنوان أو اطلب رابطاً محدثاً من مالك الوكيل.",
    unavailableDisabledTitle: "العرض التجريبي العام معطل",
    unavailableDisabledSubtitle: "قام المالك بإغلاق الوصول إلى صفحة العرض التجريبي هذه مؤقتاً.",
    unavailableExpiredTitle: "انتهت صلاحية رابط العرض التجريبي",
    unavailableExpiredSubtitle: "تواصل مع ممثل الشركة أو مدير STRIKE للحصول على رابط جديد.",
    unavailableLimitReachedTitle: "انتهى الحد الزمني لهذا العرض",
    unavailableLimitReachedSubtitle: "تم استنفاد الدقائق المخصصة لهذا الرابط التجريبي.",
  },
};

export function getDemoDictionary(code: DemoLanguageCode): DemoUiDictionary {
  return DEMO_UI_DICTIONARIES[code] ?? DEMO_UI_DICTIONARIES[DEFAULT_DEMO_LANGUAGE];
}

function fnv1a32Hex(input: string, seedOffset: number): string {
  let hash = (0x811c9dc5 ^ seedOffset) >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

function normalizeCacheText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * Формирует детерминированный ключ кэша перевода приветствия и быстрых вопросов:
 * `v1:<agentIdOrSlug>:<targetLang>:<hash(greeting + questions)>`.
 */
export function buildDemoTranslationCacheKey(input: {
  agentIdOrSlug: string;
  greetingText: string;
  suggestedQuestions?: readonly string[];
  targetLang: DemoLanguageCode;
}): { cacheKey: string; sourceHash: string } {
  const normalizedId = input.agentIdOrSlug.trim().toLowerCase() || "demo";
  const normalizedGreeting = normalizeCacheText(input.greetingText);
  const normalizedQuestions = (input.suggestedQuestions ?? []).map(normalizeCacheText);
  const canonicalPayload = JSON.stringify([normalizedGreeting, normalizedQuestions]);
  const sourceHash = `${fnv1a32Hex(canonicalPayload, 0)}${fnv1a32Hex(canonicalPayload, 0x9e3779b9)}`;
  return {
    cacheKey: `v1:${normalizedId}:${input.targetLang}:${sourceHash}`,
    sourceHash,
  };
}

/**
 * Консервативно определяет явный язык текста по письменности или устойчивым словам.
 * Возвращает `null`, если уверенности недостаточно (в этом случае сервер выполнит перевод).
 */
export function detectTextLanguageForDemo(text: string): DemoLanguageCode | null {
  const sample = text.trim();
  if (!sample) return null;

  if (/[\u0600-\u06FF]/.test(sample)) return "ar";
  if (/[\u10A0-\u10FF]/.test(sample)) return "ka";
  if (/[а-яё]/i.test(sample) && !/[іїєґ]/i.test(sample)) return "ru";
  if (/[ğşı]/i.test(sample)) return "tr";
  if (/[ėįųū]/i.test(sample)) return "lt";
  if (/[ľĺŕô]/i.test(sample)) return "sk";
  if (/[ěščřžů]/i.test(sample)) return "cs";
  if (/[łńśźż]/i.test(sample)) return "pl";
  if (/[ãõ]/i.test(sample)) return "pt";
  if (/[ñ¿¡]/i.test(sample)) return "es";
  if (/ß/i.test(sample)) return "de";
  if (/[œêëîïû]/i.test(sample) && !/[ãõ]/i.test(sample)) return "fr";
  if (/ì/i.test(sample)) return "it";

  const enMatches = sample.toLowerCase().match(/\b(?:hello|hi|welcome|how|can|help|you|your|what|are|the|our|with|for|today|ask)\b/g);
  if (enMatches && enMatches.length >= 2 && !/[^\x00-\x7F]/.test(sample)) {
    return "en";
  }

  return null;
}

/**
 * Проверяет, написаны ли приветствие и подсказки уже на `targetLang`, чтобы не тратить токены LLM.
 */
export function isDemoContentAlreadyInLanguage(input: {
  greetingText: string;
  suggestedQuestions?: readonly string[];
  targetLang: DemoLanguageCode;
  agentLanguage?: string | null;
}): boolean {
  const items = [input.greetingText, ...(input.suggestedQuestions ?? [])]
    .map((item) => item.trim())
    .filter(Boolean);

  if (items.length === 0) return true;

  const detectedItems = items.map((item) => detectTextLanguageForDemo(item));
  if (detectedItems.every((lang) => lang === input.targetLang)) {
    return true;
  }

  const normalizedAgentLang = parseDemoLangParam(input.agentLanguage);
  if (
    normalizedAgentLang === input.targetLang &&
    detectedItems.every((lang) => lang === null || lang === input.targetLang)
  ) {
    return true;
  }

  return false;
}

/**
 * Системная директива языка для LLM на демо-странице.
 */
export function buildDemoLanguageSystemDirective(code: DemoLanguageCode): string {
  const option = getDemoLanguageOption(code);
  return `Выбранный язык клиента на демо-странице: ${option.englishName} (${option.nativeName}, код ${option.code}). Начинай и веди разговор на этом языке с первой реплики. Если собеседник позже сам перейдёт на другой язык — естественно подстраивайся и отвечай на языке собеседника.`;
}
