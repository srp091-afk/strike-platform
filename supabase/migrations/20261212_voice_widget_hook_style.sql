-- Голосовой виджет: стиль всплывающего облачка-хука (classic | minimal).
-- Идемпотентная миграция со 100% обратной совместимостью для существующих виджетов.

alter table public.voice_agent_configs
  add column if not exists hook_style text not null default 'classic';

alter table public.voice_agent_configs drop constraint if exists voice_agent_configs_hook_style_check;
alter table public.voice_agent_configs
  add constraint voice_agent_configs_hook_style_check
  check (hook_style in ('classic', 'minimal'));
