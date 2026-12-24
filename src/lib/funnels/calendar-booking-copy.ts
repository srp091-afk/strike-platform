import type { SiteLanguage } from "@/lib/sites/i18n";

export type BookingRunnerCopy = {
  defaultHeading: string;
  defaultSubheading: string;
  loadingSlots: string;
  noSlots: string;
  unavailable: string;
  timezoneCaption: string;
  selectedSummary: string;
  confirmButton: string;
  confirming: string;
  slotTakenError: string;
  slotRequiredError: string;
  openInNewTab: string;
  skipDefault: string;
  step2Back: string;
  prevDates: string;
  nextDates: string;
  previewTag: string;
  loadingEmbed: string;
  externalBookedCta: string;
  confirmedTitle: string;
  confirmedSubtitle: string;
  confirmedPendingTime: string;
  openMeetButton: string;
  openEventButton: string;
  downloadIcsButton: string;
  crmBookingLabel: string;
};

const RU_RUNNER_COPY: BookingRunnerCopy = {
  defaultHeading: "Выберите удобное время",
  defaultSubheading: "Онлайн-встреча — выберите подходящий день и слот.",
  loadingSlots: "Загружаем свободное время…",
  noSlots: "На ближайшие дни свободных слотов нет. Вы можете оставить заявку — мы свяжемся с вами.",
  unavailable: "Календарь временно недоступен. Оставьте контакты — мы подберём удобное время.",
  timezoneCaption: "Часовой пояс: {tz}",
  selectedSummary: "Выбрано: {dateTime}",
  confirmButton: "Подтвердить запись",
  confirming: "Бронируем…",
  slotTakenError: "Это время только что заняли. Выберите, пожалуйста, другой слот.",
  slotRequiredError: "Пожалуйста, выберите удобное время встречи.",
  openInNewTab: "Открыть календарь в новом окне",
  skipDefault: "Пропустить выбор времени",
  step2Back: "Назад к контактам",
  prevDates: "Предыдущие даты",
  nextDates: "Следующие даты",
  previewTag: "Превью",
  loadingEmbed: "Загружаем календарь…",
  externalBookedCta: "Я уже записался",
  confirmedTitle: "Вы записаны на встречу",
  confirmedSubtitle: "Подтверждение отправлено. Добавьте встречу в свой календарь, чтобы не забыть.",
  confirmedPendingTime: "Запись подтверждена в календаре провайдера.",
  openMeetButton: "Открыть Google Meet",
  openEventButton: "Открыть событие",
  downloadIcsButton: "Добавить в календарь (.ics)",
  crmBookingLabel: "Запись на встречу",
};

const EN_RUNNER_COPY: BookingRunnerCopy = {
  defaultHeading: "Pick a convenient time",
  defaultSubheading: "Online call — choose a day and available time slot.",
  loadingSlots: "Loading available slots…",
  noSlots: "No slots are available in the coming days. Leave your request and we will reach out.",
  unavailable: "Calendar is temporarily unavailable. Leave your contact and we will arrange a time.",
  timezoneCaption: "Timezone: {tz}",
  selectedSummary: "Selected: {dateTime}",
  confirmButton: "Confirm booking",
  confirming: "Booking…",
  slotTakenError: "That slot was just taken. Please pick another time.",
  slotRequiredError: "Please choose a meeting time slot.",
  openInNewTab: "Open calendar in a new tab",
  skipDefault: "Skip time selection",
  step2Back: "Back to contact",
  prevDates: "Previous dates",
  nextDates: "Next dates",
  previewTag: "Preview",
  loadingEmbed: "Loading calendar…",
  externalBookedCta: "I have booked a time",
  confirmedTitle: "Your meeting is booked",
  confirmedSubtitle: "Confirmation is saved. Add the event to your calendar so you do not miss it.",
  confirmedPendingTime: "Booking confirmed inside the calendar widget.",
  openMeetButton: "Open Google Meet",
  openEventButton: "Open event",
  downloadIcsButton: "Add to calendar (.ics)",
  crmBookingLabel: "Scheduled meeting",
};

const SK_RUNNER_COPY: BookingRunnerCopy = {
  defaultHeading: "Vyberte si vhodný čas",
  defaultSubheading: "Online hovor — zvoľte deň a voľný termín.",
  loadingSlots: "Načítavame voľné termíny…",
  noSlots: "V najbližších dňoch nie sú voľné termíny. Zanechajte kontakt a ozveme sa vám.",
  unavailable: "Kalendár je dočasne nedostupný. Zanechajte kontakt a dohodneme termín.",
  timezoneCaption: "Časové pásmo: {tz}",
  selectedSummary: "Vybrané: {dateTime}",
  confirmButton: "Potvrdiť rezerváciu",
  confirming: "Rezervujeme…",
  slotTakenError: "Tento termín bol práve obsadený. Vyberte si iný čas.",
  slotRequiredError: "Vyberte si prosím termín stretnutia.",
  openInNewTab: "Otvoriť kalendár v novom okne",
  skipDefault: "Preskočiť výber času",
  step2Back: "Späť na kontakt",
  prevDates: "Predchádzajúce dátumy",
  nextDates: "Ďalšie dátumy",
  previewTag: "Náhľad",
  loadingEmbed: "Načítavame kalendár…",
  externalBookedCta: "Už som si vybral termín",
  confirmedTitle: "Termín je rezervovaný",
  confirmedSubtitle: "Potvrdenie je uložené. Pridajte udalosť do svojho kalendára.",
  confirmedPendingTime: "Rezervácia potvrdená v kalendári poskytovateľa.",
  openMeetButton: "Otvoriť Google Meet",
  openEventButton: "Otvoriť udalosť",
  downloadIcsButton: "Pridať do kalendára (.ics)",
  crmBookingLabel: "Naplánované stretnutie",
};

const WEEKDAYS_RU = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"] as const;
const WEEKDAYS_EN = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
const WEEKDAYS_SK = ["Po", "Ut", "St", "Št", "Pi", "So", "Ne"] as const;

export function getBookingRunnerCopy(language: SiteLanguage): BookingRunnerCopy {
  if (language === "ru") return RU_RUNNER_COPY;
  if (language === "sk") return SK_RUNNER_COPY;
  return EN_RUNNER_COPY;
}

export function getBookingWeekdayShort(language: SiteLanguage, isoDay: number): string {
  const index = Math.min(6, Math.max(0, Math.round(isoDay) - 1));
  if (language === "ru") return WEEKDAYS_RU[index] ?? "Пн";
  if (language === "sk") return WEEKDAYS_SK[index] ?? "Po";
  return WEEKDAYS_EN[index] ?? "Mon";
}
