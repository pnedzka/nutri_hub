-- Fix of bid_board.sql (15.12.2026): ticket numbers of cards with ids over 9999 were cut to 4 digits
-- (BID-40722 showed as BID-4072), so the link and the search by number did not find the card.
-- Run in the SQL Editor of nutri-central-db. Safe to run again.
create or replace function core.bid_ticket(p_id bigint)
returns text
language sql
immutable
as $$ select 'BID-' || case when p_id >= 1000 then p_id::text else lpad(p_id::text, 4, '0') end $$;
