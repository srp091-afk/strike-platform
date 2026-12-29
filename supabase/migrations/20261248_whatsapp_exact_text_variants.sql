-- Варианты точного текста (до 5 штук) для случайной ротации при отправке WhatsApp-рассылок.
alter table public.outreach_campaigns
  add column if not exists exact_text_variants jsonb not null default '[]'::jsonb;
