-- Sales performance: break-even and the target from the margin (owner's decisions of 4–5.12.2026).
--
-- From 1.01.2027 a trader's result is the margin of their sales transactions (NutriFlow, db/central/nutriflow_margins.sql):
-- roles sales and linked, plus 20% of the margin of the transactions they bought for another trader (owner's decision of
-- 30.12.2026, reports.settings purchase_weight_pct). It replaces the decision of 5.12.2026 (purchases outside the result,
-- paid 5%: purchase_commission_pct, not read by the Intranet any more). The team's margin counts every transaction once,
-- so it stays the sales side only (salesEur).
--
-- The database is shared by dev and production. Until the new rule is released, only an Intranet that sends the header
-- x-purchase-weight gets it (reports.f_purchase_weight); without the header the functions answer as before.
--
-- The break-even (the trader's cost: salary + the cost of the organisation)
-- and the target are fixed per position and quarter (reports.ict_levels break_even_eur_q, target_eur_q, Settings →
-- Positions). For a period other than a quarter both are prorated by days of each month (a month = a third of the
-- quarter). 100% break-even = the trader earns their own cost.
--
-- The board's and the trader's answers get these keys from dashboard_api.sales_board_period / sales_trader_period
-- (db/central/sales_board_period.sql). Read only, apart from the setting and the alert rule below. The database is
-- shared by dev and production. Applied through MCP on 5.12.2026 (migration reports_break_even).

insert into reports.settings (key, value, note, updated_at, updated_by)
values ('purchase_commission_pct', to_jsonb(5), 'Prowizja od marży transakcji po stronie zakupu (nie liczy się do targetu), decyzja z 5.12.2026', now(), 'decyzja właściciela 5.12.2026')
on conflict (key) do nothing;

insert into reports.settings (key, value, note, updated_at, updated_by)
values ('purchase_weight_pct', to_jsonb(20), 'Jaka część marży z zakupu dla innego handlowca wchodzi do wyniku kupującego, decyzja z 30.12.2026', now(), 'decyzja właściciela 30.12.2026')
on conflict (key) do nothing;

-- The part (0-1) of the purchase margin that counts towards the result; 0 for an Intranet from before the rule.
-- Purchase Manager (decyzja właściciela z 30.12.2026): te same zasady co ICT, tylko odwrócone. weighted_role = strona, która
-- wchodzi do wyniku z wagą purchase_weight_pct: u handlowców zakupy, u Purchase Managera sprzedaż; druga strona i transakcje
-- z obu stron (linked) w całości. Pensji i progów aktywności właściciel nie podał, więc zostają puste.
alter table reports.ict_levels add column if not exists weighted_role text not null default 'purchase' check (weighted_role in ('purchase', 'sales'));
insert into reports.ict_levels (level, sort, break_even_eur_q, target_eur_q, commission_pct, commission_pct_reduced, weighted_role, updated_at, updated_by)
select 'Purchase Manager', 5, break_even_eur_q, target_eur_q, commission_pct, commission_pct_reduced, 'sales', now(), 'decyzja właściciela 30.12.2026'
from reports.ict_levels where level = 'ICT'
on conflict (level) do nothing;

create or replace function reports.f_purchase_weight()
returns numeric
language sql stable set search_path = '' as $$
  select case when nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-purchase-weight' = 'on'
              then coalesce((select (s.value #>> '{}')::numeric from reports.settings s where s.key = 'purchase_weight_pct'), 0) / 100.0
              else 0 end
$$;

insert into reports.alert_rules (code, label, unit, threshold, is_active, note, updated_at)
values ('break_even_pace', 'Tempo marży w kwartale poniżej break even (prognoza na koniec kwartału, od 14. dnia)', 'procent', 100, true,
        'Decyzja z 5.12.2026: break even 100% to cel', now())
on conflict (code) do nothing;

-- A quarterly amount for a period: a third of it per month, prorated by the days of each month in the period.
create or replace function reports.f_prorate_q(p_q numeric, p_from date, p_to date)
returns numeric
language sql immutable set search_path = '' as $$
  select case when p_q is null or p_from is null or p_to is null or p_from > p_to then null else round(sum(
    p_q / 3.0
    * ((least(p_to, (m + interval '1 month - 1 day')::date) - greatest(p_from, m::date) + 1)::numeric
       / extract(day from (m + interval '1 month - 1 day')))
  ), 2) end
  from generate_series(date_trunc('month', p_from), date_trunc('month', p_to), interval '1 month') m
$$;

-- The result of every employee in a period (issue date of the sales invoice, both ends included): margin_eur = the sales
-- side + the counted part of purchases; purchase_margin_eur = the whole margin of purchases for another trader.
create or replace function reports.f_trader_margin(p_from date, p_to date)
returns table (employee_id bigint, margin_eur numeric, purchase_margin_eur numeric, transactions bigint)
language sql stable set search_path = '' as $$
  select n.employee_id,
         round((coalesce(sum(s.margin_eur_cents) filter (where s.role <> coalesce(l.weighted_role, 'purchase')), 0)
                + coalesce(sum(s.margin_eur_cents) filter (where s.role = coalesce(l.weighted_role, 'purchase')), 0) * (select reports.f_purchase_weight())) / 100.0, 2),
         coalesce(sum(s.margin_eur_cents) filter (where s.role = 'purchase'), 0) / 100.0,
         count(distinct s.transaction_key) filter (where s.role <> coalesce(l.weighted_role, 'purchase'))
  from reports.margin_trader_shares s
  join reports.margin_transactions t on t.key = s.transaction_key
  join reports.nutriflow_traders n on n.nutriflow_trader_id = s.nutriflow_trader_id
  left join reports.traders r on r.employee_id = n.employee_id
  left join reports.ict_levels l on l.level = r.ict_level
  where t.issue_date between p_from and p_to and n.employee_id is not null
  group by n.employee_id
$$;

-- One trader's margin in a period, the period before and the prorated break-even and target of their position.
create or replace function reports.f_trader_margin_json(p_employee_id bigint, p_from date, p_to date)
returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'eur', coalesce(m.margin_eur, 0),
    'prevEur', coalesce(pm.margin_eur, 0),
    'purchaseEur', coalesce(m.purchase_margin_eur, 0),
    'purchaseCountedEur', round(coalesce(m.purchase_margin_eur, 0) * w.p, 2),
    'purchaseWeightPct', round(100 * w.p, 2),
    'salesEur', coalesce(m.margin_eur, 0) - round(coalesce(m.purchase_margin_eur, 0) * w.p, 2),
    'prevSalesEur', coalesce(pm.margin_eur, 0) - round(coalesce(pm.purchase_margin_eur, 0) * w.p, 2),
    'transactions', coalesce(m.transactions, 0),
    'breakEvenEur', reports.f_prorate_q(l.break_even_eur_q, p_from, p_to),
    'targetEur', reports.f_prorate_q(l.target_eur_q, p_from, p_to))
    -- Tylko Purchase Manager: marża jego sprzedaży towaru, który kupił ktoś inny, i jej część w wyniku.
    || case when l.weighted_role = 'sales' then jsonb_build_object('weightedSalesEur', sr.eur, 'salesCountedEur', round(sr.eur * w.w, 2), 'salesWeightPct', round(100 * w.w, 2))
            else '{}'::jsonb end
  from reports.traders t
  left join reports.ict_levels l on l.level = t.ict_level
  cross join lateral (select x.w, case when l.weighted_role = 'sales' then 1 else x.w end p from (select reports.f_purchase_weight() w) x) w
  left join reports.f_trader_margin(p_from, p_to) m on m.employee_id = t.employee_id
  left join reports.f_trader_margin(p_from - (p_to - p_from + 1), p_from - 1) pm on pm.employee_id = t.employee_id
  left join lateral (
    select coalesce(sum(s.margin_eur_cents), 0) / 100.0 eur
    from reports.margin_trader_shares s
    join reports.margin_transactions x on x.key = s.transaction_key
    join reports.nutriflow_traders n on n.nutriflow_trader_id = s.nutriflow_trader_id
    where l.weighted_role = 'sales' and s.role = 'sales' and n.employee_id = t.employee_id and x.issue_date between p_from and p_to) sr on true
  where t.employee_id = p_employee_id
$$;

-- The quarter of a day so far: every trader's margin from the quarter's first day to that day and the full quarter's
-- break-even and target of their position. The pace (the margin at this rate on the quarter's last day) is computed by
-- the reader: eur / day * days.
create or replace function reports.f_break_even_pace(p_day date)
returns table (employee_id bigint, full_name text, in_ranking boolean, quarter_from date, quarter_to date, day int, days int,
               eur numeric, break_even_eur numeric, target_eur numeric)
language sql stable set search_path = '' as $$
  with q as (
    select date_trunc('quarter', p_day)::date qf, (date_trunc('quarter', p_day) + interval '3 months - 1 day')::date qt
  )
  select t.employee_id, e.full_name::text, t.in_ranking, q.qf, q.qt, (p_day - q.qf + 1)::int, (q.qt - q.qf + 1)::int,
         coalesce(m.margin_eur, 0), l.break_even_eur_q, l.target_eur_q
  from reports.traders t
  join core.employees e on e.id = t.employee_id
  cross join q
  left join reports.ict_levels l on l.level = t.ict_level
  left join reports.f_trader_margin((select qf from q), p_day) m on m.employee_id = t.employee_id
$$;

create or replace function reports.f_pace_json(p_day date, p_employee_id bigint default null)
returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'day', p_day,
    'quarterFrom', min(p.quarter_from), 'quarterTo', min(p.quarter_to),
    'dayOfQuarter', min(p.day), 'daysInQuarter', min(p.days),
    'traders', coalesce(jsonb_agg(jsonb_build_object(
      'employeeId', p.employee_id, 'fullName', p.full_name, 'eur', p.eur,
      'salesEur', p.eur - round(coalesce(m.purchase_margin_eur, 0) * w.w, 2),
      'breakEvenEur', p.break_even_eur, 'targetEur', p.target_eur) order by p.eur desc), '[]'))
  from reports.f_break_even_pace(p_day) p
  cross join (select reports.f_purchase_weight() w) w
  left join reports.f_trader_margin(date_trunc('quarter', p_day)::date, p_day) m on m.employee_id = p.employee_id
  where (p_employee_id is null and p.in_ranking) or p.employee_id = p_employee_id
$$;

-- Alert: at the pace of the quarter so far the trader will not reach the break-even (threshold = % of the break-even
-- the forecast must reach; from the 14th day of the quarter, traders in the ranking with a position).
create or replace function reports.f_break_even_alerts(p_employee_id bigint default null)
returns setof jsonb
language sql stable set search_path = '' as $$
  with r as (select * from reports.alert_rules where code = 'break_even_pace' and is_active),
  p as (select * from reports.f_break_even_pace((now() at time zone 'Europe/Warsaw')::date))
  select jsonb_build_object(
    'code', 'break_even_pace', 'label', r.label, 'employee_id', p.employee_id, 'full_name', p.full_name, 'subject', null,
    'value', round(100.0 * p.eur / p.day * p.days / p.break_even_eur, 1),
    'threshold', r.threshold,
    'detail', format('%s EUR margin in %s of %s days; break-even %s EUR', round(p.eur), p.day, p.days, round(p.break_even_eur)))
  from p cross join r
  where p.in_ranking and p.break_even_eur > 0 and p.day >= 14
    and (p_employee_id is null or p.employee_id = p_employee_id)
    and 100.0 * p.eur / p.day * p.days / p.break_even_eur < r.threshold
$$;

-- Monthly result of a trader (sales side + the counted part of purchases) for the charts; without a trader the margin of
-- the ranking, every transaction once (the sales side only).
create or replace function reports.f_trader_margin_months(p_employee_id bigint, p_from date, p_to date)
returns table (month date, eur numeric)
language sql stable set search_path = '' as $$
  select date_trunc('month', t.issue_date)::date, round(sum(s.margin_eur_cents * case when s.role = coalesce(l.weighted_role, 'purchase') then w.w else 1 end) / 100.0, 2)
  from reports.margin_trader_shares s
  join reports.margin_transactions t on t.key = s.transaction_key
  join reports.nutriflow_traders n on n.nutriflow_trader_id = s.nutriflow_trader_id
  cross join (select reports.f_purchase_weight() w) w
  left join reports.traders r on r.employee_id = n.employee_id
  left join reports.ict_levels l on l.level = r.ict_level
  where (s.role in ('sales', 'linked') or (p_employee_id is not null and s.role = 'purchase' and w.w > 0)) and t.issue_date between p_from and p_to
    and (p_employee_id is null and n.employee_id in (select x.employee_id from reports.traders x where x.in_ranking)
         or n.employee_id = p_employee_id)
  group by 1
$$;

-- When the margins were last copied from NutriFlow.
create or replace function reports.f_margin_synced_at()
returns timestamptz
language sql stable set search_path = '' as $$ select max(ran_at) from reports.margin_sync_runs $$;

revoke all on function reports.f_purchase_weight() from public, anon, authenticated;
revoke all on function reports.f_prorate_q(numeric, date, date) from public, anon, authenticated;
revoke all on function reports.f_trader_margin(date, date) from public, anon, authenticated;
revoke all on function reports.f_trader_margin_json(bigint, date, date) from public, anon, authenticated;
revoke all on function reports.f_break_even_pace(date) from public, anon, authenticated;
revoke all on function reports.f_pace_json(date, bigint) from public, anon, authenticated;
revoke all on function reports.f_break_even_alerts(bigint) from public, anon, authenticated;
revoke all on function reports.f_trader_margin_months(bigint, date, date) from public, anon, authenticated;
revoke all on function reports.f_margin_synced_at() from public, anon, authenticated;
