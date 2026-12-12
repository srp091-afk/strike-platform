-- Голосовой виджет: поддержка аватара консультанта и гибридного режима «Голос + Чат».
-- Идемпотентная миграция со 100% обратной совместимостью для существующих виджетов.

alter table public.voice_agent_configs
  add column if not exists visual_mode text not null default 'orb',
  add column if not exists avatar_url text,
  add column if not exists show_avatar_on_launcher boolean not null default true,
  add column if not exists dialog_mode text not null default 'stage',
  add column if not exists allow_view_switch boolean not null default true;

alter table public.voice_agent_configs drop constraint if exists voice_agent_configs_visual_mode_check;
alter table public.voice_agent_configs
  add constraint voice_agent_configs_visual_mode_check
  check (visual_mode in ('orb', 'avatar'));

alter table public.voice_agent_configs drop constraint if exists voice_agent_configs_dialog_mode_check;
alter table public.voice_agent_configs
  add constraint voice_agent_configs_dialog_mode_check
  check (dialog_mode in ('stage', 'hybrid'));
