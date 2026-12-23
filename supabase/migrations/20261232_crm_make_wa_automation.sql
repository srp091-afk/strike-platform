-- Make.com Lead Ads -> STRIKE CRM -> Авто-приветствие в WhatsApp (QR)
-- Идемпотентная миграция: безопасна при повторном запуске.

-- ---------------------------------------------------------------------------
-- 1. Внешний идентификатор сделки для дедупликации (leadgen_id из Facebook)
-- ---------------------------------------------------------------------------
alter table public.crm_deals
  add column if not exists external_id text null;

create unique index if not exists crm_deals_user_external_id_uidx
  on public.crm_deals (user_id, external_id)
  where external_id is not null;

-- ---------------------------------------------------------------------------
-- 2. Расширение crm_stage_triggers для правил события deal_created (WhatsApp QR)
-- ---------------------------------------------------------------------------
alter table public.crm_stage_triggers
  add column if not exists trigger_event text not null default 'stage_entered';

alter table public.crm_stage_triggers
  alter column pipeline_id drop not null;

alter table public.crm_stage_triggers
  alter column stage_id drop not null;

alter table public.crm_stage_triggers
  drop constraint if exists crm_stage_triggers_action_check;

alter table public.crm_stage_triggers
  add constraint crm_stage_triggers_action_check check (
    action_type in ('create_task', 'notify', 'webhook', 'send_whatsapp_greeting')
  );

alter table public.crm_stage_triggers
  drop constraint if exists crm_stage_triggers_event_check;

alter table public.crm_stage_triggers
  add constraint crm_stage_triggers_event_check check (
    trigger_event in ('stage_entered', 'deal_created')
  );

create index if not exists crm_stage_triggers_user_event_active_idx
  on public.crm_stage_triggers (user_id, trigger_event, is_active);

-- ---------------------------------------------------------------------------
-- 3. Журнал и блокировка идемпотентности выполнений автоматизации
-- ---------------------------------------------------------------------------
create table if not exists public.crm_automation_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  rule_id uuid not null references public.crm_stage_triggers (id) on delete cascade,
  deal_id uuid not null references public.crm_deals (id) on delete cascade,
  action_type text not null,
  status text not null default 'pending',
  conversation_id uuid null,
  message_preview text null,
  error_message text null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint crm_automation_runs_status_check check (
    status in ('pending', 'sent', 'skipped', 'failed')
  )
);

create unique index if not exists crm_automation_runs_rule_deal_uidx
  on public.crm_automation_runs (rule_id, deal_id);

create index if not exists crm_automation_runs_user_created_idx
  on public.crm_automation_runs (user_id, created_at desc);

alter table public.crm_automation_runs enable row level security;

drop policy if exists crm_automation_runs_owner_all on public.crm_automation_runs;
create policy crm_automation_runs_owner_all on public.crm_automation_runs
  for all
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- ---------------------------------------------------------------------------
-- 4. Контекст лид-формы в диалоге для ИИ-агента при ответе клиента
-- ---------------------------------------------------------------------------
alter table public.conversations
  add column if not exists lead_context jsonb null;
