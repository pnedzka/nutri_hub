-- Status prawny towaru: novel food UE (V1, 11.12.2026)
-- Uruchomić w SQL Editorze nutri-central-db (blbcudymvackpudywdyy). Można uruchomić ponownie.
-- Dane wpisuje n8n (co tydzień) z publicznego API Komisji (portal FIP):
--   katalog statusu:  .../food-feed-portal/backend/api/policy-items?foodDomain=nf&authorisationType=nfc_auth
--   lista unijna:     .../food-feed-portal/backend/api/policy-items?foodDomain=nf&authorisationType=nf_auth
-- n8n spłaszcza drzewo JSON i woła raw.nf_ingest(kind, items).

-- 1. Surowe kopie źródeł
create table if not exists raw.nf_items (
  kind          text not null check (kind in ('catalogue','union_list')),
  code          text not null,                 -- policyItemCode, np. POL-NF-15501
  name          text not null,                 -- identifyingName
  description   text,
  synonyms      text,
  common_names  text,
  parts         jsonb not null default '[]',   -- katalog: [{part, status}]
  conditions    jsonb not null default '{}',   -- lista: {food_categories, max_values, labelling, data_protection, legislation}
  source_modified_at timestamptz,
  first_seen_at timestamptz not null default now(),
  fetched_at    timestamptz not null default now(),
  removed_at    timestamptz,                   -- zniknął ze źródła
  primary key (kind, code)
);

-- 2. Dziennik zmian w źródłach (do przeglądu i powiadomień)
create table if not exists raw.nf_changes (
  id          bigint generated always as identity primary key,
  kind        text not null,
  code        text not null,
  name        text,
  change      text not null check (change in ('added','changed','removed')),
  old_parts   jsonb,
  new_parts   jsonb,
  detected_at timestamptz not null default now()
);

-- 3. Pozycje regulacyjne: gatunek/substancja + część, ze statusem dla PL
--    status: allowed | conditional | forbidden | pending
create table if not exists core.reg_items (
  id          bigint generated always as identity primary key,
  source      text not null check (source in ('eu_catalogue','eu_union_list','manual')),
  source_code text,                            -- code z raw.nf_items (null dla manual)
  substance   text not null,
  part        text not null default '',
  status      text not null check (status in ('allowed','conditional','forbidden','pending')),
  scope_note  text,                            -- np. 'only in food supplements', limity, ochrona danych
  source_status text,                          -- kod statusu ze źródła
  legal_basis text,                            -- dla manual: np. 'Rozp. 2022/2340 (EGCG)'
  updated_at  timestamptz not null default now(),
  unique (source, source_code, part)
);
create index if not exists reg_items_substance_idx on core.reg_items using gin (to_tsvector('simple', substance));

-- 4. Powiązanie produktów z pozycjami (dopasowanie Claude + potwierdzenie człowieka)
create table if not exists core.product_regulatory (
  product_id   bigint not null references core.products(id) on delete cascade,
  reg_item_id  bigint not null references core.reg_items(id) on delete cascade,
  confidence   numeric(3,2),                   -- pewność dopasowania AI (0–1)
  matched_by   text not null default 'ai' check (matched_by in ('ai','manual')),
  reason       text,                           -- krótkie uzasadnienie dopasowania
  confirmed_by text,                           -- e-mail osoby, która potwierdziła
  confirmed_at timestamptz,
  rejected     boolean not null default false, -- człowiek odrzucił dopasowanie
  created_at   timestamptz not null default now(),
  primary key (product_id, reg_item_id)
);

-- Produkty sprawdzone bez żadnej pozycji (np. zwykłe białko) też trzeba odróżnić od niesprawdzonych
create table if not exists core.product_regulatory_checks (
  product_id   bigint primary key references core.products(id) on delete cascade,
  checked_at   timestamptz not null default now(),
  checked_by   text not null default 'ai',     -- 'ai' albo e-mail
  verdict      text not null check (verdict in ('allowed','conditional','forbidden','pending','not_applicable')),
  note         text
);

alter table raw.nf_items                  enable row level security;
alter table raw.nf_changes                enable row level security;
alter table core.reg_items                enable row level security;
alter table core.product_regulatory       enable row level security;
alter table core.product_regulatory_checks enable row level security;
revoke all on raw.nf_items, raw.nf_changes, core.reg_items,
              core.product_regulatory, core.product_regulatory_checks from anon, authenticated;

-- 5. Mapowanie statusu katalogu UE na status dla PL
create or replace function core.reg_map_status(p_code text)
returns text language sql immutable set search_path = '' as $$
  select case p_code
    when 'NOT_NOVEL_IN_FOOD'              then 'allowed'
    when 'NOT_NOVEL_IN_FOOD_SUPPLEMENTS'  then 'conditional'
    when 'AUTHORISED_NOVEL_FOOD'          then 'conditional'
    when 'NOT_YET_AUTHORISED_NOVEL_FOOD'  then 'forbidden'
    else 'pending'
  end;
$$;

-- 6. Zapis z n8n: items = [{code, name, description, synonyms, common_names,
--      parts:[{part,status}], conditions:{...}, modified_at}]
--    Zwraca liczby: dodane / zmienione / usunięte.
create or replace function raw.nf_ingest(p_kind text, p_items jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_added int := 0; v_changed int := 0; v_removed int := 0;
  r jsonb; v_old raw.nf_items%rowtype; v_found boolean;
begin
  if p_kind not in ('catalogue','union_list') then raise exception 'bad kind %', p_kind; end if;
  if jsonb_array_length(p_items) < 10 then
    raise exception 'too few items (%), refusing to treat the rest as removed', jsonb_array_length(p_items);
  end if;

  for r in select * from jsonb_array_elements(p_items) loop
    select * into v_old from raw.nf_items where kind = p_kind and code = r->>'code';
    v_found := found;
    insert into raw.nf_items as t (kind, code, name, description, synonyms, common_names,
                                   parts, conditions, source_modified_at, fetched_at, removed_at)
    values (p_kind, r->>'code', trim(r->>'name'), r->>'description', r->>'synonyms', r->>'common_names',
            coalesce(r->'parts','[]'), coalesce(r->'conditions','{}'),
            (r->>'modified_at')::timestamptz, now(), null)
    on conflict (kind, code) do update set
      name = excluded.name, description = excluded.description, synonyms = excluded.synonyms,
      common_names = excluded.common_names, parts = excluded.parts, conditions = excluded.conditions,
      source_modified_at = excluded.source_modified_at, fetched_at = now(), removed_at = null;

    if not v_found then
      v_added := v_added + 1;
      insert into raw.nf_changes (kind, code, name, change, new_parts)
      values (p_kind, r->>'code', r->>'name', 'added', coalesce(r->'parts', r->'conditions'));
    elsif v_old.parts is distinct from coalesce(r->'parts','[]')
       or v_old.conditions is distinct from coalesce(r->'conditions','{}')
       or v_old.removed_at is not null then
      v_changed := v_changed + 1;
      insert into raw.nf_changes (kind, code, name, change, old_parts, new_parts)
      values (p_kind, r->>'code', r->>'name', 'changed',
              case when p_kind = 'catalogue' then v_old.parts else v_old.conditions end,
              case when p_kind = 'catalogue' then r->'parts' else r->'conditions' end);
    end if;
  end loop;

  with gone as (
    update raw.nf_items set removed_at = now()
    where kind = p_kind and removed_at is null
      and code not in (select x->>'code' from jsonb_array_elements(p_items) x)
    returning code, name, parts
  ), log as (
    insert into raw.nf_changes (kind, code, name, change, old_parts)
    select p_kind, code, name, 'removed', parts from gone returning 1
  ) select count(*) into v_removed from log;

  perform core.reg_refresh_items();
  return jsonb_build_object('added', v_added, 'changed', v_changed, 'removed', v_removed);
end;
$$;

-- 7. Przebudowa pozycji regulacyjnych z surowych danych (wpisy 'manual' zostają)
create or replace function core.reg_refresh_items()
returns void language plpgsql security invoker set search_path = '' as $$
begin
  insert into core.reg_items as t (source, source_code, substance, part, status, scope_note, source_status, updated_at)
  select 'eu_catalogue', n.code, n.name, trim(coalesce(p->>'part','')),
         core.reg_map_status(p->>'status'),
         case p->>'status'
           when 'NOT_NOVEL_IN_FOOD_SUPPLEMENTS' then 'Not novel only in food supplements'
           when 'AUTHORISED_NOVEL_FOOD' then 'Authorised novel food: check Union list conditions'
           when 'SUBJECT_TO_A_CONSULTATION_REQUEST' then 'Status under consultation (Art. 4)'
         end,
         p->>'status', now()
  from raw.nf_items n, jsonb_array_elements(n.parts) p
  where n.kind = 'catalogue' and n.removed_at is null
  on conflict (source, source_code, part) do update set
    substance = excluded.substance, status = excluded.status, scope_note = excluded.scope_note,
    source_status = excluded.source_status, updated_at = now()
  where t.status is distinct from excluded.status or t.substance is distinct from excluded.substance;

  insert into core.reg_items as t (source, source_code, substance, part, status, scope_note, source_status, updated_at)
  select 'eu_union_list', n.code, n.name, '', 'conditional',
         left(concat_ws(' | ',
           'Union list: ' || (select string_agg(c, ', ') from jsonb_array_elements_text(n.conditions->'food_categories') c),
           case when n.conditions->>'data_protection' is not null then 'Data protection: ' || (n.conditions->>'data_protection') end), 1000),
         'UNION_LIST', now()
  from raw.nf_items n
  where n.kind = 'union_list' and n.removed_at is null
  on conflict (source, source_code, part) do update set
    substance = excluded.substance, scope_note = excluded.scope_note, updated_at = now();

  -- pozycje, które zniknęły ze źródła, nie są usuwane (mogą mieć powiązania): oznaczamy jako pending
  update core.reg_items i set status = 'pending', scope_note = 'Removed from source', updated_at = now()
  where i.source in ('eu_catalogue','eu_union_list') and i.status <> 'pending'
    and not exists (select 1 from raw.nf_items n
                    where n.code = i.source_code and n.removed_at is null
                      and n.kind = case i.source when 'eu_catalogue' then 'catalogue' else 'union_list' end);
end;
$$;

-- 8. Najgorszy status produktu (odrzucone dopasowania pomijane; brak = niesprawdzony)
create or replace view core.v_product_regulatory
with (security_invoker = true) as
select p.id as product_id, p.canonical_name, p.category,
       coalesce(
         (select i.status from core.product_regulatory pr join core.reg_items i on i.id = pr.reg_item_id
          where pr.product_id = p.id and not pr.rejected
          order by array_position(array['forbidden','pending','conditional','allowed'], i.status) limit 1),
         c.verdict, 'unchecked') as status,
       (select jsonb_agg(jsonb_build_object('substance', i.substance, 'part', i.part, 'status', i.status,
                 'note', i.scope_note, 'source', i.source, 'confirmed', pr.confirmed_at is not null,
                 'confidence', pr.confidence, 'reason', pr.reason))
        from core.product_regulatory pr join core.reg_items i on i.id = pr.reg_item_id
        where pr.product_id = p.id and not pr.rejected) as items,
       c.checked_at, c.checked_by,
       not exists (select 1 from core.product_regulatory pr
                   where pr.product_id = p.id and not pr.rejected and pr.confirmed_at is null) as all_confirmed
from core.products p
left join core.product_regulatory_checks c on c.product_id = p.id
where p.merged_into_id is null;
revoke all on core.v_product_regulatory from anon, authenticated;

-- 9. Ręczne zakazy i ograniczenia spoza katalogu (lista startowa; uzupełniamy w module)
insert into core.reg_items (source, source_code, substance, part, status, scope_note, legal_basis)
values
  ('manual','EGCG','Green tea extract (catechins, EGCG)','',      'conditional','EGCG < 800 mg/day; warnings required','Reg. (EU) 2022/2340'),
  ('manual','HAD','Hydroxyanthracene derivatives (aloe-emodin, emodin, danthron)','','forbidden','Banned; extracts of Aloe, Rheum, Cassia restricted','Reg. (EU) 2021/468'),
  ('manual','MONACOLIN','Monacolins from red yeast rice','',    'conditional','< 3 mg/day; warnings required','Reg. (EU) 2022/860'),
  ('manual','YOHIMBE','Yohimbe bark (Pausinystalia yohimbe)','', 'forbidden','Banned in food','Reg. (EU) 2019/650'),
  ('manual','EPHEDRA','Ephedra species','',                      'forbidden','Banned in food','Reg. (EU) 2015/403')
on conflict (source, source_code, part) do nothing;
