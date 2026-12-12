-- Голосовые агенты: 3-й режим поддакивания ('active' в JSONB backchanneling),
-- постоянная атмосфера помещения (Ambience) и событийные звуки присутствия (Foley).
-- Идемпотентная миграция со 100% обратной совместимостью для существующих агентов.

-- Примечание: поле backchanneling хранится как jsonb (CHECK-ограничения на enum частоты нет),
-- поэтому значение frequency = "active" поддерживается без поломки старых записей.

alter table public.voice_agent_configs
  add column if not exists ambience_preset text not null default 'none',
  add column if not exists ambience_volume integer not null default 25,
  add column if not exists foley_typing_thinking boolean not null default false,
  add column if not exists foley_typing_notes boolean not null default false,
  add column if not exists foley_action_click boolean not null default false,
  add column if not exists foley_call_connect boolean not null default false;

alter table public.voice_agent_configs drop constraint if exists voice_agent_configs_ambience_preset_check;
alter table public.voice_agent_configs
  add constraint voice_agent_configs_ambience_preset_check
  check (ambience_preset in ('none', 'room_tone', 'quiet_office', 'sales_floor', 'reception', 'cozy_studio'));

alter table public.voice_agent_configs drop constraint if exists voice_agent_configs_ambience_volume_check;
alter table public.voice_agent_configs
  add constraint voice_agent_configs_ambience_volume_check
  check (ambience_volume >= 0 and ambience_volume <= 100);
