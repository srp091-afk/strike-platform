-- Stage 1: Meta Conversions API (Web CAPI) config, attribution storage, and event log.
-- Idempotent migration: safe to run multiple times.

alter table public.landings
  add column if not exists meta_capi_config jsonb not null default '{}'::jsonb;

alter table public.site_submissions
  add column if not exists meta_attribution jsonb not null default '{}'::jsonb;

alter table public.crm_deals
  add column if not exists meta_attribution jsonb not null default '{}'::jsonb;

create table if not exists public.meta_capi_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  landing_id uuid null references public.landings(id) on delete cascade,
  submission_id uuid null,
  crm_deal_id uuid null references public.crm_deals(id) on delete set null,
  pixel_id text not null,
  event_name text not null,
  event_id text not null,
  action_source text not null default 'website',
  is_test boolean not null default false,
  status text not null check (status in ('sent', 'failed', 'skipped')),
  http_status integer null,
  events_received integer null,
  fbtrace_id text null,
  match_keys text[] not null default '{}',
  error_message text null,
  created_at timestamptz not null default now()
);

create index if not exists idx_meta_capi_events_user_landing_created
  on public.meta_capi_events (user_id, landing_id, created_at desc);

create index if not exists idx_meta_capi_events_event_id
  on public.meta_capi_events (event_id);

alter table public.meta_capi_events enable row level security;

drop policy if exists "meta_capi_events_owner_all" on public.meta_capi_events;

create policy "meta_capi_events_owner_all"
  on public.meta_capi_events
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
