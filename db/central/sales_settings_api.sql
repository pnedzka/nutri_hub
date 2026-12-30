-- Sales performance → Settings (admini) i poziom ICT w User management: odczyt i zapis ustawień raportów w bazie
-- nutri-central-db (blbcudymvackpudywdyy), schemat reports. Funkcje w dashboard_api (już wystawionym w Data API),
-- wołane tylko przez serwer Intranetu kluczem secret. Baza jest wspólna dla dev i produkcji: zapis z dev zmienia te
-- same ustawienia co produkcja.
--
-- Zastosowane przez MCP 3.12.2026 (migracja reports_settings_api).

alter table reports.traders add column if not exists updated_by text;
alter table reports.ict_levels add column if not exists updated_by text;
alter table reports.targets add column if not exists updated_at timestamptz not null default now();
alter table reports.targets add column if not exists updated_by text;
alter table reports.alert_rules add column if not exists updated_at timestamptz not null default now();
alter table reports.alert_rules add column if not exists updated_by text;
alter table reports.settings add column if not exists updated_by text;

-- Wszystko, co pokazuje zakładka Settings: poziomy ICT, handlowcy, cele (poprzedni miesiąc i 4 kolejne), progi alertów
-- i ustawienia ogólne.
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
        'updated_at', l.updated_at, 'updated_by', l.updated_by) order by l.sort), '[]') from reports.ict_levels l),
    'traders', (select coalesce(jsonb_agg(jsonb_build_object(
        'employee_id', t.employee_id, 'full_name', e.full_name, 'email', e.email::text, 'active', e.is_active,
        'in_ranking', t.in_ranking, 'ict_level', t.ict_level, 'level_since', t.level_since,
        'salary_cost_eur_q', t.salary_cost_eur_q) order by t.in_ranking desc, e.full_name), '[]')
      from reports.traders t join core.employees e on e.id = t.employee_id),
    'months', (select jsonb_agg(m.month order by m.month) from months m),
    'targets', (select coalesce(jsonb_agg(jsonb_build_object('employee_id', g.employee_id, 'month', g.month, 'target_eur', g.target_eur)), '[]')
      from reports.targets g join months m on m.month = g.month),
    'alerts', (select coalesce(jsonb_agg(jsonb_build_object('code', r.code, 'threshold', r.threshold, 'unit', r.unit, 'is_active', r.is_active) order by r.code), '[]')
      from reports.alert_rules r),
    'general', (select coalesce(jsonb_object_agg(s.key, s.value), '{}') from reports.settings s)
  )
$$;

-- Liczba >= 0 albo null (puste pole); inaczej błąd z czytelnym komunikatem.
create or replace function dashboard_api.settings_amount(v jsonb, what text)
returns numeric
language plpgsql immutable set search_path = '' as $$
declare n numeric;
begin
  if v is null or jsonb_typeof(v) = 'null' or (jsonb_typeof(v) = 'string' and trim(v #>> '{}') = '') then return null; end if;
  begin
    n := (v #>> '{}')::numeric;
  exception when others then
    raise exception using errcode = 'P0001', message = format('%s must be a number.', what);
  end;
  if n < 0 or n > 100000000 then raise exception using errcode = 'P0001', message = format('%s must be between 0 and 100,000,000.', what); end if;
  return n;
end $$;

-- Zapis jednej sekcji zakładki Settings. p_actor = e-mail admina (do updated_by).
create or replace function dashboard_api.sales_settings_save(p_section text, p_data jsonb, p_actor text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  x jsonb;
  v_month date;
  v_level text;
  v_minsec numeric;
begin
  if p_section = 'levels' then
    for x in select * from jsonb_array_elements(coalesce(p_data, '[]')) loop
      update reports.ict_levels l set
        calls_target = dashboard_api.settings_amount(x->'calls_target', 'Calls per month')::int,
        meetings_target = dashboard_api.settings_amount(x->'meetings_target', 'Meetings per month')::int,
        salary_cost_eur_q = dashboard_api.settings_amount(x->'salary_cost_eur_q', 'Salary per quarter'),
        org_cost_eur_q = dashboard_api.settings_amount(x->'org_cost_eur_q', 'Running costs per quarter'),
        activity_bonus_eur = dashboard_api.settings_amount(x->'activity_bonus_eur', 'Activity bonus'),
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
        salary_cost_eur_q = dashboard_api.settings_amount(x->'salary_cost_eur_q', 'Salary per quarter'),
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

  else
    raise exception using errcode = 'P0001', message = 'Unknown settings section.';
  end if;

  return dashboard_api.sales_settings();
end $$;

-- Poziomy ICT po e-mailu (User management: lista kont i Edit).
create or replace function dashboard_api.trader_levels()
returns table (email text, employee_id bigint, ict_level text, level_since date, in_ranking boolean)
language sql stable security definer set search_path = '' as $$
  select lower(e.email::text), e.id, t.ict_level, t.level_since, t.in_ranking
  from core.employees e join reports.traders t on t.employee_id = e.id
  where e.email is not null
$$;

-- Poziom ICT osoby z User management (przy tworzeniu konta i w Edit). Osobę, której nie ma jeszcze w core.employees,
-- dopisuje (nowy handlowiec), a handlowca z poziomem dodaje do rankingu. p_level = null zdejmuje poziom.
create or replace function dashboard_api.set_trader_level(p_email text, p_full_name text, p_level text, p_actor text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  v_level text := nullif(trim(coalesce(p_level, '')), '');
  v_id bigint;
  v_created boolean := false;
begin
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception using errcode = 'P0001', message = 'Invalid e-mail address.'; end if;
  if v_level is not null and not exists (select 1 from reports.ict_levels where level = v_level) then
    raise exception using errcode = 'P0001', message = format('Unknown ICT level: %s.', v_level);
  end if;
  select id into v_id from core.employees where lower(email::text) = v_email order by is_active desc, id limit 1;
  if v_id is null then
    if v_level is null then return jsonb_build_object('employeeId', null, 'level', null, 'created', false); end if;
    insert into core.employees (full_name, email, department, is_active)
    values (coalesce(nullif(trim(p_full_name), ''), v_email), v_email, 'sales', true)
    returning id into v_id;
    v_created := true;
  end if;
  insert into reports.traders (employee_id, in_ranking, ict_level, level_since, updated_at, updated_by)
  values (v_id, v_level is not null and v_level <> 'Purchase Manager', v_level, case when v_level is null then null else current_date end, now(), p_actor)
  on conflict (employee_id) do update set
    ict_level = excluded.ict_level,
    level_since = case when excluded.ict_level is distinct from reports.traders.ict_level then excluded.level_since else reports.traders.level_since end,
    updated_at = now(), updated_by = p_actor;
  return jsonb_build_object('employeeId', v_id, 'level', v_level, 'created', v_created);
end $$;

revoke all on function dashboard_api.sales_settings() from public, anon, authenticated;
revoke all on function dashboard_api.settings_amount(jsonb, text) from public, anon, authenticated;
revoke all on function dashboard_api.sales_settings_save(text, jsonb, text) from public, anon, authenticated;
revoke all on function dashboard_api.trader_levels() from public, anon, authenticated;
revoke all on function dashboard_api.set_trader_level(text, text, text, text) from public, anon, authenticated;
grant execute on function dashboard_api.sales_settings() to service_role;
grant execute on function dashboard_api.settings_amount(jsonb, text) to service_role;
grant execute on function dashboard_api.sales_settings_save(text, jsonb, text) to service_role;
grant execute on function dashboard_api.trader_levels() to service_role;
grant execute on function dashboard_api.set_trader_level(text, text, text, text) to service_role;

-- Czwarte stanowisko (decyzja właściciela 3.12.2026, migracja reports_level_bdm).
insert into reports.ict_levels (level, sort, activity_period, result_period, updated_by)
values ('Business Development Manager', 4, 'month', 'quarter', 'p.nedzka@nutripartners.co (decyzja 3.12.2026)')
on conflict (level) do nothing;
