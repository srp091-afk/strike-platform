-- Опциональные настройки заполнения пауз раздумья (thinking fillers) для голосовых агентов.
-- Идемпотентная миграция с безопасным дефолтом (выключено для всех существующих агентов).

alter table public.voice_agent_configs
  add column if not exists thinking_fillers jsonb not null default '{"enabled":false,"mode":"long","style":"auto","custom_phrases":[]}'::jsonb;
