-- AI Assistant: customer inquiries per person from the sales case history (29.12.2026, the owner's decision to make
-- the reports about traders and the case history one). Administrators only (p_all), like the other sales tools of
-- db/central/apex_chat_sales_cases.sql. The numbers are those of Sales performance: dashboard_api.sales_inquiries
-- (db/central/sales_inquiries.sql), where the person of a case comes from cases.v_case_owner
-- (db/central/sales_case_owner.sql). No client names here: only counts per person.
-- Run after sales_inquiries.sql. Safe to run again.

create or replace function apex_chat_api.sales_traders(p_all boolean, p_from date default null, p_to date default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when not coalesce(p_all, false) then jsonb_build_object('error', 'Administrators only.')
    else (
      select jsonb_build_object(
        'from', greatest(coalesce(p_from, date '2026-10-20'), date '2026-10-20'),
        'to', coalesce(p_to, (now() at time zone 'Europe/Warsaw')::date),
        'dataSince', j->'dataSince',
        'team', j->'team',
        'withoutPerson', j->'unassigned',
        'people', j->'traders',
        'note', 'Inquiries opened in the period. The person of an inquiry: who first replied from their own mailbox, else the trader of the linked contract, else the owner of the client in HubSpot, else whose mailbox received it. reasons = why there is no contract (set by AI from e-mail summaries; we_did_not_reply is an upper bound, a reply may have been by phone).')
      from (select dashboard_api.sales_inquiries(null, greatest(coalesce(p_from, date '2026-10-20'), date '2026-10-20'),
              coalesce(p_to, (now() at time zone 'Europe/Warsaw')::date)) as j) x) end
$$;

revoke all on function apex_chat_api.sales_traders(boolean, date, date) from public, anon, authenticated;
grant execute on function apex_chat_api.sales_traders(boolean, date, date) to service_role;
notify pgrst, 'reload schema';
