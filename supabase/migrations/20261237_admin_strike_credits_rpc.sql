-- Атомарное ручное начисление/списание STRIKE Credits (SC) администратором платформы
-- с записью в штатную историю транзакций billing_transactions.

alter table public.billing_transactions
  add column if not exists credits integer,
  add column if not exists admin_user_id uuid references auth.users (id) on delete set null;

do $$
declare
  constraint_name text;
begin
  select con.conname into constraint_name
  from pg_constraint con
  join pg_class rel on rel.oid = con.conrelid
  join pg_namespace nsp on nsp.oid = rel.relnamespace
  where nsp.nspname = 'public'
    and rel.relname = 'billing_transactions'
    and con.contype = 'c'
    and pg_get_constraintdef(con.oid) ilike '%kind%';
  if constraint_name is not null then
    execute format('alter table public.billing_transactions drop constraint %I', constraint_name);
  end if;
end $$;

alter table public.billing_transactions
  add constraint billing_transactions_kind_check
  check (kind in ('topup', 'subscription', 'usage', 'admin_adjustment'));

-- Атомарно меняет profiles.strike_credits и пишет запись kind='admin_adjustment' в billing_transactions.
-- Коды ошибок в new_balance: -1 = недостаточно средств на балансе, -2 = профиль не найден.
create or replace function public.admin_adjust_strike_credits(
  p_user_id uuid,
  p_admin_id uuid,
  p_delta integer,
  p_order_id text,
  p_description text
)
returns table (
  new_balance integer,
  transaction_id uuid,
  created_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_new_balance integer;
  v_tx_id uuid;
  v_created_at timestamptz;
begin
  if p_delta is null or p_delta = 0 then
    raise exception 'delta must be non-zero';
  end if;

  if p_delta > 0 then
    update public.profiles
       set strike_credits = coalesce(strike_credits, 0) + p_delta
     where id = p_user_id
     returning strike_credits into v_new_balance;
  else
    update public.profiles
       set strike_credits = strike_credits + p_delta
     where id = p_user_id
       and coalesce(strike_credits, 0) >= abs(p_delta)
     returning strike_credits into v_new_balance;
  end if;

  if v_new_balance is null then
    if not exists (select 1 from public.profiles where id = p_user_id) then
      return query select -2, null::uuid, null::timestamptz;
    else
      return query select -1, null::uuid, null::timestamptz;
    end if;
    return;
  end if;

  insert into public.billing_transactions (
    user_id,
    lemon_order_id,
    kind,
    description,
    amount_usd,
    method,
    status,
    payment_method,
    amount,
    currency,
    credits,
    admin_user_id
  )
  values (
    p_user_id,
    p_order_id,
    'admin_adjustment',
    p_description,
    0,
    'Admin',
    'paid',
    'Admin',
    0,
    'SC',
    p_delta,
    p_admin_id
  )
  returning id, billing_transactions.created_at into v_tx_id, v_created_at;

  return query select v_new_balance, v_tx_id, v_created_at;
end;
$$;

revoke all on function public.admin_adjust_strike_credits(uuid, uuid, integer, text, text) from public, anon, authenticated;
grant execute on function public.admin_adjust_strike_credits(uuid, uuid, integer, text, text) to service_role;
