-- Системные уведомления в колокольчик кабинета для администраторов платформы
-- по событиям обращений поддержки (Виджет + Telegram).
-- Идемпотентная миграция: повторный запуск безопасен.

create table if not exists public.platform_admin_notifications (
  id uuid primary key default gen_random_uuid(),
  dedup_key text unique not null,
  notice_id text unique not null,
  event_type text not null check (event_type in ('widget_ticket', 'telegram_ticket', 'telegram_message')),
  ticket_id uuid not null references public.support_tickets (id) on delete cascade,
  tone text not null default 'info' check (tone in ('info', 'warning')),
  title text not null,
  detail text not null,
  href text not null,
  created_at timestamptz not null default now()
);

create index if not exists platform_admin_notifications_created_idx
  on public.platform_admin_notifications (created_at desc);

alter table public.platform_admin_notifications enable row level security;
revoke all on table public.platform_admin_notifications from anon, authenticated;
