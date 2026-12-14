-- Status prawny towaru (novel food UE) w Intranecie: funkcje API (11.12.2026)
-- Uruchomić w SQL Editorze nutri-central-db (blbcudymvackpudywdyy) po regulatory_novel_food.sql i regulatory_matching.sql
-- (kopie w plikach projektu: central-db/). Można uruchomić ponownie.
-- Funkcje są w schemacie contracts_api (już wystawionym w Data API), bo korzystają z nich Contracts, Purchase Manager
-- i strona Regulatory status. Status ustala automat (n8n „Central DB - Novel food matching”), bez potwierdzania.
--
-- Statusy produktu: forbidden (niedozwolony), conditional (warunkowy, np. tylko suplementy), pending (niejasny),
-- allowed (dozwolony), not_applicable (nie dotyczy: zwykła chemia, witaminy itd.), unchecked (jeszcze niesprawdzony).

-- 1. Statusy wybranych produktów (formularz kontraktu, karty BID)
create or replace function contracts_api.product_regulatory(p_ids bigint[])
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'productId', v.product_id,
    'product', v.canonical_name,
    'status', v.status,
    'items', coalesce(v.items, '[]'::jsonb),
    'note', c.note,
    'checkedAt', v.checked_at) order by v.product_id), '[]'::jsonb)
  from core.v_product_regulatory v
  left join core.product_regulatory_checks c on c.product_id = v.product_id
  where v.product_id = any(p_ids);
$$;

-- 2. Strona Regulatory status: wyszukiwarka, liczniki, sprzedaż w 12 miesięcy
create or replace function contracts_api.regulatory_board(
  p_q text default null, p_status text default null, p_limit int default 50, p_offset int default 0)
returns jsonb language sql stable security definer set search_path = '' as $$
  with base as (
    select v.product_id, v.canonical_name, v.category, v.status, coalesce(v.items, '[]'::jsonb) as items,
           v.checked_at, c.note
    from core.v_product_regulatory v
    join core.products p on p.id = v.product_id and coalesce(p.is_active, true)
    left join core.product_regulatory_checks c on c.product_id = v.product_id
  ), found as (
    select * from base
    where (p_q is null or length(trim(p_q)) < 2
           or canonical_name ilike '%' || trim(p_q) || '%'
           or items::text ilike '%' || trim(p_q) || '%')
  ), sold as (
    select d.product_id, count(distinct coalesce(d.contract_id, d.id::text)) as n
    from core.deals d
    where d.product_id in (select product_id from found)
      and coalesce(d.contract_type, 'S') = 'S'
      and coalesce(d.closed_at, d.created_at) >= now() - interval '12 months'
    group by 1
  ), page as (
    select f.*, coalesce(s.n, 0) as sold_12m
    from found f left join sold s using (product_id)
    where p_status is null or f.status = p_status
       or (p_status = 'allowed' and f.status = 'not_applicable')
    order by array_position(array['forbidden','pending','conditional','unchecked','allowed','not_applicable'], f.status),
             coalesce(s.n, 0) desc, f.canonical_name
    limit least(greatest(p_limit, 1), 200) offset greatest(p_offset, 0)
  )
  select jsonb_build_object(
    'counts', (select jsonb_object_agg(status, n) from (select status, count(*) as n from found group by 1) x),
    'total', (select count(*) from found
              where p_status is null or status = p_status or (p_status = 'allowed' and status = 'not_applicable')),
    'items', coalesce((select jsonb_agg(jsonb_build_object(
        'productId', product_id, 'product', canonical_name, 'category', category, 'status', status,
        'items', items, 'note', note, 'checkedAt', checked_at, 'sold12m', sold_12m)) from page), '[]'::jsonb),
    'updatedAt', (select max(fetched_at) from raw.nf_items));
$$;

-- 3. Zmiany w źródłach (bez pierwszego importu z 11.12.2026)
create or replace function contracts_api.regulatory_changes(p_limit int default 100)
returns jsonb language sql stable security definer set search_path = '' as $$
  with first_import as (select min(detected_at) + interval '1 hour' as at from raw.nf_changes)
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id, 'source', c.kind, 'code', c.code, 'name', c.name, 'change', c.change,
    'oldParts', c.old_parts, 'newParts', c.new_parts, 'detectedAt', c.detected_at) order by c.detected_at desc), '[]'::jsonb)
  from (select * from raw.nf_changes, first_import f
        where detected_at > f.at
        order by detected_at desc limit least(greatest(p_limit, 1), 500)) c;
$$;

-- 4. Ograniczenia wpisane ręcznie (zakładka Restrictions)
create or replace function contracts_api.regulatory_restrictions()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', id, 'substance', substance, 'status', status, 'note', scope_note, 'legalBasis', legal_basis)
    order by substance), '[]'::jsonb)
  from core.reg_items where source = 'manual';
$$;

revoke all on function contracts_api.product_regulatory(bigint[]), contracts_api.regulatory_board(text, text, int, int),
  contracts_api.regulatory_changes(int), contracts_api.regulatory_restrictions() from public, anon, authenticated;
grant execute on function contracts_api.product_regulatory(bigint[]), contracts_api.regulatory_board(text, text, int, int),
  contracts_api.regulatory_changes(int), contracts_api.regulatory_restrictions() to service_role;
