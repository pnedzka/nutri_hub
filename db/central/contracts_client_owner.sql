-- Contracts → klient innego tradera (1.12.2026, decyzja właściciela: ostrzeżenie + powiadomienie, bez blokady).
-- Przy kontrakcie sprzedaży serwer Intranetu sprawdza, kto jest opiekunem firmy w HubSpot (core.companies.owner_employee_id,
-- firma główna po scaleniu duplikatów: core.company_root). Gdy to inny trader, formularz pokazuje ostrzeżenie, trader
-- wpisuje powód, a opiekun i admini dostają powiadomienie. Powód zapisuje się w kontrakcie (data.clientOwner).
-- Uruchamia właściciel w SQL Editorze projektu nutri-central-db (blbcudymvackpudywdyy). Można uruchomić ponownie.

-- 1. Opiekun firmy kontraktu. Firma z listy (p_company_id) albo, gdy trader wpisał dane ręcznie, jedyna firma o tym
--    numerze VAT (bez prefiksu kraju i spacji), a potem jedyna o tej nazwie. Zwraca null, gdy firmy nie ma w bazie.
create or replace function contracts_api.client_owner(p_company_id bigint, p_name text default null, p_vat text default null)
returns jsonb language plpgsql stable security definer set search_path = core, public as $$
declare
  v_id bigint := core.company_root(p_company_id);
  v_vat text := regexp_replace(upper(regexp_replace(coalesce(p_vat, ''), '[^A-Za-z0-9]', '', 'g')), '^[A-Z]{2}', '');
  v_name text := lower(regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g'));
begin
  if v_id is null and length(v_vat) >= 5 then
    select min(co.id) into v_id from core.companies co
    where co.merged_into_id is null
      and regexp_replace(upper(regexp_replace(coalesce(co.vat_id, ''), '[^A-Za-z0-9]', '', 'g')), '^[A-Z]{2}', '') = v_vat
    having count(*) = 1;
  end if;
  if v_id is null and length(v_name) >= 3 then
    select min(co.id) into v_id from core.companies co
    where co.merged_into_id is null and lower(regexp_replace(trim(co.name), '\s+', ' ', 'g')) = v_name
    having count(*) = 1;
  end if;
  if v_id is null then return null; end if;
  return (select jsonb_build_object('companyId', co.id, 'companyName', co.name,
                                    'ownerEmail', lower(nullif(trim(e.email), '')), 'ownerName', e.full_name)
          from core.companies co left join core.employees e on e.id = co.owner_employee_id
          where co.id = v_id);
end $$;

-- 2. Podpowiedzi kontrahentów: bez duplikatów scalonych 1.12.2026 (merged_into_id; status 'merged' nie jest ustawiany).
create or replace function contracts_api.company_search(p_q text, p_limit int default 10)
returns jsonb language sql stable security definer set search_path = contracts, core, raw, public as $$
  with hits as (
    select co.id, co.name, co.vat_id, co.country, co.intranet_client_id
    from core.companies co
    where length(trim(p_q)) >= 2 and co.merged_into_id is null and co.status is distinct from 'merged'
      and (co.name ilike '%' || trim(p_q) || '%' or co.vat_id ilike '%' || trim(p_q) || '%')
    order by (co.intranet_client_id is null), (co.name ilike trim(p_q) || '%') desc, co.name
    limit least(greatest(p_limit, 1), 25)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'companyId', h.id, 'name', h.name, 'vatId', h.vat_id, 'country', h.country,
    'intranet', (select r.payload - '_id' - '_name' - '_createTime' - '_updateTime' - 'contractIds' - 'ownerId' - 'totalContracts'
                 from raw.intranet_records r where r.collection = 'clients' and r.doc_id = h.intranet_client_id),
    'last', (select jsonb_build_object('party', c.data->'party', 'delivery', c.data->'delivery')
             from contracts.contracts c where c.company_id = h.id order by c.created_at desc limit 1)
  )), '[]'::jsonb) from hits h;
$$;

revoke all on function contracts_api.client_owner(bigint, text, text) from public, anon, authenticated;
grant execute on function contracts_api.client_owner(bigint, text, text) to service_role;
