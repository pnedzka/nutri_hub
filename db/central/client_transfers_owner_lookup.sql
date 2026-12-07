-- Wniosek o przejęcie klienta z HubSpot owner lookup (7.12.2026, decyzja właściciela: ten sam obieg co w kontrakcie).
-- Trader, który w whoisowner znajdzie firmę innego tradera (albo bez opiekuna), prosi w Intranecie
-- (/client-transfers?company=<id firmy w HubSpot>) o jej przepisanie na siebie, z powodem. Zatwierdzają ci sami co przy
-- kontrakcie (admini, administracja kontraktów, przełożony przejmującego), a ten sam workflow n8n
-- („Intranet → HubSpot – przepisanie klienta (kontrakty)”, BmXqu4zvyro0A09a) przepisuje firmę, kontakty i otwarte zadania.
-- Taki wniosek nie ma kontraktu: contract_id = null, source = 'owner-lookup'; bez wpisów w historii kontraktu.
-- Wymaga contracts_client_transfers.sql. Uruchamia właściciel w SQL Editorze nutri-central-db. Można uruchomić ponownie.

-- 1. Wnioski bez kontraktu i ich źródło.
alter table contracts.client_transfers alter column contract_id drop not null;
alter table contracts.client_transfers add column if not exists source text not null default 'contract';
do $$ begin
  alter table contracts.client_transfers add constraint client_transfers_source
    check (source in ('contract', 'owner-lookup') and (source = 'owner-lookup' or contract_id is not null));
exception when duplicate_object then null; end $$;
create index if not exists client_transfers_recent on contracts.client_transfers (requested_at desc);

-- 2. Wniosek w kształcie API (shared/contractsApi.ts, ClientTransfer), teraz także ze źródłem.
create or replace function contracts_api.transfer_json(t contracts.client_transfers)
returns jsonb language sql stable as $$
  select jsonb_build_object('id', t.id, 'contractId', t.contract_id, 'source', t.source, 'companyId', t.company_id,
    'companyName', t.company_name,
    'fromEmail', t.from_email, 'fromName', t.from_name, 'toEmail', t.to_email, 'toName', t.to_name, 'reason', t.reason,
    'status', t.status, 'requestedByName', t.requested_by_name, 'requestedAt', t.requested_at,
    'decidedByName', t.decided_by_name, 'decidedAt', t.decided_at, 'decisionComment', t.decision_comment,
    'processedAt', t.processed_at, 'error', t.result->>'error');
$$;

-- 3. Firma z HubSpot (po ID HubSpot): firma główna po scaleniach, opiekun w bazie (synchronizacja HubSpot o 6:00)
--    i otwarty wniosek. null, gdy firmy jeszcze nie ma w bazie.
create or replace function contracts_api.transfer_company(p_hubspot_company_id bigint)
returns jsonb language sql stable security definer set search_path = contracts, core, public as $$
  select jsonb_build_object('companyId', r.id, 'hubspotCompanyId', p_hubspot_company_id, 'companyName', r.name, 'country', r.country,
    'ownerEmail', lower(e.email::text), 'ownerName', e.full_name,
    'open', (select contracts_api.transfer_json(t) from contracts.client_transfers t
             where t.company_id = r.id and t.status in ('pending', 'approved') order by t.requested_at desc limit 1))
  from core.companies c
  join core.companies r on r.id = core.company_root(c.id)
  left join core.employees e on e.id = r.owner_employee_id
  where c.hubspot_company_id = p_hubspot_company_id
  order by (c.merged_into_id is null) desc, c.id
  limit 1;
$$;

-- 4. Nowy wniosek z HubSpot owner lookup: nowy opiekun = osoba, która prosi; obecny = opiekun z bazy (albo brak).
create or replace function contracts_api.transfer_request_company(p_hubspot_company_id bigint, p_actor jsonb, p_reason text,
  p_env text default 'production')
returns jsonb language plpgsql security definer set search_path = contracts, core, public as $$
declare
  v jsonb := contracts_api.transfer_company(p_hubspot_company_id);
  v_actor text := lower(coalesce(p_actor->>'email', ''));
  v_reason text := trim(coalesce(p_reason, ''));
  t contracts.client_transfers;
begin
  if v is null then
    raise exception 'This company is not in the central database yet. It is copied from HubSpot every morning at 6:00; try again tomorrow.' using errcode = 'P0001';
  end if;
  if v_actor = '' then raise exception 'Who asks is missing.' using errcode = 'P0001'; end if;
  if coalesce(v->>'ownerEmail', '') = v_actor then raise exception 'You are already the owner of this client.' using errcode = 'P0001'; end if;
  if length(v_reason) < 3 then raise exception 'Write why you should take over this client.' using errcode = 'P0001'; end if;
  if jsonb_typeof(v->'open') = 'object' then
    raise exception 'A request to move this client is already open.' using errcode = 'P0001';
  end if;
  insert into contracts.client_transfers (contract_id, source, company_id, company_name, from_email, from_name, to_email, to_name,
    reason, env, requested_by_email, requested_by_name)
  values (null, 'owner-lookup', (v->>'companyId')::bigint, v->>'companyName', coalesce(v->>'ownerEmail', ''),
    coalesce(nullif(v->>'ownerName', ''), 'No owner'), v_actor, coalesce(p_actor->>'name', ''), left(v_reason, 1000),
    coalesce(nullif(p_env, ''), 'production'), v_actor, coalesce(p_actor->>'name', ''))
  returning * into t;
  return contracts_api.transfer_json(t);
end $$;

-- 5. Jeden wniosek i lista (Intranet → Client transfers): otwarte, nieudane i wszystkie z ostatnich 90 dni.
create or replace function contracts_api.transfer_get(p_id uuid)
returns jsonb language sql stable security definer set search_path = contracts, public as $$
  select contracts_api.transfer_json(t) from contracts.client_transfers t where t.id = p_id;
$$;

create or replace function contracts_api.transfer_list()
returns jsonb language sql stable security definer set search_path = contracts, public as $$
  select coalesce(jsonb_agg(contracts_api.transfer_json(t) order by t.requested_at desc), '[]'::jsonb)
  from contracts.client_transfers t
  where t.status in ('pending', 'approved', 'failed') or t.requested_at > now() - interval '90 days';
$$;

-- 6. Decyzja i wynik z n8n jak dotąd; wpis w historii kontraktu tylko wtedy, gdy wniosek ma kontrakt.
create or replace function contracts_api.transfer_decide(p_id uuid, p_approve boolean, p_actor jsonb, p_comment text default null)
returns jsonb language plpgsql security definer set search_path = contracts, public as $$
declare t contracts.client_transfers;
begin
  update contracts.client_transfers set
    status = case when p_approve then 'approved' else 'rejected' end,
    decided_by_email = lower(p_actor->>'email'), decided_by_name = coalesce(p_actor->>'name', ''), decided_at = now(),
    decision_comment = nullif(trim(coalesce(p_comment, '')), ''), processed_at = null, result = null
  where id = p_id and (status = 'pending' or (p_approve and status = 'failed'))
  returning * into t;
  if t.id is null then raise exception 'This request was already decided.' using errcode = 'P0001'; end if;
  if t.contract_id is not null then
    insert into contracts.events (contract_id, actor_email, actor_name, action, comment)
    values (t.contract_id, t.decided_by_email, t.decided_by_name, case when p_approve then 'transfer_approve' else 'transfer_reject' end,
      t.company_name || ': ' || t.from_name || ' → ' || t.to_name || coalesce(' · ' || t.decision_comment, ''));
  end if;
  return contracts_api.transfer_json(t);
end $$;

create or replace function contracts_api.transfer_finish(p_id uuid, p_ok boolean, p_result jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path = contracts, core, public as $$
declare t contracts.client_transfers;
begin
  update contracts.client_transfers set status = case when p_ok then 'done' else 'failed' end, processed_at = now(),
    result = coalesce(p_result, '{}'::jsonb)
  where id = p_id and status = 'approved' returning * into t;
  if t.id is null then return; end if;
  if t.contract_id is not null then
    insert into contracts.events (contract_id, actor_email, actor_name, action, comment)
    values (t.contract_id, 'hubspot@n8n', 'HubSpot (automat)', case when p_ok then 'transfer_done' else 'transfer_failed' end,
      t.company_name || ': ' || t.to_name || case when p_ok
        then coalesce(' · kontakty: ' || (t.result->>'contacts') || ', zadania: ' || (t.result->>'tasks'), '')
        else coalesce(' · ' || (t.result->>'error'), '') end);
  end if;
  if p_ok then
    update core.companies set owner_employee_id = coalesce((select e.id from core.employees e where lower(e.email) = t.to_email limit 1), owner_employee_id),
      updated_at = now()
    where id = t.company_id;
  end if;
end $$;

revoke all on function contracts_api.transfer_company(bigint) from public, anon, authenticated;
revoke all on function contracts_api.transfer_request_company(bigint, jsonb, text, text) from public, anon, authenticated;
revoke all on function contracts_api.transfer_get(uuid) from public, anon, authenticated;
revoke all on function contracts_api.transfer_list() from public, anon, authenticated;
grant execute on function contracts_api.transfer_company(bigint) to service_role;
grant execute on function contracts_api.transfer_request_company(bigint, jsonb, text, text) to service_role;
grant execute on function contracts_api.transfer_get(uuid) to service_role;
grant execute on function contracts_api.transfer_list() to service_role;

notify pgrst, 'reload schema';
