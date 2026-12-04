-- Напоминания при тишине собеседника (Silence Re-engagement / Idle Check-in)
alter table public.voice_agent_configs
  add column if not exists silence_reengage jsonb not null default '{"enabled":false,"delay_sec":8,"max_attempts":2,"mode":"smart","style":"auto","custom_phrases":[]}'::jsonb;
