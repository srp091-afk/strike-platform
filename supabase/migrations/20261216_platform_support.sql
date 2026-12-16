-- Внутренняя система поддержки платформы STRIKE (STRIKE Concierge)
-- Идемпотентная миграция: повторный запуск безопасен.

-- 1. Изоляция системного агента в public.agents
alter table public.agents
  add column if not exists system_role text null;

create unique index if not exists agents_system_role_unique_idx
  on public.agents (system_role)
  where system_role is not null;

-- Обновляем RLS-политики public.agents: обычный пользователь видит и меняет только свои НЕ-системные агенты
drop policy if exists agents_select_own on public.agents;
create policy agents_select_own
  on public.agents for select
  to authenticated
  using (user_id = auth.uid() and system_role is null);

drop policy if exists agents_insert_own on public.agents;
create policy agents_insert_own
  on public.agents for insert
  to authenticated
  with check (user_id = auth.uid() and system_role is null);

drop policy if exists agents_update_own on public.agents;
create policy agents_update_own
  on public.agents for update
  to authenticated
  using (user_id = auth.uid() and system_role is null)
  with check (user_id = auth.uid() and system_role is null);

drop policy if exists agents_delete_own on public.agents;
create policy agents_delete_own
  on public.agents for delete
  to authenticated
  using (user_id = auth.uid() and system_role is null);

-- Защита файлов БЗ системного агента на уровне RLS
drop policy if exists "agent_knowledge_files_select_own" on public.agent_knowledge_files;
create policy "agent_knowledge_files_select_own"
  on public.agent_knowledge_files for select
  to authenticated
  using (
    exists (
      select 1
      from public.agents
      where agents.id = agent_knowledge_files.agent_id
        and agents.user_id = auth.uid()
        and agents.system_role is null
    )
  );

-- 2. Настройки виджета и уведомлений поддержки (синглтон, закрыт от обычных пользователей)
create table if not exists public.platform_support_settings (
  id text primary key default 'default',
  enabled boolean not null default true,
  telegram_bot_username text not null default 'strikeplatformsupport_bot',
  admin_notify_telegram_chat_id text null,
  admin_notify_email text null,
  welcome_message text null,
  response_time_hint text null,
  quick_prompts jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

insert into public.platform_support_settings (
  id,
  enabled,
  telegram_bot_username,
  welcome_message,
  response_time_hint
)
values (
  'default',
  true,
  'strikeplatformsupport_bot',
  'Здравствуйте! Я STRIKE Concierge — помогу настроить агентов, каналы, CRM и тарифы.',
  'Обычно отвечаем в течение 15 минут'
)
on conflict (id) do nothing;

alter table public.platform_support_settings enable row level security;

-- Намеренно не создаём политик для anon/authenticated: доступ только через service_role.
revoke all on table public.platform_support_settings from anon, authenticated;

-- 3. Диалоги с ИИ-поддержкой (изолированы от клиентских conversations)
create table if not exists public.support_threads (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'open' check (status in ('open', 'closed')),
  mode text not null default 'ai' check (mode in ('ai', 'operator')),
  last_page_url text null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists support_threads_user_status_idx
  on public.support_threads (user_id, status, updated_at desc);

alter table public.support_threads enable row level security;

drop policy if exists support_threads_select_own on public.support_threads;
create policy support_threads_select_own
  on public.support_threads for select
  to authenticated
  using (user_id = auth.uid());

drop policy if exists support_threads_insert_own on public.support_threads;
create policy support_threads_insert_own
  on public.support_threads for insert
  to authenticated
  with check (user_id = auth.uid());

drop policy if exists support_threads_update_own on public.support_threads;
create policy support_threads_update_own
  on public.support_threads for update
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- 4. Сообщения диалогов поддержки
create table if not exists public.support_messages (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.support_threads (id) on delete cascade,
  role text not null check (role in ('user', 'assistant', 'system')),
  content text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists support_messages_thread_created_idx
  on public.support_messages (thread_id, created_at asc);

alter table public.support_messages enable row level security;

drop policy if exists support_messages_select_own on public.support_messages;
create policy support_messages_select_own
  on public.support_messages for select
  to authenticated
  using (
    exists (
      select 1
      from public.support_threads t
      where t.id = support_messages.thread_id
        and t.user_id = auth.uid()
    )
  );

drop policy if exists support_messages_insert_own on public.support_messages;
create policy support_messages_insert_own
  on public.support_messages for insert
  to authenticated
  with check (
    exists (
      select 1
      from public.support_threads t
      where t.id = support_messages.thread_id
        and t.user_id = auth.uid()
    )
  );

-- 5. Тикеты / обращения в живую поддержку
create sequence if not exists public.support_ticket_number_seq
  start with 1001
  increment by 1;

create table if not exists public.support_tickets (
  id uuid primary key default gen_random_uuid(),
  ticket_number text unique not null default ('STR-' || nextval('public.support_ticket_number_seq')::text),
  user_id uuid not null references auth.users (id) on delete cascade,
  thread_id uuid null references public.support_threads (id) on delete set null,
  user_name text not null,
  user_email text not null,
  user_telegram text null,
  category text not null check (category in ('setup', 'technical', 'billing', 'feedback')),
  message text not null,
  ai_summary text null,
  page_url text null,
  attachments jsonb not null default '[]'::jsonb,
  tech_context jsonb not null default '{}'::jsonb,
  status text not null default 'new' check (status in ('new', 'in_progress', 'resolved')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists support_tickets_user_created_idx
  on public.support_tickets (user_id, created_at desc);

create index if not exists support_tickets_status_created_idx
  on public.support_tickets (status, created_at desc);

alter table public.support_tickets enable row level security;

drop policy if exists support_tickets_select_own on public.support_tickets;
create policy support_tickets_select_own
  on public.support_tickets for select
  to authenticated
  using (user_id = auth.uid());

drop policy if exists support_tickets_insert_own on public.support_tickets;
create policy support_tickets_insert_own
  on public.support_tickets for insert
  to authenticated
  with check (user_id = auth.uid());

-- 6. Приватный бакет для скриншотов в тикетах
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'support_attachments',
  'support_attachments',
  false,
  5242880,
  array['image/png', 'image/jpeg', 'image/webp']
)
on conflict (id) do update
set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists support_attachments_service_role_all on storage.objects;
create policy support_attachments_service_role_all
  on storage.objects for all
  to service_role
  using (bucket_id = 'support_attachments')
  with check (bucket_id = 'support_attachments');
