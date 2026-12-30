-- AI Assistant: zestawienia reklamacji (30.12.2026, prośba Pawła), baza nutri-central-db (blbcudymvackpudywdyy).
-- Uruchom raz (można ponownie: niczego nie usuwa). Wymaga complaints_api.sql. Tylko odczyt.
--
-- Wiersze bez opisów i komentarzy; liczy je serwer Intranetu (shared/complaintStats.ts). p_email: tylko reklamacje, których
-- ta osoba dotyczy (jak w complaints_api.list); null = wszystkie (administracja). p_from, p_to: dzień zgłoszenia (Warszawa).
create or replace function complaints_api.stats_rows(p_email text, p_from date default null, p_to date default null)
returns jsonb language sql stable security definer set search_path = complaints, public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'status', c.status, 'type', c.type, 'clientName', c.client_name,
    'supplierName', c.supplier_name, 'productName', c.product_name, 'handler', c.handler_name, 'trader', c.trader_name,
    'outcome', c.outcome, 'settlement', c.settlement, 'quantityKg', c.quantity_kg, 'clientResponseDue', c.client_response_due,
    'clientClaimed', c.client_claimed, 'clientAgreed', c.client_agreed, 'clientCurrency', c.client_currency,
    'supplierClaimed', c.supplier_claimed, 'supplierAccepted', c.supplier_accepted, 'supplierCurrency', c.supplier_currency,
    'createdAt', c.created_at, 'resolvedAt', c.resolved_at) order by c.created_at desc), '[]'::jsonb)
  from complaints.complaints c
  where (p_email is null or lower(p_email) in (c.created_by_email, c.handler_email, c.trader_email, c.purchase_owner_email))
    and (p_from is null or (c.created_at at time zone 'Europe/Warsaw')::date >= p_from)
    and (p_to is null or (c.created_at at time zone 'Europe/Warsaw')::date <= p_to);
$$;

revoke all on function complaints_api.stats_rows(text, date, date) from public, anon, authenticated;
grant execute on function complaints_api.stats_rows(text, date, date) to service_role;
