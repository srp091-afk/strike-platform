-- Step-by-step quiz funnel analytics columns and event types for public.site_events.
-- Re-run safe (idempotent). Apply in the Supabase SQL Editor.

alter table public.site_events
  add column if not exists step_index integer,
  add column if not exists device_type text,
  add column if not exists utm_source text,
  add column if not exists utm_medium text,
  add column if not exists utm_campaign text,
  add column if not exists metadata jsonb;

alter table public.site_events
  drop constraint if exists site_events_type_check;

alter table public.site_events
  add constraint site_events_type_check check (
    event_type in (
      'view',
      'start_view',
      'quiz_start',
      'step_view',
      'step_answer',
      'step_complete',
      'preloader_view',
      'contact_view',
      'lead_submit'
    )
  );

create index if not exists site_events_site_idx
  on public.site_events (site_id, created_at desc);

create index if not exists site_events_site_session_idx
  on public.site_events (site_id, session_id, event_type);
