-- Folder Spam w bazie wiedzy (30.11.2026, wątek "Wyłapywać zapytania z folderu Spam").
-- Zapytania klientów i dostawców, które serwer poczty wrzucił do folderu "Spam", mają trafiać do raw.emails jak zwykłe
-- maile. Spamu jest dużo, więc przed klasyfikacją AI działa wstępny filtr regułą (bez kosztu AI):
--   * mail z folderu Spam przechodzi do AI, gdy nadawca jest znany (kontakt, domena firmy z bazy, ktoś, do kogo już
--     pisaliśmy) albo temat / początek treści wygląda na zapytanie lub ofertę towarową;
--   * reszta dostaje od razu klasyfikację marketing_spam (model 'spam-filter') i processed_at, więc AI jej nie widzi.
-- Odfiltrowane zostają w raw.emails (folder = 'spam'), więc regułę można poprawić i puścić ponownie:
--   select raw.spam_refilter();   -- ponownie ocenia odfiltrowane i przepuszcza do AI te, które teraz pasują.
-- Idempotentny. Uruchamia Paweł w SQL Editorze nutri-central-db. Kolejność: najpierw ten plik, potem zmiany w n8n
-- i wydanie centrum (zapis kolumny folder).

-- 1. Skąd jest mail: null = Odebrane / Wysłane (jak dotąd), 'spam' = folder Spam.
alter table raw.emails add column if not exists folder text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'emails_folder_check') then
    alter table raw.emails add constraint emails_folder_check check (folder is null or folder in ('spam'));
  end if;
end $$;
create index if not exists emails_spam_idx on raw.emails (mailbox, sent_at) where folder = 'spam';
-- "ktoś, do kogo już pisaliśmy" (filtr niżej) bez przeszukiwania całej tabeli:
create index if not exists emails_out_to_gin on raw.emails using gin (to_addresses) where direction = 'out';

-- 2. Słowa, po których mail ze Spamu idzie do AI (regex, bez rozróżniania wielkości liter). Można zmieniać bez wdrożenia.
insert into core.settings (key, value)
values ('spam_filter_terms',
  'inquir|enquir|quotation|\mquote\M|\mrfq\M|request for (price|quot|offer)|price ?list|pricing|best price|your price|'
  || '\mmoq\M|purchase order|\mfob\M|\mcif\M|\mcfr\M|\mexw\M|\mddp\M|\mdap\M|\mcoa\M|\mtds\M|\mmsds\M|specification|'
  || 'sample|samples|tonnes?|\mmt\M|per kg|/kg|'
  || 'protein|collagen|extract|vitamin|powder|isolate|whey|amino|creatine|gelatin|peptide|probiotic|'
  || 'zapytan|wycen|cennik|oferta|ofert[eęy]|zamówien|próbk|dostaw')
on conflict (key) do nothing;

-- 3. Czy mail ze Spamu warto pokazać AI.
create or replace function raw.spam_is_relevant(p_from text, p_subject text, p_body text)
returns boolean language sql stable security definer set search_path = raw, core, public as $$
  with s as (
    select lower(coalesce(p_from, '')) as addr,
           lower(split_part(coalesce(p_from, ''), '@', 2)) as dom,
           coalesce((select value from core.settings where key = 'spam_filter_terms'), 'inquir|quotation') as terms
  )
  select
    -- znany kontakt
    exists (select 1 from core.contacts c, s where lower(c.email) = s.addr and s.addr <> '')
    -- domena firmy z bazy (bez darmowych skrzynek typu gmail)
    or exists (select 1 from core.company_domains d, s where lower(d.domain) = s.dom and s.dom <> ''
               and not exists (select 1 from core.free_email_domains f where lower(f.domain) = s.dom))
    -- ktoś, do kogo już pisaliśmy
    or exists (select 1 from raw.emails o, s where o.direction = 'out' and s.addr <> '' and o.to_addresses @> array[s.addr])
    -- wygląda na zapytanie / ofertę towarową
    or (select coalesce(p_subject, '') || ' ' || left(coalesce(p_body, ''), 3000) ~* s.terms from s)
$$;

-- 4. Po zapisie maila ze Spamu: nieistotny dostaje od razu klasyfikację i processed_at (AI go pomija).
create or replace function raw.spam_prefilter() returns trigger
language plpgsql security definer set search_path = raw, core, public as $$
begin
  if new.folder = 'spam' and new.processed_at is null
     and not raw.spam_is_relevant(new.from_address, new.subject, new.body_text) then
    insert into raw.email_classifications (email_id, category, counterparty_type, summary, confidence, model)
    values (new.id, 'marketing_spam', 'unknown', 'Folder Spam: odfiltrowane regułą przed AI', 1, 'spam-filter')
    on conflict (email_id) do nothing;
    update raw.emails set processed_at = now() where id = new.id;
  end if;
  return null;
end $$;

drop trigger if exists emails_spam_prefilter on raw.emails;
create trigger emails_spam_prefilter after insert on raw.emails
  for each row when (new.folder = 'spam') execute function raw.spam_prefilter();

-- 5. Ponowna ocena odfiltrowanych (np. po zmianie spam_filter_terms): pasujące wracają do kolejki AI.
create or replace function raw.spam_refilter() returns int
language plpgsql security definer set search_path = raw, core, public as $$
declare v int;
begin
  with back as (
    select e.id from raw.emails e
    join raw.email_classifications c on c.email_id = e.id and c.model = 'spam-filter'
    where e.folder = 'spam' and raw.spam_is_relevant(e.from_address, e.subject, e.body_text)
  ), del as (
    delete from raw.email_classifications c using back where c.email_id = back.id returning c.email_id
  )
  update raw.emails e set processed_at = null from del where e.id = del.email_id;
  get diagnostics v = row_count;
  return v;
end $$;
revoke all on function raw.spam_refilter() from public, anon, authenticated;

-- 6. Historia czytana przez centrum: zapis także folderu (Spam = direction 'in', folder 'spam').
create or replace function mailbox_api.save_emails(p_mailbox text, p_emails jsonb)
returns int language plpgsql security definer set search_path = raw, core, public as $$
declare v_count int;
begin
  if not exists (select 1 from core.mailbox_connections where mailbox = lower(trim(p_mailbox)) and status = 'connected') then
    raise exception 'The mailbox is not connected.' using errcode = 'P0001';
  end if;
  insert into raw.emails (mailbox, message_id, thread_key, in_reply_to, direction, from_address, to_addresses,
    cc_addresses, subject, body_text, attachments, sent_at, folder)
  select lower(trim(p_mailbox)), j->>'messageId', j->>'thread', j->>'inReplyTo', j->>'direction', lower(j->>'from'),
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
revoke all on function mailbox_api.save_emails(text, jsonb) from public, anon, authenticated;
grant execute on function mailbox_api.save_emails(text, jsonb) to service_role;

-- 7. Podgląd: ile przyszło ze Spamu i ile poszło do AI.
create or replace view core.v_spam_folder_stats as
select e.mailbox,
       count(*) as w_spamie,
       count(*) filter (where c.model = 'spam-filter') as odfiltrowane,
       count(*) filter (where c.model is distinct from 'spam-filter') as do_ai,
       count(*) filter (where c.category in ('customer_inquiry', 'supplier_offer', 'customer_order', 'customer_followup')) as zapytania_i_oferty,
       max(e.sent_at) as ostatni
from raw.emails e
left join raw.email_classifications c on c.email_id = e.id
where e.folder = 'spam'
group by e.mailbox;

select 'ok' as wynik,
  (select count(*) from information_schema.columns where table_schema = 'raw' and table_name = 'emails' and column_name = 'folder') as kolumna_folder;
