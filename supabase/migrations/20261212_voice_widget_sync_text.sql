-- Голосовой виджет: синхронное появление текста ассистента в чате в такт речи.
-- Идемпотентная миграция со 100% обратной совместимостью (дефолт true).

alter table public.voice_agent_configs
  add column if not exists sync_text_with_speech boolean not null default true;
