-- Аудиозаписи голосовых сессий: метаданные в public.voice_sessions и приватный бакет voice-recordings.
-- Идемпотентная миграция со 100% обратной совместимостью.

alter table public.voice_sessions
  add column if not exists recording_path text,
  add column if not exists recording_mime_type text,
  add column if not exists recording_duration_sec integer,
  add column if not exists recording_size_bytes integer;

alter table public.voice_sessions drop constraint if exists voice_sessions_recording_nonnegative_check;
alter table public.voice_sessions
  add constraint voice_sessions_recording_nonnegative_check
  check (
    (recording_duration_sec is null or recording_duration_sec >= 0)
    and (recording_size_bytes is null or recording_size_bytes >= 0)
  );

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'voice-recordings',
  'voice-recordings',
  false,
  26214400,
  array['audio/webm', 'audio/mp4', 'audio/ogg', 'audio/mpeg', 'audio/wav']
)
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
