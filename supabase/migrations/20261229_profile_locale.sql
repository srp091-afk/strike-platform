-- Язык интерфейса платформы для конкретного авторизованного пользователя (auth.uid()).
-- При делегировании кабинетов каждый пользователь (админ, владелец, менеджер) видит свой язык.
alter table public.profiles
  add column if not exists locale text not null default 'ru';

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'profiles_locale_check'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_locale_check
      check (locale in ('ru', 'en', 'sk'));
  end if;
end $$;

comment on column public.profiles.locale is
  'Язык интерфейса STRIKE для пользователя (auth.uid()): ru | en | sk.';
