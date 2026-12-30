-- Regulatory status, część 8: pilnowanie zmian w prawie UE i PL (30.12.2026, decyzja Pawła „Oceny i pilnowanie przepisów”).
-- Baza nutri-central-db (blbcudymvackpudywdyy), po regulatory_quality.sql. Można uruchomić ponownie.
-- n8n „Central DB - Novel food law watch” (poniedziałek 6:45) pyta EUR-Lex (Cellar) o akty zmieniające
-- rozp. (WE) 1925/2006 i (UE) 2017/2470, a API Sejmu o zmiany Dz.U. 2024 poz. 420; Claude Haiku czyta nowe akty.
-- Status ustala automat (decyzja z 11.12.2026): wpisy z aktu trafiają od razu do core.reg_items (kod LAW_<akt>_<n>),
-- a wyzwalacz reg_requeue kieruje do ponownej oceny tylko produkty, których mogą dotyczyć.

create table if not exists raw.law_acts (
  act_id text primary key,                 -- CELEX (32026R2761) albo ELI (DU/2026/371)
  system text not null check (system in ('eu','pl')),
  base_act text not null,                  -- 32006R1925 | 32017R2470 | DU/2024/420
  title text,
  act_date date,
  url text,
  effective_from date,
  summary text,
  substances jsonb not null default '[]',  -- [{name, aliases, part, effect, note}]
  needs_check boolean not null default false, -- skreślenie albo uchylenie: automat nie usuwa wpisów
  item_ids bigint[] not null default '{}',
  detected_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  read_at timestamptz,
  notified_at timestamptz
);
alter table raw.law_acts enable row level security;
revoke all on raw.law_acts from anon, authenticated;

-- Zmiany w katalogu UE też mają powiadomienie; dotychczasowe uznajemy za znane.
alter table raw.nf_changes add column if not exists notified_at timestamptz;
update raw.nf_changes set notified_at = now() where notified_at is null and detected_at < '2026-12-31';

-- Zapisuje listę aktów (co tydzień cała) i zwraca te, których Claude jeszcze nie przeczytał.
create or replace function raw.law_ingest(p_acts jsonb)
returns table (act_id text, system text, base_act text, title text, act_date date)
language plpgsql security invoker set search_path = '' as $$
#variable_conflict use_column
begin
  insert into raw.law_acts as t (act_id, system, base_act, title, act_date, url)
  select distinct on (a->>'act_id') a->>'act_id', a->>'system', a->>'base_act', a->>'title', nullif(a->>'act_date', '')::date, a->>'url'
  from jsonb_array_elements(p_acts) a
  where coalesce(a->>'act_id', '') <> ''
  on conflict (act_id) do update set last_seen_at = now(), title = coalesce(excluded.title, t.title),
    act_date = coalesce(excluded.act_date, t.act_date), url = coalesce(t.url, excluded.url);
  return query select l.act_id, l.system, l.base_act, l.title, l.act_date
    from raw.law_acts l where l.read_at is null order by l.act_date desc nulls last limit 25;
end;
$$;

create or replace function core.law_name(p_act text)
returns text language sql immutable set search_path = '' as $$
  select case when p_act ~ '^3\d{4}R\d+$' then 'Reg. (EU) ' || substr(p_act, 2, 4) || '/' || ltrim(substr(p_act, 7), '0')
              when p_act ~ '^DU/\d+/\d+$' then 'Dz.U. ' || split_part(p_act, '/', 2) || ' poz. ' || split_part(p_act, '/', 3)
              else p_act end;
$$;

-- Zapisuje odczyt jednego aktu: {summary, effective_from, substances: [{name, aliases, part, effect, note}]}
-- effect: banned | restricted | under_scrutiny | authorised | removed | other
create or replace function raw.law_save(p_act_id text, p jsonb)
returns int language plpgsql security invoker set search_path = '' as $$
declare v_act raw.law_acts; s jsonb; v_n int := 0; v_id bigint; v_ids bigint[] := '{}'; v_status text; v_from date; v_check boolean := false;
begin
  select * into v_act from raw.law_acts where act_id = p_act_id;
  if not found then raise exception 'law_save: nieznany akt %', p_act_id; end if;
  if coalesce(p->>'effective_from', '') ~ '^\d{4}-\d{2}-\d{2}$' then v_from := (p->>'effective_from')::date; end if;
  for s in select * from jsonb_array_elements(coalesce(p->'substances', '[]')) loop
    v_n := v_n + 1;
    v_status := case s->>'effect' when 'banned' then 'forbidden' when 'restricted' then 'conditional'
                  when 'under_scrutiny' then 'pending' when 'authorised' then 'conditional' end;
    if s->>'effect' = 'removed' then v_check := true; end if;
    continue when v_status is null or length(trim(coalesce(s->>'name', ''))) < 3;
    insert into core.reg_items as t (source, source_code, substance, part, status, scope_note, source_status, legal_basis, aliases, url, updated_at)
    values (case v_act.base_act when '32006R1925' then 'eu_annex3' when '32017R2470' then 'eu_union_list' else 'pl_national' end,
            'LAW_' || p_act_id || '_' || v_n, left(trim(s->>'name'), 300), left(trim(coalesce(s->>'part', '')), 100), v_status,
            left(concat_ws('; ', nullif(trim(s->>'note'), ''), 'applies from ' || to_char(v_from, 'FMDD Mon YYYY')), 1000),
            'LAW', core.law_name(p_act_id) || ' amending ' || case v_act.base_act when '32006R1925' then 'Reg. (EC) 1925/2006 Annex III'
              when '32017R2470' then 'Reg. (EU) 2017/2470 (Union list)' else 'Dz.U. 2024 poz. 420' end,
            coalesce((select array_agg(left(a, 200)) from jsonb_array_elements_text(coalesce(s->'aliases', '[]')) a where length(trim(a)) >= 3), '{}'),
            v_act.url, now())
    on conflict (source, source_code, part) do update set substance = excluded.substance, status = excluded.status,
      scope_note = excluded.scope_note, aliases = excluded.aliases, legal_basis = excluded.legal_basis, updated_at = now()
    returning t.id into v_id;
    v_ids := v_ids || v_id;
  end loop;
  update raw.law_acts set summary = left(p->>'summary', 1000), substances = coalesce(p->'substances', '[]'),
    effective_from = v_from, needs_check = v_check, item_ids = v_ids, read_at = now()
  where act_id = p_act_id;
  return cardinality(v_ids);
end;
$$;

-- Produkty dopasowane do podanych wpisów, ze statusem i liczbą sprzedanych kontraktów z 12 miesięcy
create or replace function core.law_products(p_items bigint[])
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('productId', v.product_id, 'product', v.canonical_name, 'status', v.status,
      'sold12m', (select count(distinct coalesce(d.contract_id, d.id::text)) from core.deals d
                  where d.product_id = v.product_id and coalesce(d.contract_type, 'S') = 'S'
                    and coalesce(d.closed_at, d.created_at) >= now() - interval '12 months')) order by v.canonical_name), '[]'::jsonb)
  from core.v_product_regulatory v join core.products p on p.id = v.product_id and coalesce(p.is_active, true)
  where v.product_id in (select pr.product_id from core.product_regulatory pr where pr.reg_item_id = any(p_items) and not pr.rejected);
$$;

-- Czy któryś produkt, którego mogą dotyczyć wpisy, czeka jeszcze na ponowną ocenę
create or replace function core.law_waiting(p_items bigint[])
returns boolean language sql stable security invoker set search_path = '' as $$
  select exists (
    select 1 from unnest(p_items) i cross join lateral core.reg_products_for_terms(core.reg_item_terms(i)) f
    join core.product_regulatory_checks c on c.product_id = f.product_id where c.recheck);
$$;

create or replace function core.law_act_json(a raw.law_acts)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('id', a.act_id, 'system', a.system, 'baseAct', a.base_act, 'name', core.law_name(a.act_id),
    'title', a.title, 'date', a.act_date, 'effectiveFrom', a.effective_from, 'url', a.url, 'summary', a.summary,
    'substances', a.substances, 'needsCheck', a.needs_check, 'read', a.read_at is not null, 'detectedAt', a.detected_at,
    'products', core.law_products(a.item_ids));
$$;

-- Zakładka „Changes in sources”: akty i data ostatniego sprawdzenia
create or replace function contracts_api.regulatory_laws(p_limit int default 100)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'checkedAt', (select max(last_seen_at) from raw.law_acts),
    'acts', coalesce((select jsonb_agg(core.law_act_json(a) order by a.act_date desc nulls last, a.act_id desc)
      from (select * from raw.law_acts order by act_date desc nulls last, act_id desc limit least(greatest(p_limit, 1), 200)) a), '[]'::jsonb));
$$;

-- Do powiadomienia: akty i zmiany katalogu, po ponownej ocenie naszych produktów (najdłużej czekamy na nią 2 dni)
create or replace function contracts_api.regulatory_news()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'acts', coalesce((select jsonb_agg(core.law_act_json(a) order by a.act_date desc) from raw.law_acts a
      where a.notified_at is null and a.read_at is not null
        and (a.read_at < now() - interval '2 days' or not core.law_waiting(a.item_ids))), '[]'::jsonb),
    'changes', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'change', c.change, 'source', c.kind,
        'products', core.law_products(c.items)) order by c.id)
      from (select n.*, coalesce((select array_agg(i.id) from core.reg_items i where i.source_code = n.code
                and i.source = case n.kind when 'catalogue' then 'eu_catalogue' else 'eu_union_list' end), '{}') as items
            from raw.nf_changes n where n.notified_at is null) c
      where c.detected_at < now() - interval '2 days' or not core.law_waiting(c.items)), '[]'::jsonb));
$$;

create or replace function contracts_api.regulatory_news_sent(p_acts text[], p_changes bigint[])
returns void language sql security definer set search_path = '' as $$
  update raw.law_acts set notified_at = now() where act_id = any(p_acts) and notified_at is null;
  update raw.nf_changes set notified_at = now() where id = any(p_changes) and notified_at is null;
$$;

revoke all on function raw.law_ingest(jsonb), raw.law_save(text, jsonb), core.law_name(text), core.law_products(bigint[]),
  core.law_waiting(bigint[]), core.law_act_json(raw.law_acts), contracts_api.regulatory_laws(int), contracts_api.regulatory_news(),
  contracts_api.regulatory_news_sent(text[], bigint[]) from public, anon, authenticated;
grant execute on function contracts_api.regulatory_laws(int), contracts_api.regulatory_news(),
  contracts_api.regulatory_news_sent(text[], bigint[]) to service_role;

-- Rozp. (UE) 2026/2761: kruszyna, szakłak, senes i rzewień z części C do części A zał. III (treść sprawdzona 30.12.2026)
update core.reg_items set status = 'forbidden', updated_at = now(),
  scope_note = 'Prohibited in food (Annex III Part A); applies from 3 Jan 2027; food lawfully on the market before that date may stay until 3 Jan 2028',
  legal_basis = 'Reg. (EC) 1925/2006 Annex III Part A, moved from Part C by Reg. (EU) 2026/2761',
  url = 'https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32026R2761'
where source = 'eu_annex3' and source_code in ('HAD_RHAMNUS','HAD_SENNA','HAD_RHEUM') and status = 'pending';

-- Akty, które są już we wpisach (n8n ich nie czyta ponownie). O 2026/2761 pójdzie powiadomienie, o pozostałych nie.
insert into raw.law_acts (act_id, system, base_act, act_date, url, effective_from, summary, substances, item_ids, read_at, notified_at)
select x.act_id, x.system, x.base_act, x.act_date::date, x.url, x.effective_from::date, x.summary, x.substances::jsonb,
       coalesce((select array_agg(i.id) from core.reg_items i where i.source_code = any(x.codes)), '{}'), now(), x.notified_at
from (values
  ('32026R2761', 'eu', '32006R1925', '2026-12-16', 'https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32026R2761', '2027-01-03',
   'Preparations of buckthorn and cascara bark, senna leaf or fruit and rhubarb root containing hydroxyanthracene derivatives are banned in food. Food lawfully on the market before 3 Jan 2027 may stay until 3 Jan 2028.',
   '[{"name":"Rhamnus frangula, Rhamnus purshiana (bark)","effect":"banned"},{"name":"Cassia senna (leaf, fruit)","effect":"banned"},{"name":"Rheum palmatum, Rheum officinale (root, rhizome)","effect":"banned"}]',
   array['HAD_RHAMNUS','HAD_SENNA','HAD_RHEUM'], null::timestamptz),
  ('32026R2677', 'eu', '32006R1925', null, 'https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32026R2677', '2026-12-29',
   'Monacolins from red yeast rice are banned in food at any dose. Food lawfully on the market before 29 Dec 2026 may stay until 29 Dec 2027.',
   '[{"name":"Monacolins from red yeast rice","effect":"banned"}]', array['MONACOLIN'], now()),
  ('DU/2026/371', 'pl', 'DU/2024/420', null, 'https://eli.gov.pl/eli/DU/2026/371/ogl', '2026-04-03',
   'Greater celandine herb (Chelidonium majus) is added to the Polish list of substances banned in food.',
   '[{"name":"Greater celandine herb (Chelidonium majus)","effect":"banned"}]', array['MZ_11'], now())
) x(act_id, system, base_act, act_date, url, effective_from, summary, substances, codes, notified_at)
on conflict (act_id) do nothing;
