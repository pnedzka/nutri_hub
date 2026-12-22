-- Tool invoices (moduł Intranetu /tool-invoices, od 22.12.2026): faktury z narzędzi online, które administracja pobiera
-- sama, bez pytania Pawła. Listę zmieniają tylko admini, administracja pobiera. Baza nutri-central-db (blbcudymvackpudywdyy). Można uruchomić ponownie: niczego nie usuwa.
--
-- core.tools          rejestr narzędzi (start: lista Pawła z zadania „Podsumowanie używanych narzędzi internetowych”
--                     w Monday); prowadzą go admini na stronie, więc w tym pliku nie ma danych startowych.
-- core.tool_invoices  faktury i potwierdzenia. Skąd się biorą:
--   1. z maili podłączonych skrzynek (raw.emails): załącznik PDF, który wygląda na fakturę, od znanego narzędzia. Plik
--      jest w raw.email_files; maile sprzed 1.12.2026 pliku nie mają, wtedy wpis czeka na wgranie („No file yet”);
--   2. z maili, które mają tylko link do faktury (core.tools.link_prefix, np. n8n przez Paddle);
--   3. wgrane ręcznie na stronie (content) albo pobrane z panelu narzędzia (n8n „Tool invoices z przeglądarki”).
-- Synchronizacja trwa kilka sekund, więc strona pokazuje listę od razu i dopiero potem woła tool_invoices_refresh
-- (najwyżej raz na 15 minut); ukryty wpis (hidden_at) nie wraca.
--
-- Funkcje są w schemacie mailbox_api (jest już w Exposed schemas); woła je tylko serwer Intranetu kluczem secret.

create table if not exists core.tools (
  id bigserial primary key,
  name text not null,
  account text not null default '',            -- czyje konto albo adres, np. „Paweł”
  cycle text not null default 'monthly' check (cycle in ('monthly', 'yearly', 'irregular')),
  match_words text[] not null default '{}',    -- słowa w nadawcy, temacie, nazwie pliku lub wystawcy (małe litery)
  match_to text,                               -- tylko maile do tego adresu (dwa konta tego samego narzędzia)
  link_prefix text,                            -- początek linku do faktury w treści maila, np. https://…/receipt/
  billing_url text,                            -- gdzie pobrać fakturę ręcznie
  note text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by text
);
create unique index if not exists tools_name_account_idx on core.tools (lower(name), lower(account));

create table if not exists core.tool_invoices (
  id bigserial primary key,
  tool_id bigint not null references core.tools(id),
  doc_key text not null unique,                -- ten sam dokument z kilku skrzynek lub przekazań = jeden wpis
  kind text not null default 'invoice' check (kind in ('invoice', 'receipt')), -- 'receipt' tylko w starych, ukrytych wpisach
  month date not null check (extract(day from month) = 1),
  issued_on date,
  number text,
  amount numeric(12, 2),
  currency text check (currency ~ '^[A-Z]{3}$'),
  file_name text,
  email_file_id bigint references raw.email_files(id) on delete set null,
  content bytea,                               -- tylko wgrane ręcznie
  link text,
  mailbox text,                                -- skrzynka i mail, z których jest wpis
  message_id text,
  source text not null check (source in ('email', 'link', 'upload')),
  uploaded_by text,
  updated_by text,
  hidden_at timestamptz,
  hidden_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- Kiedy i kto pierwszy pobrał plik (bez adminów): reszta to „nowe” na stronie.
alter table core.tool_invoices add column if not exists downloaded_at timestamptz, add column if not exists downloaded_by text;
create index if not exists tool_invoices_month_idx on core.tool_invoices (month, tool_id);

alter table core.tools enable row level security;
alter table core.tool_invoices enable row level security;
revoke all on core.tools, core.tool_invoices from public, anon, authenticated;

-- Czy tekst zawiera któreś słowo rejestru jako całe słowo (nie fragment innego).
create or replace function core.has_tool_word(p_text text, p_words text[])
returns boolean language sql immutable set search_path = public as $$
  select exists (select 1 from unnest(p_words) w where w <> ''
    and lower(p_text) ~ ('(^|[^[:alnum:]])' || regexp_replace(w, '([^[:alnum:][:space:]])', '\\\1', 'g') || '([^[:alnum:]]|$)'))
$$;

-- Narzędzie, którego dotyczy mail: wpis z adresem odbiorcy przed wpisem ogólnym.
create or replace function core.tool_for(p_text text, p_to text[])
returns bigint language sql stable set search_path = core, public as $$
  select t.id from core.tools t
  where t.active
    and core.has_tool_word(p_text, t.match_words)
    and (t.match_to is null or t.match_to = any (p_to))
  order by (t.match_to is null), t.id
  limit 1
$$;

-- Pierwsza kwota z walutą w tekście: „352,00 €”, „72.36zł”, „€49.00”, „1 234,50 EUR”.
create or replace function core.money_in(p_text text, out amount numeric, out currency text)
language plpgsql immutable set search_path = public as $$
declare m text[]; v text; c text;
begin
  m := regexp_match(translate(coalesce(p_text, ''), chr(160) || chr(8239), '  '),
    '(?:([€$£])\s?)?\m((?:\d{1,3}(?:[ .,]\d{3})+|\d+)[.,]\d{2})(?!\d)(?:\s?(€|zł|EUR|PLN|USD|GBP|[$£]))?');
  -- Liczba bez waluty (data, wersja) nie jest kwotą: szukaj dalej, aż trafi się kwota z walutą.
  if m is null or (m[1] is null and m[3] is null) then
    m := regexp_match(translate(coalesce(p_text, ''), chr(160) || chr(8239), '  '),
      '()\m((?:\d{1,3}(?:[ .,]\d{3})+|\d+)[.,]\d{2})\s?(€|zł|EUR|PLN|USD|GBP|[$£])');
  end if;
  if m is null then return; end if;
  v := m[2];
  c := coalesce(nullif(m[1], ''), m[3]);
  amount := (regexp_replace(left(v, -3), '\D', '', 'g') || '.' || right(v, 2))::numeric;
  currency := case c when '€' then 'EUR' when 'zł' then 'PLN' when '$' then 'USD' when '£' then 'GBP' else c end;
end $$;

-- Nowe faktury z maili przychodzących (nigdy z wysłanych: tam są też nasze faktury dla klientów). Zwraca liczbę
-- nowych wpisów. O tym, co trafia na listę, decydują słowa narzędzi, więc zmieniają je tylko admini (api/_lib/toolInvoices.ts).
create or replace function mailbox_api.tool_invoices_sync()
returns int language plpgsql security definer set search_path = core, raw, public as $$
declare
  v_new int; v_links int;
  -- Zwykle ostatnie 60 dni; cała historia zaraz po zmianie rejestru narzędzi (nowe słowa mogą trafić w stare maile).
  v_since timestamptz := case when exists (select 1 from core.tools t where t.updated_at > now() - interval '10 minutes')
    then '-infinity' else now() - interval '60 days' end;
begin
  -- Załączniki PDF, które wyglądają na faktury.
  with mails as (
    select e.mailbox, e.message_id, e.sent_at, e.body_text, e.attachments, e.from_address, e.subject,
      e.to_addresses || e.cc_addresses || e.mailbox as rcpt
    from raw.emails e
    where e.sent_at > v_since and jsonb_typeof(e.attachments) = 'array' and e.attachments::text ilike '%.pdf%'
      and e.attachments::text || coalesce(e.subject, '') ~* '(invoice|receipt|faktur|rachun)'
      and coalesce(e.folder, '') <> 'spam' and e.direction = 'in'
  ), pdfs as (
    select m.*, a.j->>'name' as name,
      (select d.issuer from raw.email_documents d
       where d.mailbox = m.mailbox and d.message_id = m.message_id and d.file_name = a.j->>'name' and d.doc_type = 'invoice' limit 1) as issuer
    from mails m cross join lateral jsonb_array_elements(m.attachments) a(j)
    where a.j->>'name' ilike '%.pdf'
  ), files as (
    -- Jeden mail może mieć faktury kilku narzędzi (przekazane razem), więc najpierw sam plik: ten sam klient Stripe
    -- co na wcześniejszej fakturze („Invoice-XXXXXXXX-…”), nazwa pliku i wystawca; dopiero potem nadawca i temat.
    select p.*,
      coalesce(
        (select i.tool_id from core.tool_invoices i join core.tools t on t.id = i.tool_id
         where i.hidden_at is null and i.file_name ~ '^Invoice-[0-9A-Z]{8}-\d+'
           and left(i.file_name, 17) = left(p.name, 17)
           -- Dwa konta jednego narzędzia mogą mieć ten sam początek numeru: rozstrzyga adres odbiorcy.
           and (t.match_to is null or t.match_to = any(p.rcpt)) order by t.match_to nulls last, i.id limit 1),
        core.tool_for(concat_ws(' ', p.name, p.issuer), p.rcpt),
        core.tool_for(concat_ws(' ', p.from_address, p.subject), p.rcpt)) as tool_id,
      -- Nazwa z numerem wskazuje dokument; ogólna („invoice.pdf”) tylko razem z mailem.
      case when p.name ~ '(\d.*){5}' then lower(p.name) else p.message_id || '/' || lower(p.name) end as key
    from pdfs p
    where (p.issuer is not null or p.name ~* '(invoice|faktur|rachun)')
      -- Potwierdzenia płatności („Receipt-…pdf”) pomijamy: potrzebne są tylko faktury (decyzja właściciela 22.12.2026).
      and (p.name !~* 'receipt' or p.name ~* 'invoice')
  ), firsts as (
    select distinct on (key) * from files where tool_id is not null order by key, sent_at
  )
  insert into core.tool_invoices (tool_id, doc_key, month, issued_on, amount, currency, file_name, mailbox, message_id, source)
  select f.tool_id, f.key,
    date_trunc('month', f.sent_at at time zone 'Europe/Warsaw')::date, (f.sent_at at time zone 'Europe/Warsaw')::date,
    c.amount, c.currency, f.name, f.mailbox, f.message_id, 'email'
  from firsts f cross join lateral core.money_in(f.body_text) c
  on conflict (doc_key) do nothing;
  get diagnostics v_new = row_count;

  -- Plik do wpisu: z tego samego maila albo z innego przychodzącego maila (np. przekazanego administracji), gdy plik ma
  -- tę samą nazwę z numerem, a nazwa, wystawca, nadawca albo temat wskazuje to samo narzędzie.
  update core.tool_invoices i set email_file_id = f.id, updated_at = now()
  from raw.email_files f, core.tools t
  where t.id = i.tool_id and i.email_file_id is null and i.content is null and i.source = 'email'
    and f.file_name = i.file_name and f.mime_type = 'application/pdf'
    and ((f.mailbox = i.mailbox and f.message_id = i.message_id)
      or (i.file_name ~ '(\d.*){5}' and exists (
        select 1 from raw.emails e where e.mailbox = f.mailbox and e.message_id = f.message_id and e.direction = 'in'
          and core.has_tool_word(concat_ws(' ', f.file_name, e.from_address, e.subject,
            (select string_agg(d.issuer, ' ') from raw.email_documents d where d.sha256 = f.sha256)), t.match_words))));

  -- Numer i kwota z odczytu PDF-a (raw.email_documents): pewniejsze niż kwota z treści maila. Ręczne poprawki zostają.
  update core.tool_invoices i
  set number = coalesce(d.number, i.number), amount = coalesce(d.amount, i.amount),
    currency = case when d.amount is null then i.currency else d.currency end, updated_at = now()
  from (
    select distinct on (ff.id) ff.id as file_id, dd.number, c.amount, c.currency
    from raw.email_files ff join raw.email_documents dd on dd.sha256 = ff.sha256 cross join lateral core.money_in(dd.summary) c
    order by ff.id, dd.id
  ) d
  where d.file_id = i.email_file_id and i.updated_by is null
    and (i.number is distinct from coalesce(d.number, i.number) or i.amount is distinct from coalesce(d.amount, i.amount));

  -- Maile z samym linkiem do faktury.
  insert into core.tool_invoices (tool_id, doc_key, month, issued_on, amount, currency, link, mailbox, message_id, source)
  select distinct on (l.link) l.tool_id, l.link, date_trunc('month', l.sent_at at time zone 'Europe/Warsaw')::date,
    (l.sent_at at time zone 'Europe/Warsaw')::date, c.amount, c.currency, l.link, l.mailbox, l.message_id, 'link'
  from (
    select t.id as tool_id, e.sent_at, e.mailbox, e.message_id, e.body_text,
      substring(substr(e.body_text, position(t.link_prefix in e.body_text)) from '^[^\s\]\)>"]+') as link
    from core.tools t join raw.emails e on position(t.link_prefix in e.body_text) > 0
    where t.active and t.link_prefix like 'https://%' and e.sent_at > v_since
      and core.tool_for(concat_ws(' ', e.from_address, e.subject), e.to_addresses || e.cc_addresses || e.mailbox) = t.id
      and coalesce(e.folder, '') <> 'spam' and e.direction = 'in'
  ) l cross join lateral core.money_in(l.body_text) c
  order by l.link, l.sent_at
  on conflict (doc_key) do nothing;
  get diagnostics v_links = row_count;
  return v_new + v_links;
end $$;

-- Synchronizacja ze strony: najwyżej raz na 15 minut, a po zmianie rejestru narzędzi od razu.
create or replace function mailbox_api.tool_invoices_refresh()
returns int language plpgsql security definer set search_path = core, public as $$
declare v_last timestamptz;
begin
  insert into core.settings (key, value, updated_at) values ('tool_invoices_synced_at', '', '-infinity') on conflict (key) do nothing;
  -- Druga osoba w tej samej chwili nie czeka: jej strona i tak pokazuje listę.
  select updated_at into v_last from core.settings where key = 'tool_invoices_synced_at' for update skip locked;
  if v_last is null or (v_last > now() - interval '15 minutes'
    and not exists (select 1 from core.tools t where t.updated_at > v_last)) then return 0; end if;
  update core.settings set updated_at = now() where key = 'tool_invoices_synced_at';
  return mailbox_api.tool_invoices_sync();
end $$;

create or replace function mailbox_api.tool_invoices_downloaded(p_ids bigint[], p_actor text)
returns int language plpgsql security definer set search_path = core, public as $$
declare v int;
begin
  update core.tool_invoices set downloaded_at = now(), downloaded_by = p_actor
  where id = any (p_ids) and hidden_at is null and downloaded_at is null
    and (content is not null or email_file_id is not null or link is not null);
  get diagnostics v = row_count;
  return v;
end $$;

create or replace function core.tool_invoice_json(i core.tool_invoices)
returns jsonb language sql stable set search_path = core, public as $$
  select jsonb_build_object('id', i.id, 'toolId', i.tool_id, 'month', to_char(i.month, 'YYYY-MM'),
    'issuedOn', i.issued_on, 'number', i.number, 'amount', i.amount, 'currency', i.currency, 'fileName', i.file_name,
    'hasFile', i.email_file_id is not null or i.content is not null, 'link', i.link, 'mailbox', i.mailbox,
    'source', i.source, 'uploadedBy', i.uploaded_by, 'downloadedAt', i.downloaded_at, 'downloadedBy', i.downloaded_by)
$$;

-- Strona jednego miesiąca: narzędzia i faktury, a do tego pliki z wszystkich miesięcy, których nikt jeszcze nie pobrał.
create or replace function mailbox_api.tool_invoices_board(p_month date)
returns jsonb language sql stable security definer set search_path = core, public as $$
  select jsonb_build_object(
    'tools', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'account', t.account, 'cycle', t.cycle,
      'words', to_jsonb(t.match_words), 'mailTo', t.match_to, 'linkPrefix', t.link_prefix, 'billingUrl', t.billing_url,
      'note', t.note, 'active', t.active) order by lower(t.name), lower(t.account)) from core.tools t), '[]'::jsonb),
    'invoices', coalesce((select jsonb_agg(core.tool_invoice_json(i) order by i.issued_on, i.id)
      from core.tool_invoices i where i.month = p_month and i.hidden_at is null), '[]'::jsonb),
    'fresh', coalesce((select jsonb_agg(core.tool_invoice_json(i) order by i.month, i.issued_on, i.id)
      from core.tool_invoices i where i.hidden_at is null and i.downloaded_at is null
        and (i.email_file_id is not null or i.content is not null)), '[]'::jsonb),
    'firstMonth', (select to_char(min(i.month), 'YYYY-MM') from core.tool_invoices i where i.hidden_at is null))
$$;

create or replace function mailbox_api.tool_invoice_file(p_id bigint)
returns jsonb language sql stable security definer set search_path = core, raw, public as $$
  select jsonb_build_object('fileName', i.file_name,
    'data', replace(encode(coalesce(i.content, f.content), 'base64'), E'\n', ''))
  from core.tool_invoices i left join raw.email_files f on f.id = i.email_file_id
  where i.id = p_id and i.hidden_at is null and coalesce(i.content, f.content) is not null
$$;

-- Ręczne wgranie PDF-a: do czekającego wpisu (id) albo jako nowy wpis narzędzia.
create or replace function mailbox_api.tool_invoice_upload(p_data jsonb, p_actor text)
returns jsonb language plpgsql security definer set search_path = core, public as $$
declare v core.tool_invoices; v_bin bytea := decode(p_data->>'data', 'base64'); v_key text;
begin
  if p_data->>'id' is not null then
    update core.tool_invoices set content = v_bin, file_name = coalesce(file_name, left(p_data->>'fileName', 200)),
      uploaded_by = p_actor, updated_at = now()
    where id = (p_data->>'id')::bigint and hidden_at is null and content is null and email_file_id is null returning * into v;
    if v.id is null then raise exception 'This invoice already has a file. Refresh the page.' using errcode = 'P0001'; end if;
    return core.tool_invoice_json(v);
  end if;
  v_key := 'sha256:' || encode(sha256(v_bin), 'hex');
  -- Usunięty wcześniej ten sam plik można wgrać ponownie.
  update core.tool_invoices set doc_key = doc_key || ':hidden:' || id where doc_key = v_key and hidden_at is not null;
  if exists (select 1 from core.tool_invoices where doc_key = v_key)
     or exists (select 1 from core.tool_invoices i join raw.email_files f on f.id = i.email_file_id
                where i.hidden_at is null and f.sha256 = encode(sha256(v_bin), 'hex')) then
    raise exception 'This file is already on the list.' using errcode = 'P0001';
  end if;
  insert into core.tool_invoices (tool_id, doc_key, month, issued_on, number, amount, currency, file_name, content, source, uploaded_by, updated_by)
  values ((p_data->>'toolId')::bigint, v_key, (p_data->>'month' || '-01')::date, (p_data->>'issuedOn')::date,
    p_data->>'number', (p_data->>'amount')::numeric, p_data->>'currency', left(p_data->>'fileName', 200), v_bin, 'upload', p_actor, p_actor)
  returning * into v;
  return core.tool_invoice_json(v);
end $$;

create or replace function mailbox_api.tool_invoice_update(p_id bigint, p_data jsonb, p_actor text)
returns jsonb language plpgsql security definer set search_path = core, public as $$
declare v core.tool_invoices;
begin
  update core.tool_invoices set tool_id = (p_data->>'toolId')::bigint,
    month = (p_data->>'month' || '-01')::date, issued_on = (p_data->>'issuedOn')::date, number = p_data->>'number',
    amount = (p_data->>'amount')::numeric, currency = p_data->>'currency', updated_by = p_actor, updated_at = now()
  where id = p_id and hidden_at is null returning * into v;
  if v.id is null then raise exception 'This invoice is no longer on the list. Refresh the page.' using errcode = 'P0001'; end if;
  return core.tool_invoice_json(v);
end $$;

-- Usunięcie z listy: wpis zostaje w bazie, żeby synchronizacja go nie przywróciła.
create or replace function mailbox_api.tool_invoice_hide(p_id bigint, p_actor text)
returns boolean language plpgsql security definer set search_path = core, public as $$
begin
  update core.tool_invoices set hidden_at = now(), hidden_by = p_actor where id = p_id and hidden_at is null;
  return found;
end $$;

-- Bez kluczy words, mailTo i linkPrefix zasady rozpoznawania maili się nie zmieniają.
create or replace function mailbox_api.tool_save(p_id bigint, p_data jsonb, p_actor text)
returns bigint language plpgsql security definer set search_path = core, public as $$
declare v_id bigint;
begin
  if p_id is null then
    insert into core.tools (name, account, cycle, match_words, match_to, link_prefix, billing_url, note, active, updated_by)
    select p_data->>'name', p_data->>'account', p_data->>'cycle', array(select jsonb_array_elements_text(p_data->'words')),
      p_data->>'mailTo', p_data->>'linkPrefix', p_data->>'billingUrl', p_data->>'note', (p_data->>'active')::boolean, p_actor
    returning id into v_id;
  else
    update core.tools set name = p_data->>'name', account = p_data->>'account', cycle = p_data->>'cycle',
      match_words = case when p_data ? 'words' then array(select jsonb_array_elements_text(p_data->'words')) else match_words end,
      match_to = case when p_data ? 'mailTo' then p_data->>'mailTo' else match_to end,
      link_prefix = case when p_data ? 'linkPrefix' then p_data->>'linkPrefix' else link_prefix end, billing_url = p_data->>'billingUrl', note = p_data->>'note',
      active = (p_data->>'active')::boolean, updated_by = p_actor, updated_at = now()
    where id = p_id returning id into v_id;
    if v_id is null then raise exception 'This tool does not exist.' using errcode = 'P0001'; end if;
  end if;
  return v_id;
exception when unique_violation then
  raise exception 'This tool with this account is already on the list.' using errcode = 'P0001';
end $$;

revoke all on function core.has_tool_word(text, text[]), core.tool_for(text, text[]), core.money_in(text), core.tool_invoice_json(core.tool_invoices),
  mailbox_api.tool_invoices_sync(), mailbox_api.tool_invoices_refresh(), mailbox_api.tool_invoices_downloaded(bigint[], text),
  mailbox_api.tool_invoices_board(date), mailbox_api.tool_invoice_file(bigint),
  mailbox_api.tool_invoice_upload(jsonb, text), mailbox_api.tool_invoice_update(bigint, jsonb, text),
  mailbox_api.tool_invoice_hide(bigint, text), mailbox_api.tool_save(bigint, jsonb, text) from public, anon, authenticated;
grant execute on function mailbox_api.tool_invoices_sync(), mailbox_api.tool_invoices_refresh(),
  mailbox_api.tool_invoices_downloaded(bigint[], text), mailbox_api.tool_invoices_board(date),
  mailbox_api.tool_invoice_file(bigint), mailbox_api.tool_invoice_upload(jsonb, text),
  mailbox_api.tool_invoice_update(bigint, jsonb, text), mailbox_api.tool_invoice_hide(bigint, text),
  mailbox_api.tool_save(bigint, jsonb, text) to service_role;

notify pgrst, 'reload schema';
