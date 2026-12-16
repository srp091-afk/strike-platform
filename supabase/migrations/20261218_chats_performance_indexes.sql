-- Оптимизация производительности раздела «Чаты» (Волна 1):
-- 1. Индекс под сортировку списка диалогов с DESC NULLS LAST (убирает полный Sort).
-- 2. Составной индекс под фильтр по агенту и удаление агента (ON DELETE SET NULL).
-- 3. Частичный индекс дедупликации сообщений по external_message_id.
-- 4. Индекс сообщений по (conversation_id, role, created_at DESC).
-- 5. Составной индекс проверки делегированного доступа (owner_id, delegate_id).

create index if not exists conversations_user_last_message_nl_idx
  on public.conversations (user_id, last_message_at desc nulls last);

create index if not exists conversations_user_agent_last_message_idx
  on public.conversations (user_id, agent_id, last_message_at desc nulls last);

create index if not exists messages_external_message_id_idx
  on public.messages (external_message_id)
  where external_message_id is not null;

create index if not exists messages_conversation_role_created_idx
  on public.messages (conversation_id, role, created_at desc);

create index if not exists account_delegations_owner_delegate_idx
  on public.account_delegations (owner_id, delegate_id);
