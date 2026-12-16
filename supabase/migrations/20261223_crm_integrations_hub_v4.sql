-- CRM Фаза 4: Хаб интеграций (сайты/вебхуки, правила каналов, REST API-ключи, исходящие webhooks, триггеры этапов).
-- Повторный запуск безопасен (идемпотентная миграция).

-- ---------------------------------------------------------------------------
-- 1. Входящие источники: JS Form Catcher и вебхуки (Tilda/Webflow/WP/Taplink/Custom)
-- ---------------------------------------------------------------------------
create table if not exists public.crm_inbound_sources (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  name text not null,
  kind text not null,
  public_token text not null,
  allowed_origins text[] not null default '{}',
  pipeline_id uuid not null references public.crm_pipelines (id) on delete cascade,
  stage_id uuid not null references public.crm_stages (id),
  field_mapping jsonb not null default '{}'::jsonb,
  last_sample_payload jsonb null,
  last_sample_at timestamptz null,
  is_active boolean not null default true,
  leads_count integer not null default 0,
  last_lead_at timestamptz null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint crm_inbound_sources_kind_check check (
    kind in ('js_snippet', 'tilda', 'webflow', 'wordpress', 'taplink', 'custom_webhook')
  )
);

create unique index if not exists crm_inbound_sources_token_uidx
  on public.crm_inbound_sources (public_token);

create index if not exists crm_inbound_sources_user_created_idx
  on public.crm_inbound_sources (user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- 2. Правила автосоздания сделок из нативных каналов STRIKE
-- ---------------------------------------------------------------------------
create table if not exists public.crm_channel_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  provider text not null,
  agent_id uuid null,
  pipeline_id uuid not null references public.crm_pipelines (id) on delete cascade,
  stage_id uuid not null references public.crm_stages (id),
  create_on_first_message boolean not null default true,
  dedupe_open_deal boolean not null default true,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint crm_channel_rules_provider_check check (
    provider in ('whatsapp', 'telegram', 'instagram', 'widget', 'messenger', 'viber', 'email', 'all')
  )
);

create index if not exists crm_channel_rules_user_provider_active_idx
  on public.crm_channel_rules (user_id, provider, is_active);

-- ---------------------------------------------------------------------------
-- 3. REST API-ключи (/api/v1/crm/*)
-- ---------------------------------------------------------------------------
create table if not exists public.crm_api_keys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  name text not null,
  key_prefix text not null,
  key_hash text not null,
  default_pipeline_id uuid null references public.crm_pipelines (id) on delete set null,
  default_stage_id uuid null references public.crm_stages (id) on delete set null,
  is_active boolean not null default true,
  last_used_at timestamptz null,
  created_at timestamptz not null default now()
);

create unique index if not exists crm_api_keys_hash_uidx
  on public.crm_api_keys (key_hash);

create index if not exists crm_api_keys_user_created_idx
  on public.crm_api_keys (user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- 4. Исходящие Webhooks и журнал доставок
-- ---------------------------------------------------------------------------
create table if not exists public.crm_outgoing_webhooks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  name text not null,
  target_url text not null,
  secret text not null,
  events text[] not null default '{}',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists crm_outgoing_webhooks_user_active_idx
  on public.crm_outgoing_webhooks (user_id, is_active);

create table if not exists public.crm_webhook_deliveries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  webhook_id uuid not null references public.crm_outgoing_webhooks (id) on delete cascade,
  event_type text not null,
  status_code integer null,
  ok boolean not null default false,
  duration_ms integer null,
  error_message text null,
  payload_preview jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists crm_webhook_deliveries_webhook_created_idx
  on public.crm_webhook_deliveries (webhook_id, created_at desc);

create index if not exists crm_webhook_deliveries_user_created_idx
  on public.crm_webhook_deliveries (user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- 5. Простые триггеры на этапах воронки
-- ---------------------------------------------------------------------------
create table if not exists public.crm_stage_triggers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  pipeline_id uuid not null references public.crm_pipelines (id) on delete cascade,
  stage_id uuid not null references public.crm_stages (id) on delete cascade,
  action_type text not null,
  config jsonb not null default '{}'::jsonb,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint crm_stage_triggers_action_check check (
    action_type in ('create_task', 'notify', 'webhook')
  )
);

create index if not exists crm_stage_triggers_user_stage_active_idx
  on public.crm_stage_triggers (user_id, stage_id, is_active);

-- ---------------------------------------------------------------------------
-- 6. Расширение crm_activities_type_check под уведомления автоматизации
-- ---------------------------------------------------------------------------
alter table public.crm_activities
  drop constraint if exists crm_activities_type_check;

alter table public.crm_activities
  add constraint crm_activities_type_check check (
    type in (
      'note_text',
      'note_voice',
      'file',
      'stage_change',
      'deal_created',
      'call',
      'ai_summary',
      'task_created',
      'task_done',
      'automation_notice'
    )
  );

-- ---------------------------------------------------------------------------
-- 7. RLS-политики (владелец = auth.uid())
-- ---------------------------------------------------------------------------
alter table public.crm_inbound_sources enable row level security;
alter table public.crm_channel_rules enable row level security;
alter table public.crm_api_keys enable row level security;
alter table public.crm_outgoing_webhooks enable row level security;
alter table public.crm_webhook_deliveries enable row level security;
alter table public.crm_stage_triggers enable row level security;

drop policy if exists crm_inbound_sources_owner_all on public.crm_inbound_sources;
create policy crm_inbound_sources_owner_all on public.crm_inbound_sources
  for all
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists crm_channel_rules_owner_all on public.crm_channel_rules;
create policy crm_channel_rules_owner_all on public.crm_channel_rules
  for all
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists crm_api_keys_owner_all on public.crm_api_keys;
create policy crm_api_keys_owner_all on public.crm_api_keys
  for all
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists crm_outgoing_webhooks_owner_all on public.crm_outgoing_webhooks;
create policy crm_outgoing_webhooks_owner_all on public.crm_outgoing_webhooks
  for all
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists crm_webhook_deliveries_owner_all on public.crm_webhook_deliveries;
create policy crm_webhook_deliveries_owner_all on public.crm_webhook_deliveries
  for all
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists crm_stage_triggers_owner_all on public.crm_stage_triggers;
create policy crm_stage_triggers_owner_all on public.crm_stage_triggers
  for all
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
