-- Поддакивание во время длинной речи собеседника (Backchanneling)
alter table public.voice_agent_configs
  add column if not exists backchanneling jsonb not null default '{"enabled":false,"frequency":"rare","style":"auto","custom_phrases":[]}'::jsonb;
