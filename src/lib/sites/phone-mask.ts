import type { SiteLanguage } from "@/lib/sites/i18n";

export type PhoneCountry = {
  iso: string;
  dialCode: string;
  flag: string;
  nameEn: string;
  nameRu: string;
  nameLocal: string;
  groups: readonly number[];
  placeholder: string;
  minDigits: number;
  maxDigits: number;
  priority?: number;
};

const MAX_E164_DIGITS = 15;
const MIN_E164_DIGITS = 7;

export const LANGUAGE_DEFAULT_COUNTRY: Record<SiteLanguage, string> = {
  ru: "RU",
  en: "US",
  ka: "GE",
  uk: "UA",
  de: "DE",
  es: "ES",
  fr: "FR",
  tr: "TR",
  pl: "PL",
  it: "IT",
  sk: "SK",
  cs: "CZ",
  pt: "PT",
  ar: "AE",
  nl: "NL",
  sv: "SE",
};

export const PHONE_COUNTRIES: readonly PhoneCountry[] = [
  { iso: "SK", dialCode: "421", flag: "🇸🇰", nameEn: "Slovakia", nameRu: "Словакия", nameLocal: "Slovensko", groups: [3, 3, 3], placeholder: "901 234 567", minDigits: 9, maxDigits: 9, priority: 10 },
  { iso: "CZ", dialCode: "420", flag: "🇨🇿", nameEn: "Czechia", nameRu: "Чехия", nameLocal: "Česko", groups: [3, 3, 3], placeholder: "601 123 456", minDigits: 9, maxDigits: 9, priority: 10 },
  { iso: "RU", dialCode: "7", flag: "🇷🇺", nameEn: "Russia", nameRu: "Россия", nameLocal: "Россия", groups: [3, 3, 2, 2], placeholder: "999 123 45 67", minDigits: 10, maxDigits: 10, priority: 20 },
  { iso: "US", dialCode: "1", flag: "🇺🇸", nameEn: "United States", nameRu: "США", nameLocal: "United States", groups: [3, 3, 4], placeholder: "555 234 5678", minDigits: 10, maxDigits: 10, priority: 20 },
  { iso: "GB", dialCode: "44", flag: "🇬🇧", nameEn: "United Kingdom", nameRu: "Великобритания", nameLocal: "United Kingdom", groups: [4, 6], placeholder: "7400 123456", minDigits: 9, maxDigits: 10, priority: 15 },
  { iso: "DE", dialCode: "49", flag: "🇩🇪", nameEn: "Germany", nameRu: "Германия", nameLocal: "Deutschland", groups: [3, 4, 4], placeholder: "151 2345 6789", minDigits: 9, maxDigits: 11, priority: 15 },
  { iso: "GE", dialCode: "995", flag: "🇬🇪", nameEn: "Georgia", nameRu: "Грузия", nameLocal: "საქართველო", groups: [3, 2, 2, 2], placeholder: "555 12 34 56", minDigits: 9, maxDigits: 9, priority: 12 },
  { iso: "UA", dialCode: "380", flag: "🇺🇦", nameEn: "Ukraine", nameRu: "Украина", nameLocal: "Україна", groups: [2, 3, 2, 2], placeholder: "50 123 45 67", minDigits: 9, maxDigits: 9, priority: 12 },
  { iso: "PL", dialCode: "48", flag: "🇵🇱", nameEn: "Poland", nameRu: "Польша", nameLocal: "Polska", groups: [3, 3, 3], placeholder: "501 234 567", minDigits: 9, maxDigits: 9, priority: 12 },
  { iso: "AT", dialCode: "43", flag: "🇦🇹", nameEn: "Austria", nameRu: "Австрия", nameLocal: "Österreich", groups: [3, 4, 4], placeholder: "664 1234567", minDigits: 8, maxDigits: 12 },
  { iso: "HU", dialCode: "36", flag: "🇭🇺", nameEn: "Hungary", nameRu: "Венгрия", nameLocal: "Magyarország", groups: [2, 3, 4], placeholder: "20 123 4567", minDigits: 8, maxDigits: 9 },
  { iso: "FR", dialCode: "33", flag: "🇫🇷", nameEn: "France", nameRu: "Франция", nameLocal: "France", groups: [1, 2, 2, 2, 2], placeholder: "6 12 34 56 78", minDigits: 9, maxDigits: 9 },
  { iso: "ES", dialCode: "34", flag: "🇪🇸", nameEn: "Spain", nameRu: "Испания", nameLocal: "España", groups: [3, 3, 3], placeholder: "612 345 678", minDigits: 9, maxDigits: 9 },
  { iso: "IT", dialCode: "39", flag: "🇮🇹", nameEn: "Italy", nameRu: "Италия", nameLocal: "Italia", groups: [3, 3, 4], placeholder: "312 345 6789", minDigits: 9, maxDigits: 11 },
  { iso: "PT", dialCode: "351", flag: "🇵🇹", nameEn: "Portugal", nameRu: "Португалия", nameLocal: "Portugal", groups: [3, 3, 3], placeholder: "912 345 678", minDigits: 9, maxDigits: 9 },
  { iso: "NL", dialCode: "31", flag: "🇳🇱", nameEn: "Netherlands", nameRu: "Нидерланды", nameLocal: "Nederland", groups: [1, 4, 4], placeholder: "6 1234 5678", minDigits: 9, maxDigits: 9 },
  { iso: "BE", dialCode: "32", flag: "🇧🇪", nameEn: "Belgium", nameRu: "Бельгия", nameLocal: "België", groups: [3, 2, 2, 2], placeholder: "470 12 34 56", minDigits: 8, maxDigits: 9 },
  { iso: "CH", dialCode: "41", flag: "🇨🇭", nameEn: "Switzerland", nameRu: "Швейцария", nameLocal: "Schweiz", groups: [2, 3, 2, 2], placeholder: "78 123 45 67", minDigits: 9, maxDigits: 9 },
  { iso: "SE", dialCode: "46", flag: "🇸🇪", nameEn: "Sweden", nameRu: "Швеция", nameLocal: "Sverige", groups: [2, 3, 2, 2], placeholder: "70 123 45 67", minDigits: 7, maxDigits: 10 },
  { iso: "NO", dialCode: "47", flag: "🇳🇴", nameEn: "Norway", nameRu: "Норвегия", nameLocal: "Norge", groups: [3, 2, 3], placeholder: "412 34 567", minDigits: 8, maxDigits: 8 },
  { iso: "DK", dialCode: "45", flag: "🇩🇰", nameEn: "Denmark", nameRu: "Дания", nameLocal: "Danmark", groups: [2, 2, 2, 2], placeholder: "20 12 34 56", minDigits: 8, maxDigits: 8 },
  { iso: "FI", dialCode: "358", flag: "🇫🇮", nameEn: "Finland", nameRu: "Финляндия", nameLocal: "Suomi", groups: [2, 3, 4], placeholder: "40 123 4567", minDigits: 7, maxDigits: 10 },
  { iso: "IE", dialCode: "353", flag: "🇮🇪", nameEn: "Ireland", nameRu: "Ирландия", nameLocal: "Éire", groups: [2, 3, 4], placeholder: "85 123 4567", minDigits: 7, maxDigits: 9 },
  { iso: "RO", dialCode: "40", flag: "🇷🇴", nameEn: "Romania", nameRu: "Румыния", nameLocal: "România", groups: [3, 3, 3], placeholder: "712 345 678", minDigits: 9, maxDigits: 9 },
  { iso: "BG", dialCode: "359", flag: "🇧🇬", nameEn: "Bulgaria", nameRu: "Болгария", nameLocal: "България", groups: [2, 3, 4], placeholder: "88 123 4567", minDigits: 8, maxDigits: 9 },
  { iso: "GR", dialCode: "30", flag: "🇬🇷", nameEn: "Greece", nameRu: "Греция", nameLocal: "Ελλάδα", groups: [3, 3, 4], placeholder: "691 234 5678", minDigits: 10, maxDigits: 10 },
  { iso: "HR", dialCode: "385", flag: "🇭🇷", nameEn: "Croatia", nameRu: "Хорватия", nameLocal: "Hrvatska", groups: [2, 3, 4], placeholder: "91 234 5678", minDigits: 8, maxDigits: 9 },
  { iso: "SI", dialCode: "386", flag: "🇸🇮", nameEn: "Slovenia", nameRu: "Словения", nameLocal: "Slovenija", groups: [2, 3, 3], placeholder: "31 234 567", minDigits: 8, maxDigits: 8 },
  { iso: "RS", dialCode: "381", flag: "🇷🇸", nameEn: "Serbia", nameRu: "Сербия", nameLocal: "Србија", groups: [2, 3, 4], placeholder: "60 123 4567", minDigits: 8, maxDigits: 10 },
  { iso: "BA", dialCode: "387", flag: "🇧🇦", nameEn: "Bosnia & Herzegovina", nameRu: "Босния и Герцеговина", nameLocal: "Bosna i Hercegovina", groups: [2, 3, 3], placeholder: "61 123 456", minDigits: 8, maxDigits: 9 },
  { iso: "ME", dialCode: "382", flag: "🇲🇪", nameEn: "Montenegro", nameRu: "Черногория", nameLocal: "Crna Gora", groups: [2, 3, 3], placeholder: "67 123 456", minDigits: 8, maxDigits: 8 },
  { iso: "LT", dialCode: "370", flag: "🇱🇹", nameEn: "Lithuania", nameRu: "Литва", nameLocal: "Lietuva", groups: [3, 5], placeholder: "612 34567", minDigits: 8, maxDigits: 8 },
  { iso: "LV", dialCode: "371", flag: "🇱🇻", nameEn: "Latvia", nameRu: "Латвия", nameLocal: "Latvija", groups: [2, 3, 3], placeholder: "21 234 567", minDigits: 8, maxDigits: 8 },
  { iso: "EE", dialCode: "372", flag: "🇪🇪", nameEn: "Estonia", nameRu: "Эстония", nameLocal: "Eesti", groups: [4, 4], placeholder: "5123 4567", minDigits: 7, maxDigits: 8 },
  { iso: "MD", dialCode: "373", flag: "🇲🇩", nameEn: "Moldova", nameRu: "Молдова", nameLocal: "Moldova", groups: [2, 3, 3], placeholder: "69 123 456", minDigits: 8, maxDigits: 8 },
  { iso: "BY", dialCode: "375", flag: "🇧🇾", nameEn: "Belarus", nameRu: "Беларусь", nameLocal: "Беларусь", groups: [2, 3, 2, 2], placeholder: "29 123 45 67", minDigits: 9, maxDigits: 9 },
  { iso: "KZ", dialCode: "7", flag: "🇰🇿", nameEn: "Kazakhstan", nameRu: "Казахстан", nameLocal: "Қазақстан", groups: [3, 3, 2, 2], placeholder: "701 234 56 78", minDigits: 10, maxDigits: 10, priority: 8 },
  { iso: "AM", dialCode: "374", flag: "🇦🇲", nameEn: "Armenia", nameRu: "Армения", nameLocal: "Հայաստան", groups: [2, 3, 3], placeholder: "91 123 456", minDigits: 8, maxDigits: 8 },
  { iso: "AZ", dialCode: "994", flag: "🇦🇿", nameEn: "Azerbaijan", nameRu: "Азербайджан", nameLocal: "Azərbaycan", groups: [2, 3, 2, 2], placeholder: "50 123 45 67", minDigits: 9, maxDigits: 9 },
  { iso: "UZ", dialCode: "998", flag: "🇺🇿", nameEn: "Uzbekistan", nameRu: "Узбекистан", nameLocal: "Oʻzbekiston", groups: [2, 3, 2, 2], placeholder: "90 123 45 67", minDigits: 9, maxDigits: 9 },
  { iso: "KG", dialCode: "996", flag: "🇰🇬", nameEn: "Kyrgyzstan", nameRu: "Кыргызстан", nameLocal: "Кыргызстан", groups: [3, 3, 3], placeholder: "555 123 456", minDigits: 9, maxDigits: 9 },
  { iso: "TJ", dialCode: "992", flag: "🇹🇯", nameEn: "Tajikistan", nameRu: "Таджикистан", nameLocal: "Тоҷикистон", groups: [2, 3, 4], placeholder: "91 123 4567", minDigits: 9, maxDigits: 9 },
  { iso: "TR", dialCode: "90", flag: "🇹🇷", nameEn: "Turkey", nameRu: "Турция", nameLocal: "Türkiye", groups: [3, 3, 2, 2], placeholder: "532 123 45 67", minDigits: 10, maxDigits: 10 },
  { iso: "CY", dialCode: "357", flag: "🇨🇾", nameEn: "Cyprus", nameRu: "Кипр", nameLocal: "Κύπρος", groups: [2, 6], placeholder: "96 123456", minDigits: 8, maxDigits: 8 },
  { iso: "IL", dialCode: "972", flag: "🇮🇱", nameEn: "Israel", nameRu: "Израиль", nameLocal: "ישראל", groups: [2, 3, 4], placeholder: "50 123 4567", minDigits: 9, maxDigits: 9 },
  { iso: "AE", dialCode: "971", flag: "🇦🇪", nameEn: "United Arab Emirates", nameRu: "ОАЭ", nameLocal: "الإمارات", groups: [2, 3, 4], placeholder: "50 123 4567", minDigits: 9, maxDigits: 9, priority: 10 },
  { iso: "SA", dialCode: "966", flag: "🇸🇦", nameEn: "Saudi Arabia", nameRu: "Саудовская Аравия", nameLocal: "السعودية", groups: [2, 3, 4], placeholder: "50 123 4567", minDigits: 9, maxDigits: 9 },
  { iso: "QA", dialCode: "974", flag: "🇶🇦", nameEn: "Qatar", nameRu: "Катар", nameLocal: "قطر", groups: [4, 4], placeholder: "3312 3456", minDigits: 8, maxDigits: 8 },
  { iso: "KW", dialCode: "965", flag: "🇰🇼", nameEn: "Kuwait", nameRu: "Кувейт", nameLocal: "الكويت", groups: [4, 4], placeholder: "5012 3456", minDigits: 8, maxDigits: 8 },
  { iso: "EG", dialCode: "20", flag: "🇪🇬", nameEn: "Egypt", nameRu: "Египет", nameLocal: "مصر", groups: [3, 3, 4], placeholder: "100 123 4567", minDigits: 9, maxDigits: 10 },
  { iso: "MA", dialCode: "212", flag: "🇲🇦", nameEn: "Morocco", nameRu: "Марокко", nameLocal: "المغرب", groups: [3, 2, 2, 2], placeholder: "612 34 56 78", minDigits: 9, maxDigits: 9 },
  { iso: "ZA", dialCode: "27", flag: "🇿🇦", nameEn: "South Africa", nameRu: "ЮАР", nameLocal: "South Africa", groups: [2, 3, 4], placeholder: "71 123 4567", minDigits: 9, maxDigits: 9 },
  { iso: "CA", dialCode: "1", flag: "🇨🇦", nameEn: "Canada", nameRu: "Канада", nameLocal: "Canada", groups: [3, 3, 4], placeholder: "416 555 0123", minDigits: 10, maxDigits: 10, priority: 10 },
  { iso: "MX", dialCode: "52", flag: "🇲🇽", nameEn: "Mexico", nameRu: "Мексика", nameLocal: "México", groups: [2, 4, 4], placeholder: "55 1234 5678", minDigits: 10, maxDigits: 10 },
  { iso: "BR", dialCode: "55", flag: "🇧🇷", nameEn: "Brazil", nameRu: "Бразилия", nameLocal: "Brasil", groups: [2, 5, 4], placeholder: "11 91234 5678", minDigits: 10, maxDigits: 11 },
  { iso: "AR", dialCode: "54", flag: "🇦🇷", nameEn: "Argentina", nameRu: "Аргентина", nameLocal: "Argentina", groups: [2, 4, 4], placeholder: "11 2345 6789", minDigits: 10, maxDigits: 11 },
  { iso: "CO", dialCode: "57", flag: "🇨🇴", nameEn: "Colombia", nameRu: "Колумбия", nameLocal: "Colombia", groups: [3, 3, 4], placeholder: "310 123 4567", minDigits: 10, maxDigits: 10 },
  { iso: "CL", dialCode: "56", flag: "🇨🇱", nameEn: "Chile", nameRu: "Чили", nameLocal: "Chile", groups: [1, 4, 4], placeholder: "9 1234 5678", minDigits: 9, maxDigits: 9 },
  { iso: "AU", dialCode: "61", flag: "🇦🇺", nameEn: "Australia", nameRu: "Австралия", nameLocal: "Australia", groups: [3, 3, 3], placeholder: "412 345 678", minDigits: 9, maxDigits: 9 },
  { iso: "NZ", dialCode: "64", flag: "🇳🇿", nameEn: "New Zealand", nameRu: "Новая Зеландия", nameLocal: "New Zealand", groups: [2, 3, 4], placeholder: "21 123 4567", minDigits: 8, maxDigits: 10 },
  { iso: "IN", dialCode: "91", flag: "🇮🇳", nameEn: "India", nameRu: "Индия", nameLocal: "भारत", groups: [5, 5], placeholder: "98765 43210", minDigits: 10, maxDigits: 10 },
  { iso: "CN", dialCode: "86", flag: "🇨🇳", nameEn: "China", nameRu: "Китай", nameLocal: "中国", groups: [3, 4, 4], placeholder: "138 0013 8000", minDigits: 11, maxDigits: 11 },
  { iso: "JP", dialCode: "81", flag: "🇯🇵", nameEn: "Japan", nameRu: "Япония", nameLocal: "日本", groups: [2, 4, 4], placeholder: "90 1234 5678", minDigits: 9, maxDigits: 10 },
  { iso: "KR", dialCode: "82", flag: "🇰🇷", nameEn: "South Korea", nameRu: "Южная Корея", nameLocal: "대한민국", groups: [2, 4, 4], placeholder: "10 1234 5678", minDigits: 9, maxDigits: 10 },
  { iso: "SG", dialCode: "65", flag: "🇸🇬", nameEn: "Singapore", nameRu: "Сингапур", nameLocal: "Singapore", groups: [4, 4], placeholder: "8123 4567", minDigits: 8, maxDigits: 8 },
  { iso: "TH", dialCode: "66", flag: "🇹🇭", nameEn: "Thailand", nameRu: "Таиланд", nameLocal: "ประเทศไทย", groups: [2, 3, 4], placeholder: "81 234 5678", minDigits: 9, maxDigits: 9 },
  { iso: "VN", dialCode: "84", flag: "🇻🇳", nameEn: "Vietnam", nameRu: "Вьетнам", nameLocal: "Việt Nam", groups: [2, 3, 4], placeholder: "91 234 5678", minDigits: 9, maxDigits: 10 },
  { iso: "ID", dialCode: "62", flag: "🇮🇩", nameEn: "Indonesia", nameRu: "Индонезия", nameLocal: "Indonesia", groups: [3, 4, 4], placeholder: "812 3456 7890", minDigits: 9, maxDigits: 12 },
  { iso: "MY", dialCode: "60", flag: "🇲🇾", nameEn: "Malaysia", nameRu: "Малайзия", nameLocal: "Malaysia", groups: [2, 4, 4], placeholder: "12 345 6789", minDigits: 9, maxDigits: 10 },
];

const COUNTRY_BY_ISO = new Map<string, PhoneCountry>(PHONE_COUNTRIES.map((country) => [country.iso, country]));

const COUNTRIES_BY_DIAL_DESC = [...PHONE_COUNTRIES].sort((a, b) => {
  const lenDiff = b.dialCode.length - a.dialCode.length;
  if (lenDiff !== 0) return lenDiff;
  return (b.priority ?? 0) - (a.priority ?? 0);
});

export function getPhoneCountryByIso(iso: unknown): PhoneCountry | undefined {
  if (typeof iso !== "string") return undefined;
  return COUNTRY_BY_ISO.get(iso.trim().toUpperCase());
}

export function normalizePhoneCountryIso(iso: unknown): string | undefined {
  const found = getPhoneCountryByIso(iso);
  return found ? found.iso : undefined;
}

export function resolveDefaultPhoneCountry(defaultCountryIso: string | undefined, language: SiteLanguage = "ru"): PhoneCountry {
  const explicit = getPhoneCountryByIso(defaultCountryIso);
  if (explicit) return explicit;
  const byLanguage = getPhoneCountryByIso(LANGUAGE_DEFAULT_COUNTRY[language]);
  return byLanguage ?? PHONE_COUNTRIES[0]!;
}

const BASE_POPULAR_ISOS = ["SK", "CZ", "RU", "US", "GB", "DE", "GE", "UA", "PL", "TR", "AE"];

export function getPopularPhoneCountries(defaultIso: string, language: SiteLanguage = "ru"): PhoneCountry[] {
  const resolvedDefault = resolveDefaultPhoneCountry(defaultIso, language);
  const langIso = LANGUAGE_DEFAULT_COUNTRY[language];
  const orderedIsos = [...new Set([resolvedDefault.iso, langIso, ...BASE_POPULAR_ISOS])];
  const items: PhoneCountry[] = [];
  for (const iso of orderedIsos) {
    const country = COUNTRY_BY_ISO.get(iso);
    if (country) items.push(country);
    if (items.length >= 8) break;
  }
  return items;
}

function normalizeSearch(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

function scoreCountryMatch(country: PhoneCountry, rawQuery: string, digitQuery: string): number {
  const isoLower = country.iso.toLowerCase();
  const names = [country.nameRu, country.nameEn, country.nameLocal].map(normalizeSearch);

  if (digitQuery) {
    if (country.dialCode === digitQuery) return 100 + (country.priority ?? 0) * 0.01;
    if (country.dialCode.startsWith(digitQuery)) return 80 + (country.priority ?? 0) * 0.01;
  }
  if (!digitQuery && isoLower === rawQuery) return 98;
  if (!digitQuery && isoLower.startsWith(rawQuery)) return 75;

  for (const name of names) {
    if (name === rawQuery) return 90;
    if (name.startsWith(rawQuery)) return 65;
    if (name.split(/[\s&-]+/).some((word) => word.startsWith(rawQuery))) return 55;
  }

  if (digitQuery && country.dialCode.includes(digitQuery)) return 40;
  for (const name of names) {
    if (name.includes(rawQuery)) return 30;
  }
  return 0;
}

/** Мгновенный поиск страны по коду (+421), ISO (SK) или названию (RU/EN/локальному). */
export function filterPhoneCountries(query: string): PhoneCountry[] {
  const cleaned = normalizeSearch(query).replace(/^\++/, "").replace(/\s+/g, " ");
  const digitQuery = cleaned.replace(/\D/g, "");
  if (!cleaned && !digitQuery) return [...PHONE_COUNTRIES];

  const scored: Array<{ country: PhoneCountry; score: number }> = [];
  for (const country of PHONE_COUNTRIES) {
    const score = scoreCountryMatch(country, cleaned, digitQuery);
    if (score > 0) scored.push({ country, score });
  }
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.country.nameEn.localeCompare(b.country.nameEn);
  });
  return scored.map((entry) => entry.country);
}

/** Определяет страну по вводу с `+` или `00`, выбирая самый длинный совпадающий префикс кода. */
export function detectCountryByInput(
  raw: string,
  currentCountry?: PhoneCountry,
): { country: PhoneCountry; nationalDigits: string } | null {
  const trimmed = raw.trim();
  let intlDigits = "";
  if (trimmed.startsWith("+")) {
    intlDigits = trimmed.slice(1).replace(/\D/g, "");
  } else if (trimmed.startsWith("00")) {
    intlDigits = trimmed.slice(2).replace(/\D/g, "");
  } else {
    return null;
  }
  if (!intlDigits) return null;

  let bestLength = 0;
  const longestMatches: PhoneCountry[] = [];
  for (const country of COUNTRIES_BY_DIAL_DESC) {
    if (bestLength > 0 && country.dialCode.length < bestLength) break;
    if (intlDigits.startsWith(country.dialCode)) {
      bestLength = country.dialCode.length;
      longestMatches.push(country);
    }
  }
  if (longestMatches.length === 0) return null;

  const chosen =
    (currentCountry && longestMatches.find((item) => item.iso === currentCountry.iso)) ??
    longestMatches[0]!;
  return {
    country: chosen,
    nationalDigits: intlDigits.slice(chosen.dialCode.length),
  };
}

function groupDigits(digits: string, groups: readonly number[]): string {
  if (!digits) return "";
  const parts: string[] = [];
  let cursor = 0;
  for (const size of groups) {
    if (cursor >= digits.length) break;
    parts.push(digits.slice(cursor, cursor + size));
    cursor += size;
  }
  while (cursor < digits.length) {
    parts.push(digits.slice(cursor, cursor + 3));
    cursor += 3;
  }
  return parts.join(" ");
}

function extractNationalDigits(raw: string, country: PhoneCountry): { nationalDigits: string; country: PhoneCountry } {
  const detected = detectCountryByInput(raw, country);
  if (detected) {
    const cap = Math.max(detected.country.maxDigits, MAX_E164_DIGITS - detected.country.dialCode.length);
    return {
      country: detected.country,
      nationalDigits: detected.nationalDigits.slice(0, cap),
    };
  }

  let digits = raw.replace(/\D/g, "");
  // При вставке международного номера без `+` (например 421901234567 при выбранной SK) не дублируем код страны.
  if (digits.length > country.maxDigits && digits.startsWith(country.dialCode)) {
    digits = digits.slice(country.dialCode.length);
  }
  // Для локальных номеров с транк-префиксом `0` (например 0901 234 567 в SK) аккуратно убираем ведущий ноль.
  if (country.iso !== "IT" && digits.startsWith("0") && !digits.startsWith("00") && digits.length > country.maxDigits) {
    digits = digits.slice(1);
  }
  // Для РФ: `8 (999) 123-45-67` -> `9991234567` (+79991234567).
  if (country.iso === "RU" && digits.length === 11 && digits.startsWith("8")) {
    digits = digits.slice(1);
  }
  const cap = Math.max(country.maxDigits, MAX_E164_DIGITS - country.dialCode.length);
  return {
    country,
    nationalDigits: digits.slice(0, cap),
  };
}

/** Нейтральный плейсхолдер-маска без реалистичных цифр (например, SK -> "___ ___ ___"). */
export function buildPhoneMaskPlaceholder(country: PhoneCountry): string {
  if (!Array.isArray(country.groups) || country.groups.length === 0) return "___ ___ ___";
  return country.groups.map((size) => "_".repeat(Math.max(1, size))).join(" ");
}

/** Адаптивно форматирует номер под выбранную страну (и автопереключает страну при вводе с + / 00). */
export function formatPhoneByCountry(
  raw: string,
  country: PhoneCountry,
): { formatted: string; nationalDigits: string; country: PhoneCountry } {
  const extracted = extractNationalDigits(raw, country);
  return {
    country: extracted.country,
    nationalDigits: extracted.nationalDigits,
    formatted: groupDigits(extracted.nationalDigits, extracted.country.groups),
  };
}

/** Собирает нормализованный международный номер E.164 без дублирования кода страны. */
export function normalizePhoneForSubmit(raw: string, country: PhoneCountry): string {
  const extracted = extractNationalDigits(raw, country);
  if (!extracted.nationalDigits) return "";
  return `+${extracted.country.dialCode}${extracted.nationalDigits}`.slice(0, MAX_E164_DIGITS + 1);
}

/** Проверяет адекватную длину номера для страны без ложной блокировки реальных номеров. */
export function isValidPhoneForCountry(raw: string, country: PhoneCountry): boolean {
  const extracted = extractNationalDigits(raw, country);
  const totalDigits = extracted.country.dialCode.length + extracted.nationalDigits.length;
  return (
    extracted.nationalDigits.length >= extracted.country.minDigits &&
    totalDigits >= MIN_E164_DIGITS &&
    totalDigits <= MAX_E164_DIGITS
  );
}

export type PhonePickerLabels = {
  selectCountry: string;
  searchPlaceholder: string;
  clearSearch: string;
  popular: string;
  allCountries: string;
  empty: string;
};

const PHONE_PICKER_LABELS: Record<SiteLanguage, PhonePickerLabels> = {
  ru: {
    selectCountry: "Выбрать код страны",
    searchPlaceholder: "Поиск страны или кода (+421, SK…)",
    clearSearch: "Очистить поиск",
    popular: "Популярные",
    allCountries: "Все страны",
    empty: "Страна не найдена",
  },
  en: {
    selectCountry: "Select country code",
    searchPlaceholder: "Search country or code (+421, SK…)",
    clearSearch: "Clear search",
    popular: "Popular",
    allCountries: "All countries",
    empty: "No countries found",
  },
  sk: {
    selectCountry: "Vybrať predvoľbu krajiny",
    searchPlaceholder: "Hľadať krajinu alebo kód (+421, SK…)",
    clearSearch: "Vymazať hľadanie",
    popular: "Obľúbené",
    allCountries: "Všetky krajiny",
    empty: "Krajina sa nenašla",
  },
  cs: {
    selectCountry: "Vybrat předvolbu země",
    searchPlaceholder: "Hledat zemi nebo kód (+420, CZ…)",
    clearSearch: "Vymazat hledání",
    popular: "Oblíbené",
    allCountries: "Všechny země",
    empty: "Země nenalezena",
  },
  de: {
    selectCountry: "Ländervorwahl wählen",
    searchPlaceholder: "Land oder Vorwahl suchen (+49, DE…)",
    clearSearch: "Suche löschen",
    popular: "Beliebt",
    allCountries: "Alle Länder",
    empty: "Kein Land gefunden",
  },
  es: {
    selectCountry: "Seleccionar código de país",
    searchPlaceholder: "Buscar país o código (+34, ES…)",
    clearSearch: "Borrar búsqueda",
    popular: "Populares",
    allCountries: "Todos los países",
    empty: "País no encontrado",
  },
  fr: {
    selectCountry: "Choisir l’indicatif pays",
    searchPlaceholder: "Rechercher un pays ou code (+33, FR…)",
    clearSearch: "Effacer la recherche",
    popular: "Populaires",
    allCountries: "Tous les pays",
    empty: "Aucun pays trouvé",
  },
  it: {
    selectCountry: "Seleziona prefisso paese",
    searchPlaceholder: "Cerca paese o prefisso (+39, IT…)",
    clearSearch: "Cancella ricerca",
    popular: "Popolari",
    allCountries: "Tutti i paesi",
    empty: "Nessun paese trovato",
  },
  pt: {
    selectCountry: "Selecionar código do país",
    searchPlaceholder: "Pesquisar país ou código (+351, PT…)",
    clearSearch: "Limpar pesquisa",
    popular: "Populares",
    allCountries: "Todos os países",
    empty: "País não encontrado",
  },
  pl: {
    selectCountry: "Wybierz kierunkowy kraju",
    searchPlaceholder: "Szukaj kraju lub kodu (+48, PL…)",
    clearSearch: "Wyczyść wyszukiwanie",
    popular: "Popularne",
    allCountries: "Wszystkie kraje",
    empty: "Nie znaleziono kraju",
  },
  uk: {
    selectCountry: "Обрати код країни",
    searchPlaceholder: "Пошук країни або коду (+380, UA…)",
    clearSearch: "Очистити пошук",
    popular: "Популярні",
    allCountries: "Усі країни",
    empty: "Країну не знайдено",
  },
  ka: {
    selectCountry: "აირჩიეთ ქვეყნის კოდი",
    searchPlaceholder: "მოძებნეთ ქვეყანა ან კოდი (+995, GE…)",
    clearSearch: "ძებნის გასუფთავება",
    popular: "პოპულარული",
    allCountries: "ყველა ქვეყანა",
    empty: "ქვეყანა ვერ მოიძებნა",
  },
  tr: {
    selectCountry: "Ülke kodu seçin",
    searchPlaceholder: "Ülke veya kod ara (+90, TR…)",
    clearSearch: "Aramayı temizle",
    popular: "Popüler",
    allCountries: "Tüm ülkeler",
    empty: "Ülke bulunamadı",
  },
  nl: {
    selectCountry: "Selecteer landcode",
    searchPlaceholder: "Zoek land of code (+31, NL…)",
    clearSearch: "Zoekopdracht wissen",
    popular: "Populair",
    allCountries: "Alle landen",
    empty: "Geen land gevonden",
  },
  sv: {
    selectCountry: "Välj landskod",
    searchPlaceholder: "Sök land eller kod (+46, SV…)",
    clearSearch: "Rensa sökning",
    popular: "Populära",
    allCountries: "Alla länder",
    empty: "Inget land hittades",
  },
  ar: {
    selectCountry: "اختر رمز الدولة",
    searchPlaceholder: "ابحث عن الدولة أو الرمز (+971…)",
    clearSearch: "مسح البحث",
    popular: "الشائعة",
    allCountries: "جميع الدول",
    empty: "لم يتم العثور على دولة",
  },
};

export function getPhonePickerLabels(language: SiteLanguage = "ru"): PhonePickerLabels {
  return PHONE_PICKER_LABELS[language] ?? PHONE_PICKER_LABELS.en;
}

export function getPhoneCountryDisplayName(country: PhoneCountry, language: SiteLanguage = "ru"): string {
  if (language === "ru") return country.nameRu;
  if (language === "en") return country.nameEn;
  return country.nameLocal || country.nameEn;
}
