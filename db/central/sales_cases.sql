-- Historia sprawy: zapytanie -> odpowiedź -> oferta -> kontrakt -> faktura (nutri-central-db, schemat `cases`).
-- Istniejących tabel nie zmienia: czyta raw.emails, raw.email_classifications, core.*, contracts.*, reports.*.
-- Skrypt można uruchomić ponownie. Kasuje wyłącznie własne, wyliczane wiersze schematu `cases`
-- (cases.refresh_mails: maile do ponownego przeliczenia, cases.purge_runs: stare przeliczenia).
-- Ręczne rozstrzygnięcia (cases.decisions) zostają na zawsze.
create schema if not exists cases;
revoke all on schema cases from public;

-- ---------------------------------------------------------------- maile z klientami
create table if not exists cases.mails (
  email_id bigint primary key, message_id text, mailbox text not null, direction text not null, category text,
  sent_at timestamptz not null, event_at timestamptz not null, forwarded boolean not null default false,
  address text, domain text, company_id bigint, thread text, subject_norm text,
  product_ids bigint[] not null default '{}', product_names text[] not null default '{}',
  contract_ids text[] not null default '{}', updated_at timestamptz not null default now()
);
alter table cases.mails add column if not exists tokens text[] not null default '{}';
alter table cases.mails add column if not exists is_form boolean not null default false;
create index if not exists mails_company_idx on cases.mails(company_id, event_at);
create index if not exists mails_domain_idx on cases.mails(domain, event_at);
create index if not exists mails_address_idx on cases.mails(address, event_at);
create index if not exists mails_thread_idx on cases.mails(thread);
create index if not exists mails_msg_idx on cases.mails(message_id);
create index if not exists mails_contracts_idx on cases.mails using gin(contract_ids);
create table if not exists cases.mail_seen (email_id bigint primary key, classified_at timestamptz not null);

create or replace function cases.client_company(p_address text)
returns bigint language sql stable set search_path to 'public','extensions' as $$
  with a as (select lower(p_address) as addr, lower(split_part(p_address,'@',2)) as dom)
  select core.company_root(coalesce(
    (select d.company_id from core.company_domains d, a
      where d.domain::text = a.dom and not core.is_free_or_internal_domain(a.dom) limit 1),
    (select c.company_id from core.contacts c join core.companies co on co.id = c.company_id, a
      where lower(c.email::text) = a.addr
        and not exists (select 1 from core.internal_domains i where i.domain = lower(co.name)) limit 1)))
$$;

create or replace function cases.customer_key(p_company bigint, p_address text)
returns text language sql stable set search_path to 'public','extensions' as $$
  select case when p_company is not null then 'c:' || p_company
              when core.is_free_or_internal_domain(lower(split_part(p_address,'@',2))) then 'a:' || lower(p_address)
              else 'd:' || lower(split_part(p_address,'@',2)) end
$$;

-- Znaczące słowa z nazw towarów: „WPC 80 Instant” i „WPC 80” mają wspólne „wpc”; słowa ogólne i producenci odpadają.
create or replace function cases.product_tokens(p_names text[])
returns text[] language sql immutable set search_path to 'public','extensions' as $$
  with n as (
    select lower(translate(x, 'ąćęłńóśźżéèêáàíóúüöäčšž®™’''', 'acelnoszzeeeaaiouuoacsz   ')) as t from unnest(coalesce(p_names,'{}')) x),
  s as (
    select regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(t,
      'whey protein isolate|izolat bialk\w* serwatk\w*', ' wpi ', 'g'),
      'whey protein concentrate|koncentrat bialk\w* serwatk\w*', ' wpc ', 'g'),
      'milk protein (concentrate|isolate)', ' mpc ', 'g'),
      '\m(kreatyn\w*|creatin\w*|kreatin\w*)', ' creatine ', 'g'),
      '\m(kolagen\w*|collagen\w*|colageno|kollagen\w*)', ' collagen ', 'g'),
      '\m(kaka\w*|cacao|cocoa)', ' cocoa ', 'g'),
      '\m(wpc|wpi|mpc|mpi|smp|wmp)(\d)', '\1 \2', 'g') as t from n),
  w as (select distinct regexp_replace(r, '^mpi$', 'mpc') as r from s, regexp_split_to_table(t, '[^a-z0-9]+') r)
  select coalesce(array_agg(r order by r), '{}') from w
  where (length(r) >= 4 or r in ('wpc','wpi','mpc','smp','wmp','msm','nac','hmb','tmg','eaa','aakg','cla','mct','egg','nad'))
    and r !~ '^\d'
    and r not in ('protein','proteins','proteiny','bialko','bialka','powder','powders','proszek','proszku','extract','extracts','ekstrakt','ekstrakty','extrakt',
      'organic','instant','instantized','food','feed','grade','natural','naturalny','premium','quality','anhydrous','monohydrate','whey','milk','acid','kwas',
      'mesh','type','free','form','standard','standardized','bulk','with','from','high','pure','brand','isolate','concentrate','regular','acetate','citrate','oxide',
      'sodium','hydrochloride','extrait','root','leaf','seed','fruit','plant','water','soluble','product','products','materials','ingredient','ingredients',
      'polmlek','mlekpol','spomlek','viscofan','alima','cremo','arla','cargill','bovine','fish','wolowy','clear','mono','monohydrat','basis','purity','stand','standaryzowany','standardised','white','green','full','vitamin','vitamins','witamina','blends','herb','flower','berry','kwasu','spozywczy','probka','bean','peptides','hydrolysed','hydrolyzed','hydrolizowany','proteines','polvere','butter','cream','polysaccharides','polyphenols','beverage','techno','other','various','kosher','halal','vegan','conventional','version','sample','samples','eur','usd','unflavoured','unflavored','flavour','flavor','quote',
      'request','inquiry','offer','oferta','zapytanie','agglomerated','micronized','granular','blend','fine','content','approx','masz','nowe','przeslanie','dotyczace','formularza','hubspot','form')
$$;

-- Adres klienta: formularz HubSpot i maile przekazane przez pracownika mają go tylko w treści.
create or replace function cases.mail_address(p_id bigint)
returns text language plpgsql stable set search_path to 'public','extensions' as $$
declare e raw.emails; v text; m text;
begin
  select * into e from raw.emails where id = p_id;
  if e.body_text ~* 'przesłał formularz|submitted a form|HUBSPOT PRODUCT FORM' or e.from_address ~* 'notifications\.hubspot' or e.subject ~* 'formularza HubSpot' then
    m := (regexp_match(left(e.body_text, 20000), '\mE-?mail\M\s*:?\s+([A-Za-z0-9._%+''-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})', 'i'))[1];
    if m is not null and not core.is_internal_address(lower(m)) then return lower(m); end if;
  end if;
  v := core.email_external_address(p_id);
  if v is not null and v !~* 'hubspot\.com$' then return v; end if;
  if e.direction = 'in' and core.is_internal_address(e.from_address) and e.from_address !~* '^(no-?reply|apex)@' then
    for m in select lower(x[1]) from regexp_matches(left(e.body_text, 30000),
        '(?:^|\s|;|>|\*)(?:From|Od|Von|De|Da|Nadawca|Van)\s*:[^@]{0,200}?([A-Za-z0-9._%+''-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})', 'gi') x loop
      if not core.is_internal_address(m) and m !~* 'hubspot' then return m; end if;
    end loop;
    -- oryginał tej samej wiadomości w skrzynce osoby, która ją przekazała
    if length(core.norm_subject(e.subject)) >= 8 then
      select lower(o.from_address) into v from raw.emails o
      where o.mailbox = e.from_address and o.direction = 'in' and o.sent_at between e.sent_at - interval '14 days' and e.sent_at
        and core.norm_subject(o.subject) = core.norm_subject(e.subject)
        and not core.is_internal_address(o.from_address) and o.from_address !~* 'hubspot'
      order by o.sent_at desc limit 1;
      return v;
    end if;
  end if;
  return null;
end $$;

-- Tylko maile nowe albo sklasyfikowane od nowa.
create or replace function cases.refresh_mails(p_limit integer default 4000)
returns integer language plpgsql set search_path to 'public','extensions' as $$
declare v_ids bigint[];
begin
  select array_agg(email_id) into v_ids from (
    select c.email_id from raw.email_classifications c left join cases.mail_seen s on s.email_id = c.email_id
    where s.email_id is null or s.classified_at <> c.classified_at order by c.email_id desc limit p_limit) x;

  delete from cases.mails m where m.email_id = any(v_ids) or not exists (select 1 from raw.emails e where e.id = m.email_id);

  insert into cases.mails (email_id, message_id, mailbox, direction, category, sent_at, event_at, forwarded, is_form,
      address, domain, thread, subject_norm, product_names, contract_ids)
  select e.id, e.message_id, e.mailbox, e.direction, c.category, e.sent_at,
    case when f.fwd and core.try_timestamptz(c.original_sender->>'sent_at') between e.sent_at - interval '30 days' and e.sent_at
         then core.try_timestamptz(c.original_sender->>'sent_at') else e.sent_at end,
    f.fwd, f.form, a.addr, split_part(a.addr, '@', 2),
    coalesce(e.thread_key, e.in_reply_to, e.message_id), core.norm_subject(e.subject),
    coalesce(p.names, '{}'), coalesce(k.ids, '{}')
  from raw.emails e
  join raw.email_classifications c on c.email_id = e.id
  cross join lateral (select coalesce(e.direction = 'in' and core.is_internal_address(e.from_address), false) as fwd,
    (coalesce(e.from_address,'') ~* 'notifications\.hubspot' or coalesce(e.subject,'') ~* 'formularza HubSpot|HubSpot form') as form) f
  cross join lateral (select cases.mail_address(e.id) as addr) a
  left join lateral (
    select array_agg(distinct x->>'name') as names
    from jsonb_array_elements(case when jsonb_typeof(c.products) = 'array' then c.products else '[]' end) x
    where nullif(x->>'name','') is not null) p on true
  left join lateral (
    select array_agg(distinct upper(regexp_replace(m[1], '[-_/ ]+', '-', 'g'))) as ids
    from regexp_matches(coalesce(e.subject,'') || E'\n' || coalesce(e.attachments::text,'') || E'\n' || left(coalesce(e.body_text,''), 20000),
      '\m(\d{1,4}[-_/ ]S[-_/ ][A-Za-z]{2,3}[-_/ ]20\d\d)', 'gi') m) k on true
  where e.id = any(v_ids) and a.addr is not null
    and c.category not in ('marketing_spam','rfq_to_supplier','supplier_offer','supplier_followup','purchase_order','supplier_order_confirmation');

  insert into cases.mail_seen(email_id, classified_at)
  select email_id, classified_at from raw.email_classifications where email_id = any(v_ids)
  on conflict (email_id) do update set classified_at = excluded.classified_at;
  return coalesce(cardinality(v_ids), 0);
end $$;

-- Firma, produkt i słowa towaru liczone od nowa: scalenia firm i produktów (Michał) oraz nowe aliasy działają też wstecz.
create or replace function cases.refresh_identity()
returns integer language plpgsql set search_path to 'public','extensions' as $$
declare v_n int; v_m int;
begin
  with a as (select address, cases.client_company(address) as company_id from (select distinct address from cases.mails) d)
  update cases.mails m set company_id = a.company_id from a
  where a.address = m.address and a.company_id is distinct from m.company_id;
  get diagnostics v_n = row_count;

  with names as (select distinct n from cases.mails m, unnest(m.product_names) n),
  i as materialized (select distinct on (n) n, core.product_root(product_id) as pid from core.product_name_index
                     where n in (select core.norm_product_name(names.n) from names) order by n, prio, product_id),
  x as (select m.email_id, array_agg(distinct i.pid) filter (where i.pid is not null) as ids,
               cases.product_tokens(array_agg(distinct nm) || coalesce(array_agg(distinct p.canonical_name) filter (where p.id is not null), '{}')) as toks
        from cases.mails m cross join lateral unnest(m.product_names) nm
        left join i on i.n = core.norm_product_name(nm) left join core.products p on p.id = i.pid group by 1)
  update cases.mails m set product_ids = coalesce(x.ids,'{}'), tokens = x.toks from x
  where x.email_id = m.email_id and (m.product_ids is distinct from coalesce(x.ids,'{}') or m.tokens is distinct from x.toks);
  get diagnostics v_m = row_count;
  return v_n + v_m;
end $$;

-- ---------------------------------------------------------------- sprawy
-- Każde odświeżenie to nowe przeliczenie (run_id); widoki pokazują ostatnie ukończone.
create table if not exists cases.runs (
  run_id bigint generated always as identity primary key,
  started_at timestamptz not null default clock_timestamp(), finished_at timestamptz, result jsonb
);

create table if not exists cases.sales_cases (      -- jeden klient, jedna potrzeba
  run_id bigint not null, case_id text not null,    -- case_id = ref pierwszego zdarzenia
  customer_key text not null, company_id bigint,
  origin text not null,                             -- form / email_inquiry / our_offer / order
  opened_at timestamptz not null, last_at timestamptz not null,
  product_ids bigint[] not null default '{}', tokens text[] not null default '{}',
  primary key (run_id, case_id)
);
create index if not exists sales_cases_key_idx on cases.sales_cases(run_id, customer_key, last_at);

create table if not exists cases.case_events (
  run_id bigint not null, ref text not null,        -- mail:<raw.emails.id> albo form:<core.contacts.id>:first|last
  case_id text not null, kind text not null,        -- inquiry / offer / order / message
  direction text not null, at timestamptz not null, mailbox text, forwarded boolean not null default false,
  forwarded_at timestamptz, address text, email_id bigint, thread text,
  confidence text not null,                         -- certain / probable / uncertain
  method text not null,                             -- opened / same_form / thread / product / only_open_case
  primary key (run_id, ref)
);
create index if not exists case_events_case_idx on cases.case_events(run_id, case_id, at);
create index if not exists case_events_thread_idx on cases.case_events(run_id, thread);

create table if not exists cases.contract_cases (
  run_id bigint not null, contract_id text not null, case_id text,
  confidence text not null,                         -- manual / certain / probable / uncertain / none
  method text not null, evidence text,
  repeat_order boolean not null default false,      -- kolejny zakup tego towaru bez nowego zapytania
  bought_before boolean not null default false,     -- klient kupił ten towar w ostatnich 12 miesiącach
  company_id bigint, customer_name text, employee_id bigint,
  contract_at timestamptz not null, signed_at timestamptz, amount_eur numeric,
  products text[] not null default '{}', candidates integer not null default 0,
  primary key (run_id, contract_id)
);
create index if not exists contract_cases_case_idx on cases.contract_cases(run_id, case_id);

create table if not exists cases.contract_invoices (
  run_id bigint not null, contract_id text not null, invoice_key text not null,
  confidence text not null, method text not null, primary key (run_id, contract_id, invoice_key)
);

-- Ręczne rozstrzygnięcia: wskazują zapytanie (ref), nie numer sprawy. inquiry_ref null = kontrakt bez zapytania.
create table if not exists cases.decisions (
  contract_id text primary key, inquiry_ref text, note text, decided_by text not null, decided_at timestamptz not null default now()
);

alter table cases.case_events add column if not exists tokens text[] not null default '{}';
alter table cases.case_events add column if not exists product_ids bigint[] not null default '{}';
alter table cases.contract_cases add column if not exists tokens text[] not null default '{}';
alter table cases.contract_cases add column if not exists product_ids bigint[] not null default '{}';
-- Zapytanie i oferta właśnie o towar z kontraktu; product = zgodny towar, case = zapytanie bez nazwy towaru
alter table cases.contract_cases add column if not exists inquiry_at timestamptz;
alter table cases.contract_cases add column if not exists inquiry_ref text;
alter table cases.contract_cases add column if not exists inquiry_match text;
alter table cases.contract_cases add column if not exists offer_at timestamptz;

do $$ declare t text; begin
  foreach t in array array['mails','mail_seen','runs','sales_cases','case_events','contract_cases','contract_invoices','decisions'] loop
    execute format('alter table cases.%I enable row level security', t);
  end loop;
end $$;

create or replace function cases.build_cases(p_run bigint)
returns integer language plpgsql set search_path to 'public','extensions' as $$
declare r record; v_case text; v_conf text; v_meth text; v_n int := 0; v_open int;
begin
  for r in
    with m as (
      select distinct on (coalesce(message_id, email_id::text)) 'mail:' || email_id as ref, email_id, event_at as at, sent_at, direction, mailbox,
        forwarded, address, company_id, thread, product_ids, tokens, is_form, category,
        case when category = 'customer_inquiry' and direction = 'in' then 'inquiry'
             when category = 'offer_to_customer' and direction = 'out' then 'offer'
             when category = 'customer_order' and direction = 'in' then 'order' else 'message' end as kind
      from cases.mails cm
      -- przekazanie zapytania koledze z zespołu nie jest odpowiedzią do klienta
      where cm.direction = 'in' or exists (select 1 from raw.emails e, unnest(coalesce(e.to_addresses, '{}') || coalesce(e.cc_addresses, '{}')) t
        where e.id = cm.email_id and core.first_email(t) is not null and not core.is_internal_address(core.first_email(t)))
      order by coalesce(message_id, email_id::text), (category = 'customer_inquiry') desc, email_id),
    f as (
      select 'form:' || c.id || ':' || x.w as ref, null::bigint, x.at, x.at, 'in', null::text, false, lower(c.email::text),
        cases.client_company(c.email::text), null::text, '{}'::bigint[],
        cases.product_tokens(array[case when x.form ~* 'PRODUCT FORM' and x.form !~* '^HUBSPOT' then regexp_replace(x.form, '\s+[-–|]\s+.*$|:.*$', '') end]),
        true, 'form', 'inquiry'
      from core.contacts c cross join lateral (values ('first', c.first_form, c.first_form_at), ('last', c.last_form, c.last_form_at)) x(w, form, at)
      where x.at >= '2025-10-01' and x.form ~* 'HUBSPOT (PRODUCT|CONTACT) FORM' and c.email is not null
        and not core.is_internal_address(lower(c.email::text))
        and (x.w = 'first' or x.at is distinct from c.first_form_at))
    select u.*, cases.customer_key(u.company_id, u.address) as ckey from (select * from m union all select * from f) u order by at, ref
  loop
    v_case := null;
    -- 0. to samo zgłoszenie z formularza widziane dwa razy: w kontakcie HubSpota i w mailu z powiadomieniem
    if r.is_form then
      select s.case_id into v_case from cases.sales_cases s
      where s.run_id = p_run and s.customer_key = r.ckey and s.origin = 'form' and s.opened_at > r.at - interval '1 hour'
      order by s.opened_at desc limit 1;
      v_conf := 'certain'; v_meth := 'same_form';
    end if;
    -- 1. ten sam wątek; nowe zapytanie o inny towar w starym wątku to nowa sprawa
    if v_case is null and r.thread is not null then
      select s.case_id into v_case from cases.case_events ev join cases.sales_cases s on s.run_id = p_run and s.case_id = ev.case_id
      where ev.run_id = p_run and ev.thread = r.thread and s.customer_key = r.ckey
        and not (r.kind = 'inquiry' and r.tokens <> '{}' and s.tokens <> '{}' and not (r.tokens && s.tokens) and not (r.product_ids && s.product_ids))
        and s.last_at > r.at - interval '90 days'
      order by (s.tokens && r.tokens) desc, s.last_at desc limit 1;
      v_conf := 'certain'; v_meth := 'thread';
    end if;
    -- 2. ten sam klient i towar
    if v_case is null and r.tokens <> '{}' then
      select s.case_id, case when s.product_ids && r.product_ids or s.last_at > r.at - interval '30 days' then 'probable' else 'uncertain' end
        into v_case, v_conf from cases.sales_cases s
      where s.run_id = p_run and s.customer_key = r.ckey and (s.product_ids && r.product_ids or s.tokens && r.tokens)
        and s.last_at > r.at - interval '45 days'
      order by (s.product_ids && r.product_ids) desc, s.last_at desc limit 1;
      v_meth := 'product';
    end if;
    -- 3. bez nazwy towaru (albo sprawa jeszcze bez towaru): tylko gdy klient ma jedną otwartą sprawę
    if v_case is null and r.category in ('customer_inquiry','form','offer_to_customer','customer_order','customer_followup') then
      select case when count(*) = 1 and bool_and(r.tokens = '{}' or s.tokens = '{}') then min(s.case_id) end, count(*) into v_case, v_open
      from cases.sales_cases s
      where s.run_id = p_run and s.customer_key = r.ckey and s.last_at > r.at - interval '14 days';
      -- nasza odpowiedź bywa późniejsza: gdy przez 14 dni nic się nie działo, liczy się jedyna sprawa z 30 dni
      if v_open = 0 and r.direction = 'out' then
        select case when count(*) = 1 and bool_and(r.tokens = '{}' or s.tokens = '{}') then min(s.case_id) end into v_case from cases.sales_cases s
        where s.run_id = p_run and s.customer_key = r.ckey and s.last_at > r.at - interval '30 days';
      end if;
      v_conf := 'uncertain'; v_meth := 'only_open_case';
    end if;
    -- 4. nowa sprawa
    if v_case is null then
      continue when r.kind = 'message';
      v_case := r.ref; v_conf := 'certain'; v_meth := 'opened';
      insert into cases.sales_cases (run_id, case_id, customer_key, company_id, origin, opened_at, last_at, product_ids, tokens)
      values (p_run, v_case, r.ckey, r.company_id,
        case when r.kind = 'offer' then 'our_offer' when r.kind = 'order' then 'order' when r.is_form then 'form' else 'email_inquiry' end,
        r.at, r.at, r.product_ids, r.tokens);
    else
      -- towar sprawy określa klient; oferta dopisuje go tylko, gdy sprawa nie ma jeszcze towaru
      update cases.sales_cases s set last_at = greatest(s.last_at, r.at),
        product_ids = case when r.kind in ('inquiry','order') or s.tokens = '{}'
          then (select coalesce(array_agg(distinct z), '{}') from unnest(s.product_ids || r.product_ids) z) else s.product_ids end,
        tokens = case when r.kind in ('inquiry','order') or s.tokens = '{}'
          then (select coalesce(array_agg(distinct z), '{}') from unnest(s.tokens || r.tokens) z) else s.tokens end
      where s.run_id = p_run and s.case_id = v_case;
    end if;
    insert into cases.case_events (run_id, ref, case_id, kind, direction, at, mailbox, forwarded, forwarded_at, address, email_id, thread, confidence, method, tokens, product_ids)
    values (p_run, r.ref, v_case, r.kind, r.direction, r.at, r.mailbox, r.forwarded, case when r.forwarded then r.sent_at end,
      r.address, r.email_id, r.thread, v_conf, v_meth, r.tokens, r.product_ids);
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- Kontrakty sprzedaży z obu intranetów, jeden wiersz na kontrakt.
create or replace function cases.sales_contracts()
returns table (contract_id text, contract_at timestamptz, signed_at timestamptz, company_id bigint, customer_name text, employee_id bigint,
  amount_eur numeric, product_ids bigint[], products text[], tokens text[], keys text[])
language sql stable set search_path to 'public','extensions' as $$
  with d as (
    select x.contract_id, min(x.closed_at) as closed_at, core.company_root(min(x.customer_company_id)) as company_id, min(x.employee_id) as employee_id,
      sum(x.quantity_kg * x.sell_price_eur_per_kg) as eur,
      coalesce(array_agg(distinct core.product_root(x.product_id)) filter (where core.product_root(x.product_id) is not null), '{}') as pids,
      array_agg(distinct x.product_name_raw) filter (where x.product_name_raw is not null) as names,
      array_agg(distinct p.canonical_name) filter (where p.id is not null) as canon, bool_or(x.hub_contract_id is not null) as hub
    from core.deals x left join core.products p on p.id = core.product_root(x.product_id)
    where x.source = 'intranet' and x.contract_type = 'S' and x.closed_at >= '2026-01-01' group by 1),
  e as (
    select h.id as contract_id, array[h.data#>>'{party,email}', h.data#>>'{delivery,contactEmail}'] as emails, h.company_name as name, h.created_at, h.amount_eur
      from contracts.contracts h where h.type = 'S'
    union all
    select l.contract_id, array[max(l.counterparty_email)], max(l.counterparty_name), null, null
      from raw.v_intranet_contract_lines l where l.contract_type = 'S' and not exists (select 1 from contracts.contracts h where h.id = l.contract_id) group by 1)
  select d.contract_id, coalesce(case when d.hub then e.created_at end, d.closed_at), d.closed_at, d.company_id, coalesce(e.name, co.name), d.employee_id,
    coalesce(case when d.hub then e.amount_eur end, d.eur), d.pids, coalesce(d.names, '{}'),
    cases.product_tokens(coalesce(d.names,'{}') || coalesce(d.canon,'{}')),
    array_remove(array[case when d.company_id is not null then 'c:' || d.company_id end] ||
      (select array_agg(distinct cases.customer_key(cases.client_company(t.em), t.em)) from (select core.first_email(u) as em from unnest(e.emails) u) t
        where t.em is not null and not core.is_internal_address(t.em)), null)
  from d left join e on e.contract_id = d.contract_id left join core.companies co on co.id = d.company_id
$$;

create or replace function cases.link_contracts(p_run bigint)
returns integer language plpgsql set search_path to 'public','extensions' as $$
declare v_n int;
begin
  with c as materialized (select * from cases.sales_contracts()),
  mention as materialized (
    select distinct ev.case_id, k as contract_id from cases.case_events ev join cases.mails m on m.email_id = ev.email_id, unnest(m.contract_ids) k
    where ev.run_id = p_run),
  cand as (
    select c.contract_id, s.case_id, s.origin, x.last_before, m.case_id is not null as mentioned,
      extract(epoch from c.contract_at - x.last_before) / 86400 as gap,
      case when s.product_ids && c.product_ids then 'exact' when s.tokens && c.tokens then 'similar'
           when s.tokens = '{}' or c.tokens = '{}' then 'unknown' else 'different' end as pm
    from c join cases.sales_cases s on s.run_id = p_run and s.customer_key = any(c.keys) and s.opened_at <= c.contract_at
    cross join lateral (select max(ev.at) as last_before from cases.case_events ev
      where ev.run_id = p_run and ev.case_id = s.case_id and ev.at <= c.contract_at + interval '1 day') x
    left join mention m on m.case_id = s.case_id and m.contract_id = c.contract_id),
  scored as (
    select cand.*, case
        when mentioned and pm in ('exact','similar') then 100
        when mentioned and pm = 'unknown' then 80
        when pm = 'exact' and gap <= 60 then 60
        when pm = 'similar' and gap <= 30 then 50
        when pm in ('exact','similar') and gap <= 180 then 30
        when pm = 'unknown' and gap <= 30 then 20
        when mentioned then 15 end as score from cand),
  ranked as (
    select scored.*, count(*) over (partition by contract_id) as n,
      count(*) over (partition by contract_id, score) as same_score,
      row_number() over (partition by contract_id order by score desc, last_before desc, case_id) as rn
    from scored where score is not null),
  best as (
    select contract_id, case_id, n, case when score = 100 and same_score = 1 then 'certain'
        when score >= 50 and same_score = 1 then 'probable' else 'uncertain' end as confidence,
      case when mentioned then 'contract_number' when pm in ('exact','similar') then 'customer_and_product' else 'customer_only' end as method,
      concat_ws(', ', case when mentioned then 'numer kontraktu w mailach sprawy' end,
        case pm when 'exact' then 'ten sam towar' when 'similar' then 'podobny towar' when 'unknown' then 'towar nieznany' else 'inny towar' end,
        'ostatni kontakt ' || greatest(round(gap), 0) || ' dni przed kontraktem', case when same_score > 1 then 'kilka równie dobrych spraw' end) as evidence
    from ranked where rn = 1),
  man as (select d.*, ev.case_id from cases.decisions d left join cases.case_events ev on ev.run_id = p_run and ev.ref = d.inquiry_ref),
  cover as (select o.employee_id, min(e.sent_at) as since from core.mailbox_owners o join raw.emails e on e.mailbox = o.mailbox where o.employee_id is not null group by 1)
  insert into cases.contract_cases (run_id, contract_id, case_id, confidence, method, evidence, bought_before, company_id, customer_name, employee_id,
    contract_at, signed_at, amount_eur, products, candidates, tokens, product_ids)
  select p_run, c.contract_id, case when man.contract_id is not null then man.case_id else best.case_id end,
    case when man.contract_id is not null then 'manual' else coalesce(best.confidence, 'none') end,
    case when man.contract_id is not null then 'decision'
         when best.case_id is not null then best.method
         when cover.since is null then 'mailbox_not_connected'
         when c.contract_at < cover.since + interval '30 days' then 'before_mail_history'
         when exists (select 1 from cases.mails m where cases.customer_key(m.company_id, m.address) = any(c.keys) and m.event_at <= c.contract_at + interval '1 day')
           then 'no_matching_inquiry'
         else 'no_mail_with_customer' end,
    case when man.contract_id is not null then concat_ws(': ', man.decided_by, man.note) else best.evidence end,
    exists (select 1 from c b where b.contract_id <> c.contract_id and b.company_id = c.company_id
      and b.contract_at < c.contract_at - interval '7 days' and b.contract_at > c.contract_at - interval '365 days'
      and (b.product_ids && c.product_ids or b.tokens && c.tokens)),
    c.company_id, c.customer_name, c.employee_id, c.contract_at, c.signed_at, round(c.amount_eur, 2), c.products, coalesce(best.n, 0), c.tokens, c.product_ids
  from c left join best on best.contract_id = c.contract_id left join man on man.contract_id = c.contract_id
  left join cover on cover.employee_id = c.employee_id;
  get diagnostics v_n = row_count;

  -- Czas liczymy od zapytania o ten towar, a przy kolejnym zakupie od zapytania po poprzednim kontrakcie.
  update cases.contract_cases a set repeat_order = x.prev_at is not null and x.ref is null,
    inquiry_at = x.at, inquiry_ref = x.ref, inquiry_match = x.match, offer_at = x.offer_at
  from (
    select k.contract_id, pr.prev_at, q.at, q.ref, q.match, o.offer_at
    from cases.contract_cases k
    left join lateral (select max(b.contract_at) as prev_at from cases.contract_cases b
      where b.run_id = p_run and b.case_id = k.case_id and b.contract_at < k.contract_at - interval '1 day'
        and (b.tokens && k.tokens or b.product_ids && k.product_ids)) pr on true
    left join lateral (
      select ev.at, ev.ref, case when ev.tokens && k.tokens or ev.product_ids && k.product_ids then 'product' else 'case' end as match
      from cases.case_events ev
      where ev.run_id = p_run and ev.case_id = k.case_id and ev.kind = 'inquiry' and ev.at <= k.contract_at
        and (pr.prev_at is null or ev.at > pr.prev_at)
        and (ev.tokens && k.tokens or ev.product_ids && k.product_ids or (ev.tokens = '{}' and pr.prev_at is null))
      order by (ev.tokens && k.tokens or ev.product_ids && k.product_ids) desc, ev.at limit 1) q on true
    left join lateral (
      select min(ev.at) as offer_at from cases.case_events ev
      where ev.run_id = p_run and ev.case_id = k.case_id and ev.kind = 'offer' and ev.at <= k.contract_at
        and ev.at > coalesce(pr.prev_at, '-infinity') and ev.at >= coalesce(q.at, '-infinity')
        and (ev.tokens && k.tokens or ev.product_ids && k.product_ids)) o on true
    where k.run_id = p_run and k.case_id is not null) x
  where a.run_id = p_run and a.contract_id = x.contract_id;
  return v_n;
end $$;

-- Faktury sprzedaży z NutriFlow nie mają numeru kontraktu: łączy klient, kwota i data. Pełna lista faktur (także bez
-- dopiętego kosztu) jest w db/central/sales_invoices.sql, który trzeba uruchomić przed tym plikiem.
create or replace function cases.link_invoices(p_run bigint)
returns integer language plpgsql set search_path to 'public','extensions' as $$
declare v_n int;
begin
  with i as materialized (
    select t.invoice_id::text as key, t.issue_date, t.net_eur_cents / 100.0 as eur, core.norm_company_name(t.client_name) as nname,
      core.company_root(core.company_for_name(t.client_name)) as company_id
    from reports.v_sales_invoices t where t.net_eur_cents > 0),
  p as (
    select k.contract_id, i.key, abs(i.eur - k.amount_eur) <= greatest(k.amount_eur * 0.02, 1) as full_amount, i.eur, k.amount_eur, i.issue_date, k.contract_at
    from cases.contract_cases k join i on (i.company_id = k.company_id or i.nname = core.norm_company_name(k.customer_name))
      and i.issue_date between k.contract_at::date - 1 and k.contract_at::date + 120
    where k.run_id = p_run and k.amount_eur > 0 and i.eur <= k.amount_eur * 1.02),
  q as (
    select p.*, count(*) over (partition by key) as contracts, count(*) filter (where full_amount) over (partition by key) as full_contracts,
      count(*) filter (where full_amount) over (partition by contract_id) as full_invoices,
      -- kilka takich samych kwot: faktura należy do ostatniego kontraktu przed nią, kontrakt do pierwszej faktury po nim
      row_number() over (partition by contract_id, full_amount order by issue_date, key) as first_invoice,
      row_number() over (partition by key, full_amount order by contract_at desc, contract_id) as last_contract from p)
  insert into cases.contract_invoices (run_id, contract_id, invoice_key, confidence, method)
  select p_run, contract_id, key,
    case when full_amount and full_contracts = 1 and full_invoices = 1 then 'certain'
         when full_amount and first_invoice = 1 and last_contract = 1 then 'probable' else 'uncertain' end,
    case when full_amount then 'customer_and_amount' else 'partial_amount' end
  from q where (full_amount and first_invoice = 1 and last_contract = 1) or (full_contracts = 0 and contracts = 1 and full_invoices = 0);
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- Zostają dwa ostatnie przeliczenia.
create or replace function cases.purge_runs()
returns integer language plpgsql set search_path to 'public','extensions' as $$
declare v_keep bigint;
begin
  select min(run_id) into v_keep from (select run_id from cases.runs where finished_at is not null order by run_id desc limit 2) x;
  if v_keep is null then return 0; end if;
  delete from cases.contract_invoices where run_id < v_keep;
  delete from cases.contract_cases where run_id < v_keep;
  delete from cases.case_events where run_id < v_keep;
  delete from cases.sales_cases where run_id < v_keep;
  delete from cases.runs where started_at < now() - interval '90 days' and run_id < v_keep;
  return 1;
end $$;

create or replace function cases.refresh()
returns jsonb language plpgsql set search_path to 'public','extensions' as $$
declare v_run bigint; v jsonb;
begin
  if not pg_try_advisory_xact_lock(hashtext('cases.refresh')) then return jsonb_build_object('skipped', true); end if;
  insert into cases.runs default values returning run_id into v_run;
  v := jsonb_build_object('run_id', v_run, 'mails', cases.refresh_mails(6000));
  v := v || jsonb_build_object('identity', cases.refresh_identity());
  v := v || jsonb_build_object('events', cases.build_cases(v_run));
  v := v || jsonb_build_object('contracts', cases.link_contracts(v_run));
  v := v || jsonb_build_object('invoices', cases.link_invoices(v_run));
  update cases.runs set finished_at = clock_timestamp(), result = v where run_id = v_run;
  perform cases.purge_runs();
  return v;
end $$;

create or replace function cases.current_run() returns bigint language sql stable as $$
  select max(run_id) from cases.runs where finished_at is not null $$;

-- ---------------------------------------------------------------- odczyt
create or replace view cases.v_cases as
select s.case_id, coalesce(co.name, substr(s.customer_key, 3)) as customer, s.company_id, s.origin, s.opened_at, s.last_at, s.tokens as product_words, s.product_ids,
  e.first_handover_at, e.first_reply_at, e.first_offer_at, e.order_at, e.offer_uncertain,
  -- czas liczymy tylko od zapytania klienta; sprawa z naszej oferty albo zamówienia nie ma czasu odpowiedzi
  case when s.origin in ('form', 'email_inquiry') then round((extract(epoch from e.first_reply_at - s.opened_at) / 3600)::numeric, 1) end as hours_to_reply,
  case when s.origin in ('form', 'email_inquiry') then round((extract(epoch from e.first_offer_at - s.opened_at) / 3600)::numeric, 1) end as hours_to_offer,
  k.contracts, k.first_contract_at, e.mailboxes
from cases.sales_cases s left join core.companies co on co.id = s.company_id
cross join lateral (select
    min(v.forwarded_at) filter (where v.kind = 'inquiry') as first_handover_at,
    min(v.at) filter (where v.direction = 'out' and v.at > s.opened_at) as first_reply_at,
    min(v.at) filter (where v.kind = 'offer') as first_offer_at,
    min(v.at) filter (where v.kind = 'order') as order_at,
    coalesce((array_agg(v.confidence = 'uncertain' order by v.at) filter (where v.kind = 'offer'))[1], false) as offer_uncertain,
    array_agg(distinct v.mailbox) filter (where v.mailbox is not null) as mailboxes
  from cases.case_events v where v.run_id = s.run_id and v.case_id = s.case_id) e
cross join lateral (select count(*) as contracts, min(contract_at) as first_contract_at from cases.contract_cases c
  where c.run_id = s.run_id and c.case_id = s.case_id) k
where s.run_id = cases.current_run();

create or replace view cases.v_contracts as
select k.contract_id, k.customer_name, k.company_id, em.full_name as trader, k.products, k.amount_eur, k.contract_at, k.signed_at,
  k.confidence, k.method, k.evidence, k.candidates, k.repeat_order, k.bought_before, k.case_id, v.origin,
  k.inquiry_at,
  (select min(ev.at) from cases.case_events ev where ev.run_id = k.run_id and ev.case_id = k.case_id and ev.direction = 'out' and ev.at > k.inquiry_at) as first_reply_at,
  k.offer_at as first_offer_at, v.order_at, i.first_invoice_at, i.invoices, i.invoice_confidence,
  round((extract(epoch from k.contract_at - k.inquiry_at) / 86400)::numeric, 1) as days_inquiry_to_contract,
  i.first_invoice_at - k.contract_at::date as days_contract_to_invoice,
  k.inquiry_ref, k.inquiry_match, v.opened_at as case_opened_at
from cases.contract_cases k left join core.employees em on em.id = k.employee_id left join cases.v_cases v on v.case_id = k.case_id
left join lateral (select min(t.issue_date) as first_invoice_at, array_agg(t.invoice_number order by t.issue_date) as invoices,
    case when bool_or(x.confidence = 'uncertain') then 'uncertain' when bool_or(x.confidence = 'probable') then 'probable' else 'certain' end as invoice_confidence
  from cases.contract_invoices x join reports.sales_invoices t on t.invoice_id::text = x.invoice_key
  where x.run_id = k.run_id and x.contract_id = k.contract_id having count(*) > 0) i on true
where k.run_id = cases.current_run();

create or replace view cases.v_timeline as
select e.case_id, e.at, e.kind, e.direction, e.mailbox, e.address, r.subject, c.summary, e.confidence, e.method, e.ref
from cases.case_events e left join raw.emails r on r.id = e.email_id left join raw.email_classifications c on c.email_id = e.email_id
where e.run_id = cases.current_run()
union all
select k.case_id, k.contract_at, 'contract', 'out', null, null, k.contract_id, k.customer_name || ', ' || array_to_string(k.products, '; '), k.confidence, k.method, k.contract_id
from cases.contract_cases k where k.run_id = cases.current_run() and k.case_id is not null
union all
select k.case_id, t.issue_date::timestamptz, 'invoice', 'out', null, null, t.invoice_number, t.client_name, i.confidence, i.method, i.invoice_key
from cases.contract_invoices i join cases.contract_cases k on k.run_id = i.run_id and k.contract_id = i.contract_id
join reports.sales_invoices t on t.invoice_id::text = i.invoice_key where i.run_id = cases.current_run() and k.case_id is not null;
