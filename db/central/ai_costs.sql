-- AI costs (moduł Intranetu /ai-costs, tylko admini, od 23.12.2026, prośba Pawła): kontrola wydatków na AI: zużycie
-- tokenów i dolary, budżety, prognoza końca miesiąca, alerty. Baza nutri-central-db (blbcudymvackpudywdyy), wspólna dla
-- dev i produkcji. Można uruchomić ponownie: niczego nie usuwa.
--
-- core.ai_usage    oficjalne zużycie Claude API z Claude Console (Usage and Cost Analytics API): dzień UTC × klucz ×
--                  model. Źródło prawdy o kwotach.
-- core.ai_calls    pojedyncze wywołania, które znamy dokładniej: workflowy n8n (z danych wykonań) i funkcje Intranetu.
--                  Koszt policzony z cennika (shared/aiPrices.ts), tylko do podziału na workflowy i funkcje.
-- core.ai_sources  nazwy i obszary: klucz API, workflow, funkcja.
-- core.ai_budgets  miesięczne limity w USD (area 'total' = całość).
-- core.ai_alerts   wysłane alerty; unikalny indeks pilnuje, że każdy idzie raz.
-- core.tools.ai    które narzędzia z Tool invoices to AI ('ai') albo infrastruktura AI ('infra').
--
-- Funkcje są w schemacie mailbox_api (jest już w Exposed schemas); woła je tylko serwer Intranetu kluczem secret.

create table if not exists core.ai_usage (
  day date not null,
  ref text not null,
  model text not null,
  input_tokens bigint not null default 0,
  cache_write_tokens bigint not null default 0,
  cache_read_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  requests bigint not null default 0,
  cost_usd numeric(14, 6) not null default 0,
  primary key (day, ref, model)
);

create table if not exists core.ai_calls (
  id text primary key,                          -- id odpowiedzi Claude (msg_…): to samo wywołanie liczy się raz
  source text not null check (source in ('n8n', 'intranet')),
  ref text not null,                            -- id workflow albo nazwa funkcji
  at timestamptz not null,
  model text not null,
  input_tokens bigint not null default 0,
  cache_write_tokens bigint not null default 0,
  cache_read_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  cost_usd numeric(14, 6) not null default 0
);
create index if not exists ai_calls_at_idx on core.ai_calls (at);

-- Wykonania n8n, które już przejrzeliśmy (też te bez wywołań Claude).
create table if not exists core.ai_scanned (
  execution_id bigint primary key,
  scanned_at timestamptz not null default now()
);

create table if not exists core.ai_sources (
  source text not null check (source in ('anthropic', 'n8n', 'intranet')),
  ref text not null,
  name text not null,
  area text not null,
  area_by text,                                 -- kto przypisał obszar ręcznie; null = z nazwy
  updated_at timestamptz not null default now(),
  primary key (source, ref)
);

create table if not exists core.ai_budgets (
  area text primary key,
  monthly_usd numeric(12, 2) not null check (monthly_usd > 0),
  updated_at timestamptz not null default now(),
  updated_by text
);

create table if not exists core.ai_alerts (
  id bigserial primary key,
  key text not null unique,                     -- np. 'spent:total:2027-01:80'
  kind text not null,
  area text not null,
  title text not null,
  body text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists core.ai_sync (
  source text primary key,
  attempted_at timestamptz,
  synced_at timestamptz,
  data_until timestamptz,                       -- do kiedy źródło ma dane
  error text
);

alter table core.tools add column if not exists ai text check (ai in ('ai', 'infra'));

alter table core.ai_usage enable row level security;
alter table core.ai_calls enable row level security;
alter table core.ai_scanned enable row level security;
alter table core.ai_sources enable row level security;
alter table core.ai_budgets enable row level security;
alter table core.ai_alerts enable row level security;
alter table core.ai_sync enable row level security;
revoke all on core.ai_usage, core.ai_calls, core.ai_scanned, core.ai_sources, core.ai_budgets, core.ai_alerts, core.ai_sync
  from public, anon, authenticated;

-- Wszystko, z czego serwer liczy stronę i alerty (shared/aiCosts.ts), od p_from.
create or replace function mailbox_api.ai_costs_data(p_from date)
returns jsonb language sql stable security definer set search_path = core, public as $$
  select jsonb_build_object(
    'usage', (select coalesce(jsonb_agg(jsonb_build_object('day', day, 'ref', ref, 'model', model, 'input', input_tokens, 'cacheWrite', cache_write_tokens,
        'cacheRead', cache_read_tokens, 'output', output_tokens, 'requests', requests, 'cost', cost_usd)), '[]')
      from core.ai_usage where day >= p_from),
    'calls', (select coalesce(jsonb_agg(to_jsonb(c)), '[]') from (
      select (at at time zone 'UTC')::date as day, source, ref, model, sum(input_tokens) as input, sum(cache_write_tokens) as "cacheWrite",
        sum(cache_read_tokens) as "cacheRead", sum(output_tokens) as output, count(*) as requests, sum(cost_usd) as cost
      from core.ai_calls where at >= p_from::timestamp at time zone 'UTC' group by 1, 2, 3, 4) c),
    'sources', (select coalesce(jsonb_agg(jsonb_build_object('source', source, 'ref', ref, 'name', name, 'area', area, 'manual', area_by is not null) order by name), '[]') from core.ai_sources),
    'budgets', (select coalesce(jsonb_object_agg(area, monthly_usd), '{}') from core.ai_budgets),
    'alerts', (select coalesce(jsonb_agg(to_jsonb(a)), '[]') from (
      select id, kind, area, title, body, created_at as "at" from core.ai_alerts order by created_at desc limit 30) a),
    'sync', (select coalesce(jsonb_agg(jsonb_build_object('source', source, 'attemptedAt', attempted_at, 'syncedAt', synced_at, 'dataUntil', data_until, 'error', error)), '[]') from core.ai_sync),
    'tools', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'account', account, 'cycle', cycle, 'active', active, 'group', ai) order by name, account), '[]') from core.tools),
    -- Faktury w walucie oryginału i w USD po kursie z dnia faktury (albo najbliższym, jaki mamy). Doładowania Claude API
    -- to faktury Anthropic w USD (subskrypcje są w EUR i PLN): to przedpłata za zużycie, które liczymy osobno.
    'invoices', (select coalesce(jsonb_agg(jsonb_build_object('toolId', i.tool_id, 'month', to_char(i.month, 'YYYY-MM'), 'issuedOn', i.issued_on,
        'amount', i.amount, 'currency', i.currency, 'usd', round(i.amount * r.rate, 2),
        'credits', t.name = 'Anthropic' and i.currency = 'USD')), '[]')
      from core.tool_invoices i
      join core.tools t on t.id = i.tool_id and t.ai is not null
      cross join lateral (select case when i.currency = 'USD' then 1 else (
        select f.eur_per_unit / u.eur_per_unit
        from core.fx_rates f join core.fx_rates u on u.rate_date = f.rate_date and u.currency = 'USD'
        where f.currency = i.currency
        order by abs(f.rate_date - coalesce(i.issued_on, i.month)) limit 1) end as rate) r
      where i.hidden_at is null and i.amount is not null and i.month >= p_from))
$$;

-- Zużycie z Claude Console: cały zakres dni na nowo (wartości potrafią się zmienić po czasie).
create or replace function mailbox_api.ai_usage_save(p_from date, p_to date, p_rows jsonb)
returns int language plpgsql security definer set search_path = core, public as $$
declare n int;
begin
  delete from core.ai_usage where day >= p_from and day < p_to;
  insert into core.ai_usage (day, ref, model, input_tokens, cache_write_tokens, cache_read_tokens, output_tokens, requests, cost_usd)
  select day, ref, model, input, "cacheWrite", "cacheRead", output, requests, cost
  from jsonb_to_recordset(p_rows) as r(day date, ref text, model text, input bigint, "cacheWrite" bigint, "cacheRead" bigint, output bigint, requests bigint, cost numeric)
  where day >= p_from and day < p_to;
  get diagnostics n = row_count;
  return n;
end $$;

-- Pojedyncze wywołania i przejrzane wykonania n8n; powtórzone wywołanie nie liczy się drugi raz.
create or replace function mailbox_api.ai_calls_save(p_rows jsonb, p_scanned bigint[] default '{}')
returns int language plpgsql security definer set search_path = core, public as $$
declare n int;
begin
  insert into core.ai_calls (id, source, ref, at, model, input_tokens, cache_write_tokens, cache_read_tokens, output_tokens, cost_usd)
  select id, source, ref, at, model, input, "cacheWrite", "cacheRead", output, cost
  from jsonb_to_recordset(p_rows) as r(id text, source text, ref text, at timestamptz, model text, input bigint, "cacheWrite" bigint, "cacheRead" bigint, output bigint, cost numeric)
  on conflict (id) do nothing;
  get diagnostics n = row_count;
  insert into core.ai_scanned (execution_id) select unnest(p_scanned) on conflict do nothing;
  return n;
end $$;

create or replace function mailbox_api.ai_unscanned(p_ids bigint[])
returns bigint[] language sql stable security definer set search_path = core, public as $$
  select coalesce(array_agg(i), '{}') from unnest(p_ids) i where not exists (select 1 from core.ai_scanned s where s.execution_id = i)
$$;

-- Nazwy kluczy, workflowów i funkcji; obszar przypisany ręcznie zostaje.
create or replace function mailbox_api.ai_sources_save(p_rows jsonb)
returns void language sql security definer set search_path = core, public as $$
  insert into core.ai_sources (source, ref, name, area)
  select source, ref, left(name, 200), area from jsonb_to_recordset(p_rows) as r(source text, ref text, name text, area text)
  on conflict (source, ref) do update set name = excluded.name,
    area = case when core.ai_sources.area_by is null then excluded.area else core.ai_sources.area end, updated_at = now()
$$;

create or replace function mailbox_api.ai_source_area(p_source text, p_ref text, p_area text, p_actor text)
returns void language sql security definer set search_path = core, public as $$
  update core.ai_sources set area = p_area, area_by = p_actor, updated_at = now() where source = p_source and ref = p_ref
$$;

create or replace function mailbox_api.ai_tool_group(p_id bigint, p_group text, p_actor text)
returns void language sql security definer set search_path = core, public as $$
  update core.tools set ai = p_group, updated_by = p_actor where id = p_id
$$;

-- Limity: { area: kwota | null }; null usuwa limit.
create or replace function mailbox_api.ai_budgets_save(p_budgets jsonb, p_actor text)
returns void language plpgsql security definer set search_path = core, public as $$
begin
  delete from core.ai_budgets b where p_budgets ? b.area and p_budgets -> b.area = 'null'::jsonb;
  insert into core.ai_budgets (area, monthly_usd, updated_by)
  select key, value::numeric, p_actor from jsonb_each_text(p_budgets) where value is not null
  on conflict (area) do update set monthly_usd = excluded.monthly_usd, updated_at = now(), updated_by = excluded.updated_by;
end $$;

-- Zapisuje alerty i zwraca klucze tylko tych, których jeszcze nie było.
create or replace function mailbox_api.ai_alerts_save(p_rows jsonb)
returns jsonb language sql security definer set search_path = core, public as $$
  with added as (
    insert into core.ai_alerts (key, kind, area, title, body)
    select key, kind, area, title, coalesce(body, '') from jsonb_to_recordset(p_rows) as r(key text, kind text, area text, title text, body text)
    on conflict (key) do nothing returning key)
  select coalesce(jsonb_agg(key), '[]') from added
$$;

-- Rezerwuje synchronizację: false, gdy ktoś zaczął ją mniej niż p_minutes temu.
create or replace function mailbox_api.ai_sync_start(p_source text, p_minutes int)
returns boolean language plpgsql security definer set search_path = core, public as $$
begin
  insert into core.ai_sync (source, attempted_at) values (p_source, now())
  on conflict (source) do update set attempted_at = now()
  where core.ai_sync.attempted_at is null or core.ai_sync.attempted_at < now() - make_interval(mins => p_minutes);
  return found;
end $$;

create or replace function mailbox_api.ai_sync_done(p_source text, p_until timestamptz, p_error text)
returns void language sql security definer set search_path = core, public as $$
  update core.ai_sync set error = left(p_error, 300),
    synced_at = case when p_error is null then now() else synced_at end,
    data_until = case when p_error is null then coalesce(p_until, data_until) else data_until end
  where source = p_source
$$;

revoke all on function mailbox_api.ai_costs_data(date), mailbox_api.ai_usage_save(date, date, jsonb), mailbox_api.ai_calls_save(jsonb, bigint[]),
  mailbox_api.ai_unscanned(bigint[]), mailbox_api.ai_sources_save(jsonb), mailbox_api.ai_source_area(text, text, text, text),
  mailbox_api.ai_tool_group(bigint, text, text), mailbox_api.ai_budgets_save(jsonb, text), mailbox_api.ai_alerts_save(jsonb),
  mailbox_api.ai_sync_start(text, int), mailbox_api.ai_sync_done(text, timestamptz, text) from public, anon, authenticated;
grant execute on function mailbox_api.ai_costs_data(date), mailbox_api.ai_usage_save(date, date, jsonb), mailbox_api.ai_calls_save(jsonb, bigint[]),
  mailbox_api.ai_unscanned(bigint[]), mailbox_api.ai_sources_save(jsonb), mailbox_api.ai_source_area(text, text, text, text),
  mailbox_api.ai_tool_group(bigint, text, text), mailbox_api.ai_budgets_save(jsonb, text), mailbox_api.ai_alerts_save(jsonb),
  mailbox_api.ai_sync_start(text, int), mailbox_api.ai_sync_done(text, timestamptz, text) to service_role;

notify pgrst, 'reload schema';
