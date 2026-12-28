-- Stage 3A: Email marketing core (domains, hybrid senders, contacts, suppressions, broadcasts, recipients)
-- Idempotent migration with RLS and backfill from existing crm_contacts.

-- ---------------------------------------------------------------------------
-- 1. public.email_domains
-- ---------------------------------------------------------------------------
create table if not exists public.email_domains (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  provider text not null default 'resend' check (provider in ('resend', 'ses')),
  domain text not null,
  provider_domain_id text null,
  status text not null default 'pending' check (status in ('pending', 'verified', 'failed')),
  dns_records jsonb not null default '[]'::jsonb,
  last_checked_at timestamptz null,
  verified_at timestamptz null,
  last_error text null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists idx_email_domains_user_domain
  on public.email_domains (user_id, domain);

-- ---------------------------------------------------------------------------
-- 2. public.email_senders
-- ---------------------------------------------------------------------------
create table if not exists public.email_senders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  kind text not null check (kind in ('domain_api', 'smtp')),
  name text not null,
  from_email text not null,
  reply_to text null,
  domain_id uuid null references public.email_domains(id) on delete cascade,
  smtp_host text null,
  smtp_port integer null,
  smtp_secure boolean not null default true,
  smtp_user text null,
  smtp_pass_encrypted text null,
  daily_limit integer not null default 100 check (daily_limit >= 1 and daily_limit <= 50000),
  sent_today integer not null default 0,
  sent_today_date date not null default current_date,
  status text not null default 'active' check (status in ('active', 'pending_verification', 'error', 'disabled')),
  is_default boolean not null default false,
  last_verified_at timestamptz null,
  last_error text null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_email_senders_user_status
  on public.email_senders (user_id, status);

-- ---------------------------------------------------------------------------
-- 3. public.email_contacts
-- ---------------------------------------------------------------------------
create table if not exists public.email_contacts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  email text not null,
  email_normalized text not null,
  first_name text null,
  last_name text null,
  company text null,
  status text not null default 'active' check (status in ('active', 'unsubscribed', 'bounced', 'complained')),
  tags text[] not null default '{}',
  source text not null default 'manual' check (source in ('manual', 'csv', 'crm_sync', 'site_form', 'backfill')),
  crm_contact_id uuid null references public.crm_contacts(id) on delete set null,
  custom_fields jsonb not null default '{}'::jsonb,
  last_emailed_at timestamptz null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists idx_email_contacts_user_email_norm
  on public.email_contacts (user_id, email_normalized);

create index if not exists idx_email_contacts_user_status
  on public.email_contacts (user_id, status);

create index if not exists idx_email_contacts_tags_gin
  on public.email_contacts using gin (tags);

-- ---------------------------------------------------------------------------
-- 4. public.email_suppressions
-- ---------------------------------------------------------------------------
create table if not exists public.email_suppressions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  email_normalized text not null,
  reason text not null check (reason in ('unsubscribed', 'hard_bounce', 'spam_complaint', 'manual')),
  source_broadcast_id uuid null,
  note text null,
  created_at timestamptz not null default now()
);

create unique index if not exists idx_email_suppressions_user_email_norm
  on public.email_suppressions (user_id, email_normalized);

-- ---------------------------------------------------------------------------
-- 5. public.email_broadcasts
-- ---------------------------------------------------------------------------
create table if not exists public.email_broadcasts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  sender_id uuid null references public.email_senders(id) on delete set null,
  name text not null,
  subject text not null default '',
  preheader text not null default '',
  template_mode text not null default 'minimal' check (template_mode in ('minimal', 'branded')),
  body_text text not null default '',
  design_config jsonb not null default '{}'::jsonb,
  audience_filter jsonb not null default '{"mode":"all"}'::jsonb,
  status text not null default 'draft' check (status in ('draft', 'scheduled', 'sending', 'paused', 'completed', 'failed')),
  scheduled_at timestamptz null,
  started_at timestamptz null,
  completed_at timestamptz null,
  total_recipients integer not null default 0,
  sent_count integer not null default 0,
  delivered_count integer not null default 0,
  opened_count integer not null default 0,
  clicked_count integer not null default 0,
  bounced_count integer not null default 0,
  unsubscribed_count integer not null default 0,
  failed_count integer not null default 0,
  last_error text null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_email_broadcasts_user_status
  on public.email_broadcasts (user_id, status);

-- ---------------------------------------------------------------------------
-- 6. public.email_broadcast_recipients
-- ---------------------------------------------------------------------------
create table if not exists public.email_broadcast_recipients (
  id uuid primary key default gen_random_uuid(),
  broadcast_id uuid not null references public.email_broadcasts(id) on delete cascade,
  contact_id uuid not null references public.email_contacts(id) on delete cascade,
  email_normalized text not null,
  status text not null default 'pending' check (
    status in ('pending', 'sending', 'sent', 'delivered', 'bounced', 'complained', 'suppressed', 'failed')
  ),
  provider_message_id text null,
  error_message text null,
  claimed_at timestamptz null,
  sent_at timestamptz null,
  delivered_at timestamptz null,
  opened_at timestamptz null,
  clicked_at timestamptz null,
  bounced_at timestamptz null,
  unsubscribed_at timestamptz null
);

create unique index if not exists idx_email_bc_recipients_bc_contact
  on public.email_broadcast_recipients (broadcast_id, contact_id);

create index if not exists idx_email_bc_recipients_bc_status
  on public.email_broadcast_recipients (broadcast_id, status);

create index if not exists idx_email_bc_recipients_provider_msg
  on public.email_broadcast_recipients (provider_message_id)
  where provider_message_id is not null;

-- ---------------------------------------------------------------------------
-- 7. Row Level Security
-- ---------------------------------------------------------------------------
alter table public.email_domains enable row level security;
alter table public.email_senders enable row level security;
alter table public.email_contacts enable row level security;
alter table public.email_suppressions enable row level security;
alter table public.email_broadcasts enable row level security;
alter table public.email_broadcast_recipients enable row level security;

drop policy if exists "email_domains_owner_all" on public.email_domains;
create policy "email_domains_owner_all"
  on public.email_domains for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "email_senders_owner_all" on public.email_senders;
create policy "email_senders_owner_all"
  on public.email_senders for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "email_contacts_owner_all" on public.email_contacts;
create policy "email_contacts_owner_all"
  on public.email_contacts for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "email_suppressions_owner_all" on public.email_suppressions;
create policy "email_suppressions_owner_all"
  on public.email_suppressions for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "email_broadcasts_owner_all" on public.email_broadcasts;
create policy "email_broadcasts_owner_all"
  on public.email_broadcasts for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "email_broadcast_recipients_owner_all" on public.email_broadcast_recipients;
create policy "email_broadcast_recipients_owner_all"
  on public.email_broadcast_recipients for all
  using (
    exists (
      select 1
      from public.email_broadcasts b
      where b.id = email_broadcast_recipients.broadcast_id
        and b.user_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1
      from public.email_broadcasts b
      where b.id = email_broadcast_recipients.broadcast_id
        and b.user_id = auth.uid()
    )
  );

-- ---------------------------------------------------------------------------
-- 8. Idempotent backfill from crm_contacts
-- ---------------------------------------------------------------------------
insert into public.email_contacts (
  user_id,
  email,
  email_normalized,
  first_name,
  last_name,
  company,
  status,
  tags,
  source,
  crm_contact_id
)
select distinct on (c.user_id, c.email_normalized)
  c.user_id,
  trim(coalesce(c.email, c.email_normalized)) as email,
  c.email_normalized,
  nullif(split_part(trim(coalesce(c.name, '')), ' ', 1), '') as first_name,
  nullif(
    trim(
      substring(
        trim(coalesce(c.name, ''))
        from char_length(split_part(trim(coalesce(c.name, '')), ' ', 1)) + 1
      )
    ),
    ''
  ) as last_name,
  nullif(trim(coalesce(c.company, '')), '') as company,
  'active' as status,
  coalesce(c.tags, '{}') as tags,
  'backfill' as source,
  c.id as crm_contact_id
from public.crm_contacts c
where c.email_normalized is not null
  and c.email_normalized <> ''
  and c.user_id is not null
order by c.user_id, c.email_normalized, c.updated_at desc
on conflict (user_id, email_normalized) do nothing;
