-- AI Assistant: the BID BUY board for people with Purchase Manager (15.12.2026, Paweł: "dla osób z dostępem do
-- purchase managera dodać wiedzę do AI assistant"). Read only, like the rest of apex_chat_api; the server lets only
-- administrators and people with `purchase` call these (knowledgeOf in api/_lib/apexChat.ts), as on the board.
--   bid_cards        cards on the board: ticket, column, time in the column, overdue, product, trader, chosen offer
--   bid_card         one card by its ticket (BID-40722): request, the 5 best offers, sale from Apex, history and notes
--   bid_board_stats  columns now, Won / Lost with reasons and time per column over a period
-- Overdue as on the board (shared/bidBoard.ts OVERDUE_HOURS): New 4 h, Sourcing 48 h, Offer sent 5 days.
-- Needs bid_board.sql. Run in the SQL Editor of nutri-central-db. Safe to run again.

create or replace function apex_chat_api._bid_overdue_hours(p_stage text)
returns numeric language sql immutable set search_path = '' as $$
  select case p_stage when 'new' then 4 when 'sourcing' then 48 when 'offered' then 120 end::numeric
$$;

create or replace function apex_chat_api.bid_cards(p_q text default null, p_stage text default null,
                                                   p_overdue boolean default false, p_limit int default 40,
                                                   p_newest boolean default false)
returns jsonb language sql stable security definer set search_path = '' as $$
  with cards as (
    select c, round(extract(epoch from now() - (c->>'stageChangedAt')::timestamptz) / 3600, 1) as hours
    from jsonb_array_elements(purchase_api.bid_board(nullif(trim(coalesce(p_q, '')), ''), 30)->'items') c
  ), picked as (
    select c, hours, hours >= coalesce(apex_chat_api._bid_overdue_hours(c->>'stage'), 1e9) as overdue
    from cards
    where (p_stage is null or c->>'stage' = p_stage)
  )
  select jsonb_build_object(
    'total', (select count(*) from picked where not p_overdue or overdue),
    'cards', coalesce((
      select jsonb_agg(x) from (
        select jsonb_build_object(
          'ticket', c->>'ticket', 'column', c->>'stage', 'hoursInColumn', hours, 'overdue', overdue,
          'product', c->>'product', 'trader', c->>'salesRep', 'customer', c->>'customer',
          'requestedKg', c->'requestedKg', 'incoterms', c->>'requestedIncoterms', 'location', c->>'requestedLocation',
          'bidBuyAt', (c->>'bidBuyAt')::date, 'openUntil', (c->>'openUntil')::date, 'offers', c->'optionsCount',
          'chosenOffer', c->'chosen', 'soldInApex', c->>'sold', 'lostReason', c->>'lostReason', 'notes', c->'notes') as x
        from picked
        where not p_overdue or overdue
        order by case when p_newest then (c->>'bidBuyAt')::timestamptz end desc nulls last, overdue desc, hours desc
        limit least(greatest(coalesce(p_limit, 40), 1), 60)) t), '[]'::jsonb))
$$;

create or replace function apex_chat_api.bid_card(p_ticket text)
returns jsonb language sql stable security definer set search_path = '' as $$
  with card as (
    select p.*, b.offered_at, b.valid_until, b.quantity_kg, b.incoterms, b.location, b.raw_text, b.price_eur_per_kg,
           pr.canonical_name, emp.full_name as trader, cu.name as customer
    from core.bid_proposals p
    join core.offers b on b.id = p.bid_buy_offer_id
    join core.products pr on pr.id = p.product_id
    left join core.employees emp on emp.id = b.employee_id
    left join core.companies cu on cu.id = p.customer_company_id
    where p.id = nullif(regexp_replace(coalesce(p_ticket, ''), '\D', '', 'g'), '')::bigint
  )
  select coalesce((
    select jsonb_build_object(
      'ticket', core.bid_ticket(c.id), 'column', c.stage, 'inColumnSince', c.stage_changed_at, 'movedBy', c.stage_changed_by,
      'lostReason', c.lost_reason, 'product', c.canonical_name, 'trader', c.trader, 'customer', c.customer,
      'requestedKg', coalesce(c.requested_quantity_kg, c.quantity_kg), 'incoterms', c.incoterms, 'location', c.location,
      'targetPriceEurPerKg', c.price_eur_per_kg, 'bidBuyAt', c.offered_at::date,
      'openUntil', core.bid_buy_open_until(c.offered_at, c.valid_until)::date, 'bidBuyText', left(c.raw_text, 400),
      'bestOffers', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'rank', o.rank, 'supplier', coalesce(sc.name, so.producer_name), 'bidSellBy', se.full_name,
                 'priceEurPerKg', o.purchase_price_eur_per_kg, 'price', so.price, 'currency', so.currency,
                 'priceUnit', so.price_unit, 'incoterms', coalesce(o.incoterms, so.incoterms), 'location', so.location,
                 'leadTime', o.lead_time, 'quantityKg', so.quantity_kg, 'offeredAt', so.offered_at::date,
                 'source', so.source, 'chosen', o.id = c.chosen_option_id) order by o.rank)
        from core.bid_proposal_options o
        join core.offers so on so.id = o.supplier_offer_id
        left join core.companies sc on sc.id = o.supplier_company_id
        left join core.employees se on se.id = so.employee_id
        where o.proposal_id = c.id and (o.rank <= 5 or o.id = c.chosen_option_id)), '[]'::jsonb),
      'offersInAll', (select count(*) from core.bid_proposal_options o where o.proposal_id = c.id),
      'soldInApex', (select jsonb_agg(jsonb_build_object('certain', d.match_method = 'explicit',
                                                         'at', coalesce(d.closed_at, d.created_at)::date))
                     from core.deals d where d.source = 'apex_bid' and d.bid_buy_offer_id = c.bid_buy_offer_id),
      'history', (select jsonb_agg(jsonb_build_object('kind', e.kind, 'from', e.from_stage, 'to', e.to_stage,
                                                      'lostReason', e.lost_reason, 'note', left(e.note, 500),
                                                      'by', e.created_by, 'at', e.created_at)
                                   order by e.created_at desc, e.id desc)
                  from core.bid_proposal_events e where e.proposal_id = c.id))
    from card c), jsonb_build_object('error', 'No card with this ticket number.'))
$$;

create or replace function apex_chat_api.bid_board_stats(p_days int default 30)
returns jsonb language sql stable security definer set search_path = '' as $$
  with span as (select now() - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 365)) as since)
  select jsonb_build_object(
    'days', least(greatest(coalesce(p_days, 30), 1), 365),
    'openNow', (select jsonb_object_agg(stage, n) from (
                  select stage, count(*) n from core.bid_proposals where stage in ('new', 'sourcing', 'offered') group by 1) s),
    'overdueNow', (select count(*) from core.bid_proposals p
                   where p.stage in ('new', 'sourcing', 'offered')
                     and p.stage_changed_at <= now() - make_interval(hours => apex_chat_api._bid_overdue_hours(p.stage)::int)),
    'won', (select count(*) from core.bid_proposals, span where stage = 'won' and stage_changed_at >= span.since),
    'lostByReason', (select jsonb_object_agg(coalesce(lost_reason, 'other'), n) from (
                       select lost_reason, count(*) n from core.bid_proposals, span
                       where stage = 'lost' and stage_changed_at >= span.since group by 1) l),
    -- Medians from moves made on the board (it started on 15.12.2026; the start itself is not a move).
    'medianHoursInColumn', (select jsonb_object_agg(stage, h) from (
                              select stage, round((extract(epoch from percentile_cont(0.5) within group (order by time_in_stage)) / 3600)::numeric, 1) h
                              from core.v_bid_stage_times, span where created_at >= span.since group by 1) t),
    'moves', (select count(*) from core.v_bid_stage_times, span where created_at >= span.since))
$$;

revoke all on all functions in schema apex_chat_api from public, anon, authenticated;
grant execute on all functions in schema apex_chat_api to service_role;
