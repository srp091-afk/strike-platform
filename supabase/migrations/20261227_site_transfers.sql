-- Deep site transfer history and recipient notification source.
-- Idempotent / re-run safe.

create table if not exists public.site_transfers (
  id uuid primary key default gen_random_uuid(),
  source_site_id uuid references public.landings (id) on delete set null,
  cloned_site_id uuid references public.landings (id) on delete cascade,
  from_user_id uuid not null,
  to_user_id uuid not null,
  from_email text,
  from_name text,
  to_email text not null,
  site_title text not null default '',
  site_type text not null default 'quiz',
  include_integrations boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists site_transfers_source_idx
  on public.site_transfers (source_site_id, created_at desc);

create index if not exists site_transfers_from_idx
  on public.site_transfers (from_user_id, created_at desc);

create index if not exists site_transfers_to_idx
  on public.site_transfers (to_user_id, created_at desc);

alter table public.site_transfers enable row level security;

drop policy if exists site_transfers_participant_select on public.site_transfers;
create policy site_transfers_participant_select
  on public.site_transfers for select
  to authenticated
  using (
    from_user_id = (select auth.uid())
    or to_user_id = (select auth.uid())
  );
