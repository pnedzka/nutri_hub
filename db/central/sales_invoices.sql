-- Wszystkie faktury sprzedaży z NutriFlow (import z inFakt), także bez dopiętego kosztu (decyzja właściciela z 28.12.2026).
-- reports.margin_transactions ma tylko faktury z dopiętym kosztem, a koszty dopina się ręcznie, partiami, więc do dat
-- faktur się nie nadaje. Marże i break even dalej liczą się wyłącznie z margin_transactions.
-- Źródło: edge function export-invoices w NutriFlow (nagłówek x-export-key, ten sam klucz co export-margins), n8n
-- „Central DB - NutriFlow margins sync” (yGiGrhHlrVuN5rZr). Baza wspólna dla dev i produkcji.
-- Korzysta z niej historia sprawy (db/central/sales_cases.sql). W bazie od 29.12.2026 (migracja reports_sales_invoices).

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
