-- Contracts → wyszukiwarka po wszystkich danych kontraktu (3.12.2026, prośba właściciela: „niech szuka dynamicznie po
-- wszystkich danych”). Uruchamia właściciel w SQL Editorze projektu nutri-central-db (blbcudymvackpudywdyy), po
-- contracts_for_others.sql, contracts_archive.sql i contracts_packing_lists.sql. Niczego nie usuwa; można uruchomić ponownie.
--
-- Zasady:
-- * zapytanie dzielone na słowa; kontrakt pasuje, gdy KAŻDE słowo jest w którymś z jego pól (kolejność dowolna,
--   np. „whey puls” albo „Kowalski 2026”);
-- * bez wielkości liter i polskich znaków („niecko” znajdzie „Niećko”);
-- * pola: numer, firma, handlowiec, rodzaj, status (jak w interfejsie), data, kwota, numer zamówienia enova, produkty,
--   kody CN, notatki przy produktach, dane kontrahenta (NIP/VAT, osoba, e-mail, telefon, adres), dostawa (Incoterms,
--   adres, instrukcje, kontakt), uwagi do płatności, dokumenty, factoring, kto zaakceptował / zatwierdził / podpisał,
--   skan klienta, klient innego tradera (opiekun, powód), komentarz zwrotu, komentarze z historii, packing listy;
-- * lista dostaje „match”: pole, w którym znalazło się słowo niewidoczne w wierszu listy (np. „Product: Whey 80”);
-- * uprawnienia bez zmian: kto czyje kontrakty widzi, nadal rozstrzyga serwer Intranetu (p_owner, p_created_by).
-- To samo w archiwum starego intranetu (archive_list): pola z podglądu kontraktu, bez prowizji.

-- 1. Tekst do porównania: małe litery, bez polskich (i kilku innych) znaków diakrytycznych. translate zachowuje długość.
create or replace function contracts_api.search_norm(p text)
returns text language sql immutable as $$
  select translate(lower(coalesce(p, '')), 'ąćęłńóśźżäöüéèáíúåøçñ', 'acelnoszzaoueeaiuaocn');
$$;

-- Słowa zapytania (puste zapytanie = brak słów).
create or replace function contracts_api.search_words(p_q text)
returns text[] language sql immutable as $$
  select coalesce(array_agg(w), '{}') from regexp_split_to_table(contracts_api.search_norm(trim(coalesce(p_q, ''))), '\s+') w where w <> '';
$$;

-- 2. Pola kontraktu do wyszukiwania. ord <= 7: widoczne w wierszu listy (nie trafiają do „match”).
create or replace function contracts_api.search_fields(c contracts.contracts)
returns table (ord int, label text, value text)
language sql stable security definer set search_path = contracts, public as $$
  select x.ord, x.label, x.value from (
    select 1 ord, 'Number' label, c.id value
    union all select 2, 'Company', c.company_name
    union all select 3, 'Trader', c.owner_name
    union all select 4, 'Type', case c.type when 'S' then 'Sales' else 'Purchase' end
    union all select 5, 'Status', case c.status
      when 'admin_review' then 'Waiting for administration' when 'signature' then 'Waiting for signature'
      when 'board' then 'Waiting for the board' when 'signed' then 'Signed by Nutri Partners'
      when 'client_signed' then 'Signed by the client' when 'returned' then 'Returned for corrections'
      when 'cancelled' then 'Cancelled' else c.status end
    union all select 6, 'Date', to_char(c.submission_date, 'YYYY-MM-DD DD.MM.YYYY FMDD FMMonth Mon YYYY')
    union all select 7, 'Amount', c.amount_net::text || ' ' || c.currency
    union all select 10, 'Enova order', c.enova_order
    union all select 11, 'Product', p->>'name' from jsonb_array_elements(coalesce(c.data->'products', '[]')) p
    union all select 12, 'CN code', p->>'cnCode' from jsonb_array_elements(coalesce(c.data->'products', '[]')) p
    union all select 13, 'Product notes', p->>'notes' from jsonb_array_elements(coalesce(c.data->'products', '[]')) p
    union all select 14, 'VAT ID', c.data->'party'->>'vatId'
    union all select 15, 'Contact', concat_ws(' ', c.data->'party'->>'contactFirstName', c.data->'party'->>'contactLastName',
      nullif(c.data->'party'->>'contactPosition', ''))
    union all select 16, 'Contact e-mail', c.data->'party'->>'email'
    union all select 17, 'Contact phone', c.data->'party'->>'phone'
    union all select 18, 'Address', concat_ws(', ', nullif(c.data->'party'->>'street', ''), nullif(c.data->'party'->>'postalCode', ''),
      nullif(c.data->'party'->>'city', ''), nullif(c.data->'party'->>'country', ''))
    union all select 19, 'Incoterms', c.data->'delivery'->>'incoterm'
    union all select 20, 'Delivery address', concat_ws(', ', nullif(c.data->'delivery'->>'street', ''), nullif(c.data->'delivery'->>'postalCode', ''),
      nullif(c.data->'delivery'->>'city', ''), nullif(c.data->'delivery'->>'country', ''))
    union all select 21, 'Delivery instructions', c.data->'delivery'->>'instructions'
    union all select 22, 'Delivery contact', concat_ws(' ', nullif(c.data->'delivery'->>'contactName', ''),
      nullif(c.data->'delivery'->>'contactEmail', ''), nullif(c.data->'delivery'->>'contactPhone', ''))
    union all select 23, 'Payment notes', c.data->'payment'->>'notes'
    union all select 24, 'Documents', (select string_agg(d, ', ') from jsonb_array_elements_text(coalesce(c.data->'documents', '[]')) d)
    union all select 25, 'Payment', case when c.factoring then 'Factoring' end
    union all select 26, 'Accepted by', c.accepted_by->>'name'
    union all select 27, 'Approved by', c.approved_by->>'name'
    union all select 28, 'Signed by', c.signed_by->>'name'
    union all select 29, 'Client scan', c.client_scan->>'fileName'
    union all select 30, 'Client of', c.data->'clientOwner'->>'name'
    union all select 31, 'Reason', c.data->'clientOwner'->>'reason'
    union all select 32, 'Return comment', c.return_comment
    union all select 33, 'Created by', c.created_by_email
    union all select 34, 'History', e.comment from contracts.events e where e.contract_id = c.id and nullif(trim(e.comment), '') is not null
    union all select 35, 'Packing list', l.id from contracts.packing_lists l where l.contract_id = c.id
  ) x
  where nullif(trim(x.value), '') is not null;
$$;

-- 3. Czy kontrakt pasuje do słów i które pole pokazać pod wierszem listy.
create or replace function contracts_api.search_hit(c contracts.contracts, p_words text[])
returns jsonb language sql stable security definer set search_path = contracts, public as $$
  with f as (
    select ord, label, value, contracts_api.search_norm(value) n from contracts_api.search_fields(c)
  ), hidden as (
    -- słowa, których nie widać w wierszu listy (numer, firma, handlowiec, rodzaj, status, data, kwota)
    select w from unnest(p_words) w where not exists (select 1 from f where f.ord <= 7 and strpos(f.n, w) > 0)
  )
  select case when cardinality(p_words) = 0 then jsonb_build_object('ok', true)
    when exists (select 1 from unnest(p_words) w where not exists (select 1 from f where strpos(f.n, w) > 0)) then jsonb_build_object('ok', false)
    else jsonb_build_object('ok', true, 'match', (
      select jsonb_build_object('label', f.label, 'value', left(f.value, 500)) from f
      where f.ord > 7 and exists (select 1 from hidden h where strpos(f.n, h.w) > 0)
      order by f.ord limit 1))
  end;
$$;

-- 4. Lista kontraktów (ta sama sygnatura co w contracts_for_others.sql; p_q szuka teraz po wszystkich polach).
create or replace function contracts_api.list(p_owner text default null, p_statuses text[] default null, p_q text default null,
  p_limit int default 50, p_offset int default 0, p_created_by text default null)
returns jsonb language sql stable security definer set search_path = contracts, public as $$
  with w as (
    select contracts_api.search_words(p_q) words
  ), base as (
    select c from contracts.contracts c
    where (p_owner is null or c.owner_email = lower(p_owner) or (p_created_by is not null and c.created_by_email = lower(p_created_by)))
      and (p_statuses is null or c.status = any(p_statuses))
  ), f as (
    select (b.c).*, h.hit from base b cross join w, lateral (select contracts_api.search_hit(b.c, w.words) hit) h
    where (h.hit->>'ok')::boolean
  )
  select jsonb_build_object('total', (select count(*) from f), 'items', coalesce((
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', id, 'type', type, 'status', status, 'ownerEmail', owner_email, 'ownerName', owner_name,
      'companyName', company_name, 'currency', currency, 'amountNet', amount_net, 'amountEur', amount_eur,
      'boardRequired', board_required, 'submissionDate', submission_date, 'updatedAt', updated_at, 'match', hit->'match')) order by created_at desc)
    from (select * from f order by created_at desc limit least(greatest(p_limit, 1), 200) offset greatest(p_offset, 0)) p), '[]'::jsonb));
$$;

-- 5. Archiwum starego intranetu: te same zasady (słowa, bez polskich znaków) po polach z podglądu kontraktu.
create or replace function contracts_api.archive_search_text(p_id text, p_company text, p_owner text, p_products text, p jsonb)
returns text language sql immutable as $$
  select contracts_api.search_norm(concat_ws(' ', p_id, p_company, p_owner, p_products,
    (select string_agg(v #>> '{}', ' ') from jsonb_path_query(jsonb_build_object(
        'buyer', (p->'buyer') - 'id', 'products', p->'products', 'delivery', p->'delivery', 'paymentTerms', p->'paymentTerms',
        'documents', p->'requiredDocument', 'representative', p->'representative', 'proforma', p->'proformaInvoiceNumber',
        'invoice', p->'vatInvoiceNumber'),
      'strict $.** ? (@.type() == "string" || @.type() == "number")') v)));
$$;

create or replace function contracts_api.archive_list(p_viewer_name text default null, p_q text default null,
  p_type text default null, p_owner text default null, p_year int default null, p_limit int default 50, p_offset int default 0)
returns jsonb language sql stable security definer set search_path = raw, public as $$
  with w as (
    select contracts_api.search_words(p_q) words
  ), mine as (
    select * from contracts_api.archive_rows() a
    where p_viewer_name is null or lower(a.owner_name) = lower(trim(p_viewer_name))
  ), f as (
    select a.* from mine a cross join w
    where (p_type is null or a.type = p_type)
      and (nullif(trim(p_owner), '') is null or lower(a.owner_name) = lower(trim(p_owner)))
      and (p_year is null or extract(year from a.submission_date) = p_year)
      and (cardinality(w.words) = 0 or (
        select bool_and(strpos(t.s, x) > 0)
        from (select contracts_api.archive_search_text(a.id, a.company_name, a.owner_name, a.products, a.payload) s) t, unnest(w.words) x))
  )
  select jsonb_build_object(
    'total', (select count(*) from f),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object('id', id, 'type', type, 'status', status, 'archived', archived, 'ownerName', owner_name,
        'companyName', company_name, 'submissionDate', submission_date, 'currency', currency, 'amount', amount, 'products', products)
        order by submission_date desc nulls last, id desc)
      from (select * from f order by submission_date desc nulls last, id desc
            limit least(greatest(p_limit, 1), 200) offset greatest(p_offset, 0)) x), '[]'::jsonb),
    'owners', coalesce((select jsonb_agg(o order by o) from (select distinct owner_name o from mine where owner_name <> '') d), '[]'::jsonb),
    'years', coalesce((select jsonb_agg(y order by y desc) from (select distinct extract(year from submission_date)::int y from mine where submission_date is not null) d), '[]'::jsonb));
$$;

revoke all on function contracts_api.search_norm(text) from public, anon, authenticated;
revoke all on function contracts_api.search_words(text) from public, anon, authenticated;
revoke all on function contracts_api.search_fields(contracts.contracts) from public, anon, authenticated;
revoke all on function contracts_api.search_hit(contracts.contracts, text[]) from public, anon, authenticated;
revoke all on function contracts_api.archive_search_text(text, text, text, text, jsonb) from public, anon, authenticated;
revoke all on function contracts_api.list(text, text[], text, int, int, text) from public, anon, authenticated;
revoke all on function contracts_api.archive_list(text, text, text, text, int, int, int) from public, anon, authenticated;
grant execute on function contracts_api.search_norm(text) to service_role;
grant execute on function contracts_api.search_words(text) to service_role;
grant execute on function contracts_api.search_fields(contracts.contracts) to service_role;
grant execute on function contracts_api.search_hit(contracts.contracts, text[]) to service_role;
grant execute on function contracts_api.archive_search_text(text, text, text, text, jsonb) to service_role;
grant execute on function contracts_api.list(text, text[], text, int, int, text) to service_role;
grant execute on function contracts_api.archive_list(text, text, text, text, int, int, int) to service_role;

-- Data API od razu zna nową wersję funkcji.
notify pgrst, 'reload schema';
