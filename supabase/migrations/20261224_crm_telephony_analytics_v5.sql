-- CRM Фаза 5: Модуль телефонии (SIP / АТС) и журнал звонков + индексы аналитики.
-- Повторный запуск безопасен (идемпотентная миграция).

-- ---------------------------------------------------------------------------
-- 1. Конфигурации АТС и SIP-провайдеров (crm_telephony_configs)
-- ---------------------------------------------------------------------------
create table if not exists public.crm_telephony_configs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  provider text not null,
  name text not null,
  public_token text not null,
  credentials jsonb not null default '{}'::jsonb,
  extension_map jsonb not null default '{}'::jsonb,
  auto_create_deal boolean not null default true,
  pipeline_id uuid null references public.crm_pipelines (id) on delete set null,
  stage_id uuid null references public.crm_stages (id) on delete set null,
  auto_transcribe boolean not null default true,
  is_active boolean not null default true,
  last_event_at timestamptz null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint crm_telephony_configs_provider_check check (
    provider in ('zadarma', 'twilio', 'binotel', 'mango', 'sipuni', 'custom_sip')
  )
);

create unique index if not exists crm_telephony_configs_token_uidx
  on public.crm_telephony_configs (public_token);

create index if not exists crm_telephony_configs_user_active_idx
  on public.crm_telephony_configs (user_id, is_active);

-- ---------------------------------------------------------------------------
-- 2. Единый журнал звонков телефонии (crm_calls)
-- ---------------------------------------------------------------------------
create table if not exists public.crm_calls (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  config_id uuid null references public.crm_telephony_configs (id) on delete set null,
  deal_id uuid null references public.crm_deals (id) on delete set null,
  contact_id uuid null references public.crm_contacts (id) on delete set null,
  activity_id uuid null references public.crm_activities (id) on delete set null,
  external_call_id text not null,
  provider text not null,
  direction text not null,
  status text not null default 'ringing',
  caller_number text not null default '',
  callee_number text not null default '',
  client_phone_normalized text null,
  internal_extension text null,
  owner_id uuid null,
  owner_name text null,
  duration_sec integer not null default 0,
  recording_url text null,
  storage_path text null,
  transcript text null,
  ai_summary jsonb null,
  started_at timestamptz not null default now(),
  ended_at timestamptz null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint crm_calls_direction_check check (direction in ('inbound', 'outbound')),
  constraint crm_calls_status_check check (
    status in ('ringing', 'answered', 'completed', 'missed', 'failed')
  )
);

create unique index if not exists crm_calls_user_provider_ext_uidx
  on public.crm_calls (user_id, provider, external_call_id);

create index if not exists crm_calls_user_status_started_idx
  on public.crm_calls (user_id, status, started_at desc);

create index if not exists crm_calls_user_deal_started_idx
  on public.crm_calls (user_id, deal_id, started_at desc);

create index if not exists crm_calls_user_phone_norm_idx
  on public.crm_calls (user_id, client_phone_normalized)
  where client_phone_normalized is not null;

-- ---------------------------------------------------------------------------
-- 3. RLS-политики (владелец = auth.uid())
-- ---------------------------------------------------------------------------
alter table public.crm_telephony_configs enable row level security;
alter table public.crm_calls enable row level security;

drop policy if exists crm_telephony_configs_owner_all on public.crm_telephony_configs;
create policy crm_telephony_configs_owner_all on public.crm_telephony_configs
  for all
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists crm_calls_owner_all on public.crm_calls;
create policy crm_calls_owner_all on public.crm_calls
  for all
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
