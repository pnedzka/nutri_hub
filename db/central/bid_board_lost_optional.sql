-- Lost without a reason (Paweł, 16.12.2026: "powód daj opcjonalny").
-- The reason on Lost is optional again: a card can be closed with no reason (lost_reason stays null).
-- "Other" still needs a note, because "Other" alone says nothing. Run in the SQL Editor of nutri-central-db.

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
