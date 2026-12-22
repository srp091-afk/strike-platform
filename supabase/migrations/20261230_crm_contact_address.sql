-- Добавление поля адреса в контакты CRM и pg_trgm индекса для поиска.
-- Идемпотентная миграция.

alter table public.crm_contacts
  add column if not exists address text null;

create index if not exists crm_contacts_address_trgm_idx
  on public.crm_contacts using gin (address gin_trgm_ops);
