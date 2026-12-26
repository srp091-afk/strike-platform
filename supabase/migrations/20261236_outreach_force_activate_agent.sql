-- Принудительная реактивация ИИ-агента в выключенных/поставленных на паузу диалогах при отправке сообщения из рассылки.
alter table public.outreach_campaigns
  add column if not exists force_activate_agent boolean not null default false;
