-- Sales performance: tylko handlowcy z działu Trade (decyzja właściciela 30.12.2026).
-- Jedno źródło: reports.traders.in_ranking (Settings → Traders): dział Trade bez Purchase Managera (decyzja z 3.12.2026).
-- Ranking, sumy, średnie i marża już to robiły; tu dochodzą najwięksi klienci (udziały liczone z kontraktów Trade),
-- alert o udziale klienta i alert o reklamacjach. Zapytania: db/central/sales_inquiries.sql.
-- Uruchamiać po sales_break_even.sql. Bezpieczne do ponownego uruchomienia; gdy definicja się zmieniła, przerywa z błędem.
do $do$
declare
  d text;
  n text;
begin
  -- Najwięksi klienci na ekranie zespołu
  d := pg_get_functiondef('dashboard_api.sales_board_period(date, date)'::regprocedure);
  if d not like '%join ranked rk on rk.employee_id = c.employee_id%' then
    n := replace(d, 'from reports.v_sales_contracts c left join core.employees e on e.id = c.employee_id',
      'from reports.v_sales_contracts c join ranked rk on rk.employee_id = c.employee_id left join core.employees e on e.id = c.employee_id');
    if n = d then raise exception 'sales_board_period: unexpected definition'; end if;
    execute n;
  end if;

  -- Udział klienta w 90 dniach (z niego alert client_share)
  d := pg_get_viewdef('reports.v_concentration'::regclass, true);
  if d not like '%t.in_ranking%' then
    n := regexp_replace(d, 'WHERE s\.closed_at >=',
      'WHERE (EXISTS (SELECT 1 FROM reports.traders t WHERE t.employee_id = s.employee_id AND t.in_ranking)) AND s.closed_at >=');
    if n = d then raise exception 'v_concentration: unexpected definition'; end if;
    execute 'create or replace view reports.v_concentration with (security_invoker = true) as ' || n;
  end if;

  -- Reklamacje w mailach: tylko skrzynki handlowców z rankingu
  d := pg_get_viewdef('reports.v_alerts'::regclass, true);
  if d not like '%t.in_ranking%' then
    n := regexp_replace(d, 'WHERE em\.direction = ''in''::text AND',
      'WHERE (EXISTS (SELECT 1 FROM reports.traders t WHERE t.employee_id = mo.employee_id AND t.in_ranking)) AND em.direction = ''in''::text AND');
    if n = d then raise exception 'v_alerts: unexpected definition'; end if;
    execute 'create or replace view reports.v_alerts with (security_invoker = true) as ' || n;
  end if;
end
$do$;
