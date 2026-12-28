-- Stage 2A: Telegram marketing core (subscribers, deep links, broadcasts, recipients)
-- Idempotent migration with RLS and backfill from existing Telegram conversations.

-- ---------------------------------------------------------------------------
-- 1. public.tg_subscribers
-- ---------------------------------------------------------------------------
create table if not exists public.tg_subscribers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  agent_id uuid not null references public.agents(id) on delete cascade,
  chat_id text not null,
  username text null,
  first_name text null,
  last_name text null,
  language_code text null,
  status text not null default 'active' check (status in ('active', 'blocked', 'unsubscribed')),
  tags text[] not null default '{}',
  source text not null default 'bot_start' check (source in ('bot_start', 'deep_link', 'message', 'backfill')),
  deep_link_code text null,
  crm_contact_id uuid null references public.crm_contacts(id) on delete set null,
  subscribed_at timestamptz not null default now(),
  last_interaction_at timestamptz not null default now(),
  blocked_at timestamptz null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists tg_subscribers_user_agent_chat_key
  on public.tg_subscribers (user_id, agent_id, chat_id);

create index if not exists tg_subscribers_user_agent_status_idx
  on public.tg_subscribers (user_id, agent_id, status);

create index if not exists tg_subscribers_tags_gin_idx
  on public.tg_subscribers using gin (tags);

create index if not exists tg_subscribers_deep_link_idx
  on public.tg_subscribers (user_id, agent_id, deep_link_code)
  where deep_link_code is not null;

-- ---------------------------------------------------------------------------
-- 2. public.tg_deep_links
-- ---------------------------------------------------------------------------
create table if not exists public.tg_deep_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  agent_id uuid not null references public.agents(id) on delete cascade,
  code text not null check (char_length(code) between 1 and 48 and code ~ '^[a-zA-Z0-9_-]+$'),
  name text not null,
  assign_tags text[] not null default '{}',
  welcome_text text null,
  clicks_count integer not null default 0,
  created_at timestamptz not null default now()
);

create unique index if not exists tg_deep_links_agent_code_key
  on public.tg_deep_links (agent_id, code);

create index if not exists tg_deep_links_user_agent_created_idx
  on public.tg_deep_links (user_id, agent_id, created_at desc);

-- ---------------------------------------------------------------------------
-- 3. public.tg_broadcasts
-- ---------------------------------------------------------------------------
create table if not exists public.tg_broadcasts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  agent_id uuid not null references public.agents(id) on delete cascade,
  name text not null,
  status text not null default 'draft' check (status in ('draft', 'scheduled', 'sending', 'paused', 'completed', 'failed')),
  message_text text not null default '',
  media_type text not null default 'none' check (media_type in ('none', 'photo', 'document')),
  media_url text null,
  buttons jsonb not null default '[]'::jsonb,
  audience_filter jsonb not null default '{"mode":"all"}'::jsonb,
  inject_to_agent_context boolean not null default true,
  scheduled_at timestamptz null,
  started_at timestamptz null,
  completed_at timestamptz null,
  total_recipients integer not null default 0,
  sent_count integer not null default 0,
  blocked_count integer not null default 0,
  failed_count integer not null default 0,
  clicks_count integer not null default 0,
  last_error text null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists tg_broadcasts_user_agent_created_idx
  on public.tg_broadcasts (user_id, agent_id, created_at desc);

create index if not exists tg_broadcasts_status_scheduled_idx
  on public.tg_broadcasts (status, scheduled_at)
  where status in ('scheduled', 'sending');

-- ---------------------------------------------------------------------------
-- 4. public.tg_broadcast_recipients
-- ---------------------------------------------------------------------------
create table if not exists public.tg_broadcast_recipients (
  id uuid primary key default gen_random_uuid(),
  broadcast_id uuid not null references public.tg_broadcasts(id) on delete cascade,
  subscriber_id uuid not null references public.tg_subscribers(id) on delete cascade,
  chat_id text not null,
  status text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'blocked', 'failed')),
  telegram_message_id bigint null,
  error_message text null,
  claimed_at timestamptz null,
  sent_at timestamptz null,
  clicked_at timestamptz null
);

create unique index if not exists tg_broadcast_recipients_broadcast_subscriber_key
  on public.tg_broadcast_recipients (broadcast_id, subscriber_id);

create index if not exists tg_broadcast_recipients_broadcast_status_idx
  on public.tg_broadcast_recipients (broadcast_id, status);

create index if not exists tg_broadcast_recipients_broadcast_chat_idx
  on public.tg_broadcast_recipients (broadcast_id, chat_id);

-- ---------------------------------------------------------------------------
-- 5. Row Level Security
-- ---------------------------------------------------------------------------
alter table public.tg_subscribers enable row level security;
alter table public.tg_deep_links enable row level security;
alter table public.tg_broadcasts enable row level security;
alter table public.tg_broadcast_recipients enable row level security;

drop policy if exists "tg_subscribers_owner_all" on public.tg_subscribers;
create policy "tg_subscribers_owner_all"
  on public.tg_subscribers
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "tg_deep_links_owner_all" on public.tg_deep_links;
create policy "tg_deep_links_owner_all"
  on public.tg_deep_links
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "tg_broadcasts_owner_all" on public.tg_broadcasts;
create policy "tg_broadcasts_owner_all"
  on public.tg_broadcasts
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "tg_broadcast_recipients_owner_all" on public.tg_broadcast_recipients;
create policy "tg_broadcast_recipients_owner_all"
  on public.tg_broadcast_recipients
  for all
  using (
    exists (
      select 1
      from public.tg_broadcasts b
      where b.id = tg_broadcast_recipients.broadcast_id
        and b.user_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1
      from public.tg_broadcasts b
      where b.id = tg_broadcast_recipients.broadcast_id
        and b.user_id = auth.uid()
    )
  );

-- ---------------------------------------------------------------------------
-- 6. Idempotent backfill from existing Telegram conversations
-- ---------------------------------------------------------------------------
insert into public.tg_subscribers (
  user_id,
  agent_id,
  chat_id,
  first_name,
  last_name,
  status,
  source,
  subscribed_at,
  last_interaction_at
)
select distinct on (c.user_id, c.agent_id, trim(c.external_chat_id))
  c.user_id,
  c.agent_id,
  trim(c.external_chat_id) as chat_id,
  nullif(split_part(trim(coalesce(c.contact_name, '')), ' ', 1), '') as first_name,
  nullif(
    trim(
      substring(
        trim(coalesce(c.contact_name, ''))
        from char_length(split_part(trim(coalesce(c.contact_name, '')), ' ', 1)) + 1
      )
    ),
    ''
  ) as last_name,
  'active' as status,
  'backfill' as source,
  coalesce(c.created_at, now()) as subscribed_at,
  coalesce(c.last_message_at, c.created_at, now()) as last_interaction_at
from public.conversations c
inner join public.integrations i on i.id = c.integration_id
inner join public.agents a on a.id = c.agent_id
where i.provider = 'telegram'
  and c.agent_id is not null
  and c.user_id is not null
  and trim(coalesce(c.external_chat_id, '')) ~ '^-?[0-9]+$'
  and coalesce(nullif(trim(a.tg_bot_token), ''), nullif(trim(a.telegram_bot_token), '')) is not null
  and coalesce(a.telegram_type, 'bot') <> 'userbot'
order by c.user_id, c.agent_id, trim(c.external_chat_id), coalesce(c.last_message_at, c.created_at) desc
on conflict (user_id, agent_id, chat_id) do nothing;
