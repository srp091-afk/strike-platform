-- Real chat media attachments (video, image, audio, document) & private Storage bucket.
-- Idempotent: safe to run multiple times.

-- 1. Store structured media attachment metadata on messages.
alter table public.messages
  add column if not exists attachments jsonb not null default '[]'::jsonb;

-- 2. Private Storage bucket `chat-media` (30 MB limit).
--    allowed_mime_types = null so WhatsApp/Telegram codecs (video/3gpp, audio/ogg; codecs=opus,
--    image/heic, application/octet-stream, etc.) are never rejected at bucket level.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'chat-media',
  'chat-media',
  false,
  31457280,
  null
)
on conflict (id) do update
set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists chat_media_service_role_all on storage.objects;
create policy chat_media_service_role_all
  on storage.objects for all
  to service_role
  using (bucket_id = 'chat-media')
  with check (bucket_id = 'chat-media');
