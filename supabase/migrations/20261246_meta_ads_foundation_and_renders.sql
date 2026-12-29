-- Stage 1A: Meta Ads OAuth foundation and server-side creative PNG render URL.
-- Idempotent migration: safe to run multiple times.

alter table public.ad_creatives
  add column if not exists rendered_image_url text null;

create table if not exists public.meta_ads_connections (
  user_id uuid primary key,
  meta_user_id text not null default '',
  meta_user_name text not null default '',
  access_token_encrypted text null,
  token_expires_at timestamptz null,
  granted_scopes text[] not null default '{}',
  selected_ad_account_id text null,
  selected_ad_account_name text null,
  selected_currency text not null default 'EUR',
  selected_timezone text not null default 'Europe/Bratislava',
  selected_account_status integer null,
  has_payment_method boolean not null default false,
  selected_page_id text null,
  selected_page_name text null,
  selected_page_token_encrypted text null,
  leadgen_tos_accepted boolean not null default false,
  selected_ig_account_id text null,
  selected_ig_username text null,
  selected_pixel_id text null,
  default_dsa_beneficiary text not null default '',
  default_dsa_payor text not null default '',
  assets_synced_at timestamptz null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.meta_ads_connections enable row level security;

drop policy if exists "meta_ads_connections_owner_all" on public.meta_ads_connections;

create policy "meta_ads_connections_owner_all"
  on public.meta_ads_connections
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
