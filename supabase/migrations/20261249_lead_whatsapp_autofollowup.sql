-- Automated WhatsApp first-touch + 1-2 follow-up sequences for inbound website/quiz leads
-- (and future meta_lead_form events).
-- Idempotent and safe to run multiple times.

alter table public.conversations
  add column if not exists lead_context jsonb;

create table if not exists public.lead_whatsapp_enrollments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  source_type text not null check (source_type in ('funnel', 'meta_lead_form')),
  source_id uuid not null,
  submission_id text,
  deal_id uuid,
  contact_id uuid,
  conversation_id uuid,
  agent_id uuid not null,
  channel_id uuid not null,
  phone_normalized text not null,
  lead_name text,
  lead_context jsonb not null default '{}'::jsonb,
  steps_snapshot jsonb not null default '[]'::jsonb,
  current_step integer not null default 0,
  status text not null default 'scheduled' check (
    status in (
      'scheduled',
      'processing',
      'completed',
      'stopped_replied',
      'stopped_manager',
      'stopped_deal_closed',
      'stopped_manual',
      'failed_no_whatsapp',
      'failed'
    )
  ),
  next_run_at timestamptz,
  locked_at timestamptz,
  sent_messages jsonb not null default '[]'::jsonb,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_lead_wa_enrollments_poll
  on public.lead_whatsapp_enrollments (status, next_run_at);

create index if not exists idx_lead_wa_enrollments_dedupe
  on public.lead_whatsapp_enrollments (source_type, source_id, phone_normalized, created_at desc);

create index if not exists idx_lead_wa_enrollments_conv_status
  on public.lead_whatsapp_enrollments (conversation_id, status)
  where conversation_id is not null;

create index if not exists idx_lead_wa_enrollments_source_stats
  on public.lead_whatsapp_enrollments (user_id, source_type, source_id, status);

alter table public.lead_whatsapp_enrollments enable row level security;

drop policy if exists lead_whatsapp_enrollments_owner_all on public.lead_whatsapp_enrollments;
create policy lead_whatsapp_enrollments_owner_all on public.lead_whatsapp_enrollments
  for all
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
