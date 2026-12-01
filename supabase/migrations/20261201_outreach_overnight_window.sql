-- Ночное окно (21:00–02:00) больше не отвергается сравнением «начало раньше конца».
-- Совпадающие границы по-прежнему запрещены: это пустой интервал.

alter table public.outreach_campaigns
  drop constraint if exists outreach_work_window;

alter table public.outreach_campaigns
  add constraint outreach_work_window
  check (work_time_start <> work_time_end);
