-- Trader sprawy: kto prowadzi zapytanie. Potrzebne, żeby raporty o traderach (Sales performance)
-- liczyły to samo co historia sprawy. Uruchamiać po sales_cases.sql. Niczego nie zmienia w istniejących tabelach.
--
-- Kolejność: 1. kto pierwszy odpisał klientowi z własnej skrzynki, 2. handlowiec połączonego kontraktu,
-- 3. opiekun kontaktu albo firmy w HubSpocie, 4. w czyjej własnej skrzynce zapytanie leżało bez odpowiedzi.
-- Skrzynki wspólne (sales@, office@, purchase@) nie wskazują osoby.
create or replace view cases.v_case_owner as
with own as materialized (
  select mo.mailbox, mo.employee_id from core.mailbox_owners mo join core.employees e on e.id = mo.employee_id
  where lower(e.email) = mo.mailbox),
hub as materialized (
  select distinct on (ce.case_id) ce.case_id, c.owner_employee_id as employee_id
  from cases.case_events ce join core.contacts c on lower(c.email::text) = ce.address
  where ce.run_id = cases.current_run() and c.owner_employee_id is not null order by ce.case_id, ce.at)
select s.case_id,
  coalesce(r.employee_id, k.employee_id, h.employee_id, i.employee_id) as employee_id,
  case when r.employee_id is not null then 'first_reply' when k.employee_id is not null then 'contract'
       when h.employee_id is not null then 'hubspot_owner' when i.employee_id is not null then 'received' end as owner_method
from cases.sales_cases s
left join lateral (select own.employee_id from cases.case_events ce join own on own.mailbox = ce.mailbox
  where ce.run_id = s.run_id and ce.case_id = s.case_id and ce.direction = 'out' order by ce.at limit 1) r on true
left join lateral (select cc.employee_id from cases.contract_cases cc
  where cc.run_id = s.run_id and cc.case_id = s.case_id and cc.confidence in ('manual', 'certain', 'probable') and cc.employee_id is not null
  order by cc.contract_at limit 1) k on true
left join hub on hub.case_id = s.case_id
left join lateral (select coalesce(hub.employee_id,
    (select co.owner_employee_id from core.companies co where co.id = core.company_root(s.company_id))) as employee_id) h on true
left join lateral (select own.employee_id from cases.case_events ce join own on own.mailbox = ce.mailbox
  where ce.run_id = s.run_id and ce.case_id = s.case_id and ce.direction = 'in' order by ce.at limit 1) i on true
where s.run_id = cases.current_run();

revoke all on cases.v_case_owner from public, anon, authenticated;
