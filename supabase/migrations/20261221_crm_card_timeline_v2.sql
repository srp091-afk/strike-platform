-- CRM Карточка 2.0 (Фаза 2): лента событий, файлы, голосовые заметки, приватный бакет и RLS.
-- Повторный запуск безопасен (идемпотентная миграция).

-- ---------------------------------------------------------------------------
-- 1. Единая лента событий сделки (crm_activities)
-- ---------------------------------------------------------------------------
create table if not exists public.crm_activities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  deal_id uuid not null references public.crm_deals (id) on delete cascade,
  contact_id uuid null references public.crm_contacts (id) on delete set null,
  type text not null,
  body text not null default '',
  metadata jsonb not null default '{}'::jsonb,
  author_id uuid null,
  author_name text null,
  created_at timestamptz not null default now(),
  constraint crm_activities_type_check check (
    type in ('note_text', 'note_voice', 'file', 'stage_change', 'deal_created', 'call', 'ai_summary')
  )
);

create index if not exists crm_activities_user_deal_created_idx
  on public.crm_activities (user_id, deal_id, created_at desc);

create index if not exists crm_activities_user_contact_created_idx
  on public.crm_activities (user_id, contact_id, created_at desc);

create index if not exists crm_activities_deal_type_created_idx
  on public.crm_activities (deal_id, type, created_at desc);

-- ---------------------------------------------------------------------------
-- 2. Вложения и голосовые заметки (crm_attachments)
-- ---------------------------------------------------------------------------
create table if not exists public.crm_attachments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  deal_id uuid not null references public.crm_deals (id) on delete cascade,
  activity_id uuid null references public.crm_activities (id) on delete cascade,
  file_name text not null,
  mime_type text not null,
  size_bytes bigint not null default 0,
  storage_path text not null,
  kind text not null default 'file',
  duration_sec integer null,
  transcript text null,
  created_at timestamptz not null default now(),
  constraint crm_attachments_kind_check check (kind in ('file', 'voice_note'))
);

create index if not exists crm_attachments_user_deal_created_idx
  on public.crm_attachments (user_id, deal_id, created_at desc);

create index if not exists crm_attachments_activity_idx
  on public.crm_attachments (activity_id);

-- ---------------------------------------------------------------------------
-- 3. Приватный Storage-бакет crm_attachments (20 МБ)
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'crm_attachments',
  'crm_attachments',
  false,
  20971520,
  array[
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'text/plain',
    'text/csv',
    'image/png',
    'image/jpeg',
    'image/webp',
    'audio/webm',
    'audio/ogg',
    'audio/mp4',
    'audio/mpeg',
    'audio/mp3',
    'audio/x-m4a',
    'audio/m4a',
    'audio/wav',
    'audio/x-wav'
  ]
)
on conflict (id) do update
set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists crm_attachments_service_role_all on storage.objects;
create policy crm_attachments_service_role_all
  on storage.objects for all
  to service_role
  using (bucket_id = 'crm_attachments')
  with check (bucket_id = 'crm_attachments');

-- ---------------------------------------------------------------------------
-- 4. RLS-политики (владелец = auth.uid())
-- ---------------------------------------------------------------------------
alter table public.crm_activities enable row level security;
alter table public.crm_attachments enable row level security;

drop policy if exists crm_activities_owner_all on public.crm_activities;
create policy crm_activities_owner_all on public.crm_activities
  for all
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists crm_attachments_owner_all on public.crm_attachments;
create policy crm_attachments_owner_all on public.crm_attachments
  for all
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
