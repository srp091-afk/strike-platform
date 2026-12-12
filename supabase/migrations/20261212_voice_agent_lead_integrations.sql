-- Голосовые агенты: расширенные интеграции лидов (Telegram-шаблон, несколько Email + тема/шаблон, Google Таблицы).
-- Идемпотентная миграция со 100% обратной совместимостью для ранее настроенных агентов.

alter table public.voice_agent_configs
  add column if not exists telegram_enabled boolean,
  add column if not exists telegram_template text,
  add column if not exists email_recipients text,
  add column if not exists email_subject text,
  add column if not exists email_template text,
  add column if not exists sheets_enabled boolean not null default false,
  add column if not exists sheets_mode text not null default 'new_sheet',
  add column if not exists sheets_sheet_name text not null default 'Заявки STRIKE',
  add column if not exists sheets_webhook_url text;

alter table public.voice_agent_configs drop constraint if exists voice_agent_configs_sheets_mode_check;
alter table public.voice_agent_configs
  add constraint voice_agent_configs_sheets_mode_check
  check (sheets_mode in ('new_sheet', 'existing_table'));

-- Сохраняем текущее поведение для уже существующих голосовых агентов:
-- 1) если ранее был задан telegram_chat_id и не выключен notify_on_lead, фиксируем telegram_enabled = true;
update public.voice_agent_configs as c
set telegram_enabled = (coalesce(c.notify_on_lead, true) and nullif(trim(coalesce(a.telegram_chat_id, '')), '') is not null)
from public.agents as a
where c.agent_id = a.id
  and c.telegram_enabled is null;

-- 2) если ранее был задан одиночный notify_email_address, переносим его в email_recipients.
update public.voice_agent_configs as c
set email_recipients = trim(a.notify_email_address)
from public.agents as a
where c.agent_id = a.id
  and coalesce(trim(c.email_recipients), '') = ''
  and coalesce(trim(a.notify_email_address), '') <> '';
