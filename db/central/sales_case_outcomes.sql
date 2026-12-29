-- Wynik zapytania (29.12.2026, decyzja właściciela: pierwszy z obszarów do poprawy w historii sprawy).
-- Etap, na którym stanęła każda sprawa zaczęta przez klienta (zapytanie mailem albo formularzem), i po czyjej stronie
-- jest ruch. Tylko odczyt z cases.v_cases i cases.case_events; niczego nie zmienia w istniejących tabelach.
--   stage:  contract | offer_no_contract | reply_no_offer | no_reply
--   state:  won | open (ostatni mail młodszy niż 30 dni) | closed (30 dni ciszy bez kontraktu)
--   waiting_on: us (ostatni mail od klienta) | customer (ostatni mail od nas)
-- Powód braku kontraktu (cena, odmowa, cisza klienta) jest osobnym krokiem.

create or replace view cases.v_inquiries as
select c.case_id, c.customer, c.company_id, c.origin, c.opened_at, c.last_at, c.product_words, c.product_ids, c.mailboxes,
  c.first_reply_at, c.first_offer_at, c.hours_to_reply, c.hours_to_offer, c.contracts, c.first_contract_at,
  case when c.contracts > 0 then 'contract' when c.first_offer_at is not null then 'offer_no_contract'
       when c.first_reply_at is not null then 'reply_no_offer' else 'no_reply' end as stage,
  case when c.contracts > 0 then 'won' when c.last_at >= now() - interval '30 days' then 'open' else 'closed' end as state,
  case when c.contracts > 0 then null when l.direction = 'in' then 'us' else 'customer' end as waiting_on,
  l.kind as last_kind, l.direction as last_direction,
  round((extract(epoch from now() - c.last_at) / 86400)::numeric, 1) as days_since_last
from cases.v_cases c
left join lateral (select e.kind, e.direction from cases.case_events e
  where e.run_id = cases.current_run() and e.case_id = c.case_id order by e.at desc limit 1) l on true
where c.origin in ('form', 'email_inquiry');

revoke all on cases.v_inquiries from public, anon, authenticated;

-- Powód braku kontraktu (decyzja właściciela 29.12.2026: ustala go AI ze streszczeń maili, handlowcy nic nie wpisują).
-- n8n „Central DB - Sales case outcomes” bierze sprawy z cases.outcome_queue(), pyta Claude Haiku i zapisuje wynik
-- przez cases.save_outcome(). Sprawa wraca do kolejki, gdy przybędzie w niej mail (fingerprint).
create table if not exists cases.outcomes (
  case_id text primary key,
  fingerprint text not null,
  reason text not null check (reason in ('in_progress', 'price', 'we_declined', 'not_available', 'customer_silent',
    'customer_postponed', 'customer_resigned', 'we_did_not_reply', 'not_an_inquiry', 'unclear')),
  confidence text not null check (confidence in ('high', 'medium', 'low')),
  evidence text,
  model text,
  judged_at timestamptz not null default now()
);
alter table cases.outcomes enable row level security;
revoke all on cases.outcomes from public, anon, authenticated;

create or replace function cases._fingerprint(p_case_id text) returns text language sql stable set search_path = '' as $$
  select count(*) || ':' || coalesce(to_char(max(e.at), 'YYYYMMDDHH24MISS'), '')
  from cases.case_events e where e.run_id = cases.current_run() and e.case_id = p_case_id
$$;

-- Sprawy bez kontraktu, które mają choć jedno streszczenie maila i nie mają aktualnej oceny. Najnowsze 14 zdarzeń.
create or replace function cases.outcome_queue(p_limit int default 40) returns table (case_id text, fingerprint text, prompt text)
language sql stable set search_path = '' as $$
  select i.case_id, cases._fingerprint(i.case_id),
    'Customer: ' || coalesce(i.customer, '?') || E'\nStage: ' || i.stage || E'\nDays since the last e-mail: ' || i.days_since_last || E'\nE-mails, oldest first:\n' || t.lines
  from cases.v_inquiries i
  left join cases.outcomes o on o.case_id = i.case_id
  cross join lateral (select string_agg(x.line, E'\n' order by x.at) as lines from (
      select v.at, to_char(v.at, 'YYYY-MM-DD') || ' ' || case v.direction when 'in' then 'CUSTOMER' else 'US' end || ' (' || v.kind || '): ' || left(v.summary, 400) as line
      from cases.v_timeline v where v.case_id = i.case_id and v.summary is not null and v.kind not in ('contract', 'invoice')
      order by v.at desc limit 14) x) t
  where i.contracts = 0 and i.opened_at >= '2026-10-20' and t.lines is not null
    and (o.case_id is null or o.fingerprint <> cases._fingerprint(i.case_id))
  order by i.last_at desc
  limit greatest(1, least(coalesce(p_limit, 40), 200))
$$;

create or replace function cases.save_outcome(p_case_id text, p_fingerprint text, p_reason text, p_confidence text, p_evidence text, p_model text)
returns void language sql set search_path = '' as $$
  insert into cases.outcomes (case_id, fingerprint, reason, confidence, evidence, model)
  values (p_case_id, p_fingerprint,
    case when p_reason in ('in_progress', 'price', 'we_declined', 'not_available', 'customer_silent', 'customer_postponed',
      'customer_resigned', 'we_did_not_reply', 'not_an_inquiry') then p_reason else 'unclear' end,
    case when p_confidence in ('high', 'medium', 'low') then p_confidence else 'low' end, left(p_evidence, 500), p_model)
  on conflict (case_id) do update set fingerprint = excluded.fingerprint, reason = excluded.reason,
    confidence = excluded.confidence, evidence = excluded.evidence, model = excluded.model, judged_at = now()
$$;
revoke all on function cases._fingerprint(text), cases.outcome_queue(int), cases.save_outcome(text, text, text, text, text, text) from public, anon, authenticated;

-- Zapytanie z etapem i powodem. Bez oceny AI: brak odpowiedzi = we_did_not_reply (formularze bez maili), reszta null.
create or replace view cases.v_inquiry_outcomes as
select i.*,
  case when i.contracts > 0 then 'contract' else coalesce(o.reason, case when i.stage = 'no_reply' then 'we_did_not_reply' end) end as reason,
  case when i.contracts > 0 then 'high' else coalesce(o.confidence, case when i.stage = 'no_reply' then 'medium' end) end as reason_confidence,
  o.evidence as reason_evidence, o.judged_at,
  (o.case_id is not null and o.fingerprint <> cases._fingerprint(i.case_id)) as reason_outdated
from cases.v_inquiries i left join cases.outcomes o on o.case_id = i.case_id;
revoke all on cases.v_inquiry_outcomes from public, anon, authenticated;
