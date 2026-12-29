-- AI Assistant (/apex w Intranecie): czasy i skuteczność sprzedaży z historii spraw (29.12.2026, prośba Pawła), tylko admini.
-- Uruchomić w nutri-central-db (blbcudymvackpudywdyy) po apex_chat_api.sql i sales_cases.sql. Można uruchomić ponownie.
--
-- Trzy funkcje: sales_stats (liczby za okres), sales_cases (lista kontraktów albo zapytań), sales_case (jedna sprawa po kolei).
-- p_all = false (każdy poza adminem, także „Ask as”) dostaje tylko błąd: to zestawienia ponad portfelami.
-- Bez tematów i streszczeń maili (cudzych skrzynek nie czyta w czacie nikt, także admin) i bez adresów klientów.
-- Mediany tylko z połączeń pewnych (certain, probable, manual); uncertain i none są podane osobno, z powodem.
-- Maile są od połowy października 2026, więc zapytania liczymy od 20.10.2026.

create or replace function apex_chat_api._case_customer(p_name text)
returns text language sql immutable set search_path = '' as $$
  select case when p_name like '%@%' then 'private address' else p_name end
$$;

create or replace function apex_chat_api.sales_stats(p_all boolean, p_from date default null, p_to date default null, p_trader text default null, p_product text default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  with span as (
    select greatest(coalesce(p_from, date '2026-10-20'), date '2026-01-01') as d1, least(coalesce(p_to, current_date), current_date) as d2,
      '%' || nullif(trim(p_trader), '') || '%' as trader, '%' || nullif(trim(p_product), '') || '%' as product),
  k as materialized (
    select c.*, c.confidence in ('certain', 'probable', 'manual') as linked,
      extract(epoch from c.first_reply_at - c.inquiry_at) / 3600 as reply_h,
      extract(epoch from c.first_offer_at - c.inquiry_at) / 3600 as offer_h,
      extract(epoch from c.contract_at - c.first_offer_at) / 86400 as offer_to_contract,
      case when c.invoice_confidence in ('certain', 'probable') then c.days_contract_to_invoice end as to_invoice
    from cases.v_contracts c, span
    where p_all and (c.contract_at at time zone 'Europe/Warsaw')::date between span.d1 and span.d2
      and (span.trader is null or c.trader ilike span.trader)
      and (span.product is null or array_to_string(c.products, ' ') ilike span.product)),
  won as materialized (select distinct case_id from cases.v_contracts where p_all and confidence in ('certain', 'probable', 'manual')),
  q as materialized (
    select v.*, w.case_id is not null as won, to_char(v.opened_at at time zone 'Europe/Warsaw', 'YYYY-MM') as month
    from cases.v_cases v cross join span left join won w on w.case_id = v.case_id
    where p_all and v.origin in ('form', 'email_inquiry')
      and (v.opened_at at time zone 'Europe/Warsaw')::date between greatest(span.d1, date '2026-10-20') and span.d2
      and (span.trader is null or exists (select 1 from core.mailbox_owners o join core.employees e on e.id = o.employee_id
        where o.mailbox = any(v.mailboxes) and e.full_name ilike span.trader))
      and (span.product is null or array_to_string(v.product_words, ' ') ilike span.product
        or exists (select 1 from core.products p where p.id = any(v.product_ids) and p.canonical_name ilike span.product)))
  select case when not coalesce(p_all, false) then jsonb_build_object('error', 'Administrators only.') else jsonb_build_object(
    'from', (select d1 from span), 'to', (select d2 from span),
    'dataRefreshedAt', (select max(finished_at) from cases.runs),
    'contracts', (select jsonb_build_object(
        'all', count(*), 'linkedToCase', count(*) filter (where linked),
        'uncertainLink', count(*) filter (where confidence = 'uncertain'),
        'notLinked', count(*) filter (where confidence = 'none'),
        'notLinkedWhy', (select jsonb_object_agg(method, n) from (select method, count(*) n from k where confidence = 'none' group by 1) x),
        'repeatOrdersWithoutNewInquiry', count(*) filter (where linked and repeat_order),
        'daysInquiryToContract', jsonb_build_object('contracts', count(days_inquiry_to_contract) filter (where linked),
          'median', round((percentile_cont(0.5) within group (order by days_inquiry_to_contract) filter (where linked))::numeric, 1),
          'fastestQuarterUpTo', round((percentile_cont(0.25) within group (order by days_inquiry_to_contract) filter (where linked))::numeric, 1),
          'slowestQuarterFrom', round((percentile_cont(0.75) within group (order by days_inquiry_to_contract) filter (where linked))::numeric, 1)),
        'hoursInquiryToFirstReply', jsonb_build_object('contracts', count(reply_h) filter (where linked), 'median', round((percentile_cont(0.5) within group (order by reply_h) filter (where linked))::numeric, 1)),
        'hoursInquiryToFirstOffer', jsonb_build_object('contracts', count(offer_h) filter (where linked), 'median', round((percentile_cont(0.5) within group (order by offer_h) filter (where linked))::numeric, 1)),
        'daysFirstOfferToContract', jsonb_build_object('contracts', count(offer_to_contract) filter (where linked), 'median', round((percentile_cont(0.5) within group (order by offer_to_contract) filter (where linked))::numeric, 1)),
        'daysContractToInvoice', jsonb_build_object('contracts', count(to_invoice), 'median', round((percentile_cont(0.5) within group (order by to_invoice))::numeric, 1)))
      from k),
    'contractsByMonth', (select jsonb_agg(to_jsonb(x) order by x.month) from (
        select to_char(contract_at at time zone 'Europe/Warsaw', 'YYYY-MM') as month, count(*) as contracts,
          count(days_inquiry_to_contract) filter (where linked) as measured,
          round((percentile_cont(0.5) within group (order by days_inquiry_to_contract) filter (where linked))::numeric, 1) as "medianDaysInquiryToContract"
        from k group by 1) x),
    'contractsByTrader', (select jsonb_agg(to_jsonb(x) order by x.contracts desc, x.trader) from (
        select coalesce(trader, 'unknown') as trader, count(*) as contracts, count(days_inquiry_to_contract) filter (where linked) as measured,
          round((percentile_cont(0.5) within group (order by days_inquiry_to_contract) filter (where linked))::numeric, 1) as "medianDaysInquiryToContract"
        from k group by 1) x),
    'inquiries', (select jsonb_build_object('from', greatest((select d1 from span), date '2026-10-20'),
        'all', count(*), 'withReply', count(first_reply_at), 'withOffer', count(first_offer_at), 'withContract', count(*) filter (where won),
        'medianHoursToReply', round((percentile_cont(0.5) within group (order by hours_to_reply))::numeric, 1),
        'medianHoursToOffer', round((percentile_cont(0.5) within group (order by hours_to_offer))::numeric, 1)) from q),
    'inquiriesByMonth', (select jsonb_agg(to_jsonb(x) order by x.month) from (
        select month, count(*) as inquiries, count(first_reply_at) as "withReply", count(first_offer_at) as "withOffer", count(*) filter (where won) as "withContract",
          round((percentile_cont(0.5) within group (order by hours_to_reply))::numeric, 1) as "medianHoursToReply",
          round((percentile_cont(0.5) within group (order by hours_to_offer))::numeric, 1) as "medianHoursToOffer"
        from q group by 1) x),
    -- wynik zapytania (db/central/sales_case_outcomes.sql): powód braku kontraktu ustalony przez AI ze streszczeń maili
    'inquiryOutcomes', (select jsonb_object_agg(x.reason, x.n) from (
        select case when q.contracts > 0 then 'contract' else coalesce(o.reason, case when q.first_reply_at is null then 'we_did_not_reply' else 'not_judged' end) end as reason, count(*) as n
        from q left join cases.outcomes o on o.case_id = q.case_id group by 1) x),
    'latestInvoiceInData', (select max(first_invoice_at) from cases.v_contracts)) end
$$;

create or replace function apex_chat_api.sales_cases(p_all boolean, p_kind text default 'contracts', p_q text default null, p_from date default null, p_to date default null,
  p_state text default null, p_sort text default 'newest', p_limit int default 20)
returns jsonb language sql stable security definer set search_path = '' as $$
  with span as (
    select greatest(coalesce(p_from, date '2026-10-20'), date '2026-01-01') as d1, least(coalesce(p_to, current_date), current_date) as d2,
      '%' || nullif(trim(p_q), '') || '%' as q, least(greatest(coalesce(p_limit, 20), 1), 40) as lim),
  k as (
    select c.* from cases.v_contracts c, span
    where p_all and p_kind = 'contracts' and (c.contract_at at time zone 'Europe/Warsaw')::date between span.d1 and span.d2
      and (span.q is null or concat_ws(' ', c.contract_id, c.customer_name, c.trader, array_to_string(c.products, ' ')) ilike span.q)
      and case p_state when 'linked' then c.confidence in ('certain', 'probable', 'manual') when 'uncertain' then c.confidence = 'uncertain'
        when 'not_linked' then c.confidence = 'none' else true end),
  v as (
    select c.*, (select array_agg(distinct e.full_name) from core.mailbox_owners o join core.employees e on e.id = o.employee_id where o.mailbox = any(c.mailboxes)) as people,
      r.reason, case when c.contracts > 0 then 'high' else coalesce(o.confidence, 'medium') end as reason_confidence,
      case when c.contracts > 0 then 'won' when c.last_at >= now() - interval '30 days' then 'open' else 'closed' end as state
    from cases.v_cases c cross join span left join cases.outcomes o on o.case_id = c.case_id
    cross join lateral (select case when c.contracts > 0 then 'contract' else coalesce(o.reason, case when c.first_reply_at is null then 'we_did_not_reply' else 'not_judged' end) end as reason) r
    where p_all and p_kind = 'inquiries' and c.origin in ('form', 'email_inquiry')
      and (c.opened_at at time zone 'Europe/Warsaw')::date between greatest(span.d1, date '2026-10-20') and span.d2
      and case p_state when 'no_reply' then c.first_reply_at is null and c.contracts = 0 when 'no_offer' then c.first_offer_at is null and c.contracts = 0
        when 'with_contract' then c.contracts > 0 when 'open' then c.contracts = 0 and c.last_at >= now() - interval '30 days'
        when 'closed' then c.contracts = 0 and c.last_at < now() - interval '30 days' else p_state is null or r.reason = p_state end),
  f as (
    select v.* from v, span where span.q is null or concat_ws(' ', v.customer, array_to_string(v.product_words, ' '), array_to_string(v.people, ' '),
      (select string_agg(p.canonical_name, ' ') from core.products p where p.id = any(v.product_ids))) ilike span.q)
  select case when not coalesce(p_all, false) then jsonb_build_object('error', 'Administrators only.')
    when p_kind = 'inquiries' then jsonb_build_object('total', (select count(*) from f), 'inquiries', (select jsonb_agg(x.j order by x.rn) from (
      select row_number() over (order by case when p_sort = 'slowest' then f.hours_to_offer end desc nulls last, case when p_sort = 'oldest' then f.opened_at end, f.opened_at desc) as rn,
        jsonb_build_object('caseId', f.case_id, 'customer', apex_chat_api._case_customer(f.customer), 'inquiryAt', f.opened_at, 'from', f.origin, 'product', array_to_string(f.product_words, ', '),
          'people', f.people, 'firstReplyAt', f.first_reply_at, 'hoursToReply', f.hours_to_reply, 'firstOfferAt', f.first_offer_at, 'hoursToOffer', f.hours_to_offer,
          'offerLinkUncertain', f.offer_uncertain, 'contracts', f.contracts, 'state', f.state, 'outcome', f.reason, 'outcomeConfidence', f.reason_confidence) as j
      from f order by rn limit (select lim from span)) x))
    else jsonb_build_object('total', (select count(*) from k), 'contracts', (select jsonb_agg(x.j order by x.rn) from (
      select row_number() over (order by case when p_sort = 'slowest' then k.days_inquiry_to_contract end desc nulls last, case when p_sort = 'oldest' then k.contract_at end, k.contract_at desc) as rn,
        jsonb_build_object('contract', k.contract_id, 'customer', apex_chat_api._case_customer(k.customer_name), 'trader', k.trader, 'products', k.products, 'amountEur', k.amount_eur, 'contractAt', k.contract_at,
          'link', k.confidence, 'linkWhy', coalesce(k.evidence, k.method), 'repeatOrder', k.repeat_order, 'caseId', k.case_id, 'inquiryAt', k.inquiry_at, 'firstReplyAt', k.first_reply_at,
          'firstOfferAt', k.first_offer_at, 'daysInquiryToContract', k.days_inquiry_to_contract, 'firstInvoiceAt', k.first_invoice_at, 'invoiceLink', k.invoice_confidence) as j
      from k order by rn limit (select lim from span)) x)) end
$$;

create or replace function apex_chat_api.sales_case(p_all boolean, p_id text)
returns jsonb language sql stable security definer set search_path = '' as $$
  with id as (select upper(regexp_replace(trim(coalesce(p_id, '')), '[-_/ ]+', '-', 'g')) as contract, trim(coalesce(p_id, '')) as raw),
  k as (select c.* from cases.v_contracts c, id where p_all and c.contract_id = id.contract),
  c as (select v.* from cases.v_cases v, id where p_all and v.case_id = coalesce((select case_id from k), id.raw))
  select case when not coalesce(p_all, false) then jsonb_build_object('error', 'Administrators only.')
    when not exists (select 1 from k) and not exists (select 1 from c) then jsonb_build_object('error', 'No case or sales contract with this number.')
    else jsonb_build_object(
      'contract', (select jsonb_build_object('contract', contract_id, 'customer', apex_chat_api._case_customer(customer_name), 'trader', trader, 'products', products, 'amountEur', amount_eur,
          'contractAt', contract_at, 'signedAt', signed_at, 'link', confidence, 'linkWhy', coalesce(evidence, method), 'repeatOrder', repeat_order, 'inquiryAt', inquiry_at,
          'firstReplyAt', first_reply_at, 'firstOfferAt', first_offer_at, 'daysInquiryToContract', days_inquiry_to_contract, 'invoices', invoices, 'firstInvoiceAt', first_invoice_at, 'invoiceLink', invoice_confidence) from k),
      'case', (select jsonb_build_object('caseId', case_id, 'customer', apex_chat_api._case_customer(customer), 'startedBy', origin, 'openedAt', opened_at, 'product', array_to_string(product_words, ', '),
          'firstReplyAt', first_reply_at, 'firstOfferAt', first_offer_at, 'contracts', contracts) from c),
      'events', (select jsonb_agg(jsonb_build_object('at', at, 'what', kind, 'direction', direction, 'mailbox', mailbox, 'link', confidence,
            'number', case when kind in ('contract', 'invoice') then subject end) order by at)
          from (select t.* from cases.v_timeline t join c on c.case_id = t.case_id order by t.at limit 80) t),
      'eventsTotal', (select count(*) from cases.v_timeline t join c on c.case_id = t.case_id)) end
$$;

revoke all on function apex_chat_api._case_customer(text), apex_chat_api.sales_stats(boolean, date, date, text, text),
  apex_chat_api.sales_cases(boolean, text, text, date, date, text, text, int), apex_chat_api.sales_case(boolean, text) from public, anon, authenticated;
grant execute on function apex_chat_api.sales_stats(boolean, date, date, text, text),
  apex_chat_api.sales_cases(boolean, text, text, date, date, text, text, int), apex_chat_api.sales_case(boolean, text) to service_role;
notify pgrst, 'reload schema';
