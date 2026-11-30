-- Contracts → packing listy przy kontraktach sprzedaży (30.11.2026, decyzje Pawła; plan: Claude Doc „Plan: packing
-- list w centrum aplikacji”). Zastępuje packing list starego intranetu.
-- Uruchamia właściciel w SQL Editorze projektu nutri-central-db (blbcudymvackpudywdyy), po contracts_api.sql i
-- contracts_archive.sql. Niczego nie usuwa; można uruchomić ponownie.
--
-- Obieg: handlowiec (albo administracja) przygotowuje packing list → wysyła do podpisu → osoba z contracts-sign albo
-- admin z działu Board podpisuje i wydaje dokument (albo zwraca z komentarzem). Zmiana po wysłaniu lub wydaniu wraca do
-- szkicu. Kto może wykonać krok, sprawdza serwer centrum (api/_lib/contracts.ts); baza pilnuje kolejności statusów.
-- Numer: PL-<numer kontraktu>-<kolejny>, jak w intranecie.

-- 1. Packing listy. Treść (nadawca, odbiorca, transport, pozycje) w data, kształt w shared/packingList.ts.
create table if not exists contracts.packing_lists (
  id text primary key,                                   -- PL-151-S-MN-2026-1
  contract_id text not null references contracts.contracts(id),
  seq int not null,
  status text not null check (status in ('draft', 'signature', 'issued', 'cancelled')),
  data jsonb not null,
  version int not null default 1,
  prepared_by jsonb not null,                            -- {email, name, at}
  signed_by jsonb,                                       -- {email, name, title, at}: podpis w PDF
  return_comment text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (contract_id, seq)
);
create index if not exists packing_lists_contract_idx on contracts.packing_lists (contract_id, seq);

-- 2. Zapamiętane opakowanie i kraj pochodzenia produktu z katalogu (core.products), dla kolejnej packing listy.
create table if not exists contracts.product_shipping (
  product_id bigint primary key references core.products(id),
  package_type text,
  net_per_package_kg numeric,
  origin text,
  updated_at timestamptz not null default now()
);

alter table contracts.packing_lists enable row level security;
alter table contracts.product_shipping enable row level security;
revoke all on contracts.packing_lists, contracts.product_shipping from public, anon, authenticated;
grant all on contracts.packing_lists, contracts.product_shipping to service_role;

-- 3. Jedna packing lista dla przeglądarki.
create or replace function contracts_api.pl_json(p contracts.packing_lists)
returns jsonb language sql stable security definer set search_path = contracts, public as $$
  select jsonb_build_object('id', p.id, 'contractId', p.contract_id, 'status', p.status, 'data', p.data, 'version', p.version,
    'preparedBy', p.prepared_by, 'signedBy', p.signed_by, 'returnComment', p.return_comment,
    'createdAt', p.created_at, 'updatedAt', p.updated_at);
$$;

-- 4. Packing listy kontraktu, w kolejności numerów.
create or replace function contracts_api.pl_list(p_contract_id text)
returns jsonb language sql stable security definer set search_path = contracts, public as $$
  select coalesce(jsonb_agg(contracts_api.pl_json(p) order by p.seq), '[]'::jsonb)
  from contracts.packing_lists p where p.contract_id = p_contract_id;
$$;

create or replace function contracts_api.pl_get(p_id text)
returns jsonb language sql stable security definer set search_path = contracts, public as $$
  select contracts_api.pl_json(p) from contracts.packing_lists p where p.id = p_id;
$$;

-- 5. Nowa packing lista (p_id null) albo zmiana istniejącej: zmiana po wysłaniu do podpisu lub po wydaniu wraca do
--    szkicu i zdejmuje podpis. Wpis w historii kontraktu (contracts.events) z treścią.
create or replace function contracts_api.pl_save(p_contract_id text, p_id text, p_data jsonb, p_actor jsonb)
returns jsonb language plpgsql volatile security definer set search_path = contracts, public as $$
declare
  v_contract contracts.contracts;
  v_row contracts.packing_lists;
  v_seq int;
  v_who jsonb := jsonb_build_object('email', lower(p_actor->>'email'), 'name', p_actor->>'name', 'at', now());
begin
  select * into v_contract from contracts.contracts where id = p_contract_id for update;
  if not found then raise exception 'Contract % does not exist.', p_contract_id using errcode = 'P0001'; end if;
  if v_contract.type <> 'S' then raise exception 'Packing lists are made for sales contracts only.' using errcode = 'P0001'; end if;
  if v_contract.status not in ('signature', 'board', 'signed', 'client_signed') then
    raise exception 'A packing list can be made once administration has accepted the contract.' using errcode = 'P0001';
  end if;
  if p_id is null then
    select coalesce(max(seq), 0) + 1 into v_seq from contracts.packing_lists where contract_id = p_contract_id;
    insert into contracts.packing_lists (id, contract_id, seq, status, data, prepared_by)
    values ('PL-' || p_contract_id || '-' || v_seq, p_contract_id, v_seq, 'draft', p_data, v_who)
    returning * into v_row;
    insert into contracts.events (contract_id, actor_email, actor_name, action, from_status, to_status, comment, snapshot)
    values (p_contract_id, v_who->>'email', v_who->>'name', 'pl_created', v_contract.status, v_contract.status, v_row.id, p_data);
  else
    select * into v_row from contracts.packing_lists where id = p_id and contract_id = p_contract_id for update;
    if not found then raise exception 'Packing list % does not exist.', p_id using errcode = 'P0001'; end if;
    if v_row.status = 'cancelled' then raise exception 'A cancelled packing list cannot be changed.' using errcode = 'P0001'; end if;
    update contracts.packing_lists set data = p_data, status = 'draft', version = version + 1, prepared_by = v_who,
      signed_by = null, return_comment = null, updated_at = now()
    where id = p_id returning * into v_row;
    insert into contracts.events (contract_id, actor_email, actor_name, action, from_status, to_status, comment, snapshot)
    values (p_contract_id, v_who->>'email', v_who->>'name', 'pl_updated', v_contract.status, v_contract.status, v_row.id, p_data);
  end if;
  return contracts_api.pl_json(v_row);
end $$;

-- 6. Krok obiegu. p_action: submit | sign | return | cancel. p_extra przy sign: {title}.
create or replace function contracts_api.pl_act(p_id text, p_action text, p_actor jsonb, p_comment text default null, p_extra jsonb default '{}')
returns jsonb language plpgsql volatile security definer set search_path = contracts, public as $$
declare
  v_row contracts.packing_lists;
  v_contract_status text;
  v_to text;
  v_who jsonb := jsonb_build_object('email', lower(p_actor->>'email'), 'name', p_actor->>'name', 'at', now());
begin
  select * into v_row from contracts.packing_lists where id = p_id for update;
  if not found then raise exception 'Packing list % does not exist.', p_id using errcode = 'P0001'; end if;
  v_to := case
    when p_action = 'submit' and v_row.status = 'draft' then 'signature'
    when p_action = 'sign' and v_row.status = 'signature' then 'issued'
    when p_action = 'return' and v_row.status = 'signature' then 'draft'
    when p_action = 'cancel' and v_row.status <> 'cancelled' then 'cancelled'
  end;
  if v_to is null then raise exception 'This step is not possible: the packing list is already at another stage. Refresh the page.' using errcode = 'P0001'; end if;
  if p_action = 'return' and nullif(trim(p_comment), '') is null then raise exception 'Write what needs to be corrected.' using errcode = 'P0001'; end if;
  update contracts.packing_lists set status = v_to, updated_at = now(),
    signed_by = case when p_action = 'sign' then v_who || jsonb_build_object('title', coalesce(p_extra->>'title', '')) when p_action = 'return' then null else signed_by end,
    return_comment = case when p_action = 'return' then trim(p_comment) when p_action = 'submit' then null else return_comment end
  where id = p_id returning * into v_row;
  select status into v_contract_status from contracts.contracts where id = v_row.contract_id;
  insert into contracts.events (contract_id, actor_email, actor_name, action, from_status, to_status, comment)
  values (v_row.contract_id, v_who->>'email', v_who->>'name', 'pl_' || p_action, v_contract_status, v_contract_status,
    v_row.id || coalesce(': ' || nullif(trim(p_comment), ''), ''));
  return contracts_api.pl_json(v_row);
end $$;

-- 7. Zapamiętane opakowanie i pochodzenie produktów z katalogu.
create or replace function contracts_api.pl_defaults(p_ids bigint[])
returns jsonb language sql stable security definer set search_path = contracts, public as $$
  select coalesce(jsonb_object_agg(s.product_id::text, jsonb_build_object('packageType', s.package_type,
    'netPerPackageKg', s.net_per_package_kg, 'origin', s.origin)), '{}'::jsonb)
  from contracts.product_shipping s where s.product_id = any(p_ids);
$$;

-- 8. Po wydaniu: opakowanie i pochodzenie z pozycji zapamiętane przy produktach kontraktu (ostatnie wygrywa).
--    p_lines: [{productId, packageType, netPerPackageKg, origin}]
create or replace function contracts_api.pl_learn(p_lines jsonb)
returns void language sql volatile security definer set search_path = contracts, core, public as $$
  insert into contracts.product_shipping (product_id, package_type, net_per_package_kg, origin, updated_at)
  select distinct on ((l->>'productId')::bigint) (l->>'productId')::bigint, nullif(l->>'packageType', ''),
    nullif(l->>'netPerPackageKg', '')::numeric, nullif(upper(l->>'origin'), ''), now()
  from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) l
  where l->>'productId' ~ '^[0-9]+$' and exists (select 1 from core.products p where p.id = (l->>'productId')::bigint)
  on conflict (product_id) do update set package_type = coalesce(excluded.package_type, product_shipping.package_type),
    net_per_package_kg = coalesce(excluded.net_per_package_kg, product_shipping.net_per_package_kg),
    origin = coalesce(excluded.origin, product_shipping.origin), updated_at = now();
$$;

-- 9. Archive (intranet): archive_get także ze starymi packing listami (tylko do odczytu). Ta sama treść co w
--    contracts_archive.sql, plus pole packingLists.
create or replace function contracts_api.archive_get(p_id text, p_viewer_name text default null)
returns jsonb language sql stable security definer set search_path = raw, public as $$
  select jsonb_build_object('id', a.id, 'type', a.type, 'status', a.status, 'archived', a.archived, 'ownerName', a.owner_name,
    'companyName', a.company_name, 'submissionDate', a.submission_date, 'currency', a.currency, 'amount', a.amount,
    'buyer', (a.payload->'buyer') - 'id', 'products', a.products, 'lines', coalesce(a.payload->'products', '[]'::jsonb), 'delivery', a.payload->'delivery',
    'paymentTerms', a.payload->'paymentTerms', 'requiredDocuments', a.payload->'requiredDocument',
    'representative', a.payload->>'representative', 'signedByRepresentative', a.payload->'isSignedByRepresentative',
    'linkedContractId', a.payload->>'linkedOppositeContractId', 'proformaInvoiceNumber', a.payload->>'proformaInvoiceNumber',
    'vatInvoiceNumber', a.payload->>'vatInvoiceNumber', 'shipmentDate', a.payload->>'shipmentDate',
    'attachments', coalesce((select jsonb_agg(jsonb_build_object('type', at->>'type', 'fileName', at->>'fileName', 'url', at->>'url',
        'uploadedAt', at->>'uploadedAt', 'uploadedBy', at->'uploadedBy'->>'name'))
      from jsonb_array_elements(coalesce(a.payload->'attachments', '[]')) at where at->>'url' like 'https://%'), '[]'::jsonb),
    'packingLists', coalesce((select jsonb_agg(jsonb_build_object('number', pl->>'packingListNumber', 'shipmentDate', pl->'shipmentDate',
        'proformaInvoiceNumber', pl->>'proformaInvoiceNumber', 'vatInvoiceNumber', pl->>'vatInvoiceNumber', 'notes', pl->>'notes',
        'products', coalesce(pl->'products', '[]'::jsonb), 'signed', coalesce((pl->>'isSigned')::boolean, false),
        'signatory', pl->>'packingListSignatory', 'preparedBy', pl->'generatedBy'->>'name', 'signedBy', pl->'signedBy'->>'name')
        order by pl->>'packingListNumber')
      from jsonb_array_elements(case when jsonb_typeof(a.payload->'packingLists') = 'array' then a.payload->'packingLists' else '[]'::jsonb end) pl), '[]'::jsonb))
  from contracts_api.archive_rows() a
  where a.id = p_id and (p_viewer_name is null or lower(a.owner_name) = lower(trim(p_viewer_name)));
$$;

revoke all on function contracts_api.pl_json(contracts.packing_lists), contracts_api.pl_list(text), contracts_api.pl_get(text),
  contracts_api.pl_save(text, text, jsonb, jsonb), contracts_api.pl_act(text, text, jsonb, text, jsonb),
  contracts_api.pl_defaults(bigint[]), contracts_api.pl_learn(jsonb), contracts_api.archive_get(text, text) from public, anon, authenticated;
grant execute on function contracts_api.pl_json(contracts.packing_lists), contracts_api.pl_list(text), contracts_api.pl_get(text),
  contracts_api.pl_save(text, text, jsonb, jsonb), contracts_api.pl_act(text, text, jsonb, text, jsonb),
  contracts_api.pl_defaults(bigint[]), contracts_api.pl_learn(jsonb), contracts_api.archive_get(text, text) to service_role;

-- Data API od razu zna nowe funkcje.
notify pgrst, 'reload schema';
