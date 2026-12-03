-- Порядок карточек кампаний лидогенерации в списке (drag-and-drop). Меньше = выше.
alter table public.outreach_campaigns
  add column if not exists order_index integer not null default 0;

-- Стартовая расстановка: новые выше старых, как раньше (по created_at desc).
with ranked as (
  select id, row_number() over (partition by user_id order by created_at desc) - 1 as rn
  from public.outreach_campaigns
)
update public.outreach_campaigns c
set order_index = ranked.rn
from ranked
where c.id = ranked.id;

create index if not exists outreach_campaigns_user_order_idx
  on public.outreach_campaigns (user_id, order_index asc, created_at desc);
