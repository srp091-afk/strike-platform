-- CRM Ядро v1 (Фаза 1): воронки, этапы, единая база контактов, сделки, pg_trgm поиск и RLS.
-- Повторный запуск безопасен (идемпотентная миграция).

create extension if not exists pg_trgm;

-- ---------------------------------------------------------------------------
-- 1. Воронки продаж (crm_pipelines)
-- ---------------------------------------------------------------------------
create table if not exists public.crm_pipelines (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  name text not null,
  is_default boolean not null default false,
  position integer not null default 0,
  lost_reasons jsonb not null default '["Дорого","Выбрали конкурента","Не отвечает","Нецелевой лид","Отложили покупку"]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists crm_pipelines_user_default_uidx
  on public.crm_pipelines (user_id)
  where is_default = true;

create index if not exists crm_pipelines_user_pos_idx
  on public.crm_pipelines (user_id, position);

-- ---------------------------------------------------------------------------
-- 2. Этапы воронки (crm_stages)
-- ---------------------------------------------------------------------------
create table if not exists public.crm_stages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  pipeline_id uuid not null references public.crm_pipelines (id) on delete cascade,
  name text not null,
  color text not null default '#111113',
  stage_type text not null default 'active',
  position integer not null default 0,
  created_at timestamptz not null default now(),
  constraint crm_stages_stage_type_check check (stage_type in ('active', 'won', 'lost'))
);

create index if not exists crm_stages_pipeline_pos_idx
  on public.crm_stages (pipeline_id, position);

create index if not exists crm_stages_user_pipeline_idx
  on public.crm_stages (user_id, pipeline_id);

-- ---------------------------------------------------------------------------
-- 3. Единая база контактов (crm_contacts)
-- ---------------------------------------------------------------------------
create table if not exists public.crm_contacts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  name text not null default '',
  phone text null,
  phone_normalized text null,
  email text null,
  email_normalized text null,
  company text null,
  telegram_handle text null,
  instagram_handle text null,
  tags text[] not null default '{}',
  custom_fields jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists crm_contacts_user_created_idx
  on public.crm_contacts (user_id, created_at desc);

create index if not exists crm_contacts_user_phone_norm_idx
  on public.crm_contacts (user_id, phone_normalized)
  where phone_normalized is not null;

create index if not exists crm_contacts_user_email_norm_idx
  on public.crm_contacts (user_id, email_normalized)
  where email_normalized is not null;

create index if not exists crm_contacts_name_trgm_idx
  on public.crm_contacts using gin (name gin_trgm_ops);

create index if not exists crm_contacts_phone_trgm_idx
  on public.crm_contacts using gin (phone gin_trgm_ops);

create index if not exists crm_contacts_email_trgm_idx
  on public.crm_contacts using gin (email gin_trgm_ops);

create index if not exists crm_contacts_company_trgm_idx
  on public.crm_contacts using gin (company gin_trgm_ops);

-- ---------------------------------------------------------------------------
-- 4. Сделки (crm_deals)
-- ---------------------------------------------------------------------------
create table if not exists public.crm_deals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  pipeline_id uuid not null references public.crm_pipelines (id) on delete cascade,
  stage_id uuid not null references public.crm_stages (id),
  contact_id uuid null references public.crm_contacts (id) on delete set null,
  legacy_lead_id uuid null,
  title text not null,
  amount numeric(14, 2) not null default 0,
  currency text not null default 'USD',
  position integer not null default 0,
  source text not null default 'manual',
  source_label text null,
  utm jsonb not null default '{}'::jsonb,
  answers jsonb not null default '{}'::jsonb,
  notes text null,
  tags text[] not null default '{}',
  lost_reason text null,
  closed_at timestamptz null,
  next_task_at timestamptz null,
  conversation_id uuid null,
  custom_fields jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists crm_deals_board_idx
  on public.crm_deals (user_id, pipeline_id, stage_id, position);

create index if not exists crm_deals_user_created_idx
  on public.crm_deals (user_id, created_at desc);

create index if not exists crm_deals_user_contact_idx
  on public.crm_deals (user_id, contact_id);

create unique index if not exists crm_deals_user_legacy_lead_uidx
  on public.crm_deals (user_id, legacy_lead_id)
  where legacy_lead_id is not null;

create index if not exists crm_deals_title_trgm_idx
  on public.crm_deals using gin (title gin_trgm_ops);

-- ---------------------------------------------------------------------------
-- 5. RLS политики (владелец = auth.uid())
-- ---------------------------------------------------------------------------
alter table public.crm_pipelines enable row level security;
alter table public.crm_stages enable row level security;
alter table public.crm_contacts enable row level security;
alter table public.crm_deals enable row level security;

drop policy if exists crm_pipelines_owner_all on public.crm_pipelines;
create policy crm_pipelines_owner_all on public.crm_pipelines
  for all
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists crm_stages_owner_all on public.crm_stages;
create policy crm_stages_owner_all on public.crm_stages
  for all
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists crm_contacts_owner_all on public.crm_contacts;
create policy crm_contacts_owner_all on public.crm_contacts
  for all
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists crm_deals_owner_all on public.crm_deals;
create policy crm_deals_owner_all on public.crm_deals
  for all
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
