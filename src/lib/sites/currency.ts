import { getSiteLanguageConfig, normalizeSiteLanguage, type SiteLanguage } from "@/lib/sites/i18n";

/** Валюта по тексту промпта и ответов. Явная иностранная валюта важнее общих слов, иначе берётся валюта языка сайта. */
export function detectCurrency(source: string, language: SiteLanguage = "ru"): { symbol: string; position: "before" | "after" } {
  const text = source.toLowerCase();
  if (/r\$|\bbrl\b|reais|são paulo|\bbrasil\b|\bbrazil\b/i.test(text)) return { symbol: "R$", position: "before" };
  if (/د\.إ|\baed\b|درهم|dirham|دبي|الإمارات/i.test(text)) return { symbol: "AED", position: "after" };
  if (/\$|\busd\b|\bбали\b|дуба[йя]|оаэ|\bсша\b|америк|\bdubai\b|\busa\b|\bbali\b/.test(text)) return { symbol: "$", position: "before" };
  if (/£|\bgbp\b/.test(text)) return { symbol: "£", position: "before" };
  if (/kč|\bczk\b|\bpraha\b|\bprague\b|праг[ае]|чехи|czech|\bbrno\b/i.test(text)) return { symbol: "Kč", position: "after" };
  if (/ر\.س|\bsar\b|ريال|الرياض|\briyadh\b|\bsaudi\b|السعودية/i.test(text)) return { symbol: "SAR", position: "after" };
  if (/\bsek\b|kronor|\bstockholm\b|стокгольм/i.test(text)) return { symbol: "kr", position: "after" };
  if (/₾|\bgel\b|лари|ლარი|თბილის|ბათუმ|тбилис|батум|грузи|\bgeorgia\b|\btbilisi\b|\bbatumi\b/.test(text)) return { symbol: "₾", position: "after" };
  if (/₴|\buah\b|\bгрн\b|гривн|київ|\bkyiv\b|\bkiev\b/.test(text)) return { symbol: "₴", position: "after" };
  if (/₺|\btry\b|\blira\b|лир/.test(text)) return { symbol: "₺", position: "after" };
  if (/\bzł\b|\bpln\b|zloty|злотых|варшав|польш|краков|\bwarsaw\b|\bwarszaw|\bpoland\b|\bpolsk/i.test(text)) return { symbol: "zł", position: "after" };
  if (/₸|\bkzt\b|тенге|алматы|астан/.test(text)) return { symbol: "₸", position: "after" };
  if (/€|\beur\b|\bевро\b|европ|братислав|словак|\bbratislav|\bslovak|\bvienna\b|берлин|мюнхен|париж|мадрид|барселон|милан|амстердам|лиссабон|\bberlin\b|\bmunich\b|\bparis\b|\bmadrid\b|\bbarcelona\b|\brome\b|\bmilan\b|\bamsterdam\b|\blisbon\b/i.test(text)) return { symbol: "€", position: "after" };
  if (/₽|\brub\b|\bруб\b|рубл/.test(text)) return { symbol: "₽", position: "after" };
  const lang = normalizeSiteLanguage(language);
  return getSiteLanguageConfig(lang).defaultCurrency;
}
