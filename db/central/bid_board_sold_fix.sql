-- Fix 2 of bid_board.sql (15.12.2026): every card showed "Probably sold", because a card without any sale from
-- Apex Bid got 'probable' (bool_or over no rows is null). Now: no sale → null, explicit link → certain, else probable.
-- Run in the SQL Editor of nutri-central-db. Safe to run again.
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
