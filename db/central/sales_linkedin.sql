-- Sales performance: LinkedIn connections of the traders (7.12.2026).
-- The measurements (weekly) are in reports.linkedin_snapshots / reports.v_linkedin_latest
-- (central-db/linkedin_connections.sql in the project files). Above 500 connections the number
-- is an estimate (about ±10); a hidden list gives null with connections_500 unknown.
-- p_employee_id null: the latest row of every measured trader; otherwise the latest row and the
-- history (oldest first) of one trader.

create or replace function dashboard_api.sales_linkedin(p_employee_id bigint default null)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'latest', coalesce((
      select jsonb_agg(jsonb_build_object(
        'employeeId', l.employee_id,
        'checkedOn', l.checked_on,
        'connections', l.connections,
        'connections500', l.connections_500,
        'followers', l.followers,
        'reached500On', l.reached_500_on,
        'connections30d', l.connections_30d,
        'followers30d', l.followers_30d,
        'profileUrl', l.profile_url
      ) order by l.employee_id)
      from reports.v_linkedin_latest l
      where p_employee_id is null or l.employee_id = p_employee_id
    ), '[]'::jsonb),
    'history', case when p_employee_id is null then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object(
        'checkedOn', s.checked_on,
        'connections', s.connections,
        'connections500', s.connections_500,
        'followers', s.followers
      ) order by s.checked_on)
      from reports.linkedin_snapshots s
      where s.employee_id = p_employee_id
    ), '[]'::jsonb) end
  );
$$;

revoke all on function dashboard_api.sales_linkedin(bigint) from public, anon, authenticated;
grant execute on function dashboard_api.sales_linkedin(bigint) to service_role;
