import { en } from "@/lib/i18n/dictionaries/en";
import { ru } from "@/lib/i18n/dictionaries/ru";
import { sk } from "@/lib/i18n/dictionaries/sk";
import type { SiteLanguage } from "@/lib/sites/i18n";

export type BookingRunnerCopy = typeof ru.funnelBooking.runner;

export function getBookingRunnerCopy(language: SiteLanguage): BookingRunnerCopy {
  if (language === "ru") return ru.funnelBooking.runner as unknown as BookingRunnerCopy;
  if (language === "sk") return sk.funnelBooking.runner as unknown as BookingRunnerCopy;
  return en.funnelBooking.runner as unknown as BookingRunnerCopy;
}

export function getBookingWeekdayShort(language: SiteLanguage, isoDay: number): string {
  const dict = language === "ru" ? ru : language === "sk" ? sk : en;
  const map = dict.funnelBooking.google.weekdays;
  switch (isoDay) {
    case 1:
      return map.d1;
    case 2:
      return map.d2;
    case 3:
      return map.d3;
    case 4:
      return map.d4;
    case 5:
      return map.d5;
    case 6:
      return map.d6;
    case 7:
    default:
      return map.d7;
  }
}
