-- Настройки «Живое общение» лежат в jsonb, чтобы старые агенты без ключа
-- продолжали работать: код читает null как выключенный модуль.
alter table public.agents
  add column if not exists humanize jsonb;
