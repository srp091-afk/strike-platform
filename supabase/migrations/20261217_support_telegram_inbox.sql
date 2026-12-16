-- Двусторонняя синхронизация Telegram-бота поддержки и единый Inbox обращений
-- Идемпотентная миграция: повторный запуск безопасен.

-- 1. Настройки подключения Telegram-бота поддержки
alter table public.platform_support_settings
  add column if not exists telegram_bot_token text null,
  add column if not exists telegram_webhook_secret text null,
  add column if not exists telegram_webhook_connected_at timestamptz null,
  add column if not exists telegram_start_greeting text null;

update public.platform_support_settings
set telegram_start_greeting = 'Здравствуйте! Напишите ваш вопрос — команда поддержки STRIKE ответит вам здесь в ближайшее время.'
where id = 'default'
  and (telegram_start_greeting is null or btrim(telegram_start_greeting) = '');

-- 2. Постоянная привязка telegram_chat_id -> user_id при переходе по deep-link (/start <payload>)
-- Позволяет не создавать пустые тикеты до реального вопроса пользователя.
create table if not exists public.support_telegram_links (
  telegram_chat_id bigint primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  telegram_username text null,
  updated_at timestamptz not null default now()
);

alter table public.support_telegram_links enable row level security;
revoke all on table public.support_telegram_links from anon, authenticated;

-- 3. Расширение public.support_tickets для единого Inbox (Виджет + Telegram)
alter table public.support_tickets
  add column if not exists source text not null default 'widget',
  add column if not exists telegram_chat_id bigint null,
  add column if not exists telegram_username text null,
  add column if not exists unread_count integer not null default 0,
  add column if not exists last_message_at timestamptz not null default now();

alter table public.support_tickets
  alter column user_id drop not null,
  alter column user_email drop not null;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'support_tickets_source_check'
      and conrelid = 'public.support_tickets'::regclass
  ) then
    alter table public.support_tickets
      add constraint support_tickets_source_check check (source in ('widget', 'telegram'));
  end if;
end $$;

update public.support_tickets
set last_message_at = created_at
where last_message_at is null;

create index if not exists support_tickets_telegram_chat_status_idx
  on public.support_tickets (telegram_chat_id, status)
  where telegram_chat_id is not null;

create index if not exists support_tickets_last_message_idx
  on public.support_tickets (last_message_at desc);

create index if not exists support_tickets_source_last_message_idx
  on public.support_tickets (source, last_message_at desc);

-- 4. Таблица переписки внутри обращения (единый Inbox)
create table if not exists public.support_ticket_messages (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.support_tickets (id) on delete cascade,
  sender_role text not null check (sender_role in ('user', 'admin', 'system')),
  content text not null,
  telegram_message_id bigint null,
  attachments jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists support_ticket_messages_ticket_created_idx
  on public.support_ticket_messages (ticket_id, created_at asc);

create unique index if not exists support_ticket_messages_tg_dedup_idx
  on public.support_ticket_messages (ticket_id, telegram_message_id)
  where telegram_message_id is not null;

alter table public.support_ticket_messages enable row level security;
revoke all on table public.support_ticket_messages from anon, authenticated;
