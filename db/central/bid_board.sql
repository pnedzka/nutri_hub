-- Purchase Manager: the BID BUY board (decisions of 15.12.2026, Claude Doc "Plan: tablica kart BID BUY w Purchase").
-- The cards become tickets on a board with five stages: new → sourcing → offered → won | lost.
--   * core.bid_proposals.stage is the card's column; status stays for everything that already reads it (the list,
--     e-mails to the Purchase Manager, n8n) and the two follow each other in a trigger:
--       new, sourcing → pending_review · offered, won → approved · lost → rejected (expired when the BID BUY ran out;
--       'archived' cards keep the status they had).
--     The old paths (Approve / Reject / Undo on the list, expiry in generate_bid_proposals) move the card too.
--   * A certain BID SOLD from Apex Bid (core.deals.match_method = 'explicit') moves the card to Won by itself.
--     An uncertain one stays a note on the card.
--   * Cards in Offer sent never close by themselves; the board marks them overdue.
--   * core.bid_proposal_events keeps every move and note (who, when, from, to, why): the card's history and the
--     times of each stage.
--   * Ticket ID = 'BID-' + the card's id with at least 4 digits (BID-0587); the search finds a card by it.
-- Start (one time, owner's decision 15.12.2026): pending_review with a BID BUY from the last 10 days → sourcing, older
-- pending_review → new; approved → offered, or won when Apex linked a sale for certain; rejected → lost 'other';
-- expired → lost 'expired'.
-- Nothing is deleted and no decision is changed: chosen offers, reviewers and notes stay as they are.
-- Run in the SQL Editor of nutri-central-db. Safe to run again.

-- 1. Columns ---------------------------------------------------------------------------------------------------

alter table core.bid_proposals
  add column if not exists stage text,
  add column if not exists stage_changed_at timestamptz,
  add column if not exists stage_changed_by text,
  add column if not exists lost_reason text;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'bid_proposals_stage_check') then
    alter table core.bid_proposals add constraint bid_proposals_stage_check
      check (stage in ('new', 'sourcing', 'offered', 'won', 'lost'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'bid_proposals_lost_reason_check') then
    alter table core.bid_proposals add constraint bid_proposals_lost_reason_check
      check (lost_reason in ('price', 'no_offer', 'customer_silent', 'bought_elsewhere', 'lead_time', 'quality',
                             'expired', 'archived', 'other'));
  end if;
end $$;

create table if not exists core.bid_proposal_events (
  id bigint generated always as identity primary key,
  proposal_id bigint not null references core.bid_proposals(id) on delete cascade,
  kind text not null check (kind in ('stage', 'note')),
  from_stage text,
  to_stage text,
  lost_reason text,
  note text,
  created_by text not null,
  created_at timestamptz not null default now()
);
create index if not exists bid_proposal_events_proposal on core.bid_proposal_events(proposal_id, created_at);
alter table core.bid_proposal_events enable row level security;
revoke all on core.bid_proposal_events from public, anon, authenticated;

-- 2. Start: every card gets its stage (only cards without one, so running again changes nothing) -------------------

-- Owner's decision (15.12.2026): open cards whose BID BUY came in the last 10 days start in Sourcing, every approved
-- card in Offer sent (it has the chosen offer); older open cards without a chosen offer stay in New.
update core.bid_proposals p set
  stage = case
    when p.status in ('pending_review', 'approved', 'sent') and exists (select 1 from core.deals d where d.source = 'apex_bid'
           and d.match_method = 'explicit' and d.bid_buy_offer_id = p.bid_buy_offer_id) then 'won'
    when p.status in ('approved', 'sent') then 'offered'
    when p.status in ('rejected', 'expired') then 'lost'
    when p.status = 'pending_review' and b.offered_at >= now() - interval '10 days' then 'sourcing'
    else 'new' end,
  lost_reason = case
    when p.status = 'rejected' then 'other'
    when p.status = 'expired' then 'expired' end,
  -- Sourcing counts its 48 hours from today, not from when the card was made.
  stage_changed_at = case when p.status = 'pending_review' and b.offered_at >= now() - interval '10 days' then now()
                          else coalesce(p.reviewed_at, p.generated_at, now()) end,
  stage_changed_by = coalesce(p.reviewed_by, 'system')
from core.offers b
where b.id = p.bid_buy_offer_id and p.stage is null;

-- A card without its BID BUY row (should not happen) still gets a stage.
update core.bid_proposals set stage = 'new', stage_changed_at = now(), stage_changed_by = 'system' where stage is null;

alter table core.bid_proposals alter column stage set default 'new';
alter table core.bid_proposals alter column stage set not null;
alter table core.bid_proposals alter column stage_changed_at set default now();

-- 3. Stage and status follow each other --------------------------------------------------------------------------

create or replace function core.bid_proposal_stage_sync()
returns trigger
language plpgsql
set search_path = core, public
as $$
begin
  if tg_op = 'INSERT' then
    new.stage := case new.status when 'approved' then 'offered' when 'sent' then 'offered'
                   when 'rejected' then 'lost' when 'expired' then 'lost' else coalesce(new.stage, 'new') end;
    if new.stage = 'lost' then
      new.lost_reason := coalesce(new.lost_reason, case when new.status = 'expired' then 'expired' else 'other' end);
    end if;
    -- Apex already linked a sale to this BID BUY for certain: the card starts in Won.
    if new.stage in ('new', 'sourcing') and exists (select 1 from core.deals d where d.source = 'apex_bid'
         and d.match_method = 'explicit' and d.bid_buy_offer_id = new.bid_buy_offer_id) then
      new.stage := 'won';
      new.status := 'approved';
    end if;
    new.stage_changed_at := coalesce(new.stage_changed_at, now());
    new.stage_changed_by := coalesce(new.stage_changed_by, new.generated_by, 'system');
    return new;
  end if;

  if new.stage is distinct from old.stage or new.lost_reason is distinct from old.lost_reason then
    -- Moved on the board (purchase_api.bid_proposal_move, or the BID SOLD trigger): the status follows.
    new.status := case new.stage
      when 'new' then 'pending_review' when 'sourcing' then 'pending_review'
      when 'offered' then 'approved' when 'won' then 'approved'
      when 'lost' then case new.lost_reason when 'expired' then 'expired' when 'archived' then old.status else 'rejected' end
    end;
  elsif new.status is distinct from old.status then
    -- Decided the old way (Approve / Reject / Undo, expiry): the stage follows.
    new.stage := case new.status
      when 'pending_review' then case when old.stage in ('new', 'sourcing') then old.stage else 'new' end
      when 'approved' then case when old.stage = 'won' then 'won' else 'offered' end
      when 'sent' then 'offered'
      when 'rejected' then 'lost'
      when 'expired' then 'lost'
      else old.stage end;
    new.lost_reason := case when new.stage = 'lost'
      then case new.status when 'expired' then 'expired' else 'other' end end;
    new.stage_changed_by := coalesce(new.reviewed_by, 'system');
  end if;

  if new.stage is distinct from old.stage then
    new.stage_changed_at := now();
    if new.stage <> 'lost' then new.lost_reason := null; end if;
  end if;
  return new;
end $$;

create or replace function core.bid_proposal_stage_log()
returns trigger
language plpgsql
set search_path = core, public
as $$
begin
  if tg_op = 'INSERT' or new.stage is distinct from old.stage or new.lost_reason is distinct from old.lost_reason then
    insert into core.bid_proposal_events(proposal_id, kind, from_stage, to_stage, lost_reason, created_by)
    values (new.id, 'stage', case when tg_op = 'UPDATE' then old.stage end, new.stage, new.lost_reason,
            coalesce(new.stage_changed_by, 'system'));
  end if;
  return null;
end $$;

drop trigger if exists bid_proposal_stage_sync on core.bid_proposals;
create trigger bid_proposal_stage_sync before insert or update on core.bid_proposals
  for each row execute function core.bid_proposal_stage_sync();

drop trigger if exists bid_proposal_stage_log on core.bid_proposals;
create trigger bid_proposal_stage_log after insert or update on core.bid_proposals
  for each row execute function core.bid_proposal_stage_log();

-- 4. A certain BID SOLD moves the card to Won --------------------------------------------------------------------

create or replace function core.bid_sold_to_won()
returns trigger
language plpgsql
set search_path = core, public
as $$
begin
  if new.source = 'apex_bid' and new.match_method = 'explicit' and new.bid_buy_offer_id is not null then
    update core.bid_proposals set stage = 'won', lost_reason = null, stage_changed_by = 'Apex BID SOLD'
    where bid_buy_offer_id = new.bid_buy_offer_id and stage <> 'won';
  end if;
  return null;
end $$;

drop trigger if exists bid_sold_to_won on core.deals;
create trigger bid_sold_to_won after insert or update of match_method, bid_buy_offer_id on core.deals
  for each row execute function core.bid_sold_to_won();

-- 5. The search finds a card by its ticket number (BID-0587) ------------------------------------------------------

create or replace function core.bid_ticket(p_id bigint)
returns text
language sql
immutable
-- At least 4 digits (BID-0587); longer ids stay whole (lpad would cut BID-40722 to BID-4072).
as $$ select 'BID-' || case when p_id >= 1000 then p_id::text else lpad(p_id::text, 4, '0') end $$;

create or replace function core.bid_proposal_matches(p_id bigint, p_q text)
returns boolean
language sql
stable
set search_path = core, extensions, public
as $$
  with hay as (
    select concat_ws(' ', core.bid_ticket(p.id), pr.canonical_name, pr.category, b.product_name_raw, b.raw_text, cu.name, emp.full_name,
             (select string_agg(concat_ws(' ', so.product_name_raw, sc.name, so.producer_name), ' ')
                from core.bid_proposal_options o
                join core.offers so on so.id = o.supplier_offer_id
                left join core.companies sc on sc.id = o.supplier_company_id
               where o.proposal_id = p.id)) as text
    from core.bid_proposals p
    join core.offers b on b.id = p.bid_buy_offer_id
    join core.products pr on pr.id = p.product_id
    left join core.employees emp on emp.id = b.employee_id
    left join core.companies cu on cu.id = p.customer_company_id
    where p.id = p_id
  )
  select coalesce(trim(p_q), '') = ''
      or exists (
           select 1 from hay
           where not exists (
             select 1 from regexp_split_to_table(trim(p_q), '\s+') w
             where w <> '' and hay.text not ilike '%' || replace(replace(replace(w, '\', '\\'), '%', '\%'), '_', '\_') || '%'))
$$;

-- 6. The board -----------------------------------------------------------------------------------------------------

-- Light cards for the columns: everything open (New, Sourcing, Offer sent) and what was won or lost in the last
-- p_days days. The full card (offers, sales, purchases) comes from bid_proposal_list when the card is opened.
create or replace function purchase_api.bid_board(p_q text default null, p_days int default 30)
returns jsonb
language sql
stable
security definer
set search_path = core, extensions, public
as $$
  with cards as (
    select p.* from core.bid_proposals p
    where (p.stage in ('new', 'sourcing', 'offered')
           or p.stage_changed_at > now() - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 365)))
      and (coalesce(trim(p_q), '') = '' or core.bid_proposal_matches(p.id, p_q))
  )
  select jsonb_build_object(
    'days', least(greatest(coalesce(p_days, 30), 1), 365),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', p.id, 'ticket', core.bid_ticket(p.id), 'stage', p.stage, 'status', p.status,
               'stageChangedAt', p.stage_changed_at, 'stageChangedBy', p.stage_changed_by, 'lostReason', p.lost_reason,
               'productId', pr.id, 'product', pr.canonical_name, 'category', pr.category,
               'bidBuyAt', b.offered_at, 'openUntil', core.bid_buy_open_until(b.offered_at, b.valid_until),
               'salesRep', emp.full_name, 'customer', cu.name,
               'requestedKg', coalesce(p.requested_quantity_kg, b.quantity_kg),
               'requestedIncoterms', b.incoterms, 'requestedLocation', b.location,
               'targetPriceEurPerKg', b.price_eur_per_kg,
               'targetPrice', b.price, 'targetCurrency', b.currency, 'targetPriceUnit', b.price_unit,
               'optionsCount', (select count(*) from core.bid_proposal_options o where o.proposal_id = p.id),
               'chosen', (select jsonb_build_object('optionId', o.id, 'supplier', coalesce(sc.name, so.producer_name),
                                   'priceEurPerKg', o.purchase_price_eur_per_kg, 'price', so.price,
                                   'currency', so.currency, 'priceUnit', so.price_unit)
                          from core.bid_proposal_options o
                          join core.offers so on so.id = o.supplier_offer_id
                          left join core.companies sc on sc.id = o.supplier_company_id
                          where o.id = p.chosen_option_id),
               'sold', (select case when count(*) = 0 then null when bool_or(d.match_method = 'explicit') then 'certain' else 'probable' end
                        from core.deals d where d.source = 'apex_bid' and d.bid_buy_offer_id = p.bid_buy_offer_id),
               'notes', (select count(*) from core.bid_proposal_events e where e.proposal_id = p.id and e.kind = 'note'))
             order by p.stage_changed_at desc, p.id desc)
      from cards p
      join core.offers b on b.id = p.bid_buy_offer_id
      join core.products pr on pr.id = p.product_id
      left join core.employees emp on emp.id = b.employee_id
      left join core.companies cu on cu.id = p.customer_company_id), '[]'::jsonb),
    -- Won and lost before the window, for "N older in the list".
    'older', (select coalesce(jsonb_object_agg(stage, n), '{}'::jsonb) from (
                select stage, count(*) n from core.bid_proposals
                where stage in ('won', 'lost')
                  and stage_changed_at <= now() - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 365))
                group by 1) o))
$$;

-- Moves a card to another column. Offer sent needs the offer that went to the trader (the one chosen on the card,
-- or p_option_id); Lost may carry a reason. Back to New or Sourcing undoes the choice and works the offers out again.
create or replace function purchase_api.bid_proposal_move(
  p_id bigint, p_stage text, p_by text,
  p_option_id bigint default null, p_lost_reason text default null, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = core, extensions, public
as $$
declare
  pr core.bid_proposals;
  v_was text;
  v_option bigint;
  v_note text := nullif(left(trim(coalesce(p_note, '')), 1000), '');
begin
  if p_by is null or trim(p_by) = '' then raise exception 'Brak decided_by'; end if;
  if p_stage is null or p_stage not in ('new', 'sourcing', 'offered', 'won', 'lost') then
    raise exception 'Nieznany etap %', coalesce(p_stage, '');
  end if;
  select * into pr from core.bid_proposals where id = p_id for update;
  if not found then raise exception 'Propozycja % nie istnieje', p_id; end if;
  v_was := pr.status;

  if p_stage = 'offered' then
    v_option := coalesce(p_option_id, pr.chosen_option_id);
    if v_option is null then raise exception 'Wybierz ofertę, która poszła do tradera'; end if;
    if not exists (select 1 from core.bid_proposal_options where id = v_option and proposal_id = p_id) then
      raise exception 'Opcja % nie należy do propozycji %', v_option, p_id;
    end if;
  end if;
  if p_stage = 'lost' and p_lost_reason is not null
      and p_lost_reason not in ('price', 'no_offer', 'customer_silent', 'bought_elsewhere', 'lead_time', 'quality', 'other') then
    raise exception 'Nieznany powód zamknięcia karty %', p_lost_reason;
  end if;
  if p_stage = 'lost' and p_lost_reason = 'other' and v_note is null then
    raise exception 'Napisz, dlaczego karta jest zamknięta';
  end if;

  if pr.stage = p_stage and pr.lost_reason is not distinct from (case when p_stage = 'lost' then p_lost_reason end)
     and (p_stage <> 'offered' or v_option = pr.chosen_option_id) then
    return jsonb_build_object('id', p_id, 'stage', pr.stage, 'status', pr.status, 'unchanged', true);
  end if;

  update core.bid_proposals set
    stage = p_stage,
    stage_changed_by = trim(p_by),
    lost_reason = case when p_stage = 'lost' then p_lost_reason end,
    chosen_option_id = case when p_stage in ('new', 'sourcing') then null
                            when p_stage = 'offered' then v_option
                            else chosen_option_id end,
    reviewed_by = case when p_stage in ('new', 'sourcing') then null else trim(p_by) end,
    reviewed_at = case when p_stage in ('new', 'sourcing') then null else now() end,
    review_note = case when p_stage in ('new', 'sourcing') then review_note else coalesce(v_note, review_note) end
  where id = p_id
  returning * into pr;

  if v_note is not null then
    update core.bid_proposal_events set note = v_note
    where id = (select max(id) from core.bid_proposal_events where proposal_id = p_id and kind = 'stage');
  end if;
  -- Back in the queue: the offers may have changed since the card was decided.
  if p_stage in ('new', 'sourcing') and v_was <> 'pending_review' then
    perform core.build_bid_proposal_options(p_id);
  end if;
  return jsonb_build_object('id', p_id, 'ticket', core.bid_ticket(p_id), 'stage', pr.stage, 'status', pr.status,
                            'chosenOptionId', pr.chosen_option_id, 'lostReason', pr.lost_reason);
end $$;

-- An internal note on a card (what a supplier said, what the trader asked for).
create or replace function purchase_api.bid_proposal_note(p_id bigint, p_by text, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = core, extensions, public
as $$
declare v_id bigint;
begin
  if p_by is null or trim(p_by) = '' then raise exception 'Brak decided_by'; end if;
  if nullif(trim(coalesce(p_note, '')), '') is null then raise exception 'Notatka jest pusta'; end if;
  if not exists (select 1 from core.bid_proposals where id = p_id) then raise exception 'Propozycja % nie istnieje', p_id; end if;
  insert into core.bid_proposal_events(proposal_id, kind, note, created_by)
  values (p_id, 'note', left(trim(p_note), 2000), trim(p_by))
  returning id into v_id;
  return jsonb_build_object('id', v_id);
end $$;

-- The card's history: moves and notes, newest first.
create or replace function purchase_api.bid_proposal_history(p_id bigint)
returns jsonb
language sql
stable
security definer
set search_path = core, extensions, public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', e.id, 'kind', e.kind, 'fromStage', e.from_stage, 'toStage', e.to_stage,
           'lostReason', e.lost_reason, 'note', e.note, 'by', e.created_by, 'at', e.created_at)
         order by e.created_at desc, e.id desc), '[]'::jsonb)
  from core.bid_proposal_events e
  where e.proposal_id = p_id
$$;

-- 7. How long each stage takes (for stage 3 of the plan) ------------------------------------------------------------

-- Moves recorded since the board started (the start itself is not a move, so cards begin to count from it).
create or replace view core.v_bid_stage_times as
  select proposal_id, from_stage as stage, to_stage as next_stage, lost_reason, created_by,
         created_at - previous_at as time_in_stage, created_at
  from (select e.*, lag(e.created_at) over (partition by e.proposal_id order by e.created_at, e.id) as previous_at
        from core.bid_proposal_events e
        where e.kind = 'stage') e
  where from_stage is not null and previous_at is not null;
revoke all on core.v_bid_stage_times from public, anon, authenticated;

revoke all on all functions in schema purchase_api from public, anon, authenticated;
grant execute on all functions in schema purchase_api to service_role;
