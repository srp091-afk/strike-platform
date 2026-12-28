-- Stage 2: Meta CRM & AI Conversions API config table and CRM event log columns/dedupe index.
-- Idempotent migration: safe to run multiple times.

create table if not exists public.crm_meta_capi_configs (
  user_id uuid primary key,
  enabled boolean not null default false,
  pixel_id text not null default '',
  token_encrypted text null,
  token_last4 text null,
  test_event_code text not null default '',
  default_currency text not null default 'EUR',
  stage_mappings jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.crm_meta_capi_configs enable row level security;

drop policy if exists "crm_meta_capi_configs_owner_all" on public.crm_meta_capi_configs;

create policy "crm_meta_capi_configs_owner_all"
  on public.crm_meta_capi_configs
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

alter table public.meta_capi_events
  add column if not exists crm_stage_id uuid null;

alter table public.meta_capi_events
  add column if not exists deal_value numeric null;

alter table public.meta_capi_events
  add column if not exists deal_currency text null;

create unique index if not exists idx_meta_capi_events_crm_dedupe
  on public.meta_capi_events (user_id, crm_deal_id, event_id)
  where crm_deal_id is not null and status = 'sent' and is_test = false;

create index if not exists idx_meta_capi_events_user_action_created
  on public.meta_capi_events (user_id, action_source, created_at desc);
