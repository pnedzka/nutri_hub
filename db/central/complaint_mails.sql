-- Complaints: maile w karcie reklamacji (30.12.2026, prośba Pawła), baza nutri-central-db (blbcudymvackpudywdyy).
-- Uruchom raz (można ponownie: niczego nie usuwa). Wymaga complaints_api.sql. Schemat complaints_api jest już w Data API.
--
-- Mail trafia do reklamacji, gdy (a) ma w temacie albo treści jej numer (C-2026-008) lub (b) napisał go klient, który ma
-- niezamkniętą reklamację. Treść ocenia Claude na serwerze Intranetu (api/_lib/complaintMails.ts, tylko produkcja);
-- baza daje mu kandydatów i zapisuje wynik. Automat wypełnia TYLKO puste pola karty i nigdy nie zmienia statusu.

create table if not exists complaints.mails (
  id bigserial primary key,
  complaint_id text not null references complaints.complaints(id),
  message_id text not null,                              -- ten sam mail w kilku skrzynkach = jeden wiersz
  email_id bigint,                                       -- raw.emails.id (bez klucza obcego: surowe maile można czyścić)
  matched_by text not null check (matched_by in ('number', 'client')),
  party text not null default 'other' check (party in ('client', 'supplier', 'us', 'other')),
  from_address text not null default '',
  subject text not null default '',
  sent_at timestamptz not null,
  attachments jsonb not null default '[]',               -- same nazwy plików
  state text not null check (state in ('added', 'ignored', 'failed')),
  tries int not null default 1,
  summary text not null default '',                      -- po angielsku, jak interfejs
  found jsonb not null default '{}',                     -- wartości pól z maila (nazwy jak w ComplaintDetails)
  filled text[] not null default '{}',                   -- które z nich automat wpisał do karty
  suggested_status text,
  created_at timestamptz not null default now(),
  unique (complaint_id, message_id)
);
create index if not exists complaints_mails_idx on complaints.mails (complaint_id, sent_at desc);
alter table complaints.mails enable row level security;
revoke all on complaints.mails from public, anon, authenticated;

-- 1. Maile do oceny (najstarsze pierwsze): z ostatnich 30 dni, wysłane po zgłoszeniu reklamacji, jeszcze nieocenione
--    (nieudane: do 3 prób). Bez spamu i bez powiadomień Intranetu.
create or replace function complaints_api.mail_candidates(p_limit int default 10)
returns jsonb language sql stable security definer set search_path = complaints, core, raw, public as $$
  with fresh as materialized (
    select distinct on (e.message_id) e.id, e.message_id, lower(e.from_address) as sender, e.to_addresses, e.cc_addresses,
      coalesce(e.subject, '') as subject, coalesce(e.body_text, '') as body, e.attachments, e.sent_at
    from raw.emails e
    where e.sent_at > now() - interval '30 days' and e.message_id is not null
      and coalesce(e.folder, '') <> 'spam'
      and lower(e.from_address) not in ('no-reply@nutripartners.co', 'apex@nutripartners.co')
    order by e.message_id, e.id
  ), numbered as (
    -- Numery z tematu i początku treści; gdy ich tam nie ma, pierwszy numer z cytowanej korespondencji.
    select f.id, upper(m[1]) as complaint_id
    from fresh f, lateral regexp_matches(f.subject || ' ' || left(f.body, 3000), '\m(C-20\d\d-\d{3})\M', 'gi') m
    union
    select f.id, upper(substring(f.body from '(?i)\m(C-20\d\d-\d{3})\M'))
    from fresh f
    where f.body ~* '\mC-20\d\d-\d{3}\M' and (f.subject || ' ' || left(f.body, 3000)) !~* '\mC-20\d\d-\d{3}\M'
  ), domains as materialized (
    -- Firma raz na domenę: company_for_domain() dla każdego maila osobno trwało ponad 8 s (limit czasu API).
    select d.domain, core.company_for_domain(d.domain) as company_id
    from (select distinct split_part(sender, '@', 2) as domain from fresh) d
  ), matched as (
    select n.id, n.complaint_id, 'number' as by from numbered n
    union all
    select f.id, c.id, 'client'
    from complaints c
    join fresh f on f.sent_at > c.created_at
    join domains d on d.domain = split_part(f.sender, '@', 2)
    where c.status in ('open', 'investigating', 'with_supplier', 'resolved') and c.customer_company_id is not null
      and (d.company_id = c.customer_company_id
        or exists (select 1 from core.contacts k where k.company_id = c.customer_company_id and lower(k.email) = f.sender))
      and not exists (select 1 from numbered n where n.id = f.id)
  )
  select coalesce(jsonb_agg(x.j order by x.sent_at, x.complaint_id), '[]'::jsonb) from (
    select f.sent_at, c.id as complaint_id, jsonb_build_object(
      'complaintId', c.id, 'messageId', f.message_id, 'emailId', f.id, 'matchedBy', m.by,
      'from', f.sender, 'to', to_jsonb(coalesce(f.to_addresses, '{}')), 'cc', to_jsonb(coalesce(f.cc_addresses, '{}')),
      'subject', left(f.subject, 300), 'body', left(f.body, 12000), 'sentAt', f.sent_at,
      -- Prawdziwe pliki, bez obrazków ze stopek (bez rozszerzenia albo gif) i bez powtórzeń z cytowanych maili.
      'attachments', coalesce((select jsonb_agg(distinct a->>'name') from jsonb_array_elements(case when jsonb_typeof(f.attachments) = 'array' then f.attachments else '[]' end) a
        where a->>'name' ~* '\.[a-z0-9]{2,5}$' and a->>'name' !~* '\.gif$'), '[]'::jsonb),
      'party', case
        when exists (select 1 from core.internal_domains i where lower(i.domain) = split_part(f.sender, '@', 2)) then 'us'
        when core.company_for_domain(split_part(f.sender, '@', 2)) = c.customer_company_id
          or exists (select 1 from core.contacts k where k.company_id = c.customer_company_id and lower(k.email) = f.sender) then 'client'
        when core.company_for_domain(split_part(f.sender, '@', 2)) = c.supplier_company_id
          or exists (select 1 from core.contacts k where k.company_id = c.supplier_company_id and lower(k.email) = f.sender) then 'supplier'
        else 'other' end) as j
    from matched m
    join fresh f on f.id = m.id
    join complaints c on c.id = m.complaint_id
    where c.status <> 'cancelled' and f.sent_at > c.created_at
      and not exists (select 1 from mails x where x.complaint_id = c.id and x.message_id = f.message_id and (x.state <> 'failed' or x.tries >= 3))
    order by f.sent_at, c.id
    limit least(greatest(coalesce(p_limit, 10), 1), 50)
  ) x;
$$;

-- 2. Wynik oceny jednego maila. p_mail: pola kandydata + state, party, summary, found, suggestedStatus. Puste pola karty
--    dostają wartości z found (nie przy zamkniętej reklamacji); pola wypełnione przez człowieka zostają. Waluta tylko
--    razem z kwotą, gdy żadnej kwoty tej strony jeszcze nie ma. Zwraca {filled} albo null, gdy mail był już oceniony.
create or replace function complaints_api.save_mail(p_mail jsonb)
returns jsonb language plpgsql volatile security definer set search_path = complaints, public as $$
declare
  c complaints.complaints;
  v_id text := p_mail->>'complaintId';
  v_state text := p_mail->>'state';
  f jsonb := coalesce(p_mail->'found', '{}');
  v_filled text[] := '{}';
  v_client_empty boolean;
  v_supplier_empty boolean;
  v_row bigint;
begin
  select * into c from complaints.complaints where id = v_id for update;
  if not found then raise exception 'Complaint % does not exist.', v_id using errcode = 'P0001'; end if;

  insert into complaints.mails as m (complaint_id, message_id, email_id, matched_by, party, from_address, subject, sent_at, attachments, state, summary, found, suggested_status)
  values (v_id, p_mail->>'messageId', (p_mail->>'emailId')::bigint, p_mail->>'matchedBy', coalesce(p_mail->>'party', 'other'), coalesce(p_mail->>'from', ''),
    coalesce(p_mail->>'subject', ''), (p_mail->>'sentAt')::timestamptz, coalesce(p_mail->'attachments', '[]'), v_state,
    left(coalesce(p_mail->>'summary', ''), 1500), f, nullif(p_mail->>'suggestedStatus', ''))
  on conflict (complaint_id, message_id) do update set state = excluded.state, party = excluded.party, summary = excluded.summary,
    found = excluded.found, suggested_status = excluded.suggested_status, tries = m.tries + 1
    where m.state = 'failed'
  returning id into v_row;
  if v_row is null then return null; end if;
  if v_state <> 'added' then return jsonb_build_object('filled', '[]'::jsonb); end if;

  if c.status not in ('closed', 'cancelled') and p_mail->>'matchedBy' = 'number' then
    v_client_empty := c.client_claimed is null and c.client_agreed is null;
    v_supplier_empty := c.supplier_claimed is null and c.supplier_accepted is null;
    -- Kwota w innej walucie niż już wpisana po tej stronie nie jest wpisywana (zostaje jako podpowiedź).
    if not v_client_empty and coalesce(f->>'clientCurrency', c.client_currency) <> c.client_currency then f := f - 'clientClaimed' - 'clientAgreed'; end if;
    if not v_supplier_empty and coalesce(f->>'supplierCurrency', c.supplier_currency) <> c.supplier_currency then f := f - 'supplierClaimed' - 'supplierAccepted'; end if;

    if c.batch_number = '' and f->>'batchNumber' <> '' then v_filled := v_filled || 'batchNumber'::text; end if;
    if c.quantity_kg is null and f->>'quantityKg' is not null then v_filled := v_filled || 'quantityKg'::text; end if;
    if c.client_response_due is null and f->>'clientResponseDue' is not null then v_filled := v_filled || 'clientResponseDue'::text; end if;
    if c.supplier_ref = '' and f->>'supplierRef' <> '' then v_filled := v_filled || 'supplierRef'::text; end if;
    if c.supplier_reported_on is null and f->>'supplierReportedOn' is not null then v_filled := v_filled || 'supplierReportedOn'::text; end if;
    if c.client_claimed is null and f->>'clientClaimed' is not null then v_filled := v_filled || 'clientClaimed'::text; end if;
    if c.client_agreed is null and f->>'clientAgreed' is not null then v_filled := v_filled || 'clientAgreed'::text; end if;
    if c.supplier_claimed is null and f->>'supplierClaimed' is not null then v_filled := v_filled || 'supplierClaimed'::text; end if;
    if c.supplier_accepted is null and f->>'supplierAccepted' is not null then v_filled := v_filled || 'supplierAccepted'::text; end if;

    if cardinality(v_filled) > 0 then
      update complaints.complaints set
        batch_number = case when 'batchNumber' = any(v_filled) then f->>'batchNumber' else batch_number end,
        quantity_kg = coalesce(quantity_kg, (f->>'quantityKg')::numeric),
        client_response_due = coalesce(client_response_due, (f->>'clientResponseDue')::date),
        supplier_ref = case when 'supplierRef' = any(v_filled) then f->>'supplierRef' else supplier_ref end,
        supplier_reported_on = coalesce(supplier_reported_on, (f->>'supplierReportedOn')::date),
        client_claimed = coalesce(client_claimed, (f->>'clientClaimed')::numeric),
        client_agreed = coalesce(client_agreed, (f->>'clientAgreed')::numeric),
        client_currency = case when v_client_empty and v_filled && array['clientClaimed', 'clientAgreed'] then coalesce(f->>'clientCurrency', client_currency) else client_currency end,
        supplier_claimed = coalesce(supplier_claimed, (f->>'supplierClaimed')::numeric),
        supplier_accepted = coalesce(supplier_accepted, (f->>'supplierAccepted')::numeric),
        supplier_currency = case when v_supplier_empty and v_filled && array['supplierClaimed', 'supplierAccepted'] then coalesce(f->>'supplierCurrency', supplier_currency) else supplier_currency end
      where id = v_id;
      insert into complaints.events (complaint_id, actor_email, actor_name, action, comment)
      values (v_id, '', 'AI', 'mail', array_to_string(v_filled, ','));
      update complaints.mails set filled = v_filled where id = v_row;
    end if;
  end if;

  -- Nasz mail w sprawie to ruch w reklamacji (przypomnienie R5 liczy od niego); mail klienta nie, bo czeka na nas.
  if p_mail->>'party' = 'us' then
    update complaints.complaints set updated_at = greatest(updated_at, (p_mail->>'sentAt')::timestamptz) where id = v_id;
  end if;
  return jsonb_build_object('filled', to_jsonb(v_filled));
end $$;

-- 3. Maile w karcie reklamacji, najnowsze pierwsze.
create or replace function complaints_api.mails(p_id text)
returns jsonb language sql stable security definer set search_path = complaints, public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'party', m.party, 'matchedBy', m.matched_by, 'from', m.from_address, 'subject', m.subject,
    'sentAt', m.sent_at, 'attachments', m.attachments, 'summary', m.summary, 'found', m.found, 'filled', to_jsonb(m.filled),
    'suggestedStatus', m.suggested_status) order by m.sent_at desc, m.id desc), '[]'::jsonb)
  from mails m where m.complaint_id = p_id and m.state = 'added';
$$;

revoke all on function complaints_api.mail_candidates(int), complaints_api.save_mail(jsonb), complaints_api.mails(text) from public, anon, authenticated;
grant execute on function complaints_api.mail_candidates(int), complaints_api.save_mail(jsonb), complaints_api.mails(text) to service_role;
