-- CRM default currency -> USD (idempotent)
alter table public.crm_deals
  alter column currency set default 'USD';

update public.crm_deals
set currency = 'USD'
where currency = 'RUB'
  and coalesce(amount, 0) = 0;
