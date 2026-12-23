-- Fast bulk lookup of the first non-system user/assistant message per conversation
-- Used by /api/leads/sources/chats to classify inbound vs outbound threads without N+1 queries.
-- Idempotent migration.

create or replace function public.get_conversations_first_messages(
  p_user_id uuid,
  p_conversation_ids uuid[]
)
returns table (
  conversation_id uuid,
  first_role text,
  first_content text,
  first_created_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select distinct on (m.conversation_id)
    m.conversation_id,
    m.role::text as first_role,
    left(m.content, 240) as first_content,
    m.created_at as first_created_at
  from public.messages m
  inner join public.conversations c
    on c.id = m.conversation_id
  where c.user_id = p_user_id
    and m.conversation_id = any(p_conversation_ids)
    and m.role in ('user', 'assistant')
    and m.content not in ('strike:bot:on', 'strike:bot:off', 'strike:bot:off:bot_detected')
  order by m.conversation_id, m.created_at asc, m.id asc;
$$;

revoke all on function public.get_conversations_first_messages(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.get_conversations_first_messages(uuid, uuid[]) to service_role;
