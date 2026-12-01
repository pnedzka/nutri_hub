-- Historia skrzynek wspólnych (office@, sales@, logistics@) z folderem Spam (30.11.2026, wątek "Wyłapywać zapytania
-- z folderu Spam"). Po mail_spam_folder.sql i mailbox_shared_history.sql: zapis kolumny folder także tutaj, żeby maile
-- ze Spamu przeszły przez filtr raw.spam_prefilter. Idempotentny; uruchamia Paweł w SQL Editorze nutri-central-db.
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

select 'ok' as wynik;
