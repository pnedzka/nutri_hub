-- Czat „Your personal Nutri APEX” (/apex w Intranecie, 14.12.2026): narzędzia czatu tylko do odczytu.
-- Uruchomić w SQL Editorze nutri-central-db (blbcudymvackpudywdyy). Można uruchomić ponownie.
-- Potem: Settings → Data API → Exposed schemas → dopisać apex_chat_api.
--
-- Zasada (decyzja Pawła 14.12.2026): trader widzi przez czat tylko swój portfel klientów. Portfel = firmy, których
-- opiekunem w HubSpot jest ta osoba (core.companies.owner_employee_id). Wspólne dla wszystkich: oferty dostawców,
-- BID-y z Apex, produkty i status regulacyjny. Maile: tylko własna skrzynka pytającego, także dla adminów.
-- Filtr jest tutaj, w bazie: serwer Intranetu podaje e-mail pytającego (p_email) i p_all = true tylko dla adminów.
-- Model czatu nie ma innego dostępu do danych niż te funkcje.

create schema if not exists apex_chat_api;
revoke all on schema apex_chat_api from public, anon, authenticated;
grant usage on schema apex_chat_api to service_role;

-- Pracownik po adresie e-mail (null, gdy nie ma go w core.employees: wtedy nie ma własnego portfela).
create or replace function apex_chat_api._employee(p_email text)
returns bigint language sql stable security definer set search_path = '' as $$
  select e.id from core.employees e where lower(e.email::text) = lower(trim(p_email)) limit 1;
$$;

-- 1. Firmy po nazwie. Cudzy klient: tylko nazwa i opiekun (to samo pokazuje HubSpot owner lookup).
create or replace function apex_chat_api.find_companies(p_email text, p_all boolean, p_q text, p_limit int default 15)
returns jsonb language sql stable security definer set search_path = '' as $$
  with me as (select apex_chat_api._employee(p_email) as id),
  found as (
    select c.*, e.full_name as owner_name,
           (c.owner_employee_id is not null and c.owner_employee_id = (select id from me)) as mine
    from core.companies c
    left join core.employees e on e.id = c.owner_employee_id
    where c.merged_into_id is null and length(trim(coalesce(p_q, ''))) >= 2
      and c.name ilike '%' || trim(p_q) || '%'
    order by (c.owner_employee_id = (select id from me)) desc nulls last, c.is_customer desc nulls last, c.name
    limit least(greatest(coalesce(p_limit, 15), 1), 30)
  )
  select coalesce(jsonb_agg(
    case when p_all or mine or not coalesce(is_customer, false) then jsonb_build_object(
      'companyId', id, 'name', name, 'country', country, 'customer', coalesce(is_customer, false),
      'supplier', coalesce(is_supplier, false), 'owner', owner_name, 'mine', mine, 'crmStage', crm_stage,
      'lastActivityAt', last_activity_at)
    else jsonb_build_object(
      'companyId', id, 'name', name, 'customer', true, 'owner', coalesce(owner_name, 'no owner'), 'mine', false,
      'restricted', 'This client belongs to another trader (or has no owner). Only the owner may see its details.')
    end), '[]'::jsonb)
  from found;
$$;

-- 2. Historia klienta: kontrakty sprzedaży z cenami. Opiekun (i admin) widzi całą historię, także sprzed przejęcia;
-- inny trader tylko kontrakty, które sam zawarł z tą firmą; reszta nic.
create or replace function apex_chat_api.client_history(p_email text, p_all boolean, p_company_id bigint, p_months int default 24)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me bigint := apex_chat_api._employee(p_email);
  v_c record;
  v_full boolean;
  v_since timestamptz := now() - make_interval(months => least(greatest(coalesce(p_months, 24), 1), 120));
  v_deals jsonb;
begin
  select c.id, c.name, c.country, c.owner_employee_id, c.crm_stage, c.last_activity_at, e.full_name as owner_name
    into v_c
  from core.companies c left join core.employees e on e.id = c.owner_employee_id
  where c.id = p_company_id and c.merged_into_id is null;
  if v_c.id is null then
    return jsonb_build_object('found', false);
  end if;
  v_full := p_all or (v_me is not null and v_c.owner_employee_id = v_me);

  select coalesce(jsonb_agg(x order by x->>'date' desc), '[]'::jsonb) into v_deals from (
    select jsonb_build_object(
      'date', coalesce(d.closed_at, d.created_at)::date, 'contract', d.contract_id, 'status', d.contract_status,
      'product', coalesce(p.canonical_name, d.product_name_raw), 'quantityKg', d.quantity_kg,
      'priceEurPerKg', d.sell_price_eur_per_kg, 'unitPrice', d.unit_price, 'currency', d.currency,
      'priceUnit', d.price_unit, 'incoterms', d.incoterms, 'trader', e.full_name) as x
    from core.deals d
    left join core.products p on p.id = d.product_id
    left join core.employees e on e.id = d.employee_id
    where d.customer_company_id = v_c.id and d.contract_type = 'S'
      and coalesce(d.closed_at, d.created_at) >= v_since
      and (v_full or (v_me is not null and d.employee_id = v_me))
    order by coalesce(d.closed_at, d.created_at) desc
    limit 80
  ) t;

  if not v_full and jsonb_array_length(v_deals) = 0 then
    return jsonb_build_object('found', true, 'allowed', false, 'name', v_c.name, 'owner', coalesce(v_c.owner_name, 'no owner'),
      'message', 'This client belongs to another trader (or has no owner). Only the owner may see its history.');
  end if;

  return jsonb_build_object(
    'found', true, 'allowed', true, 'scope', case when v_full then 'full' else 'own_contracts_only' end,
    'company', jsonb_build_object('companyId', v_c.id, 'name', v_c.name, 'country', v_c.country,
      'owner', v_c.owner_name, 'crmStage', case when v_full then v_c.crm_stage end,
      'lastActivityAt', case when v_full then v_c.last_activity_at end),
    'since', v_since::date,
    'contracts', v_deals,
    'contacts', case when v_full then coalesce((
      select jsonb_agg(jsonb_build_object('name', ct.full_name, 'jobTitle', ct.job_title) order by ct.full_name)
      from (select * from core.contacts where company_id = v_c.id and full_name is not null order by last_activity_at desc nulls last limit 15) ct
    ), '[]'::jsonb) else '[]'::jsonb end);
end;
$$;

-- 3. Mój portfel: klienci pytającego z ostatnim zakupem (admin może podać p_trader, część imienia lub e-maila).
create or replace function apex_chat_api.my_clients(p_email text, p_all boolean, p_min_days_since int default 0,
  p_trader text default null, p_limit int default 40)
returns jsonb language sql stable security definer set search_path = '' as $$
  with owner as (
    select case
      when p_all and length(trim(coalesce(p_trader, ''))) >= 2 then (
        select e.id from core.employees e
        where e.full_name ilike '%' || trim(p_trader) || '%' or e.email::text ilike '%' || trim(p_trader) || '%'
        order by e.is_active desc limit 1)
      else apex_chat_api._employee(p_email) end as id
  ),
  mine as (
    select c.id, c.name, c.country, c.crm_stage
    from core.companies c
    where c.merged_into_id is null and c.owner_employee_id = (select id from owner)
      -- Clients only: companies that bought from us (prospects without contracts stay out of the list).
      and exists (select 1 from core.deals d where d.customer_company_id = c.id and d.contract_type = 'S')
  ),
  stats as (
    select m.id,
           max(coalesce(d.closed_at, d.created_at))::date as last_purchase,
           count(distinct coalesce(d.contract_id, d.id::text)) filter (where coalesce(d.closed_at, d.created_at) >= now() - interval '12 months') as contracts_12m,
           round(sum(d.quantity_kg * d.sell_price_eur_per_kg) filter (where coalesce(d.closed_at, d.created_at) >= now() - interval '12 months')) as eur_12m,
           (select string_agg(n, ', ') from (
              select coalesce(p.canonical_name, d2.product_name_raw) as n
              from core.deals d2 left join core.products p on p.id = d2.product_id
              where d2.customer_company_id = m.id and d2.contract_type = 'S'
              group by 1 order by count(*) desc limit 3) tp) as top_products
    from mine m
    left join core.deals d on d.customer_company_id = m.id and d.contract_type = 'S'
    group by m.id
  )
  select jsonb_build_object(
    'trader', (select full_name from core.employees where id = (select id from owner)),
    'shown', count(*),
    'clients', coalesce(jsonb_agg(jsonb_build_object(
      'companyId', x.id, 'name', x.name, 'country', x.country, 'crmStage', x.crm_stage,
      'lastPurchase', x.last_purchase, 'daysSinceLastPurchase', current_date - x.last_purchase,
      'contracts12m', x.contracts_12m, 'eur12m', x.eur_12m, 'topProducts', x.top_products)
      order by x.last_purchase asc nulls first), '[]'::jsonb))
  from (
    select * from (select * from mine) m join stats s using (id)
    where coalesce(current_date - s.last_purchase, 100000) >= greatest(coalesce(p_min_days_since, 0), 0)
    order by s.last_purchase asc nulls first
    limit least(greatest(coalesce(p_limit, 40), 1), 60)
  ) x;
$$;

-- 4. Produkty po nazwie (wspólne).
create or replace function apex_chat_api.find_products(p_q text, p_limit int default 10)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('productId', id, 'name', canonical_name, 'category', category, 'cnCode', cn_code)), '[]'::jsonb)
  from (
    select * from core.products
    where merged_into_id is null and coalesce(is_active, true) and length(trim(coalesce(p_q, ''))) >= 2
      and canonical_name ilike '%' || trim(p_q) || '%'
    order by length(canonical_name), canonical_name
    limit least(greatest(coalesce(p_limit, 10), 1), 25)
  ) p;
$$;

-- 5. Oferty dostawców (ceny zakupu, wspólne dla wszystkich).
create or replace function apex_chat_api.supplier_offers(p_q text, p_days int default 90, p_limit int default 30)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(x order by (x->>'priceEurPerKg')::numeric nulls last), '[]'::jsonb) from (
    select jsonb_build_object(
      'supplier', c.name, 'country', c.country, 'producer', o.producer_name,
      'product', coalesce(p.canonical_name, o.product_name_raw), 'price', o.price, 'currency', o.currency,
      'priceUnit', o.price_unit, 'priceEurPerKg', round(o.price_eur_per_kg, 3), 'quantity', o.quantity, 'unit', o.unit,
      'incoterms', o.incoterms, 'location', o.location, 'leadTime', o.lead_time, 'paymentTerms', o.payment_terms,
      'certificates', o.certificates, 'offeredAt', o.offered_at::date, 'validUntil', o.valid_until,
      'source', o.source) as x
    from core.offers o
    left join core.products p on p.id = o.product_id
    left join core.companies c on c.id = o.company_id
    where o.direction = 'supplier_to_us' and length(trim(coalesce(p_q, ''))) >= 2
      and (p.canonical_name ilike '%' || trim(p_q) || '%' or o.product_name_raw ilike '%' || trim(p_q) || '%')
      and coalesce(o.last_seen_at, o.offered_at, o.created_at) >= now() - make_interval(days => least(greatest(coalesce(p_days, 90), 1), 730))
    order by coalesce(o.last_seen_at, o.offered_at, o.created_at) desc
    limit least(greatest(coalesce(p_limit, 30), 1), 50)
  ) t;
$$;

-- 6. BID SELL / BID BUY z Apex (i tak widoczne na grupach WhatsApp, wspólne).
create or replace function apex_chat_api.apex_bids(p_q text, p_side text default null, p_days int default 30, p_limit int default 30)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(x order by x->>'offeredAt' desc), '[]'::jsonb) from (
    select jsonb_build_object(
      'side', o.direction, 'product', coalesce(p.canonical_name, o.product_name_raw),
      'price', o.price, 'currency', o.currency, 'priceUnit', o.price_unit, 'priceEurPerKg', round(o.price_eur_per_kg, 3),
      'quantity', o.quantity, 'unit', o.unit, 'incoterms', o.incoterms, 'location', o.location,
      'postedBy', e.full_name, 'offeredAt', o.offered_at::date, 'validUntil', o.valid_until,
      'text', left(o.raw_text, 300)) as x
    from core.offers o
    left join core.products p on p.id = o.product_id
    left join core.employees e on e.id = o.employee_id
    where o.source = 'apex_bid' and o.direction in ('bid_sell', 'bid_buy')
      and (p_side is null or o.direction = p_side)
      and (length(trim(coalesce(p_q, ''))) < 2 or p.canonical_name ilike '%' || trim(p_q) || '%'
           or o.product_name_raw ilike '%' || trim(p_q) || '%' or o.raw_text ilike '%' || trim(p_q) || '%')
      and coalesce(o.last_seen_at, o.offered_at, o.created_at) >= now() - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 365))
    order by coalesce(o.offered_at, o.created_at) desc
    limit least(greatest(coalesce(p_limit, 30), 1), 50)
  ) t;
$$;

-- 7. Którzy z MOICH klientów kupowali dany towar (admin: wszyscy klienci).
create or replace function apex_chat_api.product_buyers(p_email text, p_all boolean, p_q text, p_months int default 24)
returns jsonb language sql stable security definer set search_path = '' as $$
  with me as (select apex_chat_api._employee(p_email) as id)
  select coalesce(jsonb_agg(x order by x->>'lastPurchase' desc), '[]'::jsonb) from (
    select jsonb_build_object(
      'companyId', c.id, 'client', c.name, 'owner', e.full_name,
      'product', string_agg(distinct coalesce(p.canonical_name, d.product_name_raw), ', '),
      'contracts', count(distinct coalesce(d.contract_id, d.id::text)), 'quantityKg', sum(d.quantity_kg),
      'lastPurchase', max(coalesce(d.closed_at, d.created_at))::date,
      'lastPriceEurPerKg', (array_agg(d.sell_price_eur_per_kg order by coalesce(d.closed_at, d.created_at) desc))[1]) as x
    from core.deals d
    join core.companies c on c.id = d.customer_company_id and c.merged_into_id is null
    left join core.employees e on e.id = c.owner_employee_id
    left join core.products p on p.id = d.product_id
    where d.contract_type = 'S' and length(trim(coalesce(p_q, ''))) >= 2
      and (p.canonical_name ilike '%' || trim(p_q) || '%' or d.product_name_raw ilike '%' || trim(p_q) || '%')
      and coalesce(d.closed_at, d.created_at) >= now() - make_interval(months => least(greatest(coalesce(p_months, 24), 1), 120))
      and (p_all or ((select id from me) is not null and c.owner_employee_id = (select id from me)))
    group by c.id, c.name, e.full_name
    limit 40
  ) t;
$$;

-- 8. Moja poczta: streszczenia maili TYLKO z własnej skrzynki pytającego (bez treści, bez spamu).
create or replace function apex_chat_api.my_mail(p_email text, p_q text default null, p_days int default 30, p_limit int default 25)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(x order by x->>'sentAt' desc), '[]'::jsonb) from (
    select jsonb_build_object(
      'sentAt', m.sent_at, 'direction', m.direction, 'from', m.from_address, 'to', m.to_addresses,
      'subject', left(m.subject, 200), 'category', k.category, 'summary', k.summary, 'products', k.products) as x
    from raw.emails m
    left join raw.email_classifications k on k.email_id = m.id
    where lower(m.mailbox) = lower(trim(p_email))
      and coalesce(k.category, '') <> 'marketing_spam' and coalesce(m.folder, '') not ilike '%spam%'
      and m.sent_at >= now() - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 365))
      and (length(trim(coalesce(p_q, ''))) < 2
           or m.subject ilike '%' || trim(p_q) || '%' or m.from_address ilike '%' || trim(p_q) || '%'
           or m.to_addresses::text ilike '%' || trim(p_q) || '%' or k.summary ilike '%' || trim(p_q) || '%')
    order by m.sent_at desc
    limit least(greatest(coalesce(p_limit, 25), 1), 40)
  ) t;
$$;

-- 9. Moje podpowiedzi sprzedażowe i alerty BID SELL (tylko własne).
create or replace function apex_chat_api.my_signals(p_email text, p_days int default 30)
returns jsonb language sql stable security definer set search_path = '' as $$
  with me as (select apex_chat_api._employee(p_email) as id)
  select jsonb_build_object(
    'salesProposals', coalesce((select jsonb_agg(jsonb_build_object(
        'client', c.name, 'product', p.canonical_name, 'signal', s.signal, 'rhythm', s.rhythm, 'status', s.status,
        'createdAt', s.created_at::date, 'reaction', s.reaction) order by s.created_at desc)
      from core.sales_proposals s
      left join core.companies c on c.id = s.company_id
      left join core.products p on p.id = s.product_id
      where s.employee_id = (select id from me) and not coalesce(s.is_test, false)
        and s.created_at >= now() - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 180))), '[]'::jsonb),
    'bidSellAlerts', coalesce((select jsonb_agg(jsonb_build_object(
        'client', c.name, 'product', p.canonical_name, 'bidPriceEurPerKg', a.bid_price_eur_per_kg,
        'lastPriceEurPerKg', a.last_price_eur_per_kg, 'alertedAt', a.alerted_at::date, 'reaction', a.reaction)
        order by a.alerted_at desc)
      from core.bid_sell_alerts a
      left join core.companies c on c.id = a.company_id
      left join core.products p on p.id = a.product_id
      where a.employee_id = (select id from me)
        and a.alerted_at >= now() - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 180))), '[]'::jsonb));
$$;

-- 10. Status regulacyjny towaru (novel food UE, wspólny).
create or replace function apex_chat_api.product_regulatory(p_q text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('product', v.canonical_name, 'status', v.status, 'items', v.items,
    'checkedAt', v.checked_at::date)), '[]'::jsonb)
  from (
    select * from core.v_product_regulatory
    where length(trim(coalesce(p_q, ''))) >= 2 and canonical_name ilike '%' || trim(p_q) || '%'
    order by length(canonical_name) limit 10
  ) v;
$$;

revoke all on all functions in schema apex_chat_api from public, anon, authenticated;
grant execute on all functions in schema apex_chat_api to service_role;
