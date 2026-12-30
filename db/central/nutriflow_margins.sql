-- Margins of the transactions from NutriFlow Insights (the owner's Lovable app, module "Marże"), for the break-even of
-- the traders in Sales performance (owner's decisions of 4–5.12.2026). NutriFlow computes each transaction's net margin
-- (sales invoice minus purchase and other costs) and the traders' shares; its edge function export-margins gives them
-- as JSON (header x-export-key). The n8n workflow "Central DB - NutriFlow margins sync" (yGiGrhHlrVuN5rZr) fetches
-- everything from 1.01.2026 every hour (minute 17) and saves it here through reports.sync_margins(). Later the source
-- will be enova.
--
-- Roles of a trader in a transaction (NutriFlow): sales, purchase, or linked (the same person did both). From 2027
-- only the sales side counts towards the target and the break-even (sales + linked); purchase is paid 5% of the margin
-- and does not count (owner's decision of 5.12.2026).
--
-- The database is shared by dev and production. Applied through MCP on 5.12.2026 (migration reports_margin_transactions).

create table if not exists reports.margin_transactions (
  key text primary key,
  invoice_id uuid,
  invoice_number text,
  issue_date date not null,
  client_name text,
  revenue_eur_cents bigint not null default 0,
  cost_eur_cents bigint not null default 0,
  net_margin_eur_cents bigint not null default 0,
  -- [{ kind: direct | indirect, type, label, supplier_name, invoice_number, issue_date, amount_eur_cents }], 30.12.2026
  costs jsonb not null default '[]'::jsonb,
  synced_at timestamptz not null default now()
);
alter table reports.margin_transactions add column if not exists costs jsonb not null default '[]'::jsonb;
create index if not exists margin_transactions_issue_date_idx on reports.margin_transactions (issue_date);

create table if not exists reports.margin_trader_shares (
  transaction_key text not null references reports.margin_transactions(key) on delete cascade,
  nutriflow_trader_id uuid not null,
  trader_name text not null,
  role text not null check (role in ('sales','purchase','linked')),
  share numeric not null,
  margin_eur_cents bigint not null default 0,
  primary key (transaction_key, nutriflow_trader_id, role)
);
create index if not exists margin_trader_shares_trader_idx on reports.margin_trader_shares (nutriflow_trader_id);

-- NutriFlow trader -> employee of the central database. Matched by the full name when a trader first appears; a wrong
-- match can be corrected by hand (employee_id) and is then kept.
create table if not exists reports.nutriflow_traders (
  nutriflow_trader_id uuid primary key,
  trader_name text not null,
  employee_id bigint references core.employees(id),
  updated_at timestamptz not null default now()
);

create table if not exists reports.margin_sync_runs (
  id bigserial primary key,
  ran_at timestamptz not null default now(),
  period_from date not null,
  period_to date not null,
  transactions int not null,
  net_margin_eur_cents bigint not null,
  unmapped_traders text[] not null default '{}'
);

alter table reports.margin_transactions enable row level security;
alter table reports.margin_trader_shares enable row level security;
alter table reports.nutriflow_traders enable row level security;
alter table reports.margin_sync_runs enable row level security;

-- Replaces the data of [from, to] with the answer of export-margins (one transaction, so the reports never see half).
create or replace function reports.sync_margins(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = reports, core, public
as $$
declare
  v_from date := (p_payload->>'from')::date;
  v_to date := (p_payload->>'to')::date;
  v_tx jsonb := coalesce(p_payload->'transactions', '[]'::jsonb);
  v_count int;
  v_sum bigint;
  v_unmapped text[];
begin
  if v_from is null or v_to is null or v_from > v_to then
    raise exception 'sync_margins: bad period %..%', v_from, v_to using errcode = 'P0001';
  end if;
  if jsonb_typeof(v_tx) <> 'array' then
    raise exception 'sync_margins: transactions must be an array' using errcode = 'P0001';
  end if;

  delete from reports.margin_transactions where issue_date between v_from and v_to;

  insert into reports.margin_transactions (key, invoice_id, invoice_number, issue_date, client_name,
    revenue_eur_cents, cost_eur_cents, net_margin_eur_cents, costs, synced_at)
  select t->>'key', nullif(t->>'invoice_id','')::uuid, t->>'invoice_number', (t->>'issue_date')::date, t->>'client_name',
    coalesce((t->>'revenue_eur_cents')::bigint,0), coalesce((t->>'cost_eur_cents')::bigint,0),
    coalesce((t->>'net_margin_eur_cents')::bigint,0), case when jsonb_typeof(t->'costs') = 'array' then t->'costs' else '[]'::jsonb end, now()
  from jsonb_array_elements(v_tx) t
  on conflict (key) do update set invoice_id = excluded.invoice_id, invoice_number = excluded.invoice_number,
    issue_date = excluded.issue_date, client_name = excluded.client_name, revenue_eur_cents = excluded.revenue_eur_cents,
    cost_eur_cents = excluded.cost_eur_cents, net_margin_eur_cents = excluded.net_margin_eur_cents, costs = excluded.costs, synced_at = now();

  delete from reports.margin_trader_shares s
  using jsonb_array_elements(v_tx) t where s.transaction_key = t->>'key';

  insert into reports.margin_trader_shares (transaction_key, nutriflow_trader_id, trader_name, role, share, margin_eur_cents)
  select t->>'key', (p->>'trader_id')::uuid, p->>'trader_name', p->>'role',
    coalesce((p->>'share')::numeric,0), coalesce((p->>'margin_eur_cents')::bigint,0)
  from jsonb_array_elements(v_tx) t, jsonb_array_elements(coalesce(t->'traders','[]'::jsonb)) p
  on conflict (transaction_key, nutriflow_trader_id, role) do update
    set share = excluded.share, margin_eur_cents = excluded.margin_eur_cents, trader_name = excluded.trader_name;

  insert into reports.nutriflow_traders (nutriflow_trader_id, trader_name, employee_id)
  select distinct on ((p->>'trader_id')::uuid) (p->>'trader_id')::uuid, p->>'trader_name',
    (select e.id from core.employees e where lower(trim(e.full_name)) = lower(trim(p->>'trader_name')) limit 1)
  from jsonb_array_elements(v_tx) t, jsonb_array_elements(coalesce(t->'traders','[]'::jsonb)) p
  on conflict (nutriflow_trader_id) do update set trader_name = excluded.trader_name,
    employee_id = coalesce(reports.nutriflow_traders.employee_id, excluded.employee_id), updated_at = now();

  select count(*), coalesce(sum(net_margin_eur_cents),0) into v_count, v_sum
  from reports.margin_transactions where issue_date between v_from and v_to;
  select coalesce(array_agg(trader_name order by trader_name), '{}') into v_unmapped
  from reports.nutriflow_traders where employee_id is null;

  insert into reports.margin_sync_runs (period_from, period_to, transactions, net_margin_eur_cents, unmapped_traders)
  values (v_from, v_to, v_count, v_sum, v_unmapped);
  delete from reports.margin_sync_runs where ran_at < now() - interval '30 days';

  return jsonb_build_object('from', v_from, 'to', v_to, 'transactions', v_count,
    'net_margin_eur', v_sum / 100.0, 'unmapped_traders', to_jsonb(v_unmapped));
end $$;

revoke all on function reports.sync_margins(jsonb) from public, anon, authenticated;

-- A trader's margin per transaction (all roles; the reports take sales + linked).
create or replace view reports.v_employee_margin with (security_invoker = true) as
select s.transaction_key, t.issue_date, t.client_name, t.invoice_number, n.employee_id, s.trader_name,
  s.role, s.share, s.margin_eur_cents, t.net_margin_eur_cents
from reports.margin_trader_shares s
join reports.margin_transactions t on t.key = s.transaction_key
left join reports.nutriflow_traders n on n.nutriflow_trader_id = s.nutriflow_trader_id;
revoke all on reports.v_employee_margin from anon, authenticated;
