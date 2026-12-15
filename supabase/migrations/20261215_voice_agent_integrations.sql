-- Голосовые агенты: первая волна интеграций (события вебхука, цели аналитики и идемпотентность синка сессий).
alter table public.voice_agent_configs
  add column if not exists integrations_config jsonb not null default '{}'::jsonb;

alter table public.voice_sessions
  add column if not exists integrations_sync jsonb not null default '{}'::jsonb;
