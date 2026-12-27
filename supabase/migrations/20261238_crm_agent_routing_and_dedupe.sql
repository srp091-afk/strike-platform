-- Единая маршрутизация агентов в STRIKE CRM, умная 2-этапная воронка и индексированная дедупликация.
-- Идемпотентная миграция: безопасна при повторном запуске.

-- ---------------------------------------------------------------------------
-- 1. Конфигурация маршрутизации в STRIKE CRM на уровне агента
-- ---------------------------------------------------------------------------
alter table public.agents
  add column if not exists crm_config jsonb not null default '{}'::jsonb;

-- ---------------------------------------------------------------------------
-- 2. Привязка сделки к агенту и индексы для быстрой дедупликации
-- ---------------------------------------------------------------------------
alter table public.crm_deals
  add column if not exists agent_id uuid null references public.agents (id) on delete set null;

create index if not exists idx_crm_deals_user_conversation
  on public.crm_deals (user_id, conversation_id)
  where conversation_id is not null;

create index if not exists idx_crm_deals_user_agent
  on public.crm_deals (user_id, agent_id)
  where agent_id is not null;

create index if not exists idx_crm_deals_user_contact_open
  on public.crm_deals (user_id, contact_id, pipeline_id)
  where closed_at is null and contact_id is not null;

-- ---------------------------------------------------------------------------
-- 3. Функциональные индексы контактов для поиска по Telegram / Instagram handle
-- ---------------------------------------------------------------------------
create index if not exists idx_crm_contacts_user_tg
  on public.crm_contacts (user_id, lower(trim(leading '@' from telegram_handle)))
  where telegram_handle is not null and telegram_handle <> '';

create index if not exists idx_crm_contacts_user_ig
  on public.crm_contacts (user_id, lower(trim(leading '@' from instagram_handle)))
  where instagram_handle is not null and instagram_handle <> '';

-- ---------------------------------------------------------------------------
-- 4. Поддержка канала 'sms' в crm_channel_rules
-- ---------------------------------------------------------------------------
alter table public.crm_channel_rules
  drop constraint if exists crm_channel_rules_provider_check;

alter table public.crm_channel_rules
  add constraint crm_channel_rules_provider_check check (
    provider in (
      'whatsapp',
      'telegram',
      'instagram',
      'widget',
      'messenger',
      'viber',
      'email',
      'sms',
      'all'
    )
  );

-- ---------------------------------------------------------------------------
-- 5. Настройки маршрутизации CRM для голосовых агентов
-- ---------------------------------------------------------------------------
alter table public.voice_agent_configs
  add column if not exists crm_pipeline_id uuid null references public.crm_pipelines (id) on delete set null,
  add column if not exists crm_stage_id uuid null references public.crm_stages (id) on delete set null,
  add column if not exists crm_dedupe_open_deal boolean not null default true;
