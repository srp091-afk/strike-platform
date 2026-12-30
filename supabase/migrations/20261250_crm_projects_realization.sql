-- STRIKE CRM: контур «Реализация / Проекты» (воронки проектов, автопередача из сделок,
-- сроки, чек-листы и график оплат).
-- Повторный запуск безопасен (идемпотентная миграция).

-- ---------------------------------------------------------------------------
-- 1. Расширение public.crm_pipelines (тип воронки, автопередача, шаблон чек-листа)
-- ---------------------------------------------------------------------------
alter table public.crm_pipelines
  add column if not exists kind text not null default 'sales',
  add column if not exists handoff_enabled boolean not null default false,
  add column if not exists handoff_target_pipeline_id uuid null references public.crm_pipelines (id) on delete set null,
  add column if not exists handoff_target_stage_id uuid null references public.crm_stages (id) on delete set null,
  add column if not exists handoff_copy_files boolean not null default true,
  add column if not exists default_checklist jsonb not null default '[]'::jsonb;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'crm_pipelines_kind_check'
      and conrelid = 'public.crm_pipelines'::regclass
  ) then
    alter table public.crm_pipelines
      add constraint crm_pipelines_kind_check check (kind in ('sales', 'projects'));
  end if;
end $$;

create index if not exists crm_pipelines_user_kind_pos_idx
  on public.crm_pipelines (user_id, kind, position);

-- ---------------------------------------------------------------------------
-- 2. Расширение public.crm_deals (связь со сделкой-источником и сроки проекта)
-- ---------------------------------------------------------------------------
alter table public.crm_deals
  add column if not exists source_deal_id uuid null references public.crm_deals (id) on delete set null,
  add column if not exists project_start_date date null,
  add column if not exists project_due_date date null;

create index if not exists idx_crm_deals_source_deal_id
  on public.crm_deals (source_deal_id)
  where source_deal_id is not null;

create index if not exists idx_crm_deals_user_due_date
  on public.crm_deals (user_id, project_due_date)
  where project_due_date is not null;

-- ---------------------------------------------------------------------------
-- 3. Чек-листы сделок/проектов (public.crm_deal_checklist_items)
-- ---------------------------------------------------------------------------
create table if not exists public.crm_deal_checklist_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  deal_id uuid not null references public.crm_deals (id) on delete cascade,
  title text not null,
  is_done boolean not null default false,
  position integer not null default 0,
  done_at timestamptz null,
  created_at timestamptz not null default now()
);

create index if not exists crm_deal_checklist_items_deal_pos_idx
  on public.crm_deal_checklist_items (deal_id, position);

create index if not exists crm_deal_checklist_items_user_deal_idx
  on public.crm_deal_checklist_items (user_id, deal_id);

-- ---------------------------------------------------------------------------
-- 4. График оплат / взаиморасчёты (public.crm_deal_payments)
-- ---------------------------------------------------------------------------
create table if not exists public.crm_deal_payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  deal_id uuid not null references public.crm_deals (id) on delete cascade,
  title text not null,
  amount numeric(14, 2) not null default 0 check (amount >= 0),
  status text not null default 'planned' check (status in ('planned', 'paid')),
  due_date date null,
  paid_at date null,
  note text null,
  position integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists crm_deal_payments_deal_pos_idx
  on public.crm_deal_payments (deal_id, position);

create index if not exists crm_deal_payments_deal_status_idx
  on public.crm_deal_payments (deal_id, status);

create index if not exists crm_deal_payments_user_deal_idx
  on public.crm_deal_payments (user_id, deal_id);

-- ---------------------------------------------------------------------------
-- 5. RLS-политики (единый шаблон с crm_deals / crm_tasks: владелец = auth.uid())
-- ---------------------------------------------------------------------------
alter table public.crm_deal_checklist_items enable row level security;
alter table public.crm_deal_payments enable row level security;

drop policy if exists crm_deal_checklist_items_owner_all on public.crm_deal_checklist_items;
create policy crm_deal_checklist_items_owner_all on public.crm_deal_checklist_items
  for all
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists crm_deal_payments_owner_all on public.crm_deal_payments;
create policy crm_deal_payments_owner_all on public.crm_deal_payments
  for all
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
