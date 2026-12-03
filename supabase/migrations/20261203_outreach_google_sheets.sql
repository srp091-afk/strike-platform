-- Нативная синхронизация кампаний лидогенерации с Google Таблицами.
alter table public.outreach_campaigns
  add column if not exists google_sheets_config jsonb default null;
