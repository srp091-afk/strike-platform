-- Mini-CRM поверх заявок с сайтов. Старые строки остаются, site_id может быть пустым для будущих источников.

alter table public.site_submissions
  add column if not exists source_type text not null default 'site',
  add column if not exists source_title text,
  add column if not exists status text not null default 'new',
  add column if not exists deal_amount numeric(14, 2),
  add column if not exists notes text,
  add column if not exists bonus_title text,
  add column if not exists page_url text,
  add column if not exists updated_at timestamptz not null default now();

alter table public.site_submissions alter column site_id drop not null;

alter table public.site_submissions drop constraint if exists site_submissions_source_type_check;
alter table public.site_submissions
  add constraint site_submissions_source_type_check
  check (source_type in ('site', 'parser', 'campaign', 'chat'));

alter table public.site_submissions drop constraint if exists site_submissions_status_check;
alter table public.site_submissions
  add constraint site_submissions_status_check
  check (status in ('new', 'in_progress', 'qualified', 'won', 'lost'));

alter table public.site_submissions drop constraint if exists site_submissions_messenger_check;

update public.site_submissions as submission
set source_title = landing.title
from public.landings as landing
where submission.site_id = landing.id
  and coalesce(submission.source_title, '') = '';

alter table public.site_submissions drop column if exists search_text;
alter table public.site_submissions
  add column search_text text generated always as (
    lower(
      coalesce(contact_name, '') || ' ' ||
      coalesce(contact_phone, '') || ' ' ||
      coalesce(contact_email, '') || ' ' ||
      coalesce(source_title, '') || ' ' ||
      coalesce(answers::text, '') || ' ' ||
      coalesce(notes, '')
    )
  ) stored;

create index if not exists site_submissions_owner_status_idx
  on public.site_submissions (user_id, status, created_at desc);

create index if not exists site_submissions_new_idx
  on public.site_submissions (user_id, created_at desc)
  where status = 'new';

drop policy if exists site_submissions_owner_update on public.site_submissions;
create policy site_submissions_owner_update on public.site_submissions
  for update
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
