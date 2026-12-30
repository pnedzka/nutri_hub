-- Sales performance → Settings: standardy stanowisk 2027 (arkusz właściciela, 3.12.2026; wartości tylko w bazie, nie w repo).
-- Każde stanowisko ma: telefony dziennie, spotkania osobiste ALBO wideo w miesiącu, aktywnych klientów
-- i transakcje na kwartał, pensję podstawową i premię za aktywność (PLN miesięcznie), break even (EUR na kwartał),
-- cel kwartalny (EUR) i dwa progi prowizji (% przy wyniku >= 100% celu i % poniżej). Kwoty celów z arkusza były tylko
-- przykładem (decyzja właściciela), więc pola zostają puste. Kurs EUR→PLN do wynagrodzenia: reports.settings eur_pln_rate.
--
-- Wynik = suma marż z kontraktów sprzedaży (do celu liczy się tylko sprzedaż). Wzór (shared/salesPay.ts): prowizja EUR = max(0, wynik − break even) × % / 100, gdzie % = pełny przy wyniku >= celu,
-- inaczej obniżony (dla każdego wyniku, także poniżej 80% i powyżej 120%); kwartał PLN = prowizja × kurs +
-- (pensja + premia) × 3.
--
-- Zmiana jest zgodna wstecz: stare kolumny (calls_target, meetings_target, salary_cost_eur_q, org_cost_eur_q,
-- activity_bonus_eur) zostają, a zapis poziomów zmienia tylko pola, które przyszły w żądaniu.
-- Baza nutri-central-db jest wspólna dla dev i produkcji. Zastosowane przez MCP 3.12.2026 (migracja reports_pay_standards).

alter table reports.ict_levels
  add column if not exists calls_per_day int,
  add column if not exists meetings_in_person int,
  add column if not exists meetings_video int,
  add column if not exists active_customers_q int,
  add column if not exists transactions_q int,
  add column if not exists base_salary_pln numeric,
  add column if not exists activity_bonus_pln numeric,
  add column if not exists break_even_eur_q numeric,
  add column if not exists target_eur_q numeric,
  add column if not exists commission_pct numeric,
  add column if not exists commission_pct_reduced numeric;

-- Własna pensja handlowca (PLN miesięcznie, zamiast stawki stanowiska); wszystko o wynagrodzeniach jest w PLN
-- (decyzja właściciela 3.12.2026). Stara kolumna salary_cost_eur_q zostaje nieużywana.
alter table reports.traders add column if not exists base_salary_pln numeric;

insert into reports.settings (key, value, updated_by)
values ('eur_pln_rate', to_jsonb(4.3), 'arkusz standardów 2027 (3.12.2026)')
on conflict (key) do nothing;

create or replace function dashboard_api.sales_settings()
returns jsonb
language sql stable security definer set search_path = '' as $$
  with months as (
    select (date_trunc('month', now() at time zone 'Europe/Warsaw') + make_interval(months => g))::date as month
    from generate_series(-1, 3) g
  )
  select jsonb_build_object(
    'levels', (select coalesce(jsonb_agg(jsonb_build_object(
        'level', l.level, 'calls_target', l.calls_target, 'meetings_target', l.meetings_target,
        'salary_cost_eur_q', l.salary_cost_eur_q, 'org_cost_eur_q', l.org_cost_eur_q,
        'zero_level_eur_q', l.zero_level_eur_q, 'activity_bonus_eur', l.activity_bonus_eur,
        'calls_per_day', l.calls_per_day, 'meetings_in_person', l.meetings_in_person, 'meetings_video', l.meetings_video,
        'active_customers_q', l.active_customers_q, 'transactions_q', l.transactions_q,
        'base_salary_pln', l.base_salary_pln, 'activity_bonus_pln', l.activity_bonus_pln,
        'break_even_eur_q', l.break_even_eur_q, 'target_eur_q', l.target_eur_q,
        'commission_pct', l.commission_pct, 'commission_pct_reduced', l.commission_pct_reduced,
        'updated_at', l.updated_at, 'updated_by', l.updated_by) order by l.sort), '[]') from reports.ict_levels l),
    'traders', (select coalesce(jsonb_agg(jsonb_build_object(
        'employee_id', t.employee_id, 'full_name', e.full_name, 'email', e.email::text, 'active', e.is_active,
        'in_ranking', t.in_ranking, 'ict_level', t.ict_level, 'level_since', t.level_since,
        'salary_cost_eur_q', t.salary_cost_eur_q, 'base_salary_pln', t.base_salary_pln) order by t.in_ranking desc, e.full_name), '[]')
      from reports.traders t join core.employees e on e.id = t.employee_id),
    'months', (select jsonb_agg(m.month order by m.month) from months m),
    'targets', (select coalesce(jsonb_agg(jsonb_build_object('employee_id', g.employee_id, 'month', g.month, 'target_eur', g.target_eur)), '[]')
      from reports.targets g join months m on m.month = g.month),
    'alerts', (select coalesce(jsonb_agg(jsonb_build_object('code', r.code, 'threshold', r.threshold, 'unit', r.unit, 'is_active', r.is_active) order by r.code), '[]')
      from reports.alert_rules r),
    'general', (select coalesce(jsonb_object_agg(s.key, s.value), '{}') from reports.settings s)
  )
$$;

-- Jedno pole liczbowe poziomu: zmienia się tylko, gdy przyszło w żądaniu (zgodność ze starszym ekranem).
create or replace function dashboard_api.level_amount(x jsonb, key text, what text, current_value numeric, max_value numeric default null)
returns numeric
language plpgsql immutable set search_path = '' as $$
declare n numeric;
begin
  if not (x ? key) then return current_value; end if;
  n := dashboard_api.settings_amount(x->key, what);
  if max_value is not null and n > max_value then
    raise exception using errcode = 'P0001', message = format('%s must be between 0 and %s.', what, max_value);
  end if;
  return n;
end $$;

create or replace function dashboard_api.sales_settings_save(p_section text, p_data jsonb, p_actor text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  x jsonb;
  v_month date;
  v_level text;
  v_minsec numeric;
  v_rate numeric;
  v_pct numeric;
begin
  if p_section = 'levels' then
    for x in select * from jsonb_array_elements(coalesce(p_data, '[]')) loop
      update reports.ict_levels l set
        calls_target = dashboard_api.level_amount(x, 'calls_target', 'Calls per month', l.calls_target)::int,
        meetings_target = dashboard_api.level_amount(x, 'meetings_target', 'Meetings per month', l.meetings_target)::int,
        salary_cost_eur_q = dashboard_api.level_amount(x, 'salary_cost_eur_q', 'Salary per quarter', l.salary_cost_eur_q),
        org_cost_eur_q = dashboard_api.level_amount(x, 'org_cost_eur_q', 'Running costs per quarter', l.org_cost_eur_q),
        activity_bonus_eur = dashboard_api.level_amount(x, 'activity_bonus_eur', 'Activity bonus', l.activity_bonus_eur),
        calls_per_day = dashboard_api.level_amount(x, 'calls_per_day', 'Calls per day', l.calls_per_day, 1000)::int,
        meetings_in_person = dashboard_api.level_amount(x, 'meetings_in_person', 'Meetings in person per month', l.meetings_in_person, 1000)::int,
        meetings_video = dashboard_api.level_amount(x, 'meetings_video', 'Video calls per month', l.meetings_video, 1000)::int,
        active_customers_q = dashboard_api.level_amount(x, 'active_customers_q', 'Active customers per quarter', l.active_customers_q, 100000)::int,
        transactions_q = dashboard_api.level_amount(x, 'transactions_q', 'Transactions per quarter', l.transactions_q, 100000)::int,
        base_salary_pln = dashboard_api.level_amount(x, 'base_salary_pln', 'Base salary', l.base_salary_pln),
        activity_bonus_pln = dashboard_api.level_amount(x, 'activity_bonus_pln', 'Activity bonus', l.activity_bonus_pln),
        break_even_eur_q = dashboard_api.level_amount(x, 'break_even_eur_q', 'Break-even per quarter', l.break_even_eur_q),
        target_eur_q = dashboard_api.level_amount(x, 'target_eur_q', 'Target per quarter', l.target_eur_q),
        commission_pct = dashboard_api.level_amount(x, 'commission_pct', 'Commission at or above target', l.commission_pct, 100),
        commission_pct_reduced = dashboard_api.level_amount(x, 'commission_pct_reduced', 'Commission below target', l.commission_pct_reduced, 100),
        updated_at = now(), updated_by = p_actor
      where l.level = x->>'level';
      if not found then raise exception using errcode = 'P0001', message = format('Unknown ICT level: %s.', x->>'level'); end if;
    end loop;

  elsif p_section = 'traders' then
    for x in select * from jsonb_array_elements(coalesce(p_data, '[]')) loop
      v_level := nullif(trim(coalesce(x->>'ict_level', '')), '');
      if v_level is not null and not exists (select 1 from reports.ict_levels where level = v_level) then
        raise exception using errcode = 'P0001', message = format('Unknown ICT level: %s.', v_level);
      end if;
      update reports.traders t set
        in_ranking = coalesce((x->>'in_ranking')::boolean, t.in_ranking),
        level_since = case
          when nullif(x->>'level_since', '') is not null then (x->>'level_since')::date
          when v_level is distinct from t.ict_level then current_date
          else t.level_since end,
        ict_level = v_level,
        salary_cost_eur_q = dashboard_api.level_amount(x, 'salary_cost_eur_q', 'Salary per quarter', t.salary_cost_eur_q),
        base_salary_pln = dashboard_api.level_amount(x, 'base_salary_pln', 'Own base salary', t.base_salary_pln),
        updated_at = now(), updated_by = p_actor
      where t.employee_id = (x->>'employee_id')::bigint;
      if not found then raise exception using errcode = 'P0001', message = 'Unknown trader.'; end if;
    end loop;

  elsif p_section = 'targets' then
    v_month := (p_data->>'month')::date;
    if v_month is null or v_month <> date_trunc('month', v_month)::date then
      raise exception using errcode = 'P0001', message = 'Choose a month.';
    end if;
    for x in select * from jsonb_array_elements(coalesce(p_data->'targets', '[]')) loop
      if dashboard_api.settings_amount(x->'target_eur', 'Target') is null then
        delete from reports.targets where employee_id = (x->>'employee_id')::bigint and month = v_month;
      else
        insert into reports.targets (employee_id, month, target_eur, updated_at, updated_by)
        values ((x->>'employee_id')::bigint, v_month, dashboard_api.settings_amount(x->'target_eur', 'Target'), now(), p_actor)
        on conflict (employee_id, month) do update set target_eur = excluded.target_eur, updated_at = now(), updated_by = p_actor;
      end if;
    end loop;

  elsif p_section = 'alerts' then
    for x in select * from jsonb_array_elements(coalesce(p_data, '[]')) loop
      if dashboard_api.settings_amount(x->'threshold', 'Alert threshold') is null then
        raise exception using errcode = 'P0001', message = 'Every alert needs a threshold.';
      end if;
      update reports.alert_rules r set
        threshold = dashboard_api.settings_amount(x->'threshold', 'Alert threshold'),
        is_active = coalesce((x->>'is_active')::boolean, r.is_active),
        updated_at = now(), updated_by = p_actor
      where r.code = x->>'code';
      if not found then raise exception using errcode = 'P0001', message = format('Unknown alert: %s.', x->>'code'); end if;
    end loop;

  elsif p_section = 'general' then
    if p_data ? 'auto_publish_trader_comment' then
      update reports.settings set value = to_jsonb(coalesce((p_data->>'auto_publish_trader_comment')::boolean, false)), updated_at = now(), updated_by = p_actor
      where key = 'auto_publish_trader_comment';
    end if;
    if p_data ? 'meetings_individual_only' then
      update reports.settings set value = to_jsonb(coalesce((p_data->>'meetings_individual_only')::boolean, true)), updated_at = now(), updated_by = p_actor
      where key = 'meetings_individual_only';
    end if;
    if p_data ? 'min_call_seconds' then
      v_minsec := dashboard_api.settings_amount(p_data->'min_call_seconds', 'Minimum call length');
      if v_minsec is null or v_minsec > 3600 then raise exception using errcode = 'P0001', message = 'Minimum call length must be 0–3600 seconds.'; end if;
      update reports.settings set value = to_jsonb(round(v_minsec)::int), updated_at = now(), updated_by = p_actor
      where key = 'min_call_seconds';
    end if;
    if p_data ? 'eur_pln_rate' then
      v_rate := dashboard_api.settings_amount(p_data->'eur_pln_rate', 'EUR to PLN rate');
      if v_rate is null or v_rate <= 0 or v_rate > 100 then raise exception using errcode = 'P0001', message = 'EUR to PLN rate must be between 0 and 100.'; end if;
      insert into reports.settings (key, value, updated_at, updated_by) values ('eur_pln_rate', to_jsonb(v_rate), now(), p_actor)
      on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = p_actor;
    end if;
    -- Commission on the purchase side, % of the margin (db/central/sales_break_even.sql, 5.12.2026).
    if p_data ? 'purchase_commission_pct' then
      v_pct := dashboard_api.settings_amount(p_data->'purchase_commission_pct', 'Purchase commission');
      if v_pct is null or v_pct > 100 then raise exception using errcode = 'P0001', message = 'Purchase commission must be 0–100%.'; end if;
      insert into reports.settings (key, value, updated_at, updated_by) values ('purchase_commission_pct', to_jsonb(v_pct), now(), p_actor)
      on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = p_actor;
    end if;
    -- The part of the purchase margin that counts towards the buyer's result (db/central/sales_break_even.sql, 30.12.2026).
    if p_data ? 'purchase_weight_pct' then
      v_pct := dashboard_api.settings_amount(p_data->'purchase_weight_pct', 'Counted purchase margin');
      if v_pct is null or v_pct > 100 then raise exception using errcode = 'P0001', message = 'Counted purchase margin must be 0–100%.'; end if;
      insert into reports.settings (key, value, updated_at, updated_by) values ('purchase_weight_pct', to_jsonb(v_pct), now(), p_actor)
      on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = p_actor;
    end if;

  else
    raise exception using errcode = 'P0001', message = 'Unknown settings section.';
  end if;

  return dashboard_api.sales_settings();
end $$;

revoke all on function dashboard_api.sales_settings() from public, anon, authenticated;
revoke all on function dashboard_api.level_amount(jsonb, text, text, numeric, numeric) from public, anon, authenticated;
revoke all on function dashboard_api.sales_settings_save(text, jsonb, text) from public, anon, authenticated;
grant execute on function dashboard_api.sales_settings() to service_role;
grant execute on function dashboard_api.level_amount(jsonb, text, text, numeric, numeric) to service_role;
grant execute on function dashboard_api.sales_settings_save(text, jsonb, text) to service_role;
