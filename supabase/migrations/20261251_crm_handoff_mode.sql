-- STRIKE CRM: режим автопередачи сделок в реализацию при наличии нескольких проектных воронок.
-- Повторный запуск безопасен (идемпотентная миграция).

alter table public.crm_pipelines
  add column if not exists handoff_mode text not null default 'ask_if_multiple';

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'crm_pipelines_handoff_mode_check'
      and conrelid = 'public.crm_pipelines'::regclass
  ) then
    alter table public.crm_pipelines
      add constraint crm_pipelines_handoff_mode_check
      check (handoff_mode in ('ask_if_multiple', 'auto_default'));
  end if;
end $$;
