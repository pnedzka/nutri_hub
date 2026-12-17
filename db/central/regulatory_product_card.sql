-- Regulatory status → karta produktu (17.12.2026, prośba Pawła: wiersz listy „Our products” otwiera szczegóły produktu
-- z nazwą łacińską, listą kontraktów z tym towarem, wpisami ze źródeł, historią statusu, otwartymi ticketami BID BUY
-- oraz kodem enova i CN i powodami wpisanymi w kontraktach).
-- Uruchamia właściciel w SQL Editorze projektu nutri-central-db (blbcudymvackpudywdyy). Można uruchomić ponownie.
-- Zależy od: regulatory_novel_food.sql, regulatory_check.sql, contracts_api.sql, bid_board.sql.

-- 1. Historia statusu produktu: wpis przy każdej zmianie statusu wyliczanego w core.v_product_regulatory
--    (dopasowanie Claude, ocena bez wpisu, zmiana wpisu w źródłach UE/PL). Pierwszy wpis = stan z 17.12.2026.
create table if not exists core.product_regulatory_history (
  id bigint generated always as identity primary key,
  product_id bigint not null references core.products(id) on delete cascade,
  status text not null,
  previous_status text,
  items jsonb,
  note text,
  changed_at timestamptz not null default now()
);
create index if not exists product_regulatory_history_product on core.product_regulatory_history (product_id, changed_at desc);
alter table core.product_regulatory_history enable row level security;

-- Zapisuje zmianę statusu wskazanych produktów (tylko gdy status różni się od ostatniego wpisu).
create or replace function core.reg_log_products(p_ids bigint[])
returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into core.product_regulatory_history (product_id, status, previous_status, items, note)
  select v.product_id, v.status, last.status, v.items, c.note
  from core.v_product_regulatory v
  left join core.product_regulatory_checks c on c.product_id = v.product_id
  left join lateral (
    select h.status from core.product_regulatory_history h
    where h.product_id = v.product_id order by h.changed_at desc, h.id desc limit 1
  ) last on true
  where v.product_id = any(p_ids)
    and v.status is distinct from coalesce(last.status, 'unchecked');
exception when others then
  -- Historia nigdy nie może zatrzymać synchronizacji n8n ani dopasowania.
  raise warning 'reg_log_products: %', sqlerrm;
end;
$$;

create or replace function core.reg_history_from_match()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform core.reg_log_products(array[coalesce(new.product_id, old.product_id)]);
  return null;
end;
$$;

create or replace function core.reg_history_from_item()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then return null; end if;
  perform core.reg_log_products(array(
    select pr.product_id from core.product_regulatory pr where pr.reg_item_id = coalesce(new.id, old.id)));
  return null;
end;
$$;

drop trigger if exists reg_history on core.product_regulatory;
create trigger reg_history after insert or update or delete on core.product_regulatory
  for each row execute function core.reg_history_from_match();
drop trigger if exists reg_history on core.product_regulatory_checks;
create trigger reg_history after insert or update or delete on core.product_regulatory_checks
  for each row execute function core.reg_history_from_match();
drop trigger if exists reg_history on core.reg_items;
create trigger reg_history after update or delete on core.reg_items
  for each row execute function core.reg_history_from_item();

-- Stan wyjściowy (tylko raz: produkty bez żadnego wpisu, bez „unchecked”).
insert into core.product_regulatory_history (product_id, status, previous_status, items, note, changed_at)
select v.product_id, v.status, null, v.items, c.note, coalesce(c.checked_at, now())
from core.v_product_regulatory v
left join core.product_regulatory_checks c on c.product_id = v.product_id
where v.status <> 'unchecked'
  and not exists (select 1 from core.product_regulatory_history h where h.product_id = v.product_id);

-- 2. Karta produktu. p_email = pytający (jego własne kontrakty), p_all = widzi wszystkie kontrakty
--    (admin, contracts-archive, contracts-view: ta sama reguła co Archive (intranet)), p_tickets = widzi tablicę BID BUY.
create or replace function contracts_api.regulatory_product(p_id bigint, p_email text, p_all boolean, p_tickets boolean)
returns jsonb language sql stable security definer set search_path = '' as $$
  with prod as (
    select p.id, p.canonical_name, p.category, p.enova_code, p.cn_code, v.status, v.checked_at, c.note
    from core.products p
    join core.v_product_regulatory v on v.product_id = p.id
    left join core.product_regulatory_checks c on c.product_id = p.id
    where p.id = p_id and p.merged_into_id is null
  ), me as (
    select e.id from core.employees e where lower(e.email::text) = lower(trim(coalesce(p_email, ''))) limit 1
  ), deals as (
    select distinct on (d.contract_id)
      d.contract_id, d.hub_contract_id, d.contract_type, d.contract_status, coalesce(d.closed_at, d.created_at) as at,
      d.quantity_kg, coalesce(cu.name, su.name) as company, e.full_name as trader,
      (d.employee_id is not null and d.employee_id = (select id from me)) as mine
    from core.deals d
    left join core.companies cu on cu.id = d.customer_company_id
    left join core.companies su on su.id = d.supplier_company_id
    left join core.employees e on e.id = d.employee_id
    where d.product_id = p_id and d.source = 'intranet' and d.contract_id is not null
    order by d.contract_id, d.quantity_kg desc nulls last
  ), shown as (
    select * from deals where p_all or mine
  ), reasons as (
    select k.id, k.type, k.owner_name, k.submission_date, k.data->'regulatory'->>'reason' as reason
    from contracts.contracts k
    where k.data->'regulatory'->'products' @> jsonb_build_array(jsonb_build_object('productId', p_id))
      and (p_all or lower(k.owner_email) = lower(trim(coalesce(p_email, ''))))
  )
  select case when not exists (select 1 from prod) then null else jsonb_build_object(
    'productId', (select id from prod),
    'product', (select canonical_name from prod),
    'category', (select category from prod),
    'enovaCode', (select enova_code from prod),
    'cnCode', (select cn_code from prod),
    'status', (select status from prod),
    'note', (select note from prod),
    'checkedAt', (select checked_at from prod),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', i.id, 'substance', i.substance, 'part', coalesce(i.part, ''), 'status', i.status, 'note', i.scope_note,
        'source', i.source, 'legalBasis', i.legal_basis, 'url', i.url, 'reason', pr.reason, 'confidence', pr.confidence)
        order by array_position(array['forbidden','pending','conditional','allowed'], i.status), i.substance)
      from core.product_regulatory pr join core.reg_items i on i.id = pr.reg_item_id
      where pr.product_id = p_id and not pr.rejected), '[]'::jsonb),
    'contracts', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', contract_id, 'inHub', hub_contract_id is not null, 'type', contract_type, 'status', contract_status,
        'date', at, 'quantityKg', quantity_kg, 'company', company, 'trader', trader) order by at desc nulls last)
      from shown), '[]'::jsonb),
    'otherContracts', (select count(*) from deals) - (select count(*) from shown),
    'reasons', coalesce((
      select jsonb_agg(jsonb_build_object('contractId', id, 'type', type, 'owner', owner_name, 'date', submission_date, 'reason', reason)
        order by submission_date desc nulls last) from reasons), '[]'::jsonb),
    'history', coalesce((
      select jsonb_agg(jsonb_build_object('status', h.status, 'previousStatus', h.previous_status, 'items', h.items, 'note', h.note, 'at', h.changed_at)
        order by h.changed_at desc, h.id desc)
      from (select * from core.product_regulatory_history where product_id = p_id order by changed_at desc, id desc limit 50) h), '[]'::jsonb),
    'tickets', case when p_tickets then coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', b.id, 'stage', b.stage, 'createdAt', b.generated_at, 'customer', co.name, 'quantityKg', b.requested_quantity_kg,
        'check', r.status) order by b.generated_at desc)
      from core.bid_proposals b
      left join core.companies co on co.id = b.customer_company_id
      left join core.bid_proposal_regulatory r on r.proposal_id = b.id
      where b.product_id = p_id and b.stage in ('new', 'sourcing', 'offered')), '[]'::jsonb) else null end
  ) end;
$$;

revoke all on function contracts_api.regulatory_product(bigint, text, boolean, boolean) from public, anon, authenticated;
grant execute on function contracts_api.regulatory_product(bigint, text, boolean, boolean) to service_role;
revoke all on function core.reg_log_products(bigint[]) from public, anon, authenticated;
