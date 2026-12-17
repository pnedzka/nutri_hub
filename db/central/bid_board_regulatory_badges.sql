-- Purchase Manager: badges with the regulatory check on the BID BUY board and in the ticket list (17.12.2026).
-- Add-on to bid_board_regulatory.sql (already in the database since 17.12.2026; that file has this function too).
-- Run in the SQL Editor of nutri-central-db. Safe to run again.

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

revoke all on function purchase_api.bid_regulatory_statuses(bigint[]) from public, anon, authenticated;
grant execute on function purchase_api.bid_regulatory_statuses(bigint[]) to service_role;
