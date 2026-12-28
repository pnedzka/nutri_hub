-- Wszystkie faktury sprzedaży z NutriFlow (import z inFakt), także bez dopiętego kosztu (decyzja właściciela z 28.12.2026).
-- reports.margin_transactions ma tylko faktury z dopiętym kosztem, a koszty dopina się ręcznie, partiami, więc do dat
-- faktur się nie nadaje. Marże i break even dalej liczą się wyłącznie z margin_transactions.
-- Źródło: edge function export-invoices w NutriFlow (nagłówek x-export-key, ten sam klucz co export-margins), n8n
-- „Central DB - NutriFlow margins sync” (yGiGrhHlrVuN5rZr). Baza wspólna dla dev i produkcji.

create table if not exists reports.sales_invoices (
  invoice_id uuid primary key,          -- to samo id co reports.margin_transactions.invoice_id
  infakt_invoice_id text,
  invoice_number text not null,
  issue_date date not null,
  client_name text,
  net_amount_cents bigint not null,     -- w walucie faktury
  currency text not null,
  synced_at timestamptz not null default now()
);
create index if not exists sales_invoices_issue_date_idx on reports.sales_invoices (issue_date);
alter table reports.sales_invoices enable row level security;

-- Zastępuje faktury z okresu [from, to] odpowiedzią export-invoices (jedna transakcja). Pusta odpowiedź to błąd, nie „brak
-- faktur”: dotychczasowe dane zostają. Faktura wpisana w NutriFlow ręcznie i pobrana potem z inFakt liczy się raz.
create or replace function reports.sync_sales_invoices(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = reports, core, public
as $$
declare
  v_from date := (p_payload->>'from')::date;
  v_to date := (p_payload->>'to')::date;
  v_rows jsonb := p_payload->'invoices';
  v_count int;
  v_last date;
begin
  if v_from is null or v_to is null or v_from > v_to then
    raise exception 'sync_sales_invoices: bad period %..%', v_from, v_to using errcode = 'P0001';
  end if;
  if v_rows is null or jsonb_typeof(v_rows) <> 'array' or jsonb_array_length(v_rows) = 0 then
    raise exception 'sync_sales_invoices: no invoices in the answer' using errcode = 'P0001';
  end if;

  delete from reports.sales_invoices where issue_date between v_from and v_to;

  insert into reports.sales_invoices (invoice_id, infakt_invoice_id, invoice_number, issue_date, client_name, net_amount_cents, currency)
  select distinct on (r->>'invoice_number', r->>'client_name', r->>'net_amount', r->>'currency')
    (r->>'id')::uuid, r->>'infakt_invoice_id', r->>'invoice_number', (r->>'issue_date')::date, r->>'client_name',
    round((r->>'net_amount')::numeric)::bigint, upper(coalesce(nullif(r->>'currency', ''), 'PLN'))
  from jsonb_array_elements(v_rows) r
  where r->>'net_amount' is not null
  order by r->>'invoice_number', r->>'client_name', r->>'net_amount', r->>'currency', (r->>'infakt_invoice_id' like 'MANUAL-%')
  on conflict (invoice_id) do update set infakt_invoice_id = excluded.infakt_invoice_id, invoice_number = excluded.invoice_number,
    issue_date = excluded.issue_date, client_name = excluded.client_name, net_amount_cents = excluded.net_amount_cents,
    currency = excluded.currency, synced_at = now();

  select count(*), max(issue_date) into v_count, v_last from reports.sales_invoices where issue_date between v_from and v_to;
  return jsonb_build_object('from', v_from, 'to', v_to, 'invoices', v_count, 'last_issue_date', v_last);
end $$;
revoke all on function reports.sync_sales_invoices(jsonb) from public, anon, authenticated;

-- Faktura z kwotą w EUR i informacją, czy ma już dopięty koszt. Kursy ECB są w bazie od 26.10.2026, więc przy starszych
-- fakturach pierwszeństwo ma kwota z NutriFlow (kurs z dnia faktury), o ile obejmuje całą fakturę (różnica do 5%).
create or replace view reports.v_sales_invoices with (security_invoker = true) as
select i.invoice_id, i.invoice_number, i.issue_date, i.client_name, i.net_amount_cents, i.currency,
  round(case when abs(m.revenue_eur_cents - e.cents) <= e.cents * 0.05 then m.revenue_eur_cents else e.cents end)::bigint as net_eur_cents,
  m.revenue_eur_cents is not null as has_cost
from reports.sales_invoices i
cross join lateral (select i.net_amount_cents * core.eur_rate(i.currency, i.issue_date) as cents) e
left join lateral (select sum(t.revenue_eur_cents) as revenue_eur_cents from reports.margin_transactions t
  where t.invoice_id = i.invoice_id) m on true;
revoke all on reports.v_sales_invoices from anon, authenticated;

-- ---------------------------------------------------------------- historia sprawy
-- Zastępuje trzy definicje z db/central/sales_cases.sql: faktura do kontraktu pochodzi z pełnej listy, invoice_key to
-- invoice_id. Uruchomić po pierwszym zapisie faktur, a zaraz potem: select cases.refresh();
create or replace function cases.link_invoices(p_run bigint)
returns integer language plpgsql set search_path to 'public','extensions' as $$
declare v_n int;
begin
  with i as materialized (
    select t.invoice_id::text as key, t.issue_date, t.net_eur_cents / 100.0 as eur, core.norm_company_name(t.client_name) as nname,
      core.company_root(core.company_for_name(t.client_name)) as company_id
    from reports.v_sales_invoices t where t.net_eur_cents > 0),
  p as (
    select k.contract_id, i.key, abs(i.eur - k.amount_eur) <= greatest(k.amount_eur * 0.02, 1) as full_amount, i.eur, k.amount_eur, i.issue_date, k.contract_at
    from cases.contract_cases k join i on (i.company_id = k.company_id or i.nname = core.norm_company_name(k.customer_name))
      and i.issue_date between k.contract_at::date - 1 and k.contract_at::date + 120
    where k.run_id = p_run and k.amount_eur > 0 and i.eur <= k.amount_eur * 1.02),
  q as (
    select p.*, count(*) over (partition by key) as contracts, count(*) filter (where full_amount) over (partition by key) as full_contracts,
      count(*) filter (where full_amount) over (partition by contract_id) as full_invoices,
      -- kilka takich samych kwot: faktura należy do ostatniego kontraktu przed nią, kontrakt do pierwszej faktury po nim
      row_number() over (partition by contract_id, full_amount order by issue_date, key) as first_invoice,
      row_number() over (partition by key, full_amount order by contract_at desc, contract_id) as last_contract from p)
  insert into cases.contract_invoices (run_id, contract_id, invoice_key, confidence, method)
  select p_run, contract_id, key,
    case when full_amount and full_contracts = 1 and full_invoices = 1 then 'certain'
         when full_amount and first_invoice = 1 and last_contract = 1 then 'probable' else 'uncertain' end,
    case when full_amount then 'customer_and_amount' else 'partial_amount' end
  from q where (full_amount and first_invoice = 1 and last_contract = 1) or (full_contracts = 0 and contracts = 1 and full_invoices = 0);
  get diagnostics v_n = row_count;
  return v_n;
end $$;

create or replace view cases.v_contracts as
select k.contract_id, k.customer_name, k.company_id, em.full_name as trader, k.products, k.amount_eur, k.contract_at, k.signed_at,
  k.confidence, k.method, k.evidence, k.candidates, k.repeat_order, k.bought_before, k.case_id, v.origin,
  k.inquiry_at,
  (select min(ev.at) from cases.case_events ev where ev.run_id = k.run_id and ev.case_id = k.case_id and ev.direction = 'out' and ev.at > k.inquiry_at) as first_reply_at,
  k.offer_at as first_offer_at, v.order_at, i.first_invoice_at, i.invoices, i.invoice_confidence,
  round((extract(epoch from k.contract_at - k.inquiry_at) / 86400)::numeric, 1) as days_inquiry_to_contract,
  i.first_invoice_at - k.contract_at::date as days_contract_to_invoice,
  k.inquiry_ref, k.inquiry_match, v.opened_at as case_opened_at
from cases.contract_cases k left join core.employees em on em.id = k.employee_id left join cases.v_cases v on v.case_id = k.case_id
left join lateral (select min(t.issue_date) as first_invoice_at, array_agg(t.invoice_number order by t.issue_date) as invoices,
    case when bool_or(x.confidence = 'uncertain') then 'uncertain' when bool_or(x.confidence = 'probable') then 'probable' else 'certain' end as invoice_confidence
  from cases.contract_invoices x join reports.sales_invoices t on t.invoice_id::text = x.invoice_key
  where x.run_id = k.run_id and x.contract_id = k.contract_id having count(*) > 0) i on true
where k.run_id = cases.current_run();

create or replace view cases.v_timeline as
select e.case_id, e.at, e.kind, e.direction, e.mailbox, e.address, r.subject, c.summary, e.confidence, e.method, e.ref
from cases.case_events e left join raw.emails r on r.id = e.email_id left join raw.email_classifications c on c.email_id = e.email_id
where e.run_id = cases.current_run()
union all
select k.case_id, k.contract_at, 'contract', 'out', null, null, k.contract_id, k.customer_name || ', ' || array_to_string(k.products, '; '), k.confidence, k.method, k.contract_id
from cases.contract_cases k where k.run_id = cases.current_run() and k.case_id is not null
union all
select k.case_id, t.issue_date::timestamptz, 'invoice', 'out', null, null, t.invoice_number, t.client_name, i.confidence, i.method, i.invoice_key
from cases.contract_invoices i join cases.contract_cases k on k.run_id = i.run_id and k.contract_id = i.contract_id
join reports.sales_invoices t on t.invoice_id::text = i.invoice_key where i.run_id = cases.current_run() and k.case_id is not null;
