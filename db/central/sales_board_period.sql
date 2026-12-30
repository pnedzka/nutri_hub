-- Sales performance: the board's Overview and a trader's report for any period (owner's decision of 4.12.2026:
-- shortcuts such as 30 days, this month, last quarter, year to date, and a custom range). Every number of the period
-- is compared with the period of the same length right before it. Dates are whole days (closed_on of the contract),
-- both ends included.
--
-- Margin, break-even and target (keys margin, pace, purchaseCommissionPct, marginEur in the months, the alert
-- break_even_pace): db/central/sales_break_even.sql, added 5.12.2026 (migration reports_api_break_even).
--
-- Replaces the fixed 30/90 days of dashboard_api.sales_board() and sales_trader(bigint) (db/central/sales_reports_api.sql),
-- which stay for older deployments. Read only; the database is shared by dev and production.
-- Applied through MCP on 4.12.2026 (migration reports_api_period).

-- The checked period: from <= to, at most 5 years, not before 2020 (P0001 messages are shown to the person).
create or replace function reports.f_check_period(p_from date, p_to date)
returns void
language plpgsql stable set search_path = '' as $$
begin
  if p_from is null or p_to is null then raise exception 'Choose the start and the end of the period.'; end if;
  if p_from > p_to then raise exception 'The period must start before it ends.'; end if;
  if p_from < date '2020-01-01' then raise exception 'The period cannot start before 2020.'; end if;
  if p_to - p_from > 366 * 5 then raise exception 'The period can be at most 5 years.'; end if;
end
$$;

-- Numbers of every trader for a period and for the period of the same length before it.
create or replace function reports.f_trader_period(p_from date, p_to date)
returns table (
  employee_id bigint, contracts bigint, eur numeric, prev_contracts bigint, prev_eur numeric,
  median_eur double precision, customers bigint, contracts_own_market bigint, own_market_pct numeric
)
language sql stable set search_path = '' as $$
  with s as (
    select s.*, co.employee_id = s.employee_id as own_market
    from reports.v_sales_contracts s
    left join reports.customer_owners co on co.customer_id = s.customer_id
    where s.closed_on between p_from and p_to
  ),
  agg as (
    select s.employee_id, count(*) contracts, coalesce(sum(s.eur), 0) eur,
           percentile_cont(0.5) within group (order by s.eur::double precision) median_eur,
           count(distinct s.customer_id) customers, count(*) filter (where s.own_market) contracts_own_market
    from s group by s.employee_id
  ),
  prev as (
    select s.employee_id, count(*) contracts, coalesce(sum(s.eur), 0) eur
    from reports.v_sales_contracts s
    where s.closed_on between p_from - (p_to - p_from + 1) and p_from - 1
    group by s.employee_id
  )
  select t.employee_id, coalesce(a.contracts, 0), coalesce(a.eur, 0), coalesce(p.contracts, 0), coalesce(p.eur, 0),
         a.median_eur, coalesce(a.customers, 0), coalesce(a.contracts_own_market, 0),
         round(100.0 * a.contracts_own_market / nullif(a.contracts, 0), 1)
  from reports.traders t
  left join agg a on a.employee_id = t.employee_id
  left join prev p on p.employee_id = t.employee_id
$$;

-- One trader row: the period's numbers and what does not depend on the period (name, position, last contract,
-- e-mails of the last 6 weeks).
create or replace function reports.f_trader_row(p_from date, p_to date)
returns table (employee_id bigint, data jsonb, in_ranking boolean)
language sql stable set search_path = '' as $$
  select s.employee_id,
         jsonb_build_object(
           'employee_id', s.employee_id, 'full_name', s.full_name, 'ict_level', s.ict_level, 'in_ranking', s.in_ranking,
           'territory', s.territory,
           'contracts', p.contracts, 'eur', p.eur, 'prev_contracts', p.prev_contracts, 'prev_eur', p.prev_eur,
           'median_eur', p.median_eur, 'customers', p.customers, 'contracts_own_market', p.contracts_own_market,
           'own_market_pct', p.own_market_pct,
           'last_contract_at', s.last_contract_at, 'days_since_last_contract', s.days_since_last_contract,
           'emails_sent_6w', s.emails_sent_6w, 'ext_addresses_6w', s.ext_addresses_6w,
           'threads_replied_pct_6w', s.threads_replied_pct_6w, 'customer_answered_pct_6w', s.customer_answered_pct_6w,
           'median_reply_h_6w', s.median_reply_h_6w, 'within24h_pct_6w', s.within24h_pct_6w,
           'email_history_gap', s.email_history_gap, 'email_data_since', s.email_data_since),
         s.in_ranking
  from reports.v_trader_summary s
  join reports.f_trader_period(p_from, p_to) p on p.employee_id = s.employee_id
$$;

-- The months shown in the charts: at least 12, ending with the month of the period's end.
create or replace function reports.f_period_months(p_from date, p_to date)
returns table (month date)
language sql stable set search_path = '' as $$
  select generate_series(
    least(date_trunc('month', p_from), date_trunc('month', p_to) - interval '11 months'),
    date_trunc('month', p_to), interval '1 month')::date
$$;

create or replace function dashboard_api.sales_board_period(p_from date, p_to date)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_days int;
  v_result jsonb;
begin
  perform reports.f_check_period(p_from, p_to);
  v_days := p_to - p_from + 1;
  with months as (select m.month from reports.f_period_months(p_from, p_to) m),
  ranked as (select t.employee_id from reports.traders t where t.in_ranking),
  s as (
    select c.*, co.employee_id = c.employee_id as own_market
    from reports.v_sales_contracts c
    join ranked r on r.employee_id = c.employee_id
    left join reports.customer_owners co on co.customer_id = c.customer_id
    where c.closed_on between p_from and p_to
  ),
  target_months as (
    select m::date as month from generate_series(date_trunc('month', p_from), date_trunc('month', p_to), interval '1 month') m
  ),
  with_target as (
    select distinct g.employee_id from reports.targets g join ranked r on r.employee_id = g.employee_id
    join target_months tm on tm.month = g.month
  )
  select jsonb_build_object(
    'generatedAt', now(),
    'period', jsonb_build_object('from', p_from, 'to', p_to, 'days', v_days,
                                 'prevFrom', p_from - v_days, 'prevTo', p_from - 1),
    'team', jsonb_build_object(
      'contracts', (select count(*) from s),
      'eur', (select coalesce(sum(eur), 0) from s),
      'prev_contracts', (select count(*) from reports.v_sales_contracts c join ranked r on r.employee_id = c.employee_id
                         where c.closed_on between p_from - v_days and p_from - 1),
      'prev_eur', (select coalesce(sum(c.eur), 0) from reports.v_sales_contracts c join ranked r on r.employee_id = c.employee_id
                   where c.closed_on between p_from - v_days and p_from - 1),
      'median_eur', (select percentile_cont(0.5) within group (order by eur::double precision) from s),
      'customers', (select count(distinct customer_id) from s),
      'own_market_pct', (select round(100.0 * count(*) filter (where own_market) / nullif(count(*), 0), 1) from s),
      'top3_customers_pct', (
        select round(100.0 * sum(x.eur) / nullif((select sum(eur) from s), 0), 1)
        from (select sum(eur) eur from s group by customer_id order by 1 desc nulls last limit 3) x),
      'traders_in_ranking', (select count(*) from ranked)
    ),
    'teamMonthly', (
      select coalesce(jsonb_agg(jsonb_build_object('month', m.month, 'eur', coalesce(x.eur, 0), 'contracts', coalesce(x.contracts, 0),
                                                   'marginEur', coalesce(mm.eur, 0)) order by m.month), '[]')
      from months m
      left join (
        select tm.month, sum(tm.eur) eur, sum(tm.contracts) contracts
        from reports.v_trader_monthly tm join ranked r on r.employee_id = tm.employee_id
        group by tm.month
      ) x on x.month = m.month
      left join reports.f_trader_margin_months(null, (select min(month) from months),
                                               ((select max(month) from months) + interval '1 month - 1 day')::date) mm on mm.month = m.month
    ),
    'traders', (
      select coalesce(jsonb_agg(tr.data || jsonb_build_object(
        'monthly', (
          select jsonb_agg(coalesce(tm.eur, 0) order by m.month)
          from months m left join reports.v_trader_monthly tm on tm.month = m.month and tm.employee_id = tr.employee_id
        ),
        'customersOwned', (select count(*) from reports.customer_owners co where co.employee_id = tr.employee_id),
        'margin', reports.f_trader_margin_json(tr.employee_id, p_from, p_to),
        'targetEur', (select sum(g.target_eur) from reports.targets g join target_months tm on tm.month = g.month
                      where g.employee_id = tr.employee_id)
      ) order by (tr.data->>'eur')::numeric desc), '[]')
      from reports.f_trader_row(p_from, p_to) tr where tr.in_ranking
    ),
    'alerts', (select coalesce(jsonb_agg(x.a), '[]') from (
                 select to_jsonb(a) a from reports.v_alerts a union all select b from reports.f_break_even_alerts() b) x),
    'concentration', (
      select coalesce(jsonb_agg(to_jsonb(c) order by c.rank), '[]')
      from (
        select y.*, rank() over (order by y.eur desc nulls last) as rank,
               round(100.0 * y.eur / nullif(sum(y.eur) over (), 0), 1) as share_pct,
               round(100.0 * sum(y.eur) over (order by y.eur desc nulls last rows between unbounded preceding and current row)
                     / nullif(sum(y.eur) over (), 0), 1) as cumulative_pct
        from (
          select c.customer_id, max(c.customer_name) customer_name, max(c.buyer_country) buyer_country, count(*) contracts,
                 sum(c.eur) eur, count(distinct c.employee_id) traders, string_agg(distinct e.full_name, ', ') trader_names
          from reports.v_sales_contracts c left join core.employees e on e.id = c.employee_id
          where c.closed_on between p_from and p_to
          group by c.customer_id
        ) y
      ) c where c.rank <= 15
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
        where not coalesce(a.is_test, false)
          and (coalesce(a.sent_at, a.created_at) at time zone 'Europe/Warsaw')::date between p_from and p_to
        group by 1, 2
      ) o
    ),
    'ownership', jsonb_build_object(
      'customers', (select count(*) from reports.customer_owners),
      'auto', (select count(*) from reports.customer_owners where source = 'auto'),
      'toReview', (select count(*) from reports.customer_owners where source = 'auto' and note is not null)
    ),
    'thresholds', (select coalesce(jsonb_object_agg(r.code, r.threshold), '{}') from reports.alert_rules r where r.is_active),
    -- Sales of the period against the targets of its months (only traders with a target; null when none is set).
    'target', jsonb_build_object(
      'fromMonth', date_trunc('month', p_from)::date,
      'toMonth', date_trunc('month', p_to)::date,
      'targetEur', (select sum(g.target_eur) from reports.targets g join ranked r on r.employee_id = g.employee_id
                    join target_months tm on tm.month = g.month),
      'eurWithTarget', (select coalesce(sum(eur), 0) from s where s.employee_id in (select employee_id from with_target)),
      'tradersWithTarget', (select count(*) from with_target)),
    'ictLevels', (select coalesce(jsonb_agg(to_jsonb(l) order by l.sort), '[]') from reports.ict_levels l),
    -- The team's margin counts every transaction once: the sales side (salesEur), without the traders' part of purchases.
    -- Margin of the traders in the ranking against the break-even and the target of their positions (prorated to the
    -- period; break-even % and target % only over the traders with a position).
    'margin', (
      select jsonb_build_object(
        'eur', coalesce(sum((y.x->>'salesEur')::numeric), 0),
        'prevEur', coalesce(sum((y.x->>'prevSalesEur')::numeric), 0),
        'purchaseEur', coalesce(sum((y.x->>'purchaseEur')::numeric), 0),
        'purchaseCountedEur', coalesce(sum((y.x->>'purchaseCountedEur')::numeric), 0),
        'purchaseWeightPct', max((y.x->>'purchaseWeightPct')::numeric),
        'eurWithPosition', coalesce(sum((y.x->>'salesEur')::numeric) filter (where y.x->>'breakEvenEur' is not null), 0),
        'breakEvenEur', sum((y.x->>'breakEvenEur')::numeric),
        'targetEur', sum((y.x->>'targetEur')::numeric),
        'tradersWithPosition', count(*) filter (where y.x->>'breakEvenEur' is not null),
        'syncedAt', reports.f_margin_synced_at())
      from (select reports.f_trader_margin_json(r.employee_id, p_from, p_to) x from ranked r) y
    ),
    -- Purchase Manager (30.12.2026): własny wynik poza rankingiem i poza marżą zespołu.
    'purchaseManagers', (
      select coalesce(jsonb_agg(jsonb_build_object('employeeId', t.employee_id, 'fullName', e.full_name, 'position', t.ict_level,
                                                   'margin', reports.f_trader_margin_json(t.employee_id, p_from, p_to)) order by e.full_name), '[]')
      from reports.traders t join core.employees e on e.id = t.employee_id
      join reports.ict_levels l on l.level = t.ict_level and l.weighted_role = 'sales'
    ),
    'pace', reports.f_pace_json(least(p_to, (now() at time zone 'Europe/Warsaw')::date)),
    'purchaseCommissionPct', (select (s.value #>> '{}')::numeric from reports.settings s where s.key = 'purchase_commission_pct')
  ) into v_result;
  return v_result;
end
$$;

create or replace function dashboard_api.sales_trader_period(p_employee_id bigint, p_from date, p_to date)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_days int;
  v_result jsonb;
begin
  perform reports.f_check_period(p_from, p_to);
  if not exists (select 1 from reports.traders t where t.employee_id = p_employee_id) then return null; end if;
  v_days := p_to - p_from + 1;
  with months as (select m.month from reports.f_period_months(p_from, p_to) m),
  cp as (
    select * from reports.v_sales_contracts s
    where s.employee_id = p_employee_id and s.closed_on between p_from and p_to
  )
  select jsonb_build_object(
    'generatedAt', now(),
    'period', jsonb_build_object('from', p_from, 'to', p_to, 'days', v_days,
                                 'prevFrom', p_from - v_days, 'prevTo', p_from - 1),
    'summary', (select tr.data from reports.f_trader_row(p_from, p_to) tr where tr.employee_id = p_employee_id),
    'teamMedianEur', (
      select percentile_cont(0.5) within group (order by p.eur)
      from reports.f_trader_period(p_from, p_to) p join reports.traders t on t.employee_id = p.employee_id and t.in_ranking
    ),
    'monthly', (
      select jsonb_agg(jsonb_build_object(
        'month', m.month, 'eur', coalesce(tm.eur, 0), 'contracts', coalesce(tm.contracts, 0),
        'ownEur', coalesce(tm.eur_own_market, 0),
        'marginEur', coalesce(mm.eur, 0),
        'breakEvenEur', reports.f_prorate_q(lv.break_even_eur_q, m.month, (m.month + interval '1 month - 1 day')::date),
        'targetEur', (select g.target_eur from reports.targets g where g.employee_id = p_employee_id and g.month = m.month),
        'teamAvgEur', (
          select round(avg(coalesce(x.eur, 0)), 2)
          from reports.traders t left join reports.v_trader_monthly x on x.employee_id = t.employee_id and x.month = m.month
          where t.in_ranking
        )) order by m.month)
      from months m left join reports.v_trader_monthly tm on tm.month = m.month and tm.employee_id = p_employee_id
      left join reports.f_trader_margin_months(p_employee_id, (select min(month) from months),
                                               ((select max(month) from months) + interval '1 month - 1 day')::date) mm on mm.month = m.month
      left join (select l.* from reports.traders t join reports.ict_levels l on l.level = t.ict_level
                 where t.employee_id = p_employee_id) lv on true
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
          from cp c left join reports.customer_owners co on co.customer_id = c.customer_id
          group by c.customer_id
        ) y
      ) x
    ),
    'contracts', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'contractId', c.contract_id, 'closedOn', c.closed_on, 'customer', c.customer_name, 'country', c.buyer_country,
        'kg', c.kg, 'eur', c.eur, 'products', c.products, 'newIntranet', c.from_new_intranet) order by c.closed_at desc), '[]')
      from (select * from cp order by closed_at desc limit 50) c
    ),
    'contractsTotal', (select count(*) from cp),
    'alerts', (select coalesce(jsonb_agg(x.a), '[]') from (
                 select to_jsonb(a) a from reports.v_alerts a where a.employee_id = p_employee_id
                 union all select b from reports.f_break_even_alerts(p_employee_id) b) x),
    'apex', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'company', a.company_name, 'product', a.product_name, 'sentAt', coalesce(a.sent_at, a.created_at),
        'reaction', a.reaction, 'boughtAny', a.bought_any_contract is not null,
        'boughtSameProduct', a.bought_same_product_contract is not null) order by coalesce(a.sent_at, a.created_at) desc), '[]')
      from reports.v_apex_outcomes a
      where a.employee_id = p_employee_id and not coalesce(a.is_test, false)
        and (coalesce(a.sent_at, a.created_at) at time zone 'Europe/Warsaw')::date between p_from and p_to
    ),
    'ownedCustomers', (select count(*) from reports.customer_owners co where co.employee_id = p_employee_id),
    'margin', reports.f_trader_margin_json(p_employee_id, p_from, p_to) || jsonb_build_object('syncedAt', reports.f_margin_synced_at()),
    'pace', reports.f_pace_json(least(p_to, (now() at time zone 'Europe/Warsaw')::date), p_employee_id),
    'purchaseCommissionPct', (select (s.value #>> '{}')::numeric from reports.settings s where s.key = 'purchase_commission_pct')
  ) into v_result;
  return v_result;
end
$$;

revoke all on function reports.f_check_period(date, date) from public, anon, authenticated;
revoke all on function reports.f_trader_period(date, date) from public, anon, authenticated;
revoke all on function reports.f_trader_row(date, date) from public, anon, authenticated;
revoke all on function reports.f_period_months(date, date) from public, anon, authenticated;
revoke all on function dashboard_api.sales_board_period(date, date) from public, anon, authenticated;
revoke all on function dashboard_api.sales_trader_period(bigint, date, date) from public, anon, authenticated;
grant execute on function dashboard_api.sales_board_period(date, date) to service_role;
grant execute on function dashboard_api.sales_trader_period(bigint, date, date) to service_role;
