-- „My results” (/results i widget na stronie głównej, decyzje właściciela z 30.12.2026) oraz oznaczenie wyniku, do
-- którego brakuje kosztów. Uruchamiać po sales_break_even.sql, sales_invoices.sql i sales_cases.sql. Tylko odczyt.
--
-- Koszty faktur administracja dopisuje w NutriFlow we własnym tempie, a marża powstaje dopiero z kosztem. Dlatego wynik
-- okresu z fakturami bez kosztu jest zaniżony i interfejs to pisze. Handlowca faktury bierzemy z kontraktu, który
-- historia sprawy połączyła z fakturą (pewnie albo prawdopodobnie); pozostałe faktury są w "unlinked", bez osoby.
create or replace function reports.f_missing_costs(p_from date, p_to date)
returns table (invoice_id text, issue_date date, employee_id bigint)
language sql stable set search_path = '' as $$
  with i as materialized (
    select v.invoice_id::text as invoice_id, v.invoice_number, v.issue_date from reports.v_sales_invoices v
    where not v.has_cost and v.net_amount_cents > 0 and v.issue_date between p_from and p_to),
  c as materialized (
    select distinct n.number, e.id as employee_id
    from cases.v_contracts x cross join lateral unnest(x.invoices) n(number)
    join core.employees e on e.full_name = x.trader
    where x.invoice_confidence in ('certain', 'probable'))
  select i.invoice_id, i.issue_date, c.employee_id from i left join c on c.number = i.invoice_number
$$;

-- Dla zarządu: ile faktur okresu czeka na koszty, razem i na handlowca z rankingu.
create or replace function dashboard_api.sales_missing_costs(p_from date, p_to date)
returns jsonb language sql stable security definer set search_path = '' as $$
  with m as materialized (select * from reports.f_missing_costs(p_from, p_to))
  select jsonb_build_object(
    'invoices', (select count(distinct m.invoice_id) from m),
    'unlinked', (select count(distinct m.invoice_id) from m where m.employee_id is null),
    'traders', coalesce((select jsonb_agg(jsonb_build_object('employeeId', x.employee_id, 'invoices', x.n) order by x.employee_id)
      from (select m.employee_id, count(distinct m.invoice_id) as n from m
            join reports.traders t on t.employee_id = m.employee_id and t.in_ranking group by 1) x), '[]'::jsonb))
$$;

-- Jedna osoba z rankingu (dział Trade): po e-mailu zalogowanej osoby albo po id (podgląd administratora i raport
-- handlowca). Także Purchase Manager, poza rankingiem i bez miejsca (30.12.2026). null = nikt z nich. Bez wynagrodzeń, bez nazwisk i wyników innych osób: tylko miejsce.
create or replace function dashboard_api.my_results(p_email text, p_employee_id bigint, p_from date, p_to date)
returns jsonb language sql stable security definer set search_path = '' as $$
  with me as (
    select t.employee_id, e.full_name, e.email::text as email, t.ict_level
    from reports.traders t join core.employees e on e.id = t.employee_id
    left join reports.ict_levels l on l.level = t.ict_level
    where (t.in_ranking or l.weighted_role = 'sales')
      and case when p_employee_id is not null then t.employee_id = p_employee_id
               else nullif(btrim(p_email), '') is not null and lower(e.email::text) = lower(btrim(p_email)) end
    limit 1),
  r as (
    select t.employee_id, rank() over (order by coalesce(m.margin_eur, 0) / l.break_even_eur_q desc) as place, count(*) over () as total
    from reports.traders t
    join reports.ict_levels l on l.level = t.ict_level and l.break_even_eur_q > 0
    left join reports.f_trader_margin(p_from, p_to) m on m.employee_id = t.employee_id
    where t.in_ranking and exists (select 1 from reports.nutriflow_traders n where n.employee_id = t.employee_id)),
  x as materialized (select * from reports.f_missing_costs(p_from, p_to))
  select jsonb_build_object(
    'employeeId', me.employee_id, 'fullName', me.full_name, 'email', me.email, 'position', me.ict_level,
    'kpis', (select jsonb_build_object('callsPerDay', l.calls_per_day, 'meetingsInPerson', l.meetings_in_person, 'meetingsVideo', l.meetings_video,
                                       'activeCustomersQ', l.active_customers_q, 'transactionsQ', l.transactions_q)
             from reports.ict_levels l where l.level = me.ict_level),
    'inNutriflow', exists (select 1 from reports.nutriflow_traders n where n.employee_id = me.employee_id),
    'place', (select r.place from r where r.employee_id = me.employee_id),
    'placeOf', (select max(r.total) from r),
    'missingCosts', (select count(distinct x.invoice_id) from x where x.employee_id = me.employee_id),
    'missingUnlinked', (select count(distinct x.invoice_id) from x where x.employee_id is null),
    'margin', reports.f_trader_margin_json(me.employee_id, p_from, p_to) || jsonb_build_object('syncedAt', reports.f_margin_synced_at()))
  from me
$$;

revoke all on function reports.f_missing_costs(date, date) from public, anon, authenticated;
revoke all on function dashboard_api.sales_missing_costs(date, date) from public, anon, authenticated;
revoke all on function dashboard_api.my_results(text, bigint, date, date) from public, anon, authenticated;
grant execute on function dashboard_api.sales_missing_costs(date, date) to service_role;
grant execute on function dashboard_api.my_results(text, bigint, date, date) to service_role;

-- Podpowiedzi nazw klientów w „Add client meeting”: przypisani handlowcowi i ci, którym sprzedał w 24 miesiące.
create or replace function dashboard_api.trader_clients(p_email text)
returns jsonb language sql stable security definer set search_path = '' as $$
  with me as (select e.id from core.employees e where nullif(btrim(p_email), '') is not null and lower(e.email::text) = lower(btrim(p_email)) limit 1)
  select coalesce(jsonb_agg(distinct s.customer_name), '[]'::jsonb)
  from reports.v_sales_contracts s
  where s.customer_name is not null and s.closed_on >= current_date - 730
    and (s.employee_id = (select me.id from me)
         or s.customer_id in (select co.customer_id from reports.customer_owners co where co.employee_id = (select me.id from me)))
$$;
revoke all on function dashboard_api.trader_clients(text) from public, anon, authenticated;
grant execute on function dashboard_api.trader_clients(text) to service_role;
