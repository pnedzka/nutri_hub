-- Contracts → zakładka Deliveries (9.12.2026, decyzja Pawła: logistyka, Marek Wilk): plan dostaw z kontraktów według
-- terminu dostawy, wychodzące (S) i przychodzące (P), z packing listami do postępu wysyłek.
-- Uruchamia właściciel w SQL Editorze projektu nutri-central-db (blbcudymvackpudywdyy), po contracts_packing_lists.sql
-- i contracts_search.sql oraz contracts_shipping.sql.
-- Niczego nie zmienia w danych; można uruchomić ponownie.
--
-- Kto widzi zakładkę, sprawdza serwer Intranetu (api/_lib/contracts.ts): administracja, podpisujący, admini i osoby z
-- uprawnieniem View contracts. Funkcja zwraca pola potrzebne logistyce i pola wyszukiwarki (bez plików; ceny i tak widać w kontrakcie).

create or replace function contracts_api.deliveries()
returns jsonb language sql stable security definer set search_path = contracts, public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'type', c.type, 'status', c.status, 'ownerName', c.owner_name, 'companyName', c.company_name,
      'submissionDate', c.submission_date, 'enovaOrder', c.enova_order,
      'delivery', jsonb_build_object(
        'incoterm', coalesce(c.data #>> '{delivery,incoterm}', ''), 'city', coalesce(c.data #>> '{delivery,city}', ''),
        'country', coalesce(c.data #>> '{delivery,country}', ''), 'dateFrom', coalesce(c.data #>> '{delivery,dateFrom}', ''),
        'dateTo', coalesce(c.data #>> '{delivery,dateTo}', '')),
      -- Adres drugiej strony: kupującego (S) albo dostawcy (P), do kolumny „skąd / dokąd”.
      'party', jsonb_build_object('city', coalesce(c.data #>> '{party,city}', ''), 'country', coalesce(c.data #>> '{party,country}', '')),
      'products', coalesce((select jsonb_agg(jsonb_build_object('name', p ->> 'name', 'quantity', (p ->> 'quantity')::numeric, 'unit', p ->> 'unit') order by o)
        from jsonb_array_elements(c.data -> 'products') with ordinality as x(p, o)), '[]'::jsonb),
      'packingLists', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'status', l.status, 'data', l.data) order by l.seq)
        from contracts.packing_lists l where l.contract_id = c.id and l.status <> 'cancelled'), '[]'::jsonb),
      -- Tracking i notatki wysyłki (contracts_shipping.sql).
      'shipping', (select contracts_api.shipping_json(s) from contracts.shipping_info s where s.contract_id = c.id),
      -- Wyszukiwarka po wszystkich danych kontraktu (9.12.2026): te same pola co wyszukiwarka listy (contracts_search.sql).
      'searchFields', coalesce((select jsonb_agg(jsonb_build_object('label', f.label, 'value', f.value) order by f.ord)
        from contracts_api.search_fields(c) f where f.ord > 7), '[]'::jsonb)
    ) order by c.created_at desc), '[]'::jsonb)
  from contracts.contracts c
  -- Kontrakty z ostatnich 12 miesięcy, bez anulowanych.
  where c.status <> 'cancelled' and c.created_at >= now() - interval '12 months';
$$;

revoke all on function contracts_api.deliveries() from public, anon, authenticated;
grant execute on function contracts_api.deliveries() to service_role;

-- Data API od razu zna nową funkcję.
notify pgrst, 'reload schema';
