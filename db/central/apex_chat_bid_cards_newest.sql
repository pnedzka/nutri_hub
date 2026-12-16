-- AI Assistant: "which BIDs came in today?" (Paweł, 16.12.2026). bid_cards listed overdue and longest waiting
-- first, so today's cards fell outside the 40 it returns. New p_newest: newest BID BUY first.
-- The old 4-argument version is dropped so the Data API sees one function. Run in the SQL Editor of nutri-central-db.

drop function if exists apex_chat_api.bid_cards(text, text, boolean, int);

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

revoke all on function apex_chat_api.bid_cards(text, text, boolean, int, boolean) from public, anon, authenticated;
grant execute on function apex_chat_api.bid_cards(text, text, boolean, int, boolean) to service_role;
notify pgrst, 'reload schema';
