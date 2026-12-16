-- CRM Фаза 3: Задачи, светофор next_task_at, ответственные, Round-Robin, кастомные поля.
-- Повторный запуск безопасен (идемпотентная миграция).

-- ---------------------------------------------------------------------------
-- 1. Расширение public.crm_deals под ответственного менеджера
-- ---------------------------------------------------------------------------
alter table public.crm_deals
  add column if not exists owner_id uuid null,
  add column if not exists owner_name text null;

create index if not exists crm_deals_user_owner_idx
  on public.crm_deals (user_id, owner_id);

create index if not exists crm_deals_user_next_task_idx
  on public.crm_deals (user_id, next_task_at);

-- ---------------------------------------------------------------------------
-- 2. Задачи отдела продаж (crm_tasks)
-- ---------------------------------------------------------------------------
create table if not exists public.crm_tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  deal_id uuid null references public.crm_deals (id) on delete cascade,
  contact_id uuid null references public.crm_contacts (id) on delete set null,
  assignee_id uuid null,
  assignee_name text null,
  type text not null default 'call',
  title text not null,
  description text null,
  due_at timestamptz not null,
  completed_at timestamptz null,
  result_note text null,
  created_by uuid null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint crm_tasks_type_check check (
    type in ('call', 'meeting', 'proposal', 'follow_up', 'other')
  )
);

create index if not exists crm_tasks_user_open_due_idx
  on public.crm_tasks (user_id, completed_at, due_at);

create index if not exists crm_tasks_user_deal_open_due_idx
  on public.crm_tasks (user_id, deal_id, completed_at, due_at);

create index if not exists crm_tasks_user_assignee_open_due_idx
  on public.crm_tasks (user_id, assignee_id, completed_at, due_at);

create index if not exists crm_tasks_user_contact_due_idx
  on public.crm_tasks (user_id, contact_id, due_at desc);

-- ---------------------------------------------------------------------------
-- 3. Кастомные поля (crm_field_definitions)
-- ---------------------------------------------------------------------------
create table if not exists public.crm_field_definitions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  entity_type text not null,
  field_key text not null,
  label text not null,
  field_type text not null,
  options jsonb not null default '[]'::jsonb,
  position integer not null default 0,
  is_required boolean not null default false,
  created_at timestamptz not null default now(),
  constraint crm_field_definitions_entity_check check (entity_type in ('deal', 'contact')),
  constraint crm_field_definitions_type_check check (
    field_type in ('text', 'number', 'select', 'date', 'checkbox')
  )
);

create unique index if not exists crm_field_definitions_user_entity_key_uidx
  on public.crm_field_definitions (user_id, entity_type, field_key);

create index if not exists crm_field_definitions_user_entity_pos_idx
  on public.crm_field_definitions (user_id, entity_type, position);

-- ---------------------------------------------------------------------------
-- 4. Настройки команды и Round-Robin (crm_team_settings)
-- ---------------------------------------------------------------------------
create table if not exists public.crm_team_settings (
  user_id uuid primary key,
  round_robin_enabled boolean not null default false,
  round_robin_members jsonb not null default '[]'::jsonb,
  round_robin_cursor integer not null default 0,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 5. Расширение crm_activities_type_check под задачи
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
      'task_done'
    )
  );

-- ---------------------------------------------------------------------------
-- 6. RLS-политики (владелец = auth.uid())
-- ---------------------------------------------------------------------------
alter table public.crm_tasks enable row level security;
alter table public.crm_field_definitions enable row level security;
alter table public.crm_team_settings enable row level security;

drop policy if exists crm_tasks_owner_all on public.crm_tasks;
create policy crm_tasks_owner_all on public.crm_tasks
  for all
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists crm_field_definitions_owner_all on public.crm_field_definitions;
create policy crm_field_definitions_owner_all on public.crm_field_definitions
  for all
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists crm_team_settings_owner_all on public.crm_team_settings;
create policy crm_team_settings_owner_all on public.crm_team_settings
  for all
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
