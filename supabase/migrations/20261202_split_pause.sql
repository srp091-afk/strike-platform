alter table public.agents
  add column if not exists split_pause_min_sec integer,
  add column if not exists split_pause_max_sec integer;

comment on column public.agents.split_pause_min_sec is 'Min pause between split bubbles (sec). NULL = default 2.';
comment on column public.agents.split_pause_max_sec is 'Max pause between split bubbles (sec). NULL = default 4.';
