-- Голосовой виджет: настройка стиля пузырей сообщений в режиме «Голос + Чат».
-- Идемпотентная миграция со 100% обратной совместимостью (дефолт 'soft').

alter table public.voice_agent_configs
  add column if not exists bubble_style text not null default 'soft';

alter table public.voice_agent_configs drop constraint if exists voice_agent_configs_bubble_style_check;
alter table public.voice_agent_configs
  add constraint voice_agent_configs_bubble_style_check
  check (bubble_style in ('soft', 'user_accent', 'assistant_accent'));
