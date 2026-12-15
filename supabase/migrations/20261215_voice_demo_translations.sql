-- Кэш переводов приветственных фраз и быстрых вопросов для публичных демо-страниц (/demo/[slug]).

create table if not exists public.voice_demo_translations (
  cache_key text primary key,
  agent_id uuid not null references public.agents (id) on delete cascade,
  target_lang text not null,
  source_hash text not null,
  greeting_text text not null default '',
  suggested_questions jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists voice_demo_translations_agent_lang_idx
  on public.voice_demo_translations (agent_id, target_lang);

alter table public.voice_demo_translations enable row level security;

drop policy if exists voice_demo_translations_select_own on public.voice_demo_translations;
create policy voice_demo_translations_select_own
  on public.voice_demo_translations for select
  to authenticated
  using (
    exists (
      select 1
      from public.agents
      where agents.id = voice_demo_translations.agent_id
        and agents.user_id = auth.uid()
    )
  );
