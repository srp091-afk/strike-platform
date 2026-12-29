-- Stage 1B: Meta Ads campaigns table for 5-step launch wizard, idempotent PAUSED publishing, and metrics cache.
-- Idempotent migration: safe to run multiple times.

create table if not exists public.meta_ad_campaigns (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  ad_project_id uuid null,
  name text not null,
  destination_type text not null check (destination_type in ('lead_form', 'website')),
  destination_url text null,
  pixel_id text null,
  privacy_policy_url text null,
  lead_form_config jsonb not null default '{}'::jsonb,
  ad_copy_config jsonb not null default '{}'::jsonb,
  targeting_config jsonb not null default '{}'::jsonb,
  daily_budget_minor integer not null,
  currency text not null default 'EUR',
  creative_ids uuid[] not null default '{}',
  status text not null default 'draft',
  last_error text null,
  meta_campaign_id text null,
  meta_adset_id text null,
  meta_form_id text null,
  meta_image_hashes jsonb not null default '{}'::jsonb,
  meta_ad_ids text[] not null default '{}',
  meta_effective_status text null,
  metrics_cache jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_meta_ad_campaigns_user_created
  on public.meta_ad_campaigns (user_id, created_at desc);

create index if not exists idx_meta_ad_campaigns_user_status
  on public.meta_ad_campaigns (user_id, status);

alter table public.meta_ad_campaigns enable row level security;

drop policy if exists "meta_ad_campaigns_owner_all" on public.meta_ad_campaigns;

create policy "meta_ad_campaigns_owner_all"
  on public.meta_ad_campaigns
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
