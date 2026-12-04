-- Sales performance: monthly reports of the traders and of the team (stage 3 of the sales reports plan, owner's
-- decision of 4.12.2026: every month automatically on the 1st for the month before, plus "Generate now" on the
-- Reports tab; the board reads, corrects and approves them, then downloads PDFs).
--
-- The facts of a report come from the database (dashboard_api.sales_report_facts / sales_report_team_facts); the
-- Intranet server gives them to Claude, which writes the text (summary, rating, pipeline, risks, recommendations), and
-- saves both in reports.snapshots: `metrics` = the facts at the time of writing, `report` = the text. A report is a
-- draft until the board approves it; a new generation of the same month overwrites the draft (and an approved one
-- goes back to draft).
--
-- Applied with Supabase MCP to nutri-central-db (shared by dev and production) as migrations
-- reports_monthly_reports_* (4.12.2026). Only the Intranet server (service_role) may call these functions.

alter table reports.snapshots
  add column if not exists report jsonb,
  add column if not exists model text,
  add column if not exists generated_at timestamptz,
  add column if not exists generated_by text,
  add column if not exists updated_at timestamptz,
  add column if not exists updated_by text;

-- The customer conversations of a set of mailboxes active in [p_from, p_to): one row per thread, with its stages
-- (inquiry, offer, order), the company and the newest AI summary of a message. Messages from 60 days before the start
-- count for the stages, so an offer sent at the end of the month before is still seen.
create or replace function reports.f_report_threads(p_mailboxes text[], p_from timestamptz, p_to timestamptz)
returns table (
  mailbox text, thread text, subject text, customer_email text, company text, country text,
  mails_in bigint, mails_out bigint, inquiry_at timestamptz, first_offer_at timestamptz, order_at timestamptz,
  last_mail_at timestamptz, last_direction text, summary text
)
language sql stable set search_path = '' as $$
  with m as (
    select e.id, e.mailbox, coalesce(e.thread_key, e.message_id) thread, e.direction, e.sent_at, e.subject,
           c.category, c.summary, core.email_external_address(e.id) addr
    from raw.emails e join raw.email_classifications c on c.email_id = e.id
    where e.mailbox = any (p_mailboxes)
      and e.sent_at >= p_from - interval '60 days' and e.sent_at < p_to
      and c.category in ('customer_inquiry', 'offer_to_customer', 'customer_order', 'customer_followup')
  ),
  t as (
    select m.mailbox, m.thread,
           min(m.subject) filter (where m.subject is not null) subject,
           (array_agg(m.addr order by m.sent_at) filter (where m.addr is not null))[1] customer_email,
           count(*) filter (where m.direction = 'in') mails_in,
           count(*) filter (where m.direction = 'out') mails_out,
           min(m.sent_at) filter (where m.category = 'customer_inquiry') inquiry_at,
           min(m.sent_at) filter (where m.category = 'offer_to_customer') first_offer_at,
           min(m.sent_at) filter (where m.category = 'customer_order') order_at,
           max(m.sent_at) last_mail_at,
           (array_agg(m.direction order by m.sent_at desc))[1] last_direction,
           (array_agg(m.summary order by m.sent_at desc) filter (where m.summary is not null))[1] summary
    from m group by m.mailbox, m.thread
  )
  select t.mailbox, t.thread, t.subject, t.customer_email, co.name, co.country::text,
         t.mails_in, t.mails_out, t.inquiry_at, t.first_offer_at, t.order_at, t.last_mail_at, t.last_direction,
         left(t.summary, 400)
  from t
  left join core.contacts ct on lower(ct.email::text) = t.customer_email
  left join core.companies co on co.id = coalesce(ct.company_id, (
    select cd.company_id from core.company_domains cd
    where cd.domain::text = split_part(t.customer_email, '@', 2) and not core.is_free_domain(cd.domain::text)
    limit 1))
  where t.last_mail_at >= p_from
$$;

-- The facts of one trader's monthly report. p_month = the first day of the month.
create or replace function dashboard_api.sales_report_facts(p_month date, p_employee_id bigint)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  t0 timestamptz := p_month::timestamp at time zone 'Europe/Warsaw';
  t1 timestamptz := least((p_month + interval '1 month')::timestamp at time zone 'Europe/Warsaw', now());
  p0 timestamptz := (p_month - interval '1 month')::timestamp at time zone 'Europe/Warsaw';
  boxes text[] := array(select mo.mailbox from core.mailbox_owners mo where mo.employee_id = p_employee_id);
  result jsonb;
begin
  if p_month is null or p_month <> date_trunc('month', p_month)::date then
    raise exception 'Choose a month.';
  end if;
  if not exists (select 1 from reports.traders t where t.employee_id = p_employee_id) then
    return null;
  end if;

  with c as (
    select s.*, exists (select 1 from reports.customer_owners co where co.customer_id = s.customer_id and co.employee_id = p_employee_id) owned
    from reports.v_sales_contracts s where s.employee_id = p_employee_id and s.closed_at >= p0 and s.closed_at < t1
  ),
  cm as (select * from c where c.closed_at >= t0),
  team_email as (
    select f.employee_id, sum(f.sent) sent, sum(f.ext_addresses) ext_addresses, sum(f.threads_out) threads_out,
           sum(f.threads_replied) threads_replied, sum(f.customer_msgs) customer_msgs, sum(f.answered) answered,
           avg(f.median_reply_h) median_reply_h, avg(f.within24h_pct) within24h_pct
    from reports.f_trader_email(t0, t1) f group by f.employee_id
  ),
  email_pct as (
    select e.*, round(100.0 * e.threads_replied / nullif(e.threads_out, 0), 1) replied_pct,
           round(100.0 * e.answered / nullif(e.customer_msgs, 0), 1) answered_pct
    from team_email e
  )
  select jsonb_build_object(
    'period', jsonb_build_object('month', p_month, 'from', t0, 'to', t1, 'complete', t1 >= (p_month + interval '1 month')::timestamp at time zone 'Europe/Warsaw'),
    'trader', (
      select jsonb_build_object('employeeId', t.employee_id, 'fullName', e.full_name, 'level', t.ict_level,
        'inRanking', t.in_ranking, 'ownedCustomers', (select count(*) from reports.customer_owners co where co.employee_id = t.employee_id),
        'emailDataSince', (select min(mo.collected_since) from core.mailbox_owners mo where mo.employee_id = t.employee_id),
        'mailboxes', coalesce(array_length(boxes, 1), 0))
      from reports.traders t join core.employees e on e.id = t.employee_id where t.employee_id = p_employee_id
    ),
    'month', (
      select jsonb_build_object('contracts', count(*), 'eur', coalesce(round(sum(cm.eur), 2), 0), 'kg', coalesce(round(sum(cm.kg), 0), 0),
        'customers', count(distinct cm.customer_id), 'ownCustomersEur', coalesce(round(sum(cm.eur) filter (where cm.owned), 2), 0),
        'otherCustomersEur', coalesce(round(sum(cm.eur) filter (where not cm.owned), 2), 0),
        'linesWithoutValue', coalesce(sum(cm.lines_without_value), 0),
        'targetEur', (select g.target_eur from reports.targets g where g.employee_id = p_employee_id and g.month = p_month))
      from cm
    ),
    'previousMonth', (
      select jsonb_build_object('contracts', count(*), 'eur', coalesce(round(sum(c.eur), 2), 0), 'customers', count(distinct c.customer_id))
      from c where c.closed_at < t0
    ),
    'monthly', (
      select jsonb_agg(jsonb_build_object('month', m.month, 'eur', coalesce(tm.eur, 0), 'contracts', coalesce(tm.contracts, 0),
        'teamAvgEur', (select round(avg(coalesce(x.eur, 0)), 2) from reports.traders tt
                       left join reports.v_trader_monthly x on x.employee_id = tt.employee_id and x.month = m.month where tt.in_ranking))
        order by m.month)
      from (select (p_month - make_interval(months => g))::date as month from generate_series(0, 11) g) m
      left join reports.v_trader_monthly tm on tm.month = m.month and tm.employee_id = p_employee_id
    ),
    'customers', (
      select coalesce(jsonb_agg(jsonb_build_object('name', x.name, 'country', x.country, 'contracts', x.n, 'kg', x.kg, 'eur', x.eur,
        'sharePct', round(100 * x.eur / nullif(x.tot, 0), 1), 'owned', x.owned) order by x.eur desc nulls last), '[]')
      from (
        select y.*, sum(y.eur) over () tot from (
          select max(cm.customer_name) name, max(cm.buyer_country) country, count(*) n, round(sum(cm.kg), 0) kg,
                 round(sum(cm.eur), 2) eur, bool_or(cm.owned) owned
          from cm group by cm.customer_id
        ) y order by y.eur desc nulls last limit 15
      ) x
    ),
    'contracts', (
      select coalesce(jsonb_agg(jsonb_build_object('id', x.contract_id, 'closedOn', x.closed_on, 'customer', x.customer_name,
        'country', x.buyer_country, 'kg', x.kg, 'eur', x.eur, 'products', x.products, 'status', x.contract_status,
        'linesWithoutValue', x.lines_without_value, 'owned', x.owned) order by x.closed_at), '[]')
      from (select * from cm order by cm.closed_at desc limit 40) x
    ),
    'email', (select to_jsonb(e) - 'employee_id' from email_pct e where e.employee_id = p_employee_id),
    'teamEmail', (
      select jsonb_build_object('sent', round(avg(e.sent), 0), 'extAddresses', round(avg(e.ext_addresses), 0),
        'repliedPct', round(avg(e.replied_pct), 1), 'answeredPct', round(avg(e.answered_pct), 1),
        'medianReplyH', round(avg(e.median_reply_h), 1), 'within24hPct', round(avg(e.within24h_pct), 1), 'traders', count(*))
      from email_pct e join reports.traders t on t.employee_id = e.employee_id where t.in_ranking
    ),
    'emailCategories', (
      select coalesce(jsonb_object_agg(x.k, x.n), '{}') from (
        select ec.category || ':' || e.direction k, count(*) n
        from raw.emails e join raw.email_classifications ec on ec.email_id = e.id
        where e.mailbox = any (boxes) and e.sent_at >= t0 and e.sent_at < t1
          and ec.category not in ('internal', 'marketing_spam', 'other')
        group by 1
      ) x
    ),
    'threads', (
      select coalesce(jsonb_agg(jsonb_build_object('company', r.company, 'country', r.country,
        'domain', split_part(r.customer_email, '@', 2), 'subject', left(r.subject, 140),
        'in', r.mails_in, 'out', r.mails_out, 'inquiryAt', r.inquiry_at, 'offerAt', r.first_offer_at, 'orderAt', r.order_at,
        'lastAt', r.last_mail_at, 'lastDirection', r.last_direction, 'summary', r.summary) order by r.last_mail_at desc), '[]')
      from (select * from reports.f_report_threads(boxes, t0, t1) order by last_mail_at desc limit 60) r
    ),
    'apex', (
      select coalesce(jsonb_agg(jsonb_build_object('company', a.company_name, 'product', a.product_name,
        'sentAt', coalesce(a.sent_at, a.created_at), 'reaction', a.reaction,
        'boughtAny', a.bought_any_contract is not null, 'boughtSameProduct', a.bought_same_product_contract is not null)
        order by coalesce(a.sent_at, a.created_at)), '[]')
      from reports.v_apex_outcomes a
      where a.employee_id = p_employee_id and not coalesce(a.is_test, false)
        and coalesce(a.sent_at, a.created_at) >= t0 and coalesce(a.sent_at, a.created_at) < t1
    ),
    'alerts', (select coalesce(jsonb_agg(to_jsonb(a) - 'employee_id' - 'full_name'), '[]') from reports.v_alerts a where a.employee_id = p_employee_id)
  ) into result;
  return result;
end
$$;

-- The facts of the team's monthly report: every trader in the ranking side by side, the team's months, the largest
-- clients and the open offers of the month (the "largest opportunities"), plus the ratings of the traders' reports.
create or replace function dashboard_api.sales_report_team_facts(p_month date)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  t0 timestamptz := p_month::timestamp at time zone 'Europe/Warsaw';
  t1 timestamptz := least((p_month + interval '1 month')::timestamp at time zone 'Europe/Warsaw', now());
  p0 timestamptz := (p_month - interval '1 month')::timestamp at time zone 'Europe/Warsaw';
  result jsonb;
begin
  if p_month is null or p_month <> date_trunc('month', p_month)::date then
    raise exception 'Choose a month.';
  end if;

  with ranked as (
    select t.employee_id, t.ict_level, e.full_name from reports.traders t join core.employees e on e.id = t.employee_id where t.in_ranking
  ),
  c as (
    select s.* from reports.v_sales_contracts s join ranked r on r.employee_id = s.employee_id
    where s.closed_at >= p0 and s.closed_at < t1
  ),
  em as (
    select f.employee_id, sum(f.sent) sent, sum(f.ext_addresses) ext_addresses,
           round(100.0 * sum(f.threads_replied) / nullif(sum(f.threads_out), 0), 1) replied_pct,
           round(100.0 * sum(f.answered) / nullif(sum(f.customer_msgs), 0), 1) answered_pct,
           round(avg(f.median_reply_h), 1) median_reply_h, round(avg(f.within24h_pct), 1) within24h_pct
    from reports.f_trader_email(t0, t1) f group by f.employee_id
  )
  select jsonb_build_object(
    'period', jsonb_build_object('month', p_month, 'from', t0, 'to', t1, 'complete', t1 >= (p_month + interval '1 month')::timestamp at time zone 'Europe/Warsaw'),
    'team', (
      select jsonb_build_object('contracts', count(*) filter (where c.closed_at >= t0), 'eur', coalesce(round(sum(c.eur) filter (where c.closed_at >= t0), 2), 0),
        'customers', count(distinct c.customer_id) filter (where c.closed_at >= t0),
        'previousEur', coalesce(round(sum(c.eur) filter (where c.closed_at < t0), 2), 0),
        'previousContracts', count(*) filter (where c.closed_at < t0),
        'targetEur', (select sum(g.target_eur) from reports.targets g join ranked r on r.employee_id = g.employee_id where g.month = p_month),
        'traders', (select count(*) from ranked))
      from c
    ),
    'monthly', (
      select jsonb_agg(jsonb_build_object('month', m.month,
        'eur', (select coalesce(sum(tm.eur), 0) from reports.v_trader_monthly tm join ranked r on r.employee_id = tm.employee_id where tm.month = m.month),
        'contracts', (select coalesce(sum(tm.contracts), 0) from reports.v_trader_monthly tm join ranked r on r.employee_id = tm.employee_id where tm.month = m.month))
        order by m.month)
      from (select (p_month - make_interval(months => g))::date as month from generate_series(0, 11) g) m
    ),
    'traders', (
      select coalesce(jsonb_agg(jsonb_build_object('employeeId', r.employee_id, 'fullName', r.full_name, 'level', r.ict_level,
        'contracts', (select count(*) from c where c.employee_id = r.employee_id and c.closed_at >= t0),
        'eur', (select coalesce(round(sum(c.eur), 2), 0) from c where c.employee_id = r.employee_id and c.closed_at >= t0),
        'customers', (select count(distinct c.customer_id) from c where c.employee_id = r.employee_id and c.closed_at >= t0),
        'previousEur', (select coalesce(round(sum(c.eur), 2), 0) from c where c.employee_id = r.employee_id and c.closed_at < t0),
        'targetEur', (select g.target_eur from reports.targets g where g.employee_id = r.employee_id and g.month = p_month),
        'ownedCustomers', (select count(*) from reports.customer_owners co where co.employee_id = r.employee_id),
        'email', (select to_jsonb(e) - 'employee_id' from em e where e.employee_id = r.employee_id),
        'rating', (select s.report ->> 'rating' from reports.snapshots s where s.scope = 'trader' and s.employee_id = r.employee_id and s.period_month = p_month),
        'reportStatus', (select s.status from reports.snapshots s where s.scope = 'trader' and s.employee_id = r.employee_id and s.period_month = p_month))
        order by (select coalesce(sum(c.eur), 0) from c where c.employee_id = r.employee_id and c.closed_at >= t0) desc), '[]')
      from ranked r
    ),
    'customers', (
      select coalesce(jsonb_agg(to_jsonb(x) - 'tot' order by x.eur desc nulls last), '[]') from (
        select max(c.customer_name) name, max(c.buyer_country) country, count(*) contracts, round(sum(c.eur), 2) eur,
               string_agg(distinct r.full_name, ', ') traders
        from c join ranked r on r.employee_id = c.employee_id where c.closed_at >= t0
        group by c.customer_id order by sum(c.eur) desc nulls last limit 12
      ) x
    ),
    'openOffers', (
      select coalesce(jsonb_agg(jsonb_build_object('trader', r.full_name, 'company', o.company, 'country', o.country,
        'domain', split_part(o.customer_email, '@', 2), 'subject', left(o.subject, 140), 'offerAt', o.first_offer_at,
        'lastAt', o.last_mail_at, 'lastDirection', o.last_direction, 'summary', o.summary) order by o.last_mail_at desc), '[]')
      from (
        select x.*, mo.employee_id from reports.f_report_threads(
          array(select mo2.mailbox from core.mailbox_owners mo2 join ranked r2 on r2.employee_id = mo2.employee_id), t0, t1) x
        join core.mailbox_owners mo on mo.mailbox = x.mailbox
        where x.first_offer_at is not null and x.order_at is null
        order by x.last_mail_at desc limit 50
      ) o join ranked r on r.employee_id = o.employee_id
    ),
    'apex', (
      select coalesce(jsonb_agg(jsonb_build_object('fullName', o.full_name, 'proposals', o.n, 'withReaction', o.reacted,
        'boughtAny', o.bought_any) order by o.n desc), '[]')
      from (
        select a.full_name, count(*) n, count(*) filter (where a.reaction is not null) reacted,
               count(*) filter (where a.bought_any_contract is not null) bought_any
        from reports.v_apex_outcomes a join ranked r on r.employee_id = a.employee_id
        where not coalesce(a.is_test, false) and coalesce(a.sent_at, a.created_at) >= t0 and coalesce(a.sent_at, a.created_at) < t1
        group by 1
      ) o
    ),
    'alerts', (select coalesce(jsonb_agg(to_jsonb(a)), '[]') from reports.v_alerts a)
  ) into result;
  return result;
end
$$;

-- Saves a generated report (the generator on the Intranet server). Overwrites the month's report of the same person.
create or replace function dashboard_api.sales_report_save(
  p_month date, p_employee_id bigint, p_metrics jsonb, p_report jsonb, p_model text, p_actor text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  saved_id bigint;
begin
  if p_month is null or p_month <> date_trunc('month', p_month)::date then raise exception 'Choose a month.'; end if;
  if p_report is null or jsonb_typeof(p_report) <> 'object' then raise exception 'The report is empty.'; end if;
  insert into reports.snapshots as s (period_month, scope, employee_id, metrics, report, model, status, generated_at, generated_by,
                                      approved_by, approved_at, updated_at, updated_by)
  values (p_month, case when p_employee_id is null then 'team' else 'trader' end, p_employee_id, p_metrics, p_report, p_model,
          'draft', now(), p_actor, null, null, now(), p_actor)
  on conflict (period_month, scope, (coalesce(employee_id, 0))) do update set
    metrics = excluded.metrics, report = excluded.report, model = excluded.model, status = 'draft',
    generated_at = now(), generated_by = p_actor, approved_by = null, approved_at = null, updated_at = now(), updated_by = p_actor
  returning s.id into saved_id;
  return dashboard_api.sales_report(saved_id);
end
$$;

-- One report with its facts and text.
create or replace function dashboard_api.sales_report(p_id bigint)
returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', s.id, 'month', s.period_month, 'scope', s.scope, 'employeeId', s.employee_id,
    'fullName', e.full_name, 'status', s.status, 'metrics', s.metrics, 'report', s.report, 'model', s.model,
    'generatedAt', s.generated_at, 'generatedBy', s.generated_by, 'updatedAt', s.updated_at, 'updatedBy', s.updated_by,
    'approvedAt', s.approved_at, 'approvedBy', s.approved_by)
  from reports.snapshots s left join core.employees e on e.id = s.employee_id
  where s.id = p_id and s.report is not null
$$;

-- The Reports tab: the months that have reports, and the reports of one month (newest month by default), plus the
-- traders a generation covers (those in the ranking).
create or replace function dashboard_api.sales_reports(p_month date default null)
returns jsonb
language sql stable security definer set search_path = '' as $$
  with chosen as (
    select coalesce(p_month, (select max(s.period_month) from reports.snapshots s where s.report is not null),
                    (date_trunc('month', now() at time zone 'Europe/Warsaw') - interval '1 month')::date) as month
  )
  select jsonb_build_object(
    'month', (select month from chosen),
    'months', (select coalesce(jsonb_agg(distinct s.period_month order by s.period_month desc), '[]') from reports.snapshots s where s.report is not null),
    'reports', (
      select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'scope', s.scope, 'employeeId', s.employee_id, 'fullName', e.full_name,
        'status', s.status, 'rating', s.report ->> 'rating', 'generatedAt', s.generated_at, 'updatedAt', s.updated_at,
        'updatedBy', s.updated_by, 'approvedAt', s.approved_at, 'approvedBy', s.approved_by)
        order by s.scope = 'trader', e.full_name), '[]')
      from reports.snapshots s left join core.employees e on e.id = s.employee_id
      where s.period_month = (select month from chosen) and s.report is not null
    ),
    'traders', (
      select coalesce(jsonb_agg(jsonb_build_object('employeeId', t.employee_id, 'fullName', e.full_name) order by e.full_name), '[]')
      from reports.traders t join core.employees e on e.id = t.employee_id where t.in_ranking
    )
  )
$$;

-- Corrections of the text by the board (a draft only: an approved report is reopened first).
create or replace function dashboard_api.sales_report_edit(p_id bigint, p_report jsonb, p_actor text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if p_report is null or jsonb_typeof(p_report) <> 'object' then raise exception 'The report is empty.'; end if;
  update reports.snapshots s set report = p_report, updated_at = now(), updated_by = p_actor
  where s.id = p_id and s.status = 'draft' and s.report is not null;
  if not found then
    if exists (select 1 from reports.snapshots s where s.id = p_id and s.status = 'approved') then
      raise exception 'This report is approved. Reopen it to make changes.';
    end if;
    raise exception 'Report not found.';
  end if;
  return dashboard_api.sales_report(p_id);
end
$$;

-- Approves a report (p_approved = true) or reopens it as a draft.
create or replace function dashboard_api.sales_report_approve(p_id bigint, p_approved boolean, p_actor text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  update reports.snapshots s set
    status = case when p_approved then 'approved' else 'draft' end,
    approved_at = case when p_approved then now() end,
    approved_by = case when p_approved then p_actor end,
    updated_at = now(), updated_by = p_actor
  where s.id = p_id and s.report is not null;
  if not found then raise exception 'Report not found.'; end if;
  return dashboard_api.sales_report(p_id);
end
$$;

revoke all on function reports.f_report_threads(text[], timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function dashboard_api.sales_report_facts(date, bigint) from public, anon, authenticated;
revoke all on function dashboard_api.sales_report_team_facts(date) from public, anon, authenticated;
revoke all on function dashboard_api.sales_report_save(date, bigint, jsonb, jsonb, text, text) from public, anon, authenticated;
revoke all on function dashboard_api.sales_report(bigint) from public, anon, authenticated;
revoke all on function dashboard_api.sales_reports(date) from public, anon, authenticated;
revoke all on function dashboard_api.sales_report_edit(bigint, jsonb, text) from public, anon, authenticated;
revoke all on function dashboard_api.sales_report_approve(bigint, boolean, text) from public, anon, authenticated;
grant execute on function reports.f_report_threads(text[], timestamptz, timestamptz) to service_role;
grant execute on function dashboard_api.sales_report_facts(date, bigint) to service_role;
grant execute on function dashboard_api.sales_report_team_facts(date) to service_role;
grant execute on function dashboard_api.sales_report_save(date, bigint, jsonb, jsonb, text, text) to service_role;
grant execute on function dashboard_api.sales_report(bigint) to service_role;
grant execute on function dashboard_api.sales_reports(date) to service_role;
grant execute on function dashboard_api.sales_report_edit(bigint, jsonb, text) to service_role;
grant execute on function dashboard_api.sales_report_approve(bigint, boolean, text) to service_role;
