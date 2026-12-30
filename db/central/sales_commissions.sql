-- Prowizje kwartalne w Intranecie (decyzje właściciela z 30.12.2026): szacunek na żywo, a po zamknięciu kwartału
-- w NutriFlow („Prowizje 2027”, administracja) sprawdzenie transakcji, pytania i zatwierdzenie przez admina.
-- Od Q1 2027; kwartały 2026 rozlicza stary moduł NutriFlow, tu są najwyżej jako próba, nie do zatwierdzenia.
--
-- Przepływ: n8n yGiGrhHlrVuN5rZr po reports.sync_margins() woła reports.sync_commission_closures(odpowiedź GET
-- commission-settings-sync), a decyzje oddaje do NutriFlow przez commission_decisions_pending() / _sent().
-- W chwili przyjęcia zamknięcia powstaje kopia transakcji każdej osoby, więc admin zatwierdza to, co widział;
-- późniejsze zmiany w NutriFlow widać jako różnicę. Kwoty do wypłaty nigdy nie są tu przeliczane.
-- Uruchamiać po nutriflow_margins.sql i sales_break_even.sql. Można uruchomić ponownie. Kwoty w centach.

alter table reports.margin_transactions add column if not exists costs jsonb not null default '[]'::jsonb;

create table if not exists reports.commission_quarters (
  quarter date primary key,
  closed_at timestamptz not null,
  closed_by text,
  purchase_weight_pct numeric not null,
  eur_pln_rate numeric not null,
  imported_at timestamptz not null default now(),
  status text not null default 'review' check (status in ('review', 'approved', 'returned')),
  decided_at timestamptz,
  decided_by text,
  decision_note text,
  decision_sent_at timestamptz,
  -- Odmowa NutriFlow (409): decyzji się nie ponawia, admin widzi powód.
  decision_error text,
  notified_at timestamptz
);
create table if not exists reports.commission_lines (
  quarter date not null references reports.commission_quarters (quarter) on delete cascade,
  trader_id uuid not null,
  trader_name text not null,
  employee_id bigint references core.employees (id),
  -- position, salesMargin, salesCounted, purchaseMargin, purchaseCounted, result, breakEven, target, ratePct, eur, pln
  amounts jsonb not null,
  transactions jsonb not null default '[]'::jsonb,
  content_hash text not null,
  approved_at timestamptz,
  approved_by text,
  primary key (quarter, trader_id)
);
-- Pytania admina i odpowiedzi administracji; zostają też po ponownym zamknięciu kwartału.
create table if not exists reports.commission_questions (
  id bigserial primary key,
  quarter date not null,
  trader_id uuid not null,
  parent_id bigint references reports.commission_questions (id) on delete cascade,
  transaction_key text,
  invoice_number text,
  body text not null check (length(btrim(body)) between 1 and 2000),
  author_email text not null,
  author_name text not null,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by text
);
create index if not exists commission_questions_line_idx on reports.commission_questions (quarter, trader_id);
create table if not exists reports.commission_events (
  id bigserial primary key,
  quarter date not null,
  trader_id uuid,
  action text not null,
  actor text,
  note text,
  created_at timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['commission_quarters', 'commission_lines', 'commission_questions', 'commission_events'] loop
    execute format('alter table reports.%I enable row level security', t);
    execute format('revoke all on reports.%I from public, anon, authenticated', t);
  end loop;
end $$;

create or replace function reports.f_quarter_end(p_quarter date) returns date
language sql immutable set search_path = '' as $$ select (p_quarter + interval '3 months - 1 day')::date $$;

-- Stanowisko w kwartale: z pierwszego dnia, a kto zaczyna w trakcie, pierwsze objęte (ta sama reguła co w NutriFlow).
-- Dla próby na 2026, sprzed historii stanowisk, bieżące.
create or replace function reports.f_commission_level(p_employee_id bigint, p_quarter date) returns text
language sql stable set search_path = '' as $$
  select coalesce(
    reports.f_trader_level_on(p_employee_id, p_quarter),
    (select h.ict_level from reports.trader_level_history h where h.employee_id = p_employee_id and h.ict_level is not null
       and h.valid_from between p_quarter and reports.f_quarter_end(p_quarter) order by h.valid_from limit 1),
    case when p_quarter < date '2027-01-01' then (select t.ict_level from reports.traders t where t.employee_id = p_employee_id) end)
$$;

-- Transakcje osoby w kwartale, z kosztami i częścią, która liczy się do wyniku.
create or replace function reports.f_commission_transactions(p_trader uuid, p_quarter date, p_weighted_role text, p_weight_pct numeric)
returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'key', t.key, 'invoiceNumber', t.invoice_number, 'issueDate', t.issue_date, 'client', t.client_name,
    'revenue', t.revenue_eur_cents, 'cost', t.cost_eur_cents, 'margin', t.net_margin_eur_cents, 'costs', t.costs,
    'role', s.role, 'share', s.share, 'ownMargin', s.margin_eur_cents,
    'counted', round(s.margin_eur_cents * case when s.role = coalesce(p_weighted_role, 'purchase') then p_weight_pct / 100 else 1 end))
    order by t.issue_date, t.invoice_number, t.key), '[]'::jsonb)
  from reports.margin_trader_shares s
  join reports.margin_transactions t on t.key = s.transaction_key
  where s.nutriflow_trader_id = p_trader and t.issue_date between p_quarter and reports.f_quarter_end(p_quarter)
$$;

-- Szacunek kwartału: zasady i progi z Settings (reports.ict_levels), marże z ostatniej synchronizacji.
create or replace function reports.f_commission_estimate(p_quarter date)
returns table (trader_id uuid, trader_name text, employee_id bigint, amounts jsonb)
language sql stable set search_path = '' as $$
  with g as (
    select coalesce((select (value #>> '{}')::numeric from reports.settings where key = 'purchase_weight_pct'), 0) as w,
           (select (value #>> '{}')::numeric from reports.settings where key = 'eur_pln_rate') as fx),
  p as materialized (
    select n.nutriflow_trader_id, n.trader_name, n.employee_id, l.level, l.weighted_role,
           round(l.break_even_eur_q * 100) as be, round(l.target_eur_q * 100) as target, l.commission_pct, l.commission_pct_reduced
    from reports.nutriflow_traders n
    join reports.ict_levels l on l.level = reports.f_commission_level(n.employee_id, p_quarter)
    where n.employee_id is not null and l.break_even_eur_q is not null and l.target_eur_q is not null
      and l.commission_pct is not null and l.commission_pct_reduced is not null),
  m as (
    select p.nutriflow_trader_id,
           coalesce(sum(s.margin_eur_cents) filter (where s.role <> 'purchase' or s.role is null), 0) as sales,
           coalesce(sum(s.margin_eur_cents) filter (where s.role = 'purchase'), 0) as purchase,
           coalesce(sum(s.margin_eur_cents) filter (where s.role = 'linked'), 0) as linked
    from p left join (reports.margin_trader_shares s join reports.margin_transactions t on t.key = s.transaction_key
      and t.issue_date between p_quarter and reports.f_quarter_end(p_quarter)) on s.nutriflow_trader_id = p.nutriflow_trader_id
    group by 1),
  c as (
    -- Własna transakcja z własnym zakupem (linked) liczy się raz, w całości, po stronie głównej roli.
    select p.*, g.w, g.fx,
      case when p.weighted_role = 'sales' then m.sales - m.linked else m.sales end as sales,
      case when p.weighted_role = 'sales' then m.purchase + m.linked else m.purchase end as purchase
    from p join m using (nutriflow_trader_id) cross join g),
  r as (
    select c.*, case when c.weighted_role = 'sales' then round(c.sales * c.w / 100) else c.sales end as sales_counted,
                case when c.weighted_role = 'sales' then c.purchase else round(c.purchase * c.w / 100) end as purchase_counted
    from c),
  x as (
    select r.*, r.sales_counted + r.purchase_counted as result,
           case when r.sales_counted + r.purchase_counted >= r.target then r.commission_pct else r.commission_pct_reduced end as pct
    from r),
  y as (select x.*, round(greatest(0, x.result - x.be) * x.pct / 100) as eur from x)
  select y.nutriflow_trader_id, y.trader_name, y.employee_id, jsonb_build_object(
    'position', y.level, 'mainRole', case when y.weighted_role = 'sales' then 'purchase' else 'sales' end,
    'salesMargin', y.sales, 'salesCounted', y.sales_counted, 'purchaseMargin', y.purchase, 'purchaseCounted', y.purchase_counted,
    'result', y.result, 'breakEven', y.be, 'target', y.target, 'ratePct', y.pct, 'eur', y.eur, 'pln', round(y.eur * y.fx),
    'weightPct', y.w, 'eurPln', y.fx)
  from y
$$;

-- Zamknięte kwartały z NutriFlow. Ten sam closed_at = nic nowego. Nowe zamknięcie po zwrocie zachowuje zatwierdzenie
-- osób, u których nic się nie zmieniło (kwoty i transakcje).
create or replace function reports.sync_commission_closures(p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_c jsonb; v_q date; v_old reports.commission_quarters; v_new int := 0; v_seen date[] := '{}'; v_reopened int;
begin
  if jsonb_typeof(p_payload -> 'closures') is distinct from 'array' then
    raise exception 'sync_commission_closures: closures must be an array' using errcode = 'P0001';
  end if;
  for v_c in select value from jsonb_array_elements(p_payload -> 'closures') loop
    v_q := make_date((v_c ->> 'year')::int, (v_c ->> 'quarter')::int * 3 - 2, 1);
    v_seen := v_seen || v_q;
    select * into v_old from reports.commission_quarters q where q.quarter = v_q for update;
    if found and v_old.closed_at = (v_c ->> 'closed_at')::timestamptz then continue; end if;
    v_new := v_new + 1;

    insert into reports.commission_quarters as q (quarter, closed_at, closed_by, purchase_weight_pct, eur_pln_rate)
    values (v_q, (v_c ->> 'closed_at')::timestamptz, v_c ->> 'closed_by_email', (v_c ->> 'purchase_weight_pct')::numeric, (v_c ->> 'eur_pln_rate')::numeric)
    on conflict (quarter) do update set closed_at = excluded.closed_at, closed_by = excluded.closed_by, purchase_weight_pct = excluded.purchase_weight_pct,
      eur_pln_rate = excluded.eur_pln_rate, imported_at = now(), status = 'review', decided_at = null, decided_by = null, decision_note = null,
      decision_sent_at = null, decision_error = null, notified_at = null;

    delete from reports.commission_lines l where l.quarter = v_q
      and not exists (select 1 from jsonb_array_elements(v_c -> 'rows') r where (r ->> 'trader_id')::uuid = l.trader_id);
    insert into reports.commission_lines as l (quarter, trader_id, trader_name, employee_id, amounts, transactions, content_hash)
    select v_q, a.trader_id, a.trader_name, a.employee_id, a.amounts, a.tx, md5(a.amounts::text || a.tx::text)
    from (
      select (r ->> 'trader_id')::uuid as trader_id, r ->> 'trader_name' as trader_name, n.employee_id,
        jsonb_build_object('position', r ->> 'position_key', 'mainRole', case when lv.weighted_role = 'sales' then 'purchase' else 'sales' end,
          'salesMargin', (r ->> 'sales_margin_cents')::numeric, 'salesCounted', (r ->> 'sales_counted_cents')::numeric,
          'purchaseMargin', (r ->> 'purchase_margin_cents')::numeric, 'purchaseCounted', (r ->> 'purchase_counted_cents')::numeric,
          'result', (r ->> 'result_cents')::numeric, 'breakEven', (r ->> 'break_even_eur_cents')::numeric, 'target', (r ->> 'target_eur_cents')::numeric,
          'ratePct', (r ->> 'rate_pct')::numeric, 'eur', (r ->> 'commission_eur_cents')::numeric, 'pln', (r ->> 'commission_pln_cents')::numeric,
          'weightPct', (v_c ->> 'purchase_weight_pct')::numeric, 'eurPln', (v_c ->> 'eur_pln_rate')::numeric) as amounts,
        reports.f_commission_transactions((r ->> 'trader_id')::uuid, v_q, lv.weighted_role, (v_c ->> 'purchase_weight_pct')::numeric) as tx
      from jsonb_array_elements(v_c -> 'rows') r
      left join reports.nutriflow_traders n on n.nutriflow_trader_id = (r ->> 'trader_id')::uuid
      left join reports.ict_levels lv on lv.level = r ->> 'position_key') a
    on conflict (quarter, trader_id) do update set trader_name = excluded.trader_name, employee_id = excluded.employee_id, amounts = excluded.amounts,
      transactions = excluded.transactions, content_hash = excluded.content_hash,
      approved_at = case when l.content_hash = excluded.content_hash then l.approved_at end,
      approved_by = case when l.content_hash = excluded.content_hash then l.approved_by end;
    insert into reports.commission_events (quarter, action, actor) values (v_q, 'closed', v_c ->> 'closed_by_email');
  end loop;

  -- Otwarty ponownie w NutriFlow bez zwrotu z Intranetu: czeka na nowe zamknięcie.
  update reports.commission_quarters q set status = 'returned', decided_at = now(), decided_by = null, decision_note = null, decision_sent_at = now()
  where q.status = 'review' and q.quarter <> all (v_seen);
  get diagnostics v_reopened = row_count;
  return jsonb_build_object('closures', cardinality(v_seen), 'new', v_new, 'reopened', v_reopened);
end $$;

create or replace function reports.commission_decisions_pending()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('year', extract(year from q.quarter)::int, 'quarter', extract(quarter from q.quarter)::int,
    'decision', q.status, 'note', q.decision_note, 'decided_by', q.decided_by, 'decided_at', q.decided_at) order by q.quarter), '[]'::jsonb)
  from reports.commission_quarters q where q.status in ('approved', 'returned') and q.decision_sent_at is null and q.decision_error is null
$$;

create or replace function reports.commission_decision_sent(p_year int, p_quarter int, p_decided_at timestamptz)
returns void language sql security definer set search_path = '' as $$
  update reports.commission_quarters set decision_sent_at = now()
  where quarter = make_date(p_year, p_quarter * 3 - 2, 1) and decided_at = p_decided_at
$$;

create or replace function reports.commission_decision_failed(p_year int, p_quarter int, p_decided_at timestamptz, p_error text)
returns void language sql security definer set search_path = '' as $$
  update reports.commission_quarters set decision_error = left(coalesce(nullif(btrim(p_error), ''), 'NutriFlow refused the decision'), 500)
  where quarter = make_date(p_year, p_quarter * 3 - 2, 1) and decided_at = p_decided_at
$$;

-- Kwartał dla admina i administracji; p_email albo p_employee_id = tylko ta osoba (My results).
create or replace function dashboard_api.commission_quarter(p_quarter date, p_email text default null, p_employee_id bigint default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  with q as (select * from reports.commission_quarters c where c.quarter = p_quarter),
  est as materialized (select * from reports.f_commission_estimate(p_quarter)),
  lines as (
    select l.trader_id, l.trader_name, l.employee_id, l.amounts, l.approved_at, l.approved_by,
           (select sum((t ->> 'counted')::numeric) from jsonb_array_elements(l.transactions) t) as counted, jsonb_array_length(l.transactions) as n
    from reports.commission_lines l where l.quarter = p_quarter
    union all
    select e.trader_id, e.trader_name, e.employee_id, e.amounts, null, null, null,
           (select count(*)::int from reports.margin_trader_shares s join reports.margin_transactions t on t.key = s.transaction_key
            where s.nutriflow_trader_id = e.trader_id and t.issue_date between p_quarter and reports.f_quarter_end(p_quarter))
    from est e where not exists (select 1 from q)),
  mine as (
    select l.* from lines l left join core.employees e on e.id = l.employee_id
    where (p_email is null and p_employee_id is null) or l.employee_id = p_employee_id
       or (nullif(btrim(p_email), '') is not null and lower(e.email::text) = lower(btrim(p_email)))),
  ask as (
    select k.trader_id, count(*) as open,
           count(*) filter (where k.author_email = coalesce((select a.author_email from reports.commission_questions a where a.parent_id = k.id order by a.id desc limit 1), k.author_email)) as waiting
    from reports.commission_questions k where k.quarter = p_quarter and k.parent_id is null and k.resolved_at is null group by 1)
  select jsonb_build_object(
    'quarter', p_quarter, 'to', reports.f_quarter_end(p_quarter),
    'status', coalesce((select q.status from q), 'estimate'),
    'closedAt', (select q.closed_at from q), 'closedBy', (select q.closed_by from q),
    'decidedAt', (select q.decided_at from q), 'decidedBy', (select q.decided_by from q), 'note', (select q.decision_note from q), 'error', (select q.decision_error from q),
    'syncedAt', reports.f_margin_synced_at(),
    'lines', coalesce((select jsonb_agg(jsonb_build_object('traderId', m.trader_id, 'employeeId', m.employee_id, 'name', m.trader_name, 'transactions', m.n,
        -- Suma transakcji z kopii: gdy różni się od zamkniętego wyniku o więcej niż grosze z zaokrągleń, admin dostaje ostrzeżenie.
        'counted', m.counted,
        -- Ten sam kwartał liczony teraz: różnica = coś zmieniono w NutriFlow po zamknięciu.
        'live', case when exists (select 1 from q) then (select e.amounts -> 'result' from est e where e.trader_id = m.trader_id) end,
        'approvedAt', m.approved_at, 'approvedBy', m.approved_by,
        'questions', coalesce((select a.open from ask a where a.trader_id = m.trader_id), 0),
        'waiting', coalesce((select a.waiting from ask a where a.trader_id = m.trader_id), 0)) || jsonb_build_object('amounts', m.amounts)
        order by (m.amounts ->> 'result')::numeric desc, m.trader_name) from mine m), '[]'::jsonb))
$$;

-- Transakcje osoby (kopia z zamknięcia albo na żywo), pytania i historia.
create or replace function dashboard_api.commission_trader(p_quarter date, p_trader uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'transactions', coalesce(
      (select l.transactions from reports.commission_lines l where l.quarter = p_quarter and l.trader_id = p_trader),
      (select reports.f_commission_transactions(p_trader, p_quarter, lv.weighted_role, (e.amounts ->> 'weightPct')::numeric)
       from reports.f_commission_estimate(p_quarter) e join reports.ict_levels lv on lv.level = e.amounts ->> 'position' where e.trader_id = p_trader),
      '[]'::jsonb),
    'questions', coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'key', k.transaction_key, 'invoiceNumber', k.invoice_number, 'body', k.body,
        'author', k.author_name, 'authorEmail', k.author_email, 'createdAt', k.created_at, 'resolvedAt', k.resolved_at, 'resolvedBy', k.resolved_by,
        'answers', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'body', a.body, 'author', a.author_name, 'authorEmail', a.author_email, 'createdAt', a.created_at) order by a.id)
          from reports.commission_questions a where a.parent_id = k.id), '[]'::jsonb)) order by k.id)
      from reports.commission_questions k where k.quarter = p_quarter and k.trader_id = p_trader and k.parent_id is null), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(jsonb_build_object('action', v.action, 'actor', v.actor, 'note', v.note, 'at', v.created_at) order by v.id)
      from reports.commission_events v where v.quarter = p_quarter and (v.trader_id = p_trader or v.trader_id is null)), '[]'::jsonb))
$$;

-- Zmiany. Kto może co (admin albo administracja), sprawdza serwer Intranetu (api/_lib/commissions.ts).
create or replace function dashboard_api.commission_act(p_quarter date, p_action text, p_trader uuid, p_data jsonb, p_actor_email text, p_actor_name text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_q reports.commission_quarters; v_line reports.commission_lines; v_ask reports.commission_questions;
  v_body text := btrim(coalesce(p_data ->> 'body', '')); v_done boolean := false;
begin
  select * into v_q from reports.commission_quarters q where q.quarter = p_quarter for update;
  if not found then raise exception 'This quarter is not closed in NutriFlow yet.' using errcode = 'P0001'; end if;
  if v_q.status = 'approved' then raise exception 'This quarter is already approved.' using errcode = 'P0001'; end if;
  if p_action in ('approve', 'unapprove', 'return', 'ask') and v_q.status <> 'review' then
    raise exception 'This quarter was returned for correction. Wait until it is closed again.' using errcode = 'P0001';
  end if;
  if p_action in ('approve', 'unapprove', 'ask') then
    select * into v_line from reports.commission_lines l where l.quarter = p_quarter and l.trader_id = p_trader;
    if not found then raise exception 'This person is not in this quarter.' using errcode = 'P0001'; end if;
  end if;
  if p_action in ('ask', 'answer', 'return') and length(v_body) not between 1 and 2000 then
    raise exception 'Write up to 2000 characters.' using errcode = 'P0001';
  end if;

  if p_action = 'approve' then
    -- Zatwierdza się to, co było na ekranie: nowe zamknięcie w międzyczasie zmienia closed_at.
    if (p_data ->> 'closedAt')::timestamptz is distinct from v_q.closed_at then
      raise exception 'The quarter was closed again in the meantime. Reload the page and check the new amounts.' using errcode = 'P0001';
    end if;
    if exists (select 1 from reports.commission_questions k where k.quarter = p_quarter and k.trader_id = p_trader and k.parent_id is null and k.resolved_at is null) then
      raise exception 'There are open questions about this trader. Mark them as resolved first.' using errcode = 'P0001';
    end if;
    if v_line.approved_at is null then
      update reports.commission_lines set approved_at = now(), approved_by = p_actor_name where quarter = p_quarter and trader_id = p_trader;
      insert into reports.commission_events (quarter, trader_id, action, actor) values (p_quarter, p_trader, 'approved', p_actor_name);
    end if;
    if not exists (select 1 from reports.commission_lines l where l.quarter = p_quarter and l.approved_at is null) then
      update reports.commission_quarters set status = 'approved', decided_at = now(), decided_by = p_actor_email, decision_note = null, decision_sent_at = null, decision_error = null where quarter = p_quarter;
      insert into reports.commission_events (quarter, action, actor) values (p_quarter, 'quarter-approved', p_actor_name);
      v_done := true;
    end if;
  elsif p_action = 'unapprove' then
    update reports.commission_lines set approved_at = null, approved_by = null where quarter = p_quarter and trader_id = p_trader;
    insert into reports.commission_events (quarter, trader_id, action, actor) values (p_quarter, p_trader, 'unapproved', p_actor_name);
  elsif p_action = 'return' then
    update reports.commission_quarters set status = 'returned', decided_at = now(), decided_by = p_actor_email, decision_note = v_body, decision_sent_at = null, decision_error = null where quarter = p_quarter;
    insert into reports.commission_events (quarter, action, actor, note) values (p_quarter, 'returned', p_actor_name, v_body);
  elsif p_action = 'ask' then
    insert into reports.commission_questions (quarter, trader_id, transaction_key, invoice_number, body, author_email, author_name)
    select p_quarter, p_trader, t ->> 'key', t ->> 'invoiceNumber', v_body, lower(p_actor_email), p_actor_name
    from (select 1) one left join jsonb_array_elements(v_line.transactions) t on t ->> 'key' = p_data ->> 'key' limit 1
    returning * into v_ask;
    -- Pytanie do zatwierdzonej już osoby cofa zatwierdzenie.
    update reports.commission_lines set approved_at = null, approved_by = null where quarter = p_quarter and trader_id = p_trader;
  elsif p_action in ('answer', 'resolve') then
    select * into v_ask from reports.commission_questions k where k.id = (p_data ->> 'id')::bigint and k.quarter = p_quarter and k.parent_id is null for update;
    if not found then raise exception 'This question does not exist.' using errcode = 'P0001'; end if;
    if v_ask.resolved_at is not null then raise exception 'This question is already resolved.' using errcode = 'P0001'; end if;
    if p_action = 'answer' then
      insert into reports.commission_questions (quarter, trader_id, parent_id, body, author_email, author_name)
      values (p_quarter, v_ask.trader_id, v_ask.id, v_body, lower(p_actor_email), p_actor_name);
    else
      update reports.commission_questions set resolved_at = now(), resolved_by = p_actor_name where id = v_ask.id;
    end if;
    select * into v_line from reports.commission_lines l where l.quarter = p_quarter and l.trader_id = v_ask.trader_id;
  else
    raise exception 'Unknown action.' using errcode = 'P0001';
  end if;
  return jsonb_build_object('quarterApproved', v_done, 'traderName', v_line.trader_name, 'questionId', v_ask.id, 'invoiceNumber', v_ask.invoice_number, 'askedBy', v_ask.author_email);
end $$;

-- Powiadomienie adminów o nowym zamknięciu (/api/daily): raz na każde zamknięcie.
create or replace function dashboard_api.commission_new_closures()
returns jsonb language sql security definer set search_path = '' as $$
  with u as (update reports.commission_quarters set notified_at = now() where status = 'review' and notified_at is null returning quarter)
  select coalesce(jsonb_agg(u.quarter order by u.quarter), '[]'::jsonb) from u
$$;

do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where
      (p.pronamespace = 'reports'::regnamespace and p.proname in ('f_quarter_end', 'f_commission_level', 'f_commission_transactions', 'f_commission_estimate', 'sync_commission_closures', 'commission_decisions_pending', 'commission_decision_sent', 'commission_decision_failed'))
      or (p.pronamespace = 'dashboard_api'::regnamespace and p.proname in ('commission_quarter', 'commission_trader', 'commission_act', 'commission_new_closures')) loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
