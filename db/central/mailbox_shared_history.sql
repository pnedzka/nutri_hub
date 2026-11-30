-- Historia skrzynek wspólnych (office@, sales@, logistics@…) czytana jednorazowo przez admina centrum (od 30.11.2026).
-- Baza nutri-central-db (projekt blbcudymvackpudywdyy). Uruchom po mailbox_api.sql; można uruchomić ponownie.
--
-- Skrzynki wspólne są w core.mailbox_owners bez pracownika (employee_id is null) i zbiera je workflow n8n dodany ręcznie
-- („Central DB - Mail ingest - office@, sales@, logistics@”). Wyzwalacz IMAP w n8n nie czyta historii, więc admin wpisuje
-- w centrum (My profile → Team mailboxes → Read history) hasło skrzynki i datę początkową, a serwer centrum czyta
-- Odebrane i Wysłane (IMAP, tylko do odczytu) i zapisuje maile tutaj. Hasło nie trafia do bazy ani do n8n.
-- PDF-y wyglądające na faktury z tej historii trafiają do raw.email_files z forward_note = 'historia': nie są wysyłane
-- na invoices@ (decyzja Pawła 30.11.2026: nie zalewać administracji starymi fakturami), ale można je odszukać.

-- Skrzynka wspólna: w rejestrze, bez pracownika, niepodłączona przez osobę w centrum. Limit nieudanych prób jak przy
-- podłączaniu (5 na 15 minut). Zwraca adres skrzynki.
create or replace function mailbox_api.shared_begin(p_mailbox text)
returns text language plpgsql security definer set search_path = core, public as $$
declare v_mailbox text := lower(trim(p_mailbox)); v_failed int;
begin
  if not exists (select 1 from core.mailbox_owners mo where mo.mailbox = v_mailbox and mo.employee_id is null)
     or exists (select 1 from core.mailbox_connections mc where mc.mailbox = v_mailbox and mc.status = 'connected') then
    raise exception 'This is not a shared mailbox of the knowledge base.' using errcode = 'P0001';
  end if;
  select count(*) into v_failed from core.mailbox_connect_attempts
  where mailbox = v_mailbox and not ok and at > now() - interval '15 minutes'
    and at > coalesce((select max(a.at) from core.mailbox_connect_attempts a where a.mailbox = v_mailbox and a.ok), '-infinity');
  if v_failed >= 5 then
    raise exception 'Too many unsuccessful attempts. Wait 15 minutes and try again.' using errcode = 'P0001';
  end if;
  return v_mailbox;
end $$;

-- Paczka maili z historii skrzynki wspólnej: ten sam zapis co mailbox_api.save_emails. Zwraca liczbę nowych maili.
create or replace function mailbox_api.save_shared_emails(p_mailbox text, p_emails jsonb)
returns int language plpgsql security definer set search_path = raw, core, public as $$
declare v_mailbox text := mailbox_api.shared_begin(p_mailbox); v_count int;
begin
  insert into raw.emails (mailbox, message_id, thread_key, in_reply_to, direction, from_address, to_addresses,
    cc_addresses, subject, body_text, attachments, sent_at, folder)
  select v_mailbox, j->>'messageId', j->>'thread', j->>'inReplyTo', j->>'direction', lower(j->>'from'),
    array(select lower(jsonb_array_elements_text(coalesce(j->'to', '[]'::jsonb)))),
    array(select lower(jsonb_array_elements_text(coalesce(j->'cc', '[]'::jsonb)))),
    j->>'subject', j->>'body', coalesce(j->'attachments', '[]'::jsonb), (j->>'date')::timestamptz,
    case when j->>'folder' = 'spam' then 'spam' end
  from jsonb_array_elements(p_emails) j
  where j->>'direction' in ('in', 'out') and coalesce(j->>'messageId', '') <> ''
  on conflict (mailbox, message_id) do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end $$;

-- PDF-y faktur z historii skrzynki wspólnej (base64) do raw.email_files, bez wysyłki na invoices@. Zwraca liczbę nowych.
create or replace function mailbox_api.save_email_files(p_mailbox text, p_files jsonb)
returns int language plpgsql security definer set search_path = raw, core, public as $$
declare v_mailbox text := mailbox_api.shared_begin(p_mailbox); v_count int;
begin
  insert into raw.email_files (mailbox, message_id, direction, file_name, mime_type, size_bytes, sha256, content, reason, forward_note)
  select v_mailbox, f.j->>'messageId', f.j->>'direction', left(f.j->>'fileName', 255), f.j->>'mimeType', octet_length(f.bin),
    encode(sha256(f.bin), 'hex'), f.bin, f.j->>'reason', 'historia'
  from (select j, decode(j->>'content', 'base64') as bin from jsonb_array_elements(p_files) j
        where coalesce(j->>'messageId', '') <> '' and coalesce(j->>'content', '') <> '' and j->>'direction' in ('in', 'out')) f
  where octet_length(f.bin) between 1 and 10 * 1024 * 1024
  on conflict (mailbox, message_id, sha256) do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end $$;

revoke all on function mailbox_api.shared_begin(text), mailbox_api.save_shared_emails(text, jsonb),
  mailbox_api.save_email_files(text, jsonb) from public, anon, authenticated;
grant execute on function mailbox_api.shared_begin(text), mailbox_api.save_shared_emails(text, jsonb),
  mailbox_api.save_email_files(text, jsonb) to service_role;

select 'ok' as wynik, (select count(*) from core.mailbox_owners where employee_id is null) as skrzynki_wspolne;
