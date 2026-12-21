import { normalizeSiteLanguage, type SiteLanguage } from "@/lib/sites/i18n";

export type ContactFormCopy = {
  labelName: string;
  labelPhone: string;
  labelEmail: string;
  labelMessenger: string;
};

export const CONTACT_FORM_COPY: Record<SiteLanguage, ContactFormCopy> = {
  ru: {
    labelName: "Имя",
    labelPhone: "Телефон",
    labelEmail: "Email",
    labelMessenger: "Куда отправить расчёт?",
  },
  en: {
    labelName: "Name",
    labelPhone: "Phone",
    labelEmail: "Email",
    labelMessenger: "Where should we send your estimate?",
  },
  ka: {
    labelName: "სახელი",
    labelPhone: "ტელეფონი",
    labelEmail: "ელფოსტა",
    labelMessenger: "სად გამოგიგზავნოთ გათვლა?",
  },
  uk: {
    labelName: "Імʼя",
    labelPhone: "Телефон",
    labelEmail: "Email",
    labelMessenger: "Куди надіслати розрахунок?",
  },
  de: {
    labelName: "Name",
    labelPhone: "Telefon",
    labelEmail: "E-Mail",
    labelMessenger: "Wohin sollen wir Ihre Schätzung senden?",
  },
  es: {
    labelName: "Nombre",
    labelPhone: "Teléfono",
    labelEmail: "Correo electrónico",
    labelMessenger: "¿Dónde le enviamos el presupuesto?",
  },
  fr: {
    labelName: "Nom",
    labelPhone: "Téléphone",
    labelEmail: "E-mail",
    labelMessenger: "Où envoyer votre estimation ?",
  },
  tr: {
    labelName: "Ad",
    labelPhone: "Telefon",
    labelEmail: "E-posta",
    labelMessenger: "Hesaplamayı nereye gönderelim?",
  },
  pl: {
    labelName: "Imię",
    labelPhone: "Telefon",
    labelEmail: "E-mail",
    labelMessenger: "Dokąd wysłać wycenę?",
  },
  it: {
    labelName: "Nome",
    labelPhone: "Telefono",
    labelEmail: "E-mail",
    labelMessenger: "Dove ti inviamo il preventivo?",
  },
  sk: {
    labelName: "Meno",
    labelPhone: "Telefón",
    labelEmail: "E-mail",
    labelMessenger: "Kam vám máme poslať odhad?",
  },
  cs: {
    labelName: "Jméno",
    labelPhone: "Telefon",
    labelEmail: "E-mail",
    labelMessenger: "Kam vám máme poslat odhad?",
  },
  pt: {
    labelName: "Nome",
    labelPhone: "Telefone",
    labelEmail: "E-mail",
    labelMessenger: "Para onde enviamos o orçamento?",
  },
  ar: {
    labelName: "الاسم",
    labelPhone: "الهاتف",
    labelEmail: "البريد الإلكتروني",
    labelMessenger: "أين نرسل لك التقدير؟",
  },
  nl: {
    labelName: "Naam",
    labelPhone: "Telefoon",
    labelEmail: "E-mail",
    labelMessenger: "Waar mogen we de berekening naartoe sturen?",
  },
  sv: {
    labelName: "Namn",
    labelPhone: "Telefon",
    labelEmail: "E-post",
    labelMessenger: "Vart ska vi skicka din beräkning?",
  },
};

export function getContactFormCopy(language?: unknown): ContactFormCopy {
  return CONTACT_FORM_COPY[normalizeSiteLanguage(language)];
}
