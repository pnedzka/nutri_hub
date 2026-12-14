-- Status prawny towaru, część 3: automatyczne dopasowanie produktów (11.12.2026)
-- Uruchomić w SQL Editorze nutri-central-db. Można uruchomić ponownie.
-- n8n „Central DB - Novel food matching”: bierze paczkę produktów z core.reg_match_queue,
-- Claude (Haiku) dopasowuje je do listy core.reg_items_compact(), wynik zapisuje core.reg_save_matches.
-- Decyzja Pawła 11.12: status ustala sam automat (bez potwierdzania przez człowieka).

-- 1. Lista pozycji regulacyjnych dla Claude (jedna linia = id | nazwa | część | status | uwaga)
create or replace function core.reg_items_compact()
returns text language sql stable security invoker set search_path = '' as $$
  select string_agg(concat_ws(' | ', i.id, i.substance,
                              nullif(i.part, ''), i.status, nullif(i.scope_note, '')), E'\n' order by i.substance, i.id)
  from core.reg_items i
  where i.status <> 'pending' or i.source = 'manual';
$$;

-- 2. Kolejka: produkty niesprawdzone albo sprawdzone przed ostatnią zmianą w źródłach
create or replace function core.reg_match_queue(p_limit int default 25)
returns table (product_id bigint, name text, category text, aliases text)
language sql stable security invoker set search_path = '' as $$
  with last_change as (
    select coalesce(max(detected_at), '-infinity'::timestamptz) as at
    from raw.nf_changes where change <> 'removed'
  )
  select p.id, p.canonical_name, p.category,
         (select string_agg(distinct a.alias, '; ') from core.product_aliases a where a.product_id = p.id) as aliases
  from core.products p
  left join core.product_regulatory_checks c on c.product_id = p.id
  cross join last_change lc
  where p.merged_into_id is null and coalesce(p.is_active, true)
    and (c.product_id is null or (c.checked_by = 'ai' and c.checked_at < lc.at))
  order by c.checked_at nulls first,
           (p.category in ('Tea & Botanicals','Amino Acids & Supplements','Vitamins & Minerals')) desc,
           p.id
  limit p_limit;
$$;

-- 3. Zapis wyniku dla paczki produktów
--    p_results = [{product_id, verdict, note, matches:[{reg_item_id, confidence, reason}]}]
--    verdict (gdy brak dopasowań): 'not_applicable' (np. zwykła chemia), 'allowed' (tradycyjna żywność), 'pending' (nie wiadomo)
create or replace function core.reg_save_matches(p_results jsonb)
returns int language plpgsql security invoker set search_path = '' as $$
declare r jsonb; m jsonb; v_pid bigint; v_n int := 0; v_verdict text;
begin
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

    select i.status into v_verdict
    from core.product_regulatory pr join core.reg_items i on i.id = pr.reg_item_id
    where pr.product_id = v_pid and not pr.rejected
    order by array_position(array['forbidden','pending','conditional','allowed'], i.status) limit 1;

    v_verdict := coalesce(v_verdict,
      case when r->>'verdict' in ('allowed','conditional','forbidden','pending','not_applicable')
           then r->>'verdict' else 'pending' end);

    insert into core.product_regulatory_checks (product_id, checked_at, checked_by, verdict, note)
    values (v_pid, now(), 'ai', v_verdict, left(r->>'note', 500))
    on conflict (product_id) do update
      set checked_at = now(), checked_by = 'ai', verdict = excluded.verdict, note = excluded.note;
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

revoke all on function core.reg_items_compact(), core.reg_match_queue(int), core.reg_save_matches(jsonb)
  from public, anon, authenticated;
