-- Голосовой виджет: стили/анимации кнопки-лаунчера и всплывающий визуальный хук.
-- Идемпотентная миграция со 100% обратной совместимостью для существующих виджетов.

alter table public.voice_agent_configs
  add column if not exists launcher_style text not null default 'accent',
  add column if not exists launcher_animation text not null default 'none',
  add column if not exists hook_enabled boolean not null default false,
  add column if not exists hook_text text,
  add column if not exists hook_subtext text,
  add column if not exists hook_delay_sec integer not null default 4,
  add column if not exists hook_show_wave boolean not null default true,
  add column if not exists hook_typing_intro boolean not null default true;

alter table public.voice_agent_configs drop constraint if exists voice_agent_configs_launcher_style_check;
alter table public.voice_agent_configs
  add constraint voice_agent_configs_launcher_style_check
  check (launcher_style in ('accent', 'dark_glass', 'light'));

alter table public.voice_agent_configs drop constraint if exists voice_agent_configs_launcher_animation_check;
alter table public.voice_agent_configs
  add constraint voice_agent_configs_launcher_animation_check
  check (launcher_animation in ('none', 'equalizer', 'shimmer', 'pulse'));

alter table public.voice_agent_configs drop constraint if exists voice_agent_configs_hook_delay_check;
alter table public.voice_agent_configs
  add constraint voice_agent_configs_hook_delay_check
  check (hook_delay_sec >= 0 and hook_delay_sec <= 30);
