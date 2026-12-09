-- Настройки защиты от зацикливания с ботами и метаданные автопаузы в диалогах.
alter table public.agents
  add column if not exists anti_bot jsonb;

alter table public.conversations
  add column if not exists bot_paused_reason text,
  add column if not exists bot_resumed_at timestamptz;
