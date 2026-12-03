-- Contracts → wniosek o przepisanie klienta innego tradera (3.12.2026, decyzja właściciela: wniosek + zgoda admina).
-- Przy kontrakcie sprzedaży dla klienta innego tradera (data.clientOwner, contracts_client_owner.sql) autor kontraktu
-- prosi o przejęcie klienta, admin Intranetu zatwierdza albo odrzuca, a po zatwierdzeniu workflow n8n
-- „Intranet → HubSpot – przepisanie klienta (kontrakty)” przepisuje w HubSpot firmę, jej kontakty i otwarte zadania
-- poprzedniego opiekuna, dodaje notatkę i zapisuje wynik (transfer_finish). Baza jest wspólna dla dev i produkcji,
-- więc n8n bierze tylko wnioski z produkcji (env = 'production'). Wniosek, decyzja i wynik z HubSpot są osobnymi
-- pozycjami w historii kontraktu (contracts.events: transfer_request, transfer_approve, transfer_reject,
-- transfer_done, transfer_failed; prośba właściciela z 3.12.2026).
-- Uruchamia właściciel w SQL Editorze projektu nutri-central-db (blbcudymvackpudywdyy). Można uruchomić ponownie.

-- 1. Wnioski.
create table if not exists contracts.client_transfers (
  id uuid primary key default gen_random_uuid(),
  contract_id text not null references contracts.contracts(id) on delete cascade,
  company_id bigint not null,
  company_name text not null,
  from_email text not null,
  from_name text not null,
  to_email text not null,
  to_name text not null,
  reason text not null default '',
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'done', 'failed')),
  env text not null default 'production',
  requested_by_email text not null,
  requested_by_name text not null,
  requested_at timestamptz not null default now(),
  decided_by_email text,
  decided_by_name text,
  decided_at timestamptz,
  decision_comment text,
  processed_at timestamptz,
  result jsonb
);
create index if not exists client_transfers_contract on contracts.client_transfers (contract_id, requested_at desc);
create index if not exists client_transfers_open on contracts.client_transfers (status) where status in ('pending', 'approved');
-- Jeden otwarty wniosek na firmę.
create unique index if not exists client_transfers_one_open on contracts.client_transfers (company_id) where status in ('pending', 'approved');

revoke all on contracts.client_transfers from public, anon, authenticated;
grant all on contracts.client_transfers to service_role;

-- 2. Wniosek w kształcie API (shared/contractsApi.ts, ClientTransfer).
create or replace function contracts_api.transfer_json(t contracts.client_transfers)
returns jsonb language sql stable as $$
  select jsonb_build_object('id', t.id, 'contractId', t.contract_id, 'companyId', t.company_id, 'companyName', t.company_name,
    'fromEmail', t.from_email, 'fromName', t.from_name, 'toEmail', t.to_email, 'toName', t.to_name, 'reason', t.reason,
    'status', t.status, 'requestedByName', t.requested_by_name, 'requestedAt', t.requested_at,
    'decidedByName', t.decided_by_name, 'decidedAt', t.decided_at, 'decisionComment', t.decision_comment,
    'processedAt', t.processed_at, 'error', t.result->>'error');
$$;

-- 3. Ostatni wniosek przy kontrakcie (szczegóły kontraktu) i otwarty wniosek tej firmy z innego kontraktu.
create or replace function contracts_api.transfer_for_contract(p_contract_id text)
returns jsonb language sql stable security definer set search_path = contracts, public as $$
  select coalesce(
    (select contracts_api.transfer_json(t) from contracts.client_transfers t where t.contract_id = p_contract_id order by t.requested_at desc limit 1),
    (select contracts_api.transfer_json(t) from contracts.client_transfers t join contracts.contracts c on c.id = p_contract_id
     where t.company_id = c.company_id and t.status in ('pending', 'approved') order by t.requested_at desc limit 1));
$$;

-- 4. Nowy wniosek: firma główna i opiekun z data.clientOwner kontraktu, nowy opiekun = autor kontraktu.
create or replace function contracts_api.transfer_request(p_contract_id text, p_actor jsonb, p_env text default 'production')
returns jsonb language plpgsql security definer set search_path = contracts, core, public as $$
declare
  c contracts.contracts;
  t contracts.client_transfers;
  v_company bigint;
begin
  select * into c from contracts.contracts where id = p_contract_id;
  if c.id is null then raise exception 'Contract % does not exist.', p_contract_id using errcode = 'P0001'; end if;
  if c.type <> 'S' or c.data->'clientOwner' is null then
    raise exception 'This contract is not for a client of another trader.' using errcode = 'P0001';
  end if;
  if c.status = 'cancelled' then raise exception 'The contract is cancelled.' using errcode = 'P0001'; end if;
  v_company := core.company_root(coalesce((c.data->'clientOwner'->>'companyId')::bigint, c.company_id));
  if exists (select 1 from contracts.client_transfers x where x.company_id = v_company and x.status in ('pending', 'approved')) then
    raise exception 'A request to move this client is already open.' using errcode = 'P0001';
  end if;
  insert into contracts.client_transfers (contract_id, company_id, company_name, from_email, from_name, to_email, to_name, reason,
    env, requested_by_email, requested_by_name)
  values (c.id, v_company, coalesce(c.data->'clientOwner'->>'companyName', c.company_name),
    lower(c.data->'clientOwner'->>'email'), coalesce(c.data->'clientOwner'->>'name', ''), c.owner_email, c.owner_name,
    coalesce(c.data->'clientOwner'->>'reason', ''), coalesce(nullif(p_env, ''), 'production'),
    lower(p_actor->>'email'), coalesce(p_actor->>'name', ''))
  returning * into t;
  insert into contracts.events (contract_id, actor_email, actor_name, action, comment)
  values (c.id, t.requested_by_email, t.requested_by_name, 'transfer_request',
    t.company_name || ': ' || t.from_name || ' → ' || t.to_name || coalesce(' · ' || nullif(t.reason, ''), ''));
  return contracts_api.transfer_json(t);
end $$;

-- 5. Decyzja admina: zatwierdź (także ponownie po błędzie w HubSpot) albo odrzuć.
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
  insert into contracts.events (contract_id, actor_email, actor_name, action, comment)
  values (t.contract_id, t.decided_by_email, t.decided_by_name, case when p_approve then 'transfer_approve' else 'transfer_reject' end,
    t.company_name || ': ' || t.from_name || ' → ' || t.to_name || coalesce(' · ' || t.decision_comment, ''));
  return contracts_api.transfer_json(t);
end $$;

-- 6. Dla n8n: zatwierdzone wnioski z produkcji z firmą w HubSpot i ID właścicieli HubSpot (raw.hubspot_owners).
create or replace function contracts_api.transfer_queue()
returns table (id uuid, contract_id text, company_name text, hubspot_company_id bigint, from_name text, to_name text,
  to_owner_id text, reason text, decided_by_name text)
language sql stable security definer set search_path = contracts, core, raw, public as $$
  select t.id, t.contract_id, t.company_name, co.hubspot_company_id, t.from_name, t.to_name,
    (select o.owner_id::text from raw.hubspot_owners o where lower(o.payload->>'email') = t.to_email
       and coalesce(o.payload->>'archived', 'false') <> 'true' limit 1),
    t.reason, t.decided_by_name
  from contracts.client_transfers t left join core.companies co on co.id = t.company_id
  where t.status = 'approved' and t.env = 'production'
  order by t.decided_at;
$$;

-- 7. Wynik z n8n. Po sukcesie opiekun w bazie zmienia się od razu (synchronizacja HubSpot o 6:00 i tak to potwierdzi).
create or replace function contracts_api.transfer_finish(p_id uuid, p_ok boolean, p_result jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path = contracts, core, public as $$
declare t contracts.client_transfers;
begin
  update contracts.client_transfers set status = case when p_ok then 'done' else 'failed' end, processed_at = now(),
    result = coalesce(p_result, '{}'::jsonb)
  where id = p_id and status = 'approved' returning * into t;
  if t.id is null then return; end if;
  insert into contracts.events (contract_id, actor_email, actor_name, action, comment)
  values (t.contract_id, 'hubspot@n8n', 'HubSpot (automat)', case when p_ok then 'transfer_done' else 'transfer_failed' end,
    t.company_name || ': ' || t.to_name || case when p_ok
      then coalesce(' · kontakty: ' || (t.result->>'contacts') || ', zadania: ' || (t.result->>'tasks'), '')
      else coalesce(' · ' || (t.result->>'error'), '') end);
  if p_ok then
    update core.companies set owner_employee_id = coalesce((select e.id from core.employees e where lower(e.email) = t.to_email limit 1), owner_employee_id),
      updated_at = now()
    where id = t.company_id;
  end if;
end $$;

revoke all on function contracts_api.transfer_json(contracts.client_transfers) from public, anon, authenticated;
revoke all on function contracts_api.transfer_for_contract(text) from public, anon, authenticated;
revoke all on function contracts_api.transfer_request(text, jsonb, text) from public, anon, authenticated;
revoke all on function contracts_api.transfer_decide(uuid, boolean, jsonb, text) from public, anon, authenticated;
revoke all on function contracts_api.transfer_queue() from public, anon, authenticated;
revoke all on function contracts_api.transfer_finish(uuid, boolean, jsonb) from public, anon, authenticated;
grant execute on function contracts_api.transfer_json(contracts.client_transfers) to service_role;
grant execute on function contracts_api.transfer_for_contract(text) to service_role;
grant execute on function contracts_api.transfer_request(text, jsonb, text) to service_role;
grant execute on function contracts_api.transfer_decide(uuid, boolean, jsonb, text) to service_role;
grant execute on function contracts_api.transfer_queue() to service_role;
grant execute on function contracts_api.transfer_finish(uuid, boolean, jsonb) to service_role;

notify pgrst, 'reload schema';
