-- Contracts → dane wysyłki (9.12.2026, prośba Pawła): opcjonalny numer śledzenia, link do śledzenia i notatki
-- (szczegóły wysyłki, dostawy). Osobna tabela, nie treść kontraktu: zmiana nie zeruje akceptacji ani podpisów.
-- Wpisują logistyka (View contracts), administracja kontraktów, osoby od packing list i admini; widzi każdy, kto widzi
-- kontrakt (sprawdza serwer Intranetu, api/_lib/contracts.ts).
-- Uruchamia właściciel w SQL Editorze projektu nutri-central-db (blbcudymvackpudywdyy), po contracts_api.sql.
-- Można uruchomić ponownie. Potem ponownie contracts_deliveries.sql (lista Deliveries pokazuje tracking).

create table if not exists contracts.shipping_info (
  contract_id text primary key references contracts.contracts(id),
  tracking_number text not null default '',
  tracking_link text not null default '',
  notes text not null default '',
  updated_by jsonb,
  updated_at timestamptz not null default now()
);
alter table contracts.shipping_info enable row level security;
revoke all on contracts.shipping_info from public, anon, authenticated;
grant all on contracts.shipping_info to service_role;

create or replace function contracts_api.shipping_json(s contracts.shipping_info)
returns jsonb language sql immutable as $$
  select case when s.contract_id is null then null else jsonb_build_object(
    'trackingNumber', s.tracking_number, 'trackingLink', s.tracking_link, 'notes', s.notes,
    'updatedBy', s.updated_by, 'updatedAt', s.updated_at) end;
$$;

create or replace function contracts_api.shipping_get(p_id text)
returns jsonb language sql stable security definer set search_path = contracts, public as $$
  select contracts_api.shipping_json(s) from contracts.shipping_info s where s.contract_id = p_id;
$$;

-- Zapis z wpisem w historii kontraktu (jeśli coś się zmieniło). Zwraca { before, after }.
create or replace function contracts_api.shipping_set(p_id text, p_info jsonb, p_actor jsonb)
returns jsonb language plpgsql volatile security definer set search_path = contracts, public as $$
declare
  v_status text;
  v_before contracts.shipping_info;
  v_after contracts.shipping_info;
  v_number text := left(trim(coalesce(p_info->>'trackingNumber', '')), 120);
  v_link text := left(trim(coalesce(p_info->>'trackingLink', '')), 500);
  v_notes text := left(trim(coalesce(p_info->>'notes', '')), 2000);
begin
  select status into v_status from contracts.contracts where id = p_id for update;
  if not found then raise exception 'Contract % does not exist.', p_id using errcode = 'P0001'; end if;
  if v_status = 'cancelled' then raise exception 'The contract is cancelled.' using errcode = 'P0001'; end if;
  select * into v_before from contracts.shipping_info where contract_id = p_id;
  if v_before.contract_id is not null and v_before.tracking_number = v_number and v_before.tracking_link = v_link and v_before.notes = v_notes then
    return jsonb_build_object('before', contracts_api.shipping_json(v_before), 'after', contracts_api.shipping_json(v_before));
  end if;
  insert into contracts.shipping_info as s (contract_id, tracking_number, tracking_link, notes, updated_by, updated_at)
  values (p_id, v_number, v_link, v_notes, jsonb_build_object('email', lower(p_actor->>'email'), 'name', p_actor->>'name'), now())
  on conflict (contract_id) do update set tracking_number = excluded.tracking_number, tracking_link = excluded.tracking_link,
    notes = excluded.notes, updated_by = excluded.updated_by, updated_at = excluded.updated_at
  returning * into v_after;
  insert into contracts.events (contract_id, actor_email, actor_name, action, from_status, to_status, comment)
  values (p_id, lower(p_actor->>'email'), p_actor->>'name', 'shipping', v_status, v_status,
    nullif(concat_ws(' · ', nullif(v_number, ''), nullif(v_link, ''), nullif(v_notes, '')), ''));
  return jsonb_build_object('before', contracts_api.shipping_json(v_before), 'after', contracts_api.shipping_json(v_after));
end $$;

revoke all on function contracts_api.shipping_json(contracts.shipping_info) from public, anon, authenticated;
revoke all on function contracts_api.shipping_get(text) from public, anon, authenticated;
revoke all on function contracts_api.shipping_set(text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function contracts_api.shipping_json(contracts.shipping_info) to service_role;
grant execute on function contracts_api.shipping_get(text) to service_role;
grant execute on function contracts_api.shipping_set(text, jsonb, jsonb) to service_role;

notify pgrst, 'reload schema';
