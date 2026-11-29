import type { VoiceLocale } from "@/lib/sites/quiz-schema";

export type AiAvatarPreset = {
  id: string;
  name: string;
  styleTag: string;
  roleHint: string;
  previewImageUrl: string;
  accentTone: string;
  languages: VoiceLocale[];
};

export const AI_AVATARS: AiAvatarPreset[] = [
  preset("alexei", "Алексей Громов", "Недвижимость", "Эксперт по объектам", "/assets/avatars/alex.jpg", "#C4A484", ["ru", "en"]),
  preset("mark", "Марк Эллис", "Финансы", "Советник по капиталу", "/assets/avatars/mark.jpg", "#94A3B8", ["ru", "en", "de"]),
  preset("ivan", "Иван Петров", "Архитектура", "Руководитель проектов", "/assets/avatars/ivan.jpg", "#A8A29E", ["ru", "en"]),
  preset("elena", "Елена Соколова", "Недвижимость", "Руководитель отдела", "/assets/avatars/elena.jpg", "#E7C4B0", ["ru", "en", "es"]),
  preset("anna", "Анна Келлер", "Медицина", "Куратор программ", "/assets/avatars/anna.jpg", "#E8C8D0", ["ru", "en", "de"]),
  preset("maria", "Мария Волкова", "Консалтинг", "Партнёр практики", "/assets/avatars/maria.jpg", "#D4D4D8", ["ru", "en", "es"]),
];

export const TRUST_PORTRAITS = [
  "/assets/avatars/alex.jpg",
  "/assets/avatars/mark.jpg",
  "/assets/avatars/elena.jpg",
  "/assets/avatars/anna.jpg",
];

export function findAvatar(id: string | null | undefined) {
  return AI_AVATARS.find((item) => item.id === id) ?? null;
}

export function consultantPortrait(consultant: { avatarUrl: string | null; aiAvatarId: string | null }) {
  if (consultant.avatarUrl) return consultant.avatarUrl;
  return findAvatar(consultant.aiAvatarId)?.previewImageUrl ?? null;
}

function preset(id: string, name: string, styleTag: string, roleHint: string, previewImageUrl: string, accentTone: string, languages: VoiceLocale[]): AiAvatarPreset {
  return { id, name, styleTag, roleHint, previewImageUrl, accentTone, languages };
}
