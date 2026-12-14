-- Personal cloud media library for uploaded photos/videos and AI-generated backgrounds.
-- Re-run safe (idempotent). Apply in the Supabase SQL Editor.

create table if not exists public.user_media_assets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  source text not null default 'upload' check (source in ('upload', 'ai')),
  media_type text not null default 'image' check (media_type in ('image', 'video')),
  storage_path text not null,
  public_url text not null,
  original_name text,
  mime_type text,
  size_bytes bigint,
  prompt text,
  funnel_id uuid,
  created_at timestamptz not null default now()
);

create index if not exists user_media_assets_user_created_idx
  on public.user_media_assets (user_id, created_at desc);

alter table public.user_media_assets enable row level security;

drop policy if exists user_media_assets_owner_select on public.user_media_assets;
create policy user_media_assets_owner_select
  on public.user_media_assets for select
  to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists user_media_assets_owner_insert on public.user_media_assets;
create policy user_media_assets_owner_insert
  on public.user_media_assets for insert
  to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists user_media_assets_owner_update on public.user_media_assets;
create policy user_media_assets_owner_update
  on public.user_media_assets for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists user_media_assets_owner_delete on public.user_media_assets;
create policy user_media_assets_owner_delete
  on public.user_media_assets for delete
  to authenticated
  using (user_id = (select auth.uid()));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'site-assets',
  'site-assets',
  true,
  26214400,
  array[
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/avif',
    'image/svg+xml',
    'video/mp4',
    'video/webm',
    'video/quicktime',
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/zip'
  ]
)
on conflict (id) do update
set public = true,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists site_assets_public_read on storage.objects;
create policy site_assets_public_read
  on storage.objects for select
  to public
  using (bucket_id = 'site-assets');

drop policy if exists site_assets_owner_insert on storage.objects;
create policy site_assets_owner_insert
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'site-assets'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists site_assets_owner_update on storage.objects;
create policy site_assets_owner_update
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'site-assets'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'site-assets'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists site_assets_owner_delete on storage.objects;
create policy site_assets_owner_delete
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'site-assets'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
