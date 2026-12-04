-- Публичные демо-ссылки для голосовых агентов STRIKE:
-- 1) Поля demo_slug, demo_enabled и demo_config в voice_agent_configs
-- 2) Уникальный индекс по demo_slug (case-insensitive)
-- 3) Источник сессии source ('widget' | 'demo') и demo_slug в voice_sessions

alter table public.voice_agent_configs
  add column if not exists demo_slug text,
  add column if not exists demo_enabled boolean not null default false,
  add column if not exists demo_config jsonb not null default '{}'::jsonb;

create unique index if not exists voice_agent_configs_demo_slug_uidx
  on public.voice_agent_configs (lower(demo_slug))
  where demo_slug is not null;

alter table public.voice_sessions
  add column if not exists source text not null default 'widget',
  add column if not exists demo_slug text;

do $$
begin
  alter table public.voice_sessions
    add constraint voice_sessions_source_check check (source in ('widget', 'demo'));
exception
  when duplicate_object then null;
end $$;

create index if not exists voice_sessions_agent_source_started_idx
  on public.voice_sessions (agent_id, source, started_at desc);
