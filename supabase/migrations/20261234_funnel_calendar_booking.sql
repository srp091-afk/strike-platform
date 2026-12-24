-- Встроенная запись в календарь на шаге «Контакт» воронок/квизов.
-- Повторный запуск безопасен (идемпотентная миграция).

alter table public.site_submissions
  add column if not exists booking_data jsonb null;

alter table public.profiles
  add column if not exists gcal_refresh_token text null,
  add column if not exists gcal_email text null;
