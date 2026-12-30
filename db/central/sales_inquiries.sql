-- Sales performance: zapytania klientów na tradera, z historii sprawy (cases). Decyzja właściciela 29.12.2026:
-- raporty o traderach mają liczyć to samo co historia sprawy (pełne ujednolicenie).
-- Uruchamiać po sales_case_outcomes.sql i sales_case_owner.sql. Tylko odczyt.
--
-- Zapytanie należy do okresu, w którym przyszło. Trader = cases.v_case_owner. Dane są od 20.10.2026 (historia maili).
-- Od 30.12.2026 (decyzja właściciela: tylko dział Trade) liczą się wyłącznie sprawy handlowców z rankingu
-- (reports.traders.in_ranking), także w "team"; "unassigned" to osobno sprawy bez odpowiedzi i bez opiekuna.
-- Z p_employee_id dochodzą listy: zapytania czekające na nas i utracone z powodem (bez treści maili).
create or replace function dashboard_api.sales_inquiries(p_employee_id bigint, p_from date, p_to date)
returns jsonb language sql stable security definer set search_path = '' as $$
  with i as materialized (
    select v.case_id, v.customer, v.origin, v.opened_at, v.product_words, v.first_offer_at, v.hours_to_reply, v.hours_to_offer,
      v.stage, v.state, v.waiting_on, v.days_since_last, v.reason, v.reason_confidence, o.employee_id
    from cases.v_inquiry_outcomes v join cases.v_case_owner o on o.case_id = v.case_id
    where v.opened_at >= (greatest(p_from, date '2026-10-20')::timestamp at time zone 'Europe/Warsaw')
      and v.opened_at < ((p_to + 1)::timestamp at time zone 'Europe/Warsaw')
      and (o.employee_id is null or exists (select 1 from reports.traders t where t.employee_id = o.employee_id and t.in_ranking))),
  g as (
    select i.employee_id, grouping(i.employee_id) as tot, jsonb_build_object(
      'inquiries', count(*), 'fromForms', count(*) filter (where i.origin = 'form'),
      'replied', count(*) filter (where i.stage <> 'no_reply'),
      'offers', count(*) filter (where i.first_offer_at is not null),
      'contracts', count(*) filter (where i.stage = 'contract'),
      'medianReplyH', round((percentile_cont(0.5) within group (order by i.hours_to_reply))::numeric, 1),
      'medianOfferH', round((percentile_cont(0.5) within group (order by i.hours_to_offer))::numeric, 1),
      'open', count(*) filter (where i.state = 'open'),
      'waitingOnUs', count(*) filter (where i.state = 'open' and i.waiting_on = 'us'),
      'closed', count(*) filter (where i.state = 'closed')) as j
    from i where i.employee_id is not null group by grouping sets ((i.employee_id), ())),
  r as (
    select x.employee_id, jsonb_object_agg(x.reason, x.n) as j
    from (select i.employee_id, coalesce(i.reason, 'not_judged') as reason, count(*) as n from i where i.stage <> 'contract' group by 1, 2) x group by 1)
  select jsonb_build_object(
    'dataSince', '2026-10-20',
    'team', (select g.j from g where g.tot = 1),
    'unassigned', (select count(*) from i where i.employee_id is null),
    'traders', coalesce((select jsonb_agg(g.j || jsonb_build_object('employeeId', g.employee_id, 'fullName', e.full_name, 'reasons', coalesce(r.j, '{}'::jsonb))
        order by (g.j->>'inquiries')::int desc, e.full_name)
      from g join core.employees e on e.id = g.employee_id left join r on r.employee_id = g.employee_id where g.tot = 0), '[]'::jsonb),
    'waiting', case when p_employee_id is null then null else coalesce((select jsonb_agg(w.j order by w.days desc) from (
      select i.days_since_last as days, jsonb_build_object('customer', case when i.customer like '%@%' then 'private address' else i.customer end,
        'product', array_to_string(i.product_words, ', '), 'openedAt', i.opened_at, 'stage', i.stage, 'daysSinceLast', i.days_since_last) as j
      from i where i.employee_id = p_employee_id and i.state = 'open' and i.waiting_on = 'us' order by i.days_since_last desc limit 30) w), '[]'::jsonb) end,
    'lost', case when p_employee_id is null then null else coalesce((select jsonb_agg(l.j order by l.at desc) from (
      select i.opened_at as at, jsonb_build_object('customer', case when i.customer like '%@%' then 'private address' else i.customer end,
        'product', array_to_string(i.product_words, ', '), 'openedAt', i.opened_at, 'stage', i.stage, 'reason', coalesce(i.reason, 'not_judged'),
        'confidence', i.reason_confidence) as j
      from i where i.employee_id = p_employee_id and i.state = 'closed' and coalesce(i.reason, '') <> 'not_an_inquiry' order by i.opened_at desc limit 50) l), '[]'::jsonb) end)
$$;

revoke all on function dashboard_api.sales_inquiries(bigint, date, date) from public, anon, authenticated;
grant execute on function dashboard_api.sales_inquiries(bigint, date, date) to service_role;
