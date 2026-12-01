-- Чтение ссылок из чата выключено, пока агент сам его не включит.
alter table public.agents
  add column if not exists read_links_in_chat boolean not null default false;

-- Память изученного сайта живёт в диалоге и сбрасывается вместе с контекстом.
alter table public.conversations
  add column if not exists link_context jsonb;
