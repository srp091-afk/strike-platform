-- STRIKE CRM: валюта по умолчанию рабочего пространства (public.crm_team_settings).
-- Повторный запуск безопасен (идемпотентная миграция).

alter table public.crm_team_settings
  add column if not exists default_currency text not null default 'USD';
