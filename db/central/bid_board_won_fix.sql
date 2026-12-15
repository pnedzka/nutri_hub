-- Fix 3 of bid_board.sql (15.12.2026): open cards whose BID BUY Apex Bid already marked as sold for certain go to Won
-- (the start moved only approved cards there). Run in the SQL Editor of nutri-central-db. Safe to run again.
update core.bid_proposals p set stage = 'won', lost_reason = null, stage_changed_by = 'Apex BID SOLD'
 where p.stage in ('new', 'sourcing', 'offered')
   and exists (select 1 from core.deals d where d.source = 'apex_bid' and d.match_method = 'explicit'
                 and d.bid_buy_offer_id = p.bid_buy_offer_id);
