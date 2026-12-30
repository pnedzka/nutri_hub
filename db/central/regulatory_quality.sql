-- Regulatory status, część 7: trafniejsze i stabilne oceny (30.12.2026, decyzja Pawła „Oceny i pilnowanie przepisów”).
-- Baza nutri-central-db (blbcudymvackpudywdyy), po regulatory_product_card.sql. Można uruchomić ponownie.
--  1. Opis wpisu z katalogu UE trafia do Claude (np. „Calcium salts” dotyczy tylko soli wapnia ze skorupek jaj).
--  2. Zakaz dopasowany z pewnością poniżej 0,6 to „pending” (Unclear), nie „forbidden”.
--  3. Zmiana wpisu w źródłach (też ręczna) kieruje do ponownej oceny tylko produkty, których może dotyczyć.

alter table core.reg_items add column if not exists description text;
alter table core.product_regulatory_checks add column if not exists recheck boolean not null default false;

-- 1. Opis bez powtarzalnych formułek o procedurze i bez linków
create or replace function core.reg_clean_description(p_text text)
returns text language sql immutable set search_path = '' as $$
  select nullif(left(trim(regexp_replace(
    regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(coalesce(p_text, ''),
      '&amp;', '&', 'g'),
      '\(?\s*https?://[^\s)]+\s*\)?', ' ', 'g'),
      '(in response to (a|the) request )?submitted pursuant to the requirements of Commission Implementing Regulation \(EU\) 2018/456\s*(on the procedural steps of the consultation process for determination of novel food status)?', ' ', 'gi'),
      'The (outcome|conclusions?) (is|are) (also )?published on the( following)? Commission''s (link|webpage)\s*:?', ' ', 'gi'),
      'on the procedural steps of the consultation process for determination of novel food status', ' ', 'gi'),
    '\s+', ' ', 'g')), 450), '');
$$;

-- 2. Status dopasowania: niepewny zakaz jest „do wyjaśnienia”
create or replace function core.reg_match_status(p_status text, p_confidence numeric, p_matched_by text)
returns text language sql immutable set search_path = '' as $$
  select case when p_status = 'forbidden' and p_matched_by = 'ai' and coalesce(p_confidence, 0) < 0.6
              then 'pending' else p_status end;
$$;

create or replace view core.v_product_regulatory
with (security_invoker = true) as
select p.id as product_id, p.canonical_name, p.category,
       coalesce(
         (select s.status
          from core.product_regulatory pr join core.reg_items i on i.id = pr.reg_item_id
          cross join lateral (select core.reg_match_status(i.status, pr.confidence, pr.matched_by) as status) s
          where pr.product_id = p.id and not pr.rejected
          order by array_position(array['forbidden','pending','conditional','allowed'], s.status) limit 1),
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

-- 3. Przebudowa pozycji: z opisem; część, która zniknęła z wpisu, traci status jak wpis usunięty ze źródła
create or replace function core.reg_refresh_items()
returns void language plpgsql security invoker set search_path = '' as $$
begin
  insert into core.reg_items as t (source, source_code, substance, part, status, scope_note, source_status, description, updated_at)
  select 'eu_catalogue', n.code, n.name, trim(coalesce(p->>'part','')),
         core.reg_map_status(p->>'status'),
         case p->>'status'
           when 'NOT_NOVEL_IN_FOOD_SUPPLEMENTS' then 'Not novel only in food supplements'
           when 'AUTHORISED_NOVEL_FOOD' then 'Authorised novel food: check Union list conditions'
           when 'SUBJECT_TO_A_CONSULTATION_REQUEST' then 'Status under consultation (Art. 4)'
         end,
         p->>'status', core.reg_clean_description(n.description), now()
  from raw.nf_items n, jsonb_array_elements(n.parts) p
  where n.kind = 'catalogue' and n.removed_at is null
  on conflict (source, source_code, part) do update set
    substance = excluded.substance, status = excluded.status, scope_note = excluded.scope_note,
    source_status = excluded.source_status, description = excluded.description, updated_at = now()
  where (t.status, t.substance, t.scope_note, t.description)
        is distinct from (excluded.status, excluded.substance, excluded.scope_note, excluded.description);

  insert into core.reg_items as t (source, source_code, substance, part, status, scope_note, source_status, updated_at)
  select 'eu_union_list', n.code, n.name, '', 'conditional',
         left(concat_ws(' | ',
           'Union list: ' || (select string_agg(c, ', ') from jsonb_array_elements_text(n.conditions->'food_categories') c),
           case when n.conditions->>'data_protection' is not null then 'Data protection: ' || (n.conditions->>'data_protection') end), 1000),
         'UNION_LIST', now()
  from raw.nf_items n
  where n.kind = 'union_list' and n.removed_at is null
  on conflict (source, source_code, part) do update set
    substance = excluded.substance, status = excluded.status, scope_note = excluded.scope_note, updated_at = now()
  where (t.substance, t.status, t.scope_note) is distinct from (excluded.substance, excluded.status, excluded.scope_note);

  -- pozycje, które zniknęły ze źródła, nie są usuwane (mogą mieć powiązania): oznaczamy jako pending
  update core.reg_items i set status = 'pending', scope_note = 'Removed from source', updated_at = now()
  where i.source in ('eu_catalogue','eu_union_list') and i.scope_note is distinct from 'Removed from source'
    and i.source_code not like 'LAW\_%'  -- wpisy z nowych aktów prawnych (regulatory_laws.sql)
    and not exists (select 1 from raw.nf_items n
                    where n.code = i.source_code and n.removed_at is null
                      and n.kind = case i.source when 'eu_catalogue' then 'catalogue' else 'union_list' end
                      and (i.source <> 'eu_catalogue' or exists (
                        select 1 from jsonb_array_elements(n.parts) p where trim(coalesce(p->>'part','')) = i.part)));
end;
$$;

-- 4. Lista dla Claude: przy wpisach innych niż „allowed” także opis ze źródła („scope: …”)
create or replace function core.reg_items_compact()
returns text language sql stable security invoker set search_path = '' as $$
  select string_agg(concat_ws(' | ', i.id, i.substance,
                              nullif(i.part, ''), i.status, nullif(i.scope_note, ''),
                              case when i.status <> 'allowed' then 'scope: ' || replace(i.description, ' | ', '; ') end,
                              case i.source when 'pl_national' then 'Poland only' end), E'\n' order by i.substance, i.id)
  from core.reg_items i
  where i.scope_note is distinct from 'Removed from source';
$$;

-- 5. Produkty, których może dotyczyć nazwa (substancja, synonimy, nazwy zwyczajowe): po nazwie i aliasach
create or replace function core.reg_products_for_terms(p_terms text[])
returns table (product_id bigint) language sql stable security invoker set search_path = '' as $$
  with terms as (
    select distinct lower(trim(x)) as t from unnest(p_terms) x where length(trim(x)) >= 4
  ), names as (
    select p.id, lower(p.canonical_name) as n from core.products p
    where p.merged_into_id is null and coalesce(p.is_active, true)
    union
    select p.id, lower(a.alias) from core.product_aliases a join core.products p on p.id = a.product_id
    where p.merged_into_id is null and coalesce(p.is_active, true)
  )
  select distinct names.id from names join terms on
    names.n like '%' || terms.t || '%' or extensions.word_similarity(terms.t, names.n) >= 0.75;
$$;

-- Nazwy jednego wpisu: substancja, aliasy, synonimy i nazwy zwyczajowe z katalogu (bez oznaczeń języków)
create or replace function core.reg_item_terms(p_id bigint)
returns text[] language sql stable security invoker set search_path = '' as $$
  select array_agg(distinct trim(x)) from (
    select regexp_split_to_table(
      regexp_replace(concat_ws(';', i.substance, regexp_replace(i.substance, '\s*\(.*$', ''), array_to_string(i.aliases, ';'), n.synonyms, n.common_names),
                     '\([A-Z]{2}(,\s*[A-Z]{2})*\)|\m[A-Z]{2}:', ';', 'g'),
      '\s*[;,]\s*') as x
    from core.reg_items i
    left join raw.nf_items n on n.code = i.source_code and n.kind = 'catalogue' and i.source = 'eu_catalogue'
    where i.id = p_id) s
  where length(trim(x)) >= 4;
$$;

create or replace function core.reg_requeue_item(p_id bigint)
returns int language plpgsql security invoker set search_path = '' as $$
declare v_n int;
begin
  update core.product_regulatory_checks c set recheck = true
  where c.checked_by = 'ai' and not c.recheck and (
    c.product_id in (select pr.product_id from core.product_regulatory pr where pr.reg_item_id = p_id)
    or c.product_id in (select f.product_id from core.reg_products_for_terms(core.reg_item_terms(p_id)) f));
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- 6. Kolejka: produkty niesprawdzone albo wskazane do ponownej oceny (nie cały katalog)
create or replace function core.reg_match_queue(p_limit int default 25)
returns table (product_id bigint, name text, category text, aliases text)
language sql stable security invoker set search_path = '' as $$
  select p.id, p.canonical_name, p.category,
         (select string_agg(distinct a.alias, '; ') from core.product_aliases a where a.product_id = p.id) as aliases
  from core.products p
  left join core.product_regulatory_checks c on c.product_id = p.id
  where p.merged_into_id is null and coalesce(p.is_active, true)
    and (c.product_id is null or (c.checked_by = 'ai' and c.recheck))
  order by c.checked_at nulls first,
           (p.category in ('Tea & Botanicals','Amino Acids & Supplements','Vitamins & Minerals')) desc,
           p.id
  limit p_limit;
$$;

-- 7. Zapis wyniku: status z reguły niepewnego zakazu; historia dostaje tylko stan końcowy (nie kroki pośrednie)
create or replace function core.reg_save_matches(p_results jsonb)
returns int language plpgsql security invoker set search_path = '' as $$
declare r jsonb; m jsonb; v_pid bigint; v_n int := 0; v_verdict text;
begin
  perform set_config('app.reg_saving', 'on', true);
  for r in select * from jsonb_array_elements(p_results) loop
    v_pid := (r->>'product_id')::bigint;
    continue when not exists (select 1 from core.products where id = v_pid);

    delete from core.product_regulatory where product_id = v_pid and matched_by = 'ai';
    for m in select * from jsonb_array_elements(coalesce(r->'matches', '[]')) loop
      continue when not exists (select 1 from core.reg_items where id = (m->>'reg_item_id')::bigint);
      insert into core.product_regulatory (product_id, reg_item_id, confidence, matched_by, reason)
      values (v_pid, (m->>'reg_item_id')::bigint,
              least(greatest(coalesce((m->>'confidence')::numeric, 0.5), 0), 1), 'ai', left(m->>'reason', 500))
      on conflict (product_id, reg_item_id) do update
        set confidence = excluded.confidence, reason = excluded.reason
        where core.product_regulatory.matched_by = 'ai';
    end loop;

    v_verdict := null;
    select s.status into v_verdict
    from core.product_regulatory pr join core.reg_items i on i.id = pr.reg_item_id
    cross join lateral (select core.reg_match_status(i.status, pr.confidence, pr.matched_by) as status) s
    where pr.product_id = v_pid and not pr.rejected
    order by array_position(array['forbidden','pending','conditional','allowed'], s.status) limit 1;

    v_verdict := coalesce(v_verdict,
      case when r->>'verdict' in ('allowed','conditional','pending','not_applicable')
           then r->>'verdict' else 'pending' end);

    insert into core.product_regulatory_checks (product_id, checked_at, checked_by, verdict, note, recheck)
    values (v_pid, now(), 'ai', v_verdict, left(r->>'note', 500), false)
    on conflict (product_id) do update
      set checked_at = now(), checked_by = 'ai', verdict = excluded.verdict, note = excluded.note, recheck = false;
    perform core.reg_log_products(array[v_pid]);
    v_n := v_n + 1;
  end loop;
  perform set_config('app.reg_saving', '', true);
  return v_n;
end;
$$;

create or replace function core.reg_history_from_match()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(current_setting('app.reg_saving', true), '') = 'on' then return null; end if;
  perform core.reg_log_products(array[coalesce(new.product_id, old.product_id)]);
  return null;
end;
$$;

-- 8. Uzupełnienie opisów teraz, zanim powstanie wyzwalacz (inaczej każdy opis kierowałby produkty do kolejki)
select core.reg_refresh_items();

create or replace function core.reg_requeue_from_item()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform core.reg_requeue_item(new.id);
  return null;
exception when others then
  -- Kolejka nigdy nie może zatrzymać synchronizacji źródeł.
  raise warning 'reg_requeue_from_item: %', sqlerrm;
  return null;
end;
$$;
create or replace trigger reg_requeue after insert or update of substance, part, status, scope_note, description, aliases on core.reg_items
  for each row execute function core.reg_requeue_from_item();

revoke all on function core.reg_clean_description(text), core.reg_match_status(text, numeric, text), core.reg_refresh_items(),
  core.reg_items_compact(), core.reg_products_for_terms(text[]), core.reg_item_terms(bigint), core.reg_requeue_item(bigint),
  core.reg_match_queue(int), core.reg_save_matches(jsonb), core.reg_requeue_from_item() from public, anon, authenticated;

-- 9. Nowa reguła zmienia część statusów od razu: wpis w historii, a potem ponowna ocena produktów dopasowanych
--    do wpisów z opisem (jednorazowo) i tych, które czekały na nią według starej kolejki.
select core.reg_log_products(array(select product_id from core.v_product_regulatory));
update core.product_regulatory_checks c set recheck = true
where c.checked_by = 'ai' and (c.checked_at < '2001-01-01'
   or c.verdict = 'pending'
   or exists (select 1 from core.product_regulatory pr join core.reg_items i on i.id = pr.reg_item_id
              where pr.product_id = c.product_id and i.status <> 'allowed'));
