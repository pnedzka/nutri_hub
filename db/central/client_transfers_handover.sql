-- Oddanie własnych klientów innemu traderowi (17.12.2026, prośba właściciela: Michał Roman ma sam oddawać kontakty).
-- Osoba z uprawnieniem „Hand over own clients” (client-handover) wybiera w Intranecie (Client transfers) swoje firmy
-- z HubSpot i nowego opiekuna. Bez wniosku i bez zgody: wpis od razu „approved” (zatwierdza sam oddający), a ten sam
-- workflow n8n (BmXqu4zvyro0A09a) przepisuje w HubSpot firmę, jej kontakty i otwarte zadania.
-- source = 'handover', contract_id = null. Wymaga contracts_client_transfers.sql i client_transfers_owner_lookup.sql.
-- Uruchamia właściciel w SQL Editorze nutri-central-db. Można uruchomić ponownie.

-- 1. Nowe źródło wpisu.
alter table contracts.client_transfers drop constraint if exists client_transfers_source;
alter table contracts.client_transfers add constraint client_transfers_source
  check (source in ('contract', 'owner-lookup', 'handover') and (source <> 'contract' or contract_id is not null));

-- 2. Własne firmy (główne po scaleniach), z wyszukiwaniem po nazwie; najwyżej p_limit, plus liczba wszystkich.
create or replace function contracts_api.transfer_my_companies(p_email text, p_query text default '', p_limit int default 50)
returns jsonb language sql stable security definer set search_path = contracts, core, public as $$
  with mine as (
    select c.id, c.hubspot_company_id, c.name, c.country
    from core.companies c
    join core.employees e on e.id = c.owner_employee_id
    where c.merged_into_id is null and c.hubspot_company_id is not null
      and lower(e.email::text) = lower(trim(coalesce(p_email, '')))
      and (coalesce(trim(p_query), '') = '' or c.name ilike '%' || trim(p_query) || '%')
  )
  select jsonb_build_object(
    'total', (select count(*) from mine),
    'companies', coalesce((
      select jsonb_agg(jsonb_build_object('companyId', m.id, 'hubspotCompanyId', m.hubspot_company_id, 'companyName', m.name,
        'country', m.country, 'ownerEmail', lower(trim(p_email)), 'ownerName', null,
        'open', (select contracts_api.transfer_json(t) from contracts.client_transfers t
                 where t.company_id = m.id and t.status in ('pending', 'approved') order by t.requested_at desc limit 1))
        order by m.name)
      from (select * from mine order by name limit greatest(1, least(coalesce(p_limit, 50), 200))) m), '[]'::jsonb));
$$;

-- 3. Kto może zostać opiekunem: aktywni właściciele w HubSpot (bez nich n8n nie przepisze).
create or replace function contracts_api.transfer_owner_emails()
returns text[] language sql stable security definer set search_path = raw, public as $$
  select coalesce(array_agg(distinct lower(o.payload->>'email')), '{}')
  from raw.hubspot_owners o
  where coalesce(o.payload->>'archived', 'false') <> 'true' and coalesce(o.payload->>'email', '') <> '';
$$;

-- 4. Oddanie jednej firmy: tylko jej obecny opiekun, od razu zatwierdzone.
create or replace function contracts_api.transfer_handover_company(p_hubspot_company_id bigint, p_actor jsonb, p_to jsonb,
  p_reason text default '', p_env text default 'production')
returns jsonb language plpgsql security definer set search_path = contracts, core, public as $$
declare
  v jsonb := contracts_api.transfer_company(p_hubspot_company_id);
  v_actor text := lower(trim(coalesce(p_actor->>'email', '')));
  v_to text := lower(trim(coalesce(p_to->>'email', '')));
  t contracts.client_transfers;
begin
  if v is null then
    raise exception 'This company is not in the central database yet. It is copied from HubSpot every morning at 6:00; try again tomorrow.' using errcode = 'P0001';
  end if;
  if v_actor = '' or v_to = '' then raise exception 'Who hands over or the new owner is missing.' using errcode = 'P0001'; end if;
  if coalesce(v->>'ownerEmail', '') <> v_actor then raise exception 'You can hand over only your own clients.' using errcode = 'P0001'; end if;
  if v_to = v_actor then raise exception 'Choose another person as the new owner.' using errcode = 'P0001'; end if;
  if jsonb_typeof(v->'open') = 'object' then
    raise exception 'A request to move this client is already open.' using errcode = 'P0001';
  end if;
  insert into contracts.client_transfers (contract_id, source, company_id, company_name, from_email, from_name, to_email, to_name,
    reason, status, env, requested_by_email, requested_by_name, decided_by_email, decided_by_name, decided_at)
  values (null, 'handover', (v->>'companyId')::bigint, v->>'companyName', v_actor,
    coalesce(nullif(v->>'ownerName', ''), coalesce(p_actor->>'name', '')), v_to, coalesce(p_to->>'name', ''),
    left(trim(coalesce(p_reason, '')), 1000), 'approved', coalesce(nullif(p_env, ''), 'production'),
    v_actor, coalesce(p_actor->>'name', ''), v_actor, coalesce(p_actor->>'name', ''), now())
  returning * into t;
  return contracts_api.transfer_json(t);
end $$;

revoke all on function contracts_api.transfer_my_companies(text, text, int) from public, anon, authenticated;
revoke all on function contracts_api.transfer_owner_emails() from public, anon, authenticated;
revoke all on function contracts_api.transfer_handover_company(bigint, jsonb, jsonb, text, text) from public, anon, authenticated;
grant execute on function contracts_api.transfer_my_companies(text, text, int) to service_role;
grant execute on function contracts_api.transfer_owner_emails() to service_role;
grant execute on function contracts_api.transfer_handover_company(bigint, jsonb, jsonb, text, text) to service_role;

notify pgrst, 'reload schema';
