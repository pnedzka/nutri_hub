-- Sales performance (moduł „Sales performance”, /sales, faza 1: tylko admini, czyli zarząd): warstwa API w bazie
-- nutri-central-db (blbcudymvackpudywdyy). Funkcje tylko do odczytu w schemacie dashboard_api (już wystawionym
-- w Data API), wołane przez serwer Intranetu kluczem secret. Liczby liczy schemat reports (widoki v_*), te funkcje
-- tylko składają je w jeden JSON dla ekranu zarządu i dla raportu jednego handlowca.
--
-- Baza jest wspólna dla dev i produkcji; funkcje niczego nie zmieniają, więc ich dodanie nie wpływa na produkcję.
-- Zastosowane przez MCP 3.12.2026 (migracje reports_api_board i reports_api_targets).

create or replace function dashboard_api.sales_board()
returns jsonb
language sql stable security definer set search_path = '' as $$
  with months as (
    select (date_trunc('month', now() at time zone 'Europe/Warsaw') - make_interval(months => g))::date as month
    from generate_series(0, 11) g
  ),
  ranked as (select t.employee_id from reports.traders t where t.in_ranking)
  select jsonb_build_object(
    'generatedAt', now(),
    'team', (select to_jsonb(k) from reports.v_team_kpi k),
    'teamMonthly', (
      select coalesce(jsonb_agg(jsonb_build_object('month', m.month, 'eur', coalesce(x.eur, 0), 'contracts', coalesce(x.contracts, 0)) order by m.month), '[]')
      from months m
      left join (
        select tm.month, sum(tm.eur) eur, sum(tm.contracts) contracts
        from reports.v_trader_monthly tm join ranked r on r.employee_id = tm.employee_id
        group by tm.month
      ) x on x.month = m.month
    ),
    'traders', (
      select coalesce(jsonb_agg(to_jsonb(s) || jsonb_build_object(
        'monthly', (
          select jsonb_agg(coalesce(tm.eur, 0) order by m.month)
          from months m left join reports.v_trader_monthly tm on tm.month = m.month and tm.employee_id = s.employee_id
        ),
        'customersOwned', (select count(*) from reports.customer_owners co where co.employee_id = s.employee_id),
        'targetMonthEur', (select g.target_eur from reports.targets g
                           where g.employee_id = s.employee_id and g.month = date_trunc('month', now() at time zone 'Europe/Warsaw')::date),
        'eurMonth', (select coalesce(sum(tm.eur), 0) from reports.v_trader_monthly tm
                     where tm.employee_id = s.employee_id and tm.month = date_trunc('month', now() at time zone 'Europe/Warsaw')::date)
      ) order by s.eur_90d desc), '[]')
      from reports.v_trader_summary s where s.in_ranking
    ),
    'alerts', (select coalesce(jsonb_agg(to_jsonb(a)), '[]') from reports.v_alerts a),
    'concentration', (
      select coalesce(jsonb_agg(to_jsonb(c) order by c.rank), '[]')
      from reports.v_concentration c where c.rank <= 15
    ),
    'apex', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'employeeId', o.employee_id, 'fullName', o.full_name, 'proposals', o.n,
        'withReaction', o.reacted, 'boughtAny', o.bought_any, 'boughtSameProduct', o.bought_same)
        order by o.n desc), '[]')
      from (
        select a.employee_id, a.full_name, count(*) n,
               count(*) filter (where a.reaction is not null) reacted,
               count(*) filter (where a.bought_any_contract is not null) bought_any,
               count(*) filter (where a.bought_same_product_contract is not null) bought_same
        from reports.v_apex_outcomes a
        where not coalesce(a.is_test, false) and coalesce(a.sent_at, a.created_at) >= now() - interval '90 days'
        group by 1, 2
      ) o
    ),
    'ownership', jsonb_build_object(
      'customers', (select count(*) from reports.customer_owners),
      'auto', (select count(*) from reports.customer_owners where source = 'auto'),
      'toReview', (select count(*) from reports.customer_owners where source = 'auto' and note is not null)
    ),
    'thresholds', (select coalesce(jsonb_object_agg(r.code, r.threshold), '{}') from reports.alert_rules r where r.is_active),
    -- Sales against the targets this month (targets of the traders in the ranking; null when none is set).
    'targetMonth', (
      select jsonb_build_object(
        'month', m.month,
        'targetEur', (select sum(g.target_eur) from reports.targets g join ranked r on r.employee_id = g.employee_id where g.month = m.month),
        'eurWithTarget', (
          select coalesce(sum(tm.eur), 0) from reports.v_trader_monthly tm
          where tm.month = m.month and tm.employee_id in (select g.employee_id from reports.targets g join ranked r on r.employee_id = g.employee_id where g.month = m.month)),
        'tradersWithTarget', (select count(*) from reports.targets g join ranked r on r.employee_id = g.employee_id where g.month = m.month))
      from months m where m.month = date_trunc('month', now() at time zone 'Europe/Warsaw')::date
    ),
    'ictLevels', (select coalesce(jsonb_agg(to_jsonb(l) order by l.sort), '[]') from reports.ict_levels l)
  )
$$;

create or replace function dashboard_api.sales_trader(p_employee_id bigint)
returns jsonb
language sql stable security definer set search_path = '' as $$
  with months as (
    select (date_trunc('month', now() at time zone 'Europe/Warsaw') - make_interval(months => g))::date as month
    from generate_series(0, 11) g
  ),
  c90 as (
    select * from reports.v_sales_contracts s
    where s.employee_id = p_employee_id and s.closed_at >= now() - interval '90 days'
  )
  select case when not exists (select 1 from reports.traders t where t.employee_id = p_employee_id) then null else
  jsonb_build_object(
    'generatedAt', now(),
    'summary', (select to_jsonb(s) from reports.v_trader_summary s where s.employee_id = p_employee_id),
    'teamMedianEur90d', (
      select percentile_cont(0.5) within group (order by s.eur_90d) from reports.v_trader_summary s where s.in_ranking
    ),
    'monthly', (
      select jsonb_agg(jsonb_build_object(
        'month', m.month, 'eur', coalesce(tm.eur, 0), 'contracts', coalesce(tm.contracts, 0),
        'ownEur', coalesce(tm.eur_own_market, 0),
        'targetEur', (select g.target_eur from reports.targets g where g.employee_id = p_employee_id and g.month = m.month),
        'teamAvgEur', (
          select round(avg(coalesce(x.eur, 0)), 2)
          from reports.traders t left join reports.v_trader_monthly x on x.employee_id = t.employee_id and x.month = m.month
          where t.in_ranking
        )) order by m.month)
      from months m left join reports.v_trader_monthly tm on tm.month = m.month and tm.employee_id = p_employee_id
    ),
    'emailWeekly', (
      select coalesce(jsonb_agg(to_jsonb(w) - 'mailbox' - 'employee_id' order by w.week_start), '[]')
      from reports.f_trader_email_weekly(12) w where w.employee_id = p_employee_id
    ),
    'customers', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'customerId', x.customer_id, 'name', x.customer_name, 'country', x.buyer_country,
        'contracts', x.n, 'eur', x.eur, 'sharePct', round(100 * x.eur / nullif(x.tot, 0), 1),
        'lastAt', x.last_at, 'owned', x.owned) order by x.eur desc nulls last), '[]')
      from (
        select y.*, sum(y.eur) over () tot from (
          select c.customer_id, max(c.customer_name) customer_name, max(c.buyer_country) buyer_country, count(*) n,
                 sum(c.eur) eur, max(c.closed_at) last_at,
                 coalesce(bool_or(co.employee_id = p_employee_id), false) owned
          from c90 c left join reports.customer_owners co on co.customer_id = c.customer_id
          group by c.customer_id
        ) y
      ) x
    ),
    'contracts', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'contractId', c.contract_id, 'closedOn', c.closed_on, 'customer', c.customer_name, 'country', c.buyer_country,
        'kg', c.kg, 'eur', c.eur, 'products', c.products, 'newIntranet', c.from_new_intranet) order by c.closed_at desc), '[]')
      from (select * from c90 order by closed_at desc limit 25) c
    ),
    'alerts', (select coalesce(jsonb_agg(to_jsonb(a)), '[]') from reports.v_alerts a where a.employee_id = p_employee_id),
    'apex', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'company', a.company_name, 'product', a.product_name, 'sentAt', coalesce(a.sent_at, a.created_at),
        'reaction', a.reaction, 'boughtAny', a.bought_any_contract is not null,
        'boughtSameProduct', a.bought_same_product_contract is not null) order by coalesce(a.sent_at, a.created_at) desc), '[]')
      from reports.v_apex_outcomes a
      where a.employee_id = p_employee_id and not coalesce(a.is_test, false)
        and coalesce(a.sent_at, a.created_at) >= now() - interval '90 days'
    ),
    'ownedCustomers', (select count(*) from reports.customer_owners co where co.employee_id = p_employee_id)
  ) end
$$;

revoke all on function dashboard_api.sales_board() from public, anon, authenticated;
revoke all on function dashboard_api.sales_trader(bigint) from public, anon, authenticated;
grant execute on function dashboard_api.sales_board() to service_role;
grant execute on function dashboard_api.sales_trader(bigint) to service_role;
