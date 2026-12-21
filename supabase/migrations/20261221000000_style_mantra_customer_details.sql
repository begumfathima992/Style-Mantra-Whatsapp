-- Style Mantra — extra customer details from the shop's existing customer list.
-- Additive only: three nullable columns on style_mantra.customers. Safe to re-run.

begin;

alter table style_mantra.customers
  add column if not exists email       text check (email is null or length(email) <= 200),
  add column if not exists description text check (description is null or length(description) <= 1000),
  add column if not exists demand      text check (demand is null or length(demand) <= 1000);

comment on column style_mantra.customers.description is 'Free-text notes about the customer (from the shop list)';
comment on column style_mantra.customers.demand is 'What the customer is looking for (from the shop list)';

commit;
