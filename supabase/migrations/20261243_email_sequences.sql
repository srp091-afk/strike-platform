-- Stage 3B: Email drip sequences (auto-funnels) with site/quiz & CRM triggers
-- Idempotent migration with RLS enabled and zero-downtime compatibility.

create table if not exists public.email_sequences (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  sender_id uuid null references public.email_senders(id) on delete set null,
  name text not null,
  status text not null default 'draft' check (status in ('draft', 'active', 'paused', 'archived')),
  trigger_type text not null default 'site_form' check (
    trigger_type in ('site_form', 'crm_stage_changed', 'tag_added', 'new_contact', 'manual')
  ),
  trigger_config jsonb not null default '{}'::jsonb,
  stop_config jsonb not null default '{"stopOnCrmWonLost":true,"stopOnCrmStageIds":[]}'::jsonb,
  send_window jsonb not null default '{"enabled":false,"startHour":9,"endHour":21,"timezone":"Europe/Bratislava"}'::jsonb,
  allow_reentry boolean not null default false,
  enrolled_count integer not null default 0,
  completed_count integer not null default 0,
  stopped_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_email_sequences_user_status
  on public.email_sequences (user_id, status);

alter table public.email_sequences enable row level security;

drop policy if exists email_sequences_owner_all on public.email_sequences;
create policy email_sequences_owner_all
  on public.email_sequences
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create table if not exists public.email_sequence_steps (
  id uuid primary key default gen_random_uuid(),
  sequence_id uuid not null references public.email_sequences(id) on delete cascade,
  position integer not null,
  delay_value integer not null default 0 check (delay_value >= 0),
  delay_unit text not null default 'days' check (delay_unit in ('minutes', 'hours', 'days')),
  subject text not null default '',
  preheader text not null default '',
  template_mode text not null default 'minimal' check (template_mode in ('minimal', 'branded')),
  body_text text not null default '',
  design_config jsonb not null default '{}'::jsonb,
  sent_count integer not null default 0,
  delivered_count integer not null default 0,
  opened_count integer not null default 0,
  clicked_count integer not null default 0,
  bounced_count integer not null default 0,
  failed_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists idx_email_seq_steps_seq_pos
  on public.email_sequence_steps (sequence_id, position);

alter table public.email_sequence_steps enable row level security;

drop policy if exists email_sequence_steps_owner_all on public.email_sequence_steps;
create policy email_sequence_steps_owner_all
  on public.email_sequence_steps
  for all
  using (
    exists (
      select 1
      from public.email_sequences s
      where s.id = sequence_id
        and s.user_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1
      from public.email_sequences s
      where s.id = sequence_id
        and s.user_id = auth.uid()
    )
  );

create table if not exists public.email_sequence_enrollments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  sequence_id uuid not null references public.email_sequences(id) on delete cascade,
  contact_id uuid not null references public.email_contacts(id) on delete cascade,
  email_normalized text not null,
  crm_deal_id uuid null references public.crm_deals(id) on delete set null,
  landing_id uuid null references public.landings(id) on delete set null,
  context_variables jsonb not null default '{}'::jsonb,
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

create index if not exists idx_email_seq_enrollments_due
  on public.email_sequence_enrollments (next_send_at)
  where status = 'active' and next_send_at is not null;

create index if not exists idx_email_seq_enrollments_seq_contact
  on public.email_sequence_enrollments (sequence_id, contact_id);

create index if not exists idx_email_seq_enrollments_contact_active
  on public.email_sequence_enrollments (contact_id)
  where status = 'active';

create index if not exists idx_email_seq_enrollments_user_email_active
  on public.email_sequence_enrollments (user_id, email_normalized)
  where status = 'active';

create index if not exists idx_email_seq_enrollments_deal
  on public.email_sequence_enrollments (crm_deal_id)
  where crm_deal_id is not null;

alter table public.email_sequence_enrollments enable row level security;

drop policy if exists email_sequence_enrollments_owner_all on public.email_sequence_enrollments;
create policy email_sequence_enrollments_owner_all
  on public.email_sequence_enrollments
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create table if not exists public.email_sequence_step_logs (
  id uuid primary key default gen_random_uuid(),
  enrollment_id uuid not null references public.email_sequence_enrollments(id) on delete cascade,
  sequence_id uuid not null references public.email_sequences(id) on delete cascade,
  step_id uuid null references public.email_sequence_steps(id) on delete set null,
  contact_id uuid not null references public.email_contacts(id) on delete cascade,
  email_normalized text not null,
  status text not null check (status in ('sent', 'delivered', 'bounced', 'complained', 'suppressed', 'failed')),
  provider_message_id text null,
  error_message text null,
  sent_at timestamptz not null default now(),
  delivered_at timestamptz null,
  opened_at timestamptz null,
  clicked_at timestamptz null,
  bounced_at timestamptz null,
  unsubscribed_at timestamptz null
);

create unique index if not exists idx_email_seq_step_logs_enr_step
  on public.email_sequence_step_logs (enrollment_id, step_id)
  where step_id is not null;

create index if not exists idx_email_seq_step_logs_provider_msg
  on public.email_sequence_step_logs (provider_message_id)
  where provider_message_id is not null;

alter table public.email_sequence_step_logs enable row level security;

drop policy if exists email_sequence_step_logs_owner_all on public.email_sequence_step_logs;
create policy email_sequence_step_logs_owner_all
  on public.email_sequence_step_logs
  for all
  using (
    exists (
      select 1
      from public.email_sequences s
      where s.id = sequence_id
        and s.user_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1
      from public.email_sequences s
      where s.id = sequence_id
        and s.user_id = auth.uid()
    )
  );
