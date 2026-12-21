-- Персональный лимит бесплатных заявок для тарифа Free в модуле «Сайты».
-- NULL означает стандартный лимит (FREE_SITES_LEAD_LIMIT = 10).
alter table public.profiles
  add column if not exists sites_free_lead_limit integer null;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'profiles_sites_free_lead_limit_nonneg'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_sites_free_lead_limit_nonneg
      check (sites_free_lead_limit is null or sites_free_lead_limit >= 0);
  end if;
end $$;

comment on column public.profiles.sites_free_lead_limit is
  'Персональный лимит бесплатных заявок на тарифе Free модуля «Сайты». NULL = стандартный лимит (10).';
