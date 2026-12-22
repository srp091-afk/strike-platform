-- Публичные демо-ссылки для текстовых ИИ-агентов STRIKE (/demo/[slug]).
-- Идемпотентная миграция с обратной совместимостью.

alter table public.agents
  add column if not exists demo_slug text,
  add column if not exists demo_enabled boolean not null default false,
  add column if not exists demo_config jsonb not null default '{}'::jsonb;

create unique index if not exists agents_demo_slug_uidx
  on public.agents (lower(demo_slug))
  where demo_slug is not null;
