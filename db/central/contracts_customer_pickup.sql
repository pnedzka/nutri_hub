-- Contracts → odbiór własny klienta (18.12.2026, prośba Pawła): w Shipping details kontraktu sprzedaży logistyka
-- (i każdy, kto wpisuje dane wysyłki) zaznacza, że klient sam odbiera towar z naszego magazynu. Wtedy adres docelowy
-- nas nie interesuje: Deliveries pokazuje „collects from our warehouse” zamiast miejsca dostawy.
-- Osobna kolumna w contracts.shipping_info: zmiana nie zeruje akceptacji ani podpisów.
-- Uruchamia właściciel w SQL Editorze projektu nutri-central-db (blbcudymvackpudywdyy), po contracts_shipping.sql.
-- Można uruchomić ponownie. contracts_deliveries.sql nie trzeba powtarzać (czyta shipping_json).

alter table contracts.shipping_info add column if not exists customer_pickup boolean not null default false;

create or replace function contracts_api.shipping_json(s contracts.shipping_info)
returns jsonb language sql immutable as $$
  select case when s.contract_id is null then null else jsonb_build_object(
    'trackingNumber', s.tracking_number, 'trackingLink', s.tracking_link, 'notes', s.notes,
    'customerPickup', s.customer_pickup,
    'updatedBy', s.updated_by, 'updatedAt', s.updated_at) end;
$$;

-- Zapis z wpisem w historii kontraktu (jeśli coś się zmieniło). Zwraca { before, after }.
create or replace function contracts_api.shipping_set(p_id text, p_info jsonb, p_actor jsonb)
returns jsonb language plpgsql volatile security definer set search_path = contracts, public as $$
declare
  v_status text;
  v_type text;
  v_before contracts.shipping_info;
  v_after contracts.shipping_info;
  v_number text := left(trim(coalesce(p_info->>'trackingNumber', '')), 120);
  v_link text := left(trim(coalesce(p_info->>'trackingLink', '')), 500);
  v_notes text := left(trim(coalesce(p_info->>'notes', '')), 2000);
  v_pickup boolean := coalesce((p_info->>'customerPickup')::boolean, false);
begin
  select status, type into v_status, v_type from contracts.contracts where id = p_id for update;
  if not found then raise exception 'Contract % does not exist.', p_id using errcode = 'P0001'; end if;
  if v_status = 'cancelled' then raise exception 'The contract is cancelled.' using errcode = 'P0001'; end if;
  -- Odbiór własny tylko przy sprzedaży.
  if v_type <> 'S' then v_pickup := false; end if;
  select * into v_before from contracts.shipping_info where contract_id = p_id;
  if v_before.contract_id is not null and v_before.tracking_number = v_number and v_before.tracking_link = v_link
     and v_before.notes = v_notes and v_before.customer_pickup = v_pickup then
    return jsonb_build_object('before', contracts_api.shipping_json(v_before), 'after', contracts_api.shipping_json(v_before));
  end if;
  insert into contracts.shipping_info as s (contract_id, tracking_number, tracking_link, notes, customer_pickup, updated_by, updated_at)
  values (p_id, v_number, v_link, v_notes, v_pickup, jsonb_build_object('email', lower(p_actor->>'email'), 'name', p_actor->>'name'), now())
  on conflict (contract_id) do update set tracking_number = excluded.tracking_number, tracking_link = excluded.tracking_link,
    notes = excluded.notes, customer_pickup = excluded.customer_pickup, updated_by = excluded.updated_by, updated_at = excluded.updated_at
  returning * into v_after;
  insert into contracts.events (contract_id, actor_email, actor_name, action, from_status, to_status, comment)
  values (p_id, lower(p_actor->>'email'), p_actor->>'name', 'shipping', v_status, v_status,
    nullif(concat_ws(' · ', case when v_pickup then 'Customer pickup' end, nullif(v_number, ''), nullif(v_link, ''), nullif(v_notes, '')), ''));
  return jsonb_build_object('before', contracts_api.shipping_json(v_before), 'after', contracts_api.shipping_json(v_after));
end $$;

revoke all on function contracts_api.shipping_json(contracts.shipping_info) from public, anon, authenticated;
revoke all on function contracts_api.shipping_set(text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function contracts_api.shipping_json(contracts.shipping_info) to service_role;
grant execute on function contracts_api.shipping_set(text, jsonb, jsonb) to service_role;

notify pgrst, 'reload schema';
