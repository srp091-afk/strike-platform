-- Stage 2B: Telegram drip sequences (auto-funnels) with delays, quiet hours, CRM triggers and stop conditions.
-- Idempotent migration with RLS enabled on all tables.

-- ---------------------------------------------------------------------------
-- 1. public.tg_sequences
-- ---------------------------------------------------------------------------
create table if not exists public.tg_sequences (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  agent_id uuid not null references public.agents(id) on delete cascade,
  name text not null,
  status text not null default 'draft' check (status in ('draft', 'active', 'paused', 'archived')),
  trigger_type text not null default 'deep_link' check (
    trigger_type in ('new_subscriber', 'deep_link', 'tag_added', 'crm_stage_changed', 'manual')
  ),
  trigger_config jsonb not null default '{}'::jsonb,
  stop_config jsonb not null default '{"stopOnReply":true,"stopOnCrmWonLost":true,"stopOnCrmStageIds":[]}'::jsonb,
  send_window jsonb not null default '{"enabled":false,"startHour":9,"endHour":21,"timezone":"Europe/Bratislava"}'::jsonb,
  inject_to_agent_context boolean not null default true,
  allow_reentry boolean not null default false,
  enrolled_count integer not null default 0,
  completed_count integer not null default 0,
  stopped_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_tg_sequences_user_agent_status
  on public.tg_sequences (user_id, agent_id, status);

-- ---------------------------------------------------------------------------
-- 2. public.tg_sequence_steps
-- ---------------------------------------------------------------------------
create table if not exists public.tg_sequence_steps (
  id uuid primary key default gen_random_uuid(),
  sequence_id uuid not null references public.tg_sequences(id) on delete cascade,
  position integer not null,
  delay_value integer not null default 0 check (delay_value >= 0),
  delay_unit text not null default 'days' check (delay_unit in ('minutes', 'hours', 'days')),
  message_text text not null default '',
  media_type text not null default 'none' check (media_type in ('none', 'photo', 'document')),
  media_url text null,
  buttons jsonb not null default '[]'::jsonb,
  sent_count integer not null default 0,
  clicks_count integer not null default 0,
  failed_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists idx_tg_sequence_steps_seq_position
  on public.tg_sequence_steps (sequence_id, position);

-- ---------------------------------------------------------------------------
-- 3. public.tg_sequence_enrollments
-- ---------------------------------------------------------------------------
create table if not exists public.tg_sequence_enrollments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  sequence_id uuid not null references public.tg_sequences(id) on delete cascade,
  subscriber_id uuid not null references public.tg_subscribers(id) on delete cascade,
  agent_id uuid not null references public.agents(id) on delete cascade,
  chat_id text not null,
  crm_deal_id uuid null references public.crm_deals(id) on delete set null,
  status text not null default 'active' check (status in ('active', 'completed', 'stopped', 'paused', 'failed')),
  stop_reason text null,
  current_step_position integer not null default 0,
  next_send_at timestamptz null,
  claimed_at timestamptz null,
  last_sent_at timestamptz null,
  enrolled_at timestamptz not null default now(),
  completed_at timestamptz null,
  stopped_at timestamptz null
);

create index if not exists idx_tg_seq_enrollments_due
  on public.tg_sequence_enrollments (next_send_at)
  where status = 'active' and next_send_at is not null;

create index if not exists idx_tg_seq_enrollments_seq_sub
  on public.tg_sequence_enrollments (sequence_id, subscriber_id);

create index if not exists idx_tg_seq_enrollments_sub_active
  on public.tg_sequence_enrollments (subscriber_id)
  where status = 'active';

create index if not exists idx_tg_seq_enrollments_deal
  on public.tg_sequence_enrollments (crm_deal_id)
  where crm_deal_id is not null;

-- ---------------------------------------------------------------------------
-- 4. public.tg_sequence_step_logs (idempotency guarantee)
-- ---------------------------------------------------------------------------
create table if not exists public.tg_sequence_step_logs (
  id uuid primary key default gen_random_uuid(),
  enrollment_id uuid not null references public.tg_sequence_enrollments(id) on delete cascade,
  sequence_id uuid not null references public.tg_sequences(id) on delete cascade,
  step_id uuid null references public.tg_sequence_steps(id) on delete set null,
  subscriber_id uuid not null references public.tg_subscribers(id) on delete cascade,
  status text not null check (status in ('sent', 'blocked', 'failed')),
  telegram_message_id bigint null,
  error_message text null,
  sent_at timestamptz not null default now(),
  clicked_at timestamptz null
);

create unique index if not exists idx_tg_seq_step_logs_unique_step
  on public.tg_sequence_step_logs (enrollment_id, step_id)
  where step_id is not null;

create index if not exists idx_tg_seq_step_logs_seq_step
  on public.tg_sequence_step_logs (sequence_id, step_id);

-- ---------------------------------------------------------------------------
-- 5. Row Level Security
-- ---------------------------------------------------------------------------
alter table public.tg_sequences enable row level security;
alter table public.tg_sequence_steps enable row level security;
alter table public.tg_sequence_enrollments enable row level security;
alter table public.tg_sequence_step_logs enable row level security;

drop policy if exists "tg_sequences_owner_all" on public.tg_sequences;
create policy "tg_sequences_owner_all"
  on public.tg_sequences
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "tg_sequence_steps_owner_all" on public.tg_sequence_steps;
create policy "tg_sequence_steps_owner_all"
  on public.tg_sequence_steps
  for all
  using (
    exists (
      select 1
      from public.tg_sequences s
      where s.id = tg_sequence_steps.sequence_id
        and s.user_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1
      from public.tg_sequences s
      where s.id = tg_sequence_steps.sequence_id
        and s.user_id = auth.uid()
    )
  );

drop policy if exists "tg_sequence_enrollments_owner_all" on public.tg_sequence_enrollments;
create policy "tg_sequence_enrollments_owner_all"
  on public.tg_sequence_enrollments
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "tg_sequence_step_logs_owner_all" on public.tg_sequence_step_logs;
create policy "tg_sequence_step_logs_owner_all"
  on public.tg_sequence_step_logs
  for all
  using (
    exists (
      select 1
      from public.tg_sequences s
      where s.id = tg_sequence_step_logs.sequence_id
        and s.user_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1
      from public.tg_sequences s
      where s.id = tg_sequence_step_logs.sequence_id
        and s.user_id = auth.uid()
    )
  );
