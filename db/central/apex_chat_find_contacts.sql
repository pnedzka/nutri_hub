-- AI Assistant (/apex w Intranecie): kto jest opiekunem osoby kontaktowej (21.12.2026, decyzja Pawła).
-- Uruchomić w SQL Editorze nutri-central-db (blbcudymvackpudywdyy) po apex_chat_api.sql. Można uruchomić ponownie.
--
-- Pytanie „czyj jest Jan Kowalski / jan@firma.com?”: osoba po imieniu i nazwisku albo po e-mailu (całym adresie).
-- Zwraca osobę, jej firmę, opiekuna osoby (core.contacts.owner_employee_id) i opiekuna firmy (bywa inny).
-- To samo, co pokazuje HubSpot owner lookup. Nigdy e-maili ani telefonów klientów (także adminom).
-- Cudzy klient: tylko imię i nazwisko, nazwa firmy i opiekunowie, jak w find_companies.
-- Adres, którego nie ma w kontaktach: firmy po domenie adresu (core.companies.website), z pominięciem poczty prywatnej.

create or replace function apex_chat_api.find_contacts(p_email text, p_all boolean, p_q text, p_limit int default 15)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me bigint := apex_chat_api._employee(p_email);
  v_q text := lower(trim(coalesce(p_q, '')));
  v_is_email boolean := v_q like '%_@_%';
  v_domain text := case when v_q like '%_@_%' then split_part(v_q, '@', 2) end;
  v_limit int := least(greatest(coalesce(p_limit, 15), 1), 30);
  v_contacts jsonb;
  v_companies jsonb := '[]'::jsonb;
begin
  if length(v_q) < 3 then
    return jsonb_build_object('contacts', '[]'::jsonb, 'message', 'Give at least 3 characters of the name or a whole e-mail address.');
  end if;

  with found as (
    select ct.full_name, ct.job_title, ct.last_activity_at,
           co.id as company_id, co.name as company_name, co.country, co.is_customer,
           co.owner_employee_id as company_owner_id, eo.full_name as company_owner,
           ct.owner_employee_id as contact_owner_id, ec.full_name as contact_owner
    from core.contacts ct
    left join core.companies c0 on c0.id = ct.company_id
    left join core.companies co on co.id = coalesce(c0.merged_into_id, c0.id)
    left join core.employees ec on ec.id = ct.owner_employee_id
    left join core.employees eo on eo.id = co.owner_employee_id
    where case when v_is_email then lower(ct.email::text) = v_q
               else ct.full_name ilike '%' || v_q || '%' end
    order by (ct.owner_employee_id = v_me or co.owner_employee_id = v_me) desc nulls last,
             ct.last_activity_at desc nulls last, ct.full_name
    limit v_limit
  )
  select coalesce(jsonb_agg(
    case when p_all or not coalesce(is_customer, false)
              or (v_me is not null and (company_owner_id = v_me or contact_owner_id = v_me)) then jsonb_build_object(
      'name', full_name, 'jobTitle', job_title, 'companyId', company_id, 'company', company_name, 'country', country,
      'contactOwner', coalesce(contact_owner, 'no owner'), 'companyOwner', coalesce(company_owner, case when company_id is not null then 'no owner' end),
      'mine', v_me is not null and (company_owner_id = v_me or contact_owner_id = v_me), 'lastActivityAt', last_activity_at)
    else jsonb_build_object(
      'name', full_name, 'company', company_name,
      'contactOwner', coalesce(contact_owner, 'no owner'), 'companyOwner', coalesce(company_owner, 'no owner'), 'mine', false,
      'restricted', 'This client belongs to another trader (or has no owner). Only the owner may see its details.')
    end), '[]'::jsonb)
  into v_contacts from found;

  -- Adres spoza kontaktów: firma po domenie strony WWW (bez poczty prywatnej, tam domena nic nie mówi).
  if v_is_email and jsonb_array_length(v_contacts) = 0 and v_domain not in (
    'gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'yahoo.com', 'icloud.com', 'me.com',
    'aol.com', 'gmx.com', 'gmx.de', 'web.de', 'mail.ru', 'yandex.ru', 'qq.com', '163.com', '126.com', 'proton.me',
    'protonmail.com', 'wp.pl', 'o2.pl', 'onet.pl', 'interia.pl', 'op.pl', 'gazeta.pl', 'poczta.fm', 'tlen.pl') then
    select coalesce(jsonb_agg(
      case when p_all or not coalesce(c.is_customer, false) or (v_me is not null and c.owner_employee_id = v_me) then
        jsonb_build_object('companyId', c.id, 'company', c.name, 'country', c.country,
          'companyOwner', coalesce(e.full_name, 'no owner'), 'mine', v_me is not null and c.owner_employee_id = v_me)
      else jsonb_build_object('company', c.name, 'companyOwner', coalesce(e.full_name, 'no owner'), 'mine', false,
          'restricted', 'This client belongs to another trader (or has no owner). Only the owner may see its details.')
      end), '[]'::jsonb)
    into v_companies
    from (
      select * from core.companies c
      where c.merged_into_id is null and c.website is not null
        and lower(regexp_replace(c.website, '^(https?://)?(www\.)?([^/:?#]+).*$', '\3', 'i')) = v_domain
      order by c.is_customer desc nulls last, c.name
      limit 5
    ) c
    left join core.employees e on e.id = c.owner_employee_id;
  end if;

  return jsonb_build_object('contacts', v_contacts, 'companiesByDomain', v_companies);
end;
$$;

revoke all on function apex_chat_api.find_contacts(text, boolean, text, int) from public, anon, authenticated;
grant execute on function apex_chat_api.find_contacts(text, boolean, text, int) to service_role;
