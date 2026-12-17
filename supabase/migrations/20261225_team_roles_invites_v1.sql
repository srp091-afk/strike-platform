-- Team Roles, Seat-Only Accounts, and Invite Links (v1)
-- Extends account_delegations with role/crm_scope/can_export_csv/display_name,
-- marks seat-only employees in profiles, and creates account_team_invites.

-- 1. Extend public.account_delegations (preserves existing rows as 'full_delegate' / 'all')
alter table public.account_delegations
  add column if not exists role text not null default 'full_delegate',
  add column if not exists crm_scope text not null default 'all',
  add column if not exists can_export_csv boolean not null default false,
  add column if not exists display_name text null;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'account_delegations_role_check'
  ) then
    alter table public.account_delegations
      add constraint account_delegations_role_check
      check (role in ('full_delegate', 'rop', 'manager'));
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'account_delegations_crm_scope_check'
  ) then
    alter table public.account_delegations
      add constraint account_delegations_crm_scope_check
      check (crm_scope in ('all', 'own_and_unassigned', 'own_only'));
  end if;
end $$;

create index if not exists account_delegations_delegate_role_idx
  on public.account_delegations (delegate_id, role);

create index if not exists account_delegations_owner_delegate_idx
  on public.account_delegations (owner_id, delegate_id);

-- 2. Extend public.profiles with seat-only marker
alter table public.profiles
  add column if not exists is_seat_only boolean not null default false;

-- 3. New table public.account_team_invites
create table if not exists public.account_team_invites (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references public.profiles(id) on delete cascade,
  email text not null,
  display_name text null,
  role text not null default 'manager',
  crm_scope text not null default 'own_and_unassigned',
  can_export_csv boolean not null default false,
  add_to_round_robin boolean not null default true,
  sip_extension text null,
  token_hash text not null,
  status text not null default 'pending',
  expires_at timestamptz not null default (now() + interval '7 days'),
  accepted_by uuid null references public.profiles(id) on delete set null,
  accepted_at timestamptz null,
  created_by uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'account_team_invites_role_check'
  ) then
    alter table public.account_team_invites
      add constraint account_team_invites_role_check
      check (role in ('rop', 'manager'));
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'account_team_invites_crm_scope_check'
  ) then
    alter table public.account_team_invites
      add constraint account_team_invites_crm_scope_check
      check (crm_scope in ('all', 'own_and_unassigned', 'own_only'));
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'account_team_invites_status_check'
  ) then
    alter table public.account_team_invites
      add constraint account_team_invites_status_check
      check (status in ('pending', 'accepted', 'revoked', 'expired'));
  end if;
end $$;

create unique index if not exists account_team_invites_token_hash_uidx
  on public.account_team_invites (token_hash);

create index if not exists account_team_invites_owner_status_idx
  on public.account_team_invites (owner_user_id, status, created_at desc);

create index if not exists account_team_invites_email_status_idx
  on public.account_team_invites (email, status);

alter table public.account_team_invites enable row level security;

drop policy if exists account_team_invites_owner_all on public.account_team_invites;
create policy account_team_invites_owner_all on public.account_team_invites
  for all
  using ((select auth.uid()) = owner_user_id)
  with check ((select auth.uid()) = owner_user_id);
