-- Purchase Manager: regulatory details on a BID BUY ticket (16.12.2026, Paweł: "możemy dawać też na tickecie informacje").
-- From Paweł's procedure "Procedura weryfikacji statusu novel food UE + PL": the status is settled before the RFQ goes
-- to suppliers, from the exact species, part of the plant and standardisation, not guessed from the product's name.
--   * core.bid_proposal_regulatory: one row per ticket with the Latin name, part, standardisation and the last check
--     (Claude's reading against the EU and Polish sources of Regulatory status, the same as "Ask Claude" in Check).
--   * Every save leaves a note in the ticket's history (core.bid_proposal_events).
--   * Regulatory status stays independent: the ticket only uses its check; nothing here changes the product's status.
-- Run in the SQL Editor of nutri-central-db after bid_board.sql. Safe to run again.

create table if not exists core.bid_proposal_regulatory (
  proposal_id bigint primary key references core.bid_proposals(id) on delete cascade,
  latin_name text not null,
  plant_part text,
  standardisation text,
  status text check (status in ('forbidden', 'conditional', 'pending', 'allowed', 'not_applicable')),
  summary text,
  ask_supplier jsonb not null default '[]'::jsonb,
  matches jsonb not null default '[]'::jsonb,
  checked_at timestamptz,
  updated_by text not null,
  updated_at timestamptz not null default now()
);
alter table core.bid_proposal_regulatory enable row level security;
revoke all on core.bid_proposal_regulatory from public, anon, authenticated;

-- The ticket's details and last check (null when nobody filled them in).
create or replace function purchase_api.bid_regulatory(p_id bigint)
returns jsonb
language sql
stable
security definer
set search_path = core, extensions, public
as $$
  select jsonb_build_object(
           'latinName', r.latin_name, 'plantPart', r.plant_part, 'standardisation', r.standardisation,
           'status', r.status, 'summary', r.summary, 'askSupplier', r.ask_supplier, 'matches', r.matches,
           'checkedAt', r.checked_at, 'updatedBy', r.updated_by, 'updatedAt', r.updated_at)
  from core.bid_proposal_regulatory r
  where r.proposal_id = p_id
$$;

-- Saves the details and the check (status null when the check could not run) and notes it in the ticket's history.
create or replace function purchase_api.bid_regulatory_save(
  p_id bigint, p_by text, p_latin text, p_part text, p_std text,
  p_status text, p_summary text, p_ask jsonb, p_matches jsonb)
returns jsonb
language plpgsql
security definer
set search_path = core, extensions, public
as $$
declare
  v_latin text := left(nullif(trim(coalesce(p_latin, '')), ''), 200);
  v_part text := left(nullif(trim(coalesce(p_part, '')), ''), 200);
  v_std text := left(nullif(trim(coalesce(p_std, '')), ''), 300);
  v_label text;
  v_keep boolean;
begin
  if p_by is null or trim(p_by) = '' then raise exception 'Brak decided_by'; end if;
  if v_latin is null then raise exception 'Nazwa łacińska jest pusta'; end if;
  if not exists (select 1 from core.bid_proposals where id = p_id) then raise exception 'Propozycja % nie istnieje', p_id; end if;
  if p_status is not null and p_status not in ('forbidden', 'conditional', 'pending', 'allowed', 'not_applicable') then
    raise exception 'Nieznany status %', p_status;
  end if;

  select p_status is null and r.status is not null and r.latin_name = v_latin
         and r.plant_part is not distinct from v_part and r.standardisation is not distinct from v_std
    into v_keep
  from core.bid_proposal_regulatory r where r.proposal_id = p_id;
  v_keep := coalesce(v_keep, false);

  insert into core.bid_proposal_regulatory as r (proposal_id, latin_name, plant_part, standardisation, status, summary,
                                                  ask_supplier, matches, checked_at, updated_by, updated_at)
  values (p_id, v_latin, v_part, v_std, p_status, left(p_summary, 800), coalesce(p_ask, '[]'::jsonb),
          coalesce(p_matches, '[]'::jsonb), case when p_status is not null then now() end, trim(p_by), now())
  on conflict (proposal_id) do update set
    latin_name = excluded.latin_name, plant_part = excluded.plant_part, standardisation = excluded.standardisation,
    -- A check that could not run keeps the previous one while the details are the same (a "Not allowed" must not
    -- turn into "Not checked" because Claude timed out); new details without a check clear the old result.
    status = case when v_keep then r.status else excluded.status end,
    summary = case when v_keep then r.summary else excluded.summary end,
    ask_supplier = case when v_keep then r.ask_supplier else excluded.ask_supplier end,
    matches = case when v_keep then r.matches else excluded.matches end,
    checked_at = case when v_keep then r.checked_at else excluded.checked_at end,
    updated_by = excluded.updated_by,
    updated_at = excluded.updated_at;

  v_label := case p_status
    when 'forbidden' then 'not allowed' when 'conditional' then 'conditional' when 'pending' then 'unclear'
    when 'allowed' then 'allowed' when 'not_applicable' then 'not a novel food'
    else case when v_keep then 'not run again, the previous result stays' else 'not checked' end end;
  insert into core.bid_proposal_events(proposal_id, kind, note, created_by)
  values (p_id, 'note', left('Regulatory details: ' || v_latin
            || coalesce(', part: ' || v_part, '') || coalesce(', standardisation: ' || v_std, '')
            || '. Check: ' || v_label || '.', 2000), trim(p_by));

  return purchase_api.bid_regulatory(p_id);
end $$;

-- The checks of many tickets at once, for the badges on the board and in the ticket list (17.12.2026).
create or replace function purchase_api.bid_regulatory_statuses(p_ids bigint[])
returns jsonb
language sql
stable
security definer
set search_path = core, extensions, public
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', r.proposal_id, 'status', r.status)), '[]'::jsonb)
  from core.bid_proposal_regulatory r
  where r.proposal_id = any(p_ids)
$$;

revoke all on function purchase_api.bid_regulatory(bigint) from public, anon, authenticated;
revoke all on function purchase_api.bid_regulatory_save(bigint, text, text, text, text, text, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function purchase_api.bid_regulatory(bigint) to service_role;
revoke all on function purchase_api.bid_regulatory_statuses(bigint[]) from public, anon, authenticated;
grant execute on function purchase_api.bid_regulatory_statuses(bigint[]) to service_role;
grant execute on function purchase_api.bid_regulatory_save(bigint, text, text, text, text, text, text, jsonb, jsonb) to service_role;
