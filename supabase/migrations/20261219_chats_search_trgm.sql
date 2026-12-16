-- Оптимизация производительности раздела «Чаты» (Волна 2):
-- Триграммные GIN-индексы для быстрого серверного поиска (ILIKE '%...%')
-- по имени контакта, хэндлу и external_chat_id.

create extension if not exists pg_trgm;

create index if not exists conversations_contact_name_trgm_idx
  on public.conversations using gin (contact_name gin_trgm_ops);

create index if not exists conversations_contact_handle_trgm_idx
  on public.conversations using gin (contact_handle gin_trgm_ops);

create index if not exists conversations_external_chat_id_trgm_idx
  on public.conversations using gin (external_chat_id gin_trgm_ops);
