-- Модуль «Голосовые агенты» (Voice Agents): Этап 1.
-- Идемпотентная миграция со 100% обратной совместимостью для существующих текстовых агентов.

-- ---------------------------------------------------------------------------
-- 1. Дискриминатор типа агента в public.agents
-- ---------------------------------------------------------------------------

alter table public.agents
  add column if not exists agent_type text not null default 'text';

alter table public.agents drop constraint if exists agents_agent_type_check;
alter table public.agents
  add constraint agents_agent_type_check
  check (agent_type in ('text', 'voice'));

create index if not exists agents_user_type_idx
  on public.agents (user_id, agent_type);

-- ---------------------------------------------------------------------------
-- 2. Конфигурация голосового агента (1:1 с public.agents)
-- ---------------------------------------------------------------------------

create table if not exists public.voice_agent_configs (
  agent_id uuid primary key references public.agents (id) on delete cascade,

  -- Основные настройки и движок
  language text not null default 'auto',
  multilingual boolean not null default true,
  voice_engine text not null default 'cascade_elevenlabs',

  -- Голос и речь
  voice_provider text not null default 'elevenlabs',
  voice_id text not null default '21m00Tcm4TlvDq8ikWAM',
  voice_name text not null default 'Rachel',
  tts_model text not null default 'eleven_turbo_v2_5',
  greeting_text text not null default 'Здравствуйте! Чем могу помочь?',
  speech_rate numeric(3, 2) not null default 1.00,
  voice_stability numeric(3, 2) not null default 0.55,
  voice_similarity numeric(3, 2) not null default 0.85,
  voice_style numeric(3, 2) not null default 0.15,
  allow_interruptions boolean not null default true,
  silence_timeout_ms integer not null default 1300,
  idle_timeout_sec integer not null default 30,

  -- Виджет и установка
  widget_enabled boolean not null default true,
  widget_title text not null default 'Голосовой ассистент',
  widget_subtitle text not null default 'Говорите или напишите вопрос',
  widget_position text not null default 'bottom-right',
  widget_theme text not null default 'dark',
  widget_accent_color text not null default '#cf0234',
  widget_sphere_color text not null default '#ff1f45',
  widget_launcher_label text not null default 'Поговорить с ИИ',
  widget_chips jsonb not null default '[]'::jsonb,
  widget_allow_text_input boolean not null default true,
  widget_auto_open boolean not null default false,
  widget_open_delay integer not null default 5,
  allowed_domains text[] not null default '{}',

  -- Лимиты, тарификация (SC) и лиды
  max_session_seconds integer not null default 300,
  daily_minutes_limit integer not null default 60,
  sc_per_minute integer not null default 10,
  crm_leads_enabled boolean not null default true,
  notify_on_lead boolean not null default true,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint voice_agent_configs_engine_check
    check (voice_engine in ('cascade_elevenlabs', 'openai_realtime')),
  constraint voice_agent_configs_provider_check
    check (voice_provider in ('elevenlabs', 'openai')),
  constraint voice_agent_configs_speech_rate_check
    check (speech_rate >= 0.70 and speech_rate <= 1.30),
  constraint voice_agent_configs_stability_check
    check (voice_stability >= 0 and voice_stability <= 1),
  constraint voice_agent_configs_similarity_check
    check (voice_similarity >= 0 and voice_similarity <= 1),
  constraint voice_agent_configs_style_check
    check (voice_style >= 0 and voice_style <= 1),
  constraint voice_agent_configs_silence_timeout_check
    check (silence_timeout_ms >= 500 and silence_timeout_ms <= 5000),
  constraint voice_agent_configs_idle_timeout_check
    check (idle_timeout_sec >= 10 and idle_timeout_sec <= 180),
  constraint voice_agent_configs_widget_position_check
    check (widget_position in ('bottom-left', 'bottom-center', 'bottom-right')),
  constraint voice_agent_configs_widget_theme_check
    check (widget_theme in ('dark', 'light')),
  constraint voice_agent_configs_widget_open_delay_check
    check (widget_open_delay >= 1 and widget_open_delay <= 60),
  constraint voice_agent_configs_max_session_check
    check (max_session_seconds >= 30 and max_session_seconds <= 1800),
  constraint voice_agent_configs_daily_minutes_check
    check (daily_minutes_limit >= 0),
  constraint voice_agent_configs_sc_per_minute_check
    check (sc_per_minute >= 1)
);

drop trigger if exists voice_agent_configs_set_updated_at on public.voice_agent_configs;
create trigger voice_agent_configs_set_updated_at
  before update on public.voice_agent_configs
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 3. Сессии и транскрипты голосовых агентов (отдельно от conversations/messages)
-- ---------------------------------------------------------------------------

create table if not exists public.voice_sessions (
  id uuid primary key default gen_random_uuid(),
  agent_id uuid not null references public.agents (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  visitor_id text not null,
  origin_host text,
  page_url text,
  language_detected text,
  status text not null default 'active',
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  duration_seconds integer not null default 0,
  turns_count integer not null default 0,
  tokens_used integer not null default 0,
  tts_chars_used integer not null default 0,
  sc_spent integer not null default 0,
  lead_captured boolean not null default false,
  lead_submission_id uuid references public.site_submissions (id) on delete set null,
  transcript jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint voice_sessions_status_check
    check (status in ('active', 'completed', 'limit_reached', 'error')),
  constraint voice_sessions_nonnegative_check
    check (
      duration_seconds >= 0
      and turns_count >= 0
      and tokens_used >= 0
      and tts_chars_used >= 0
      and sc_spent >= 0
    )
);

create index if not exists voice_sessions_agent_started_idx
  on public.voice_sessions (agent_id, started_at desc);

create index if not exists voice_sessions_user_started_idx
  on public.voice_sessions (user_id, started_at desc);

drop trigger if exists voice_sessions_set_updated_at on public.voice_sessions;
create trigger voice_sessions_set_updated_at
  before update on public.voice_sessions
  for each row execute function public.set_updated_at();

alter table public.voice_agent_configs enable row level security;
alter table public.voice_sessions enable row level security;

drop policy if exists voice_agent_configs_own on public.voice_agent_configs;
create policy voice_agent_configs_own
  on public.voice_agent_configs for all
  to authenticated
  using (
    exists (
      select 1
      from public.agents
      where agents.id = voice_agent_configs.agent_id
        and agents.user_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1
      from public.agents
      where agents.id = voice_agent_configs.agent_id
        and agents.user_id = auth.uid()
    )
  );

drop policy if exists voice_sessions_select_own on public.voice_sessions;
create policy voice_sessions_select_own
  on public.voice_sessions for select
  to authenticated
  using (user_id = auth.uid());

-- ---------------------------------------------------------------------------
-- 4. Расширение CRM-заявок (site_submissions) под источник 'voice'
-- ---------------------------------------------------------------------------

alter table public.site_submissions drop constraint if exists site_submissions_source_type_check;
alter table public.site_submissions
  add constraint site_submissions_source_type_check
  check (source_type in ('site', 'parser', 'campaign', 'chat', 'voice'));

alter table public.site_submissions
  add column if not exists agent_id uuid references public.agents (id) on delete set null;

create index if not exists site_submissions_agent_idx
  on public.site_submissions (agent_id)
  where agent_id is not null;
