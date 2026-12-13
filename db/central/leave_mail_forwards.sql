-- Przekazywanie maili na czas urlopu (Leave w Intranecie, 13.12.2026, decyzja Pawła: kopia przez n8n, bez haseł).
-- Baza nutri-central-db (projekt blbcudymvackpudywdyy). Uruchom raz w Supabase SQL Editor; można uruchomić ponownie.
-- Schemat mailbox_api jest już w Data API → Exposed schemas (mailbox_api.sql).
--
-- Jak to działa: pracownik wybiera we wniosku urlopowym kolegę do maili. Po zatwierdzeniu serwer Intranetu (tylko
-- produkcja) zapisuje tu termin i kolegę (mailbox_api.leave_forwards_replace). Workflow skrzynki „Central DB - Mail
-- ingest - <adres>” woła dla każdego maila sub-workflow „Central DB - Invoice files (PDF)”; jego gałąź „Urlop:
-- przekazanie” sprawdza tu (mailbox_api.leave_forward_claim), czy właściciel skrzynki jest dziś na urlopie, i wysyła
-- koledze kopię z apex@ (z załącznikami, Reply-To do nadawcy). Każdy mail najwyżej raz (core.leave_mail_forwarded).
-- Działa tylko dla skrzynek podłączonych do bazy wiedzy.

-- Terminy przekazania: jeden wiersz na zatwierdzony urlop z wybranym kolegą (request_id = leave_requests.id w Intranecie).
create table if not exists core.leave_mail_forwards (
  request_id uuid primary key,
  mailbox text not null,
  owner_name text not null,
  delegate_email text not null,
  delegate_name text not null,
  start_date date not null,
  end_date date not null,
  updated_at timestamptz not null default now(),
  check (end_date >= start_date)
);
create index if not exists leave_mail_forwards_mailbox on core.leave_mail_forwards (mailbox, start_date, end_date);
alter table core.leave_mail_forwards enable row level security;

-- Maile już przekazane (żeby ten sam mail nie poszedł dwa razy, np. po ponownym odczycie skrzynki).
create table if not exists core.leave_mail_forwarded (
  mailbox text not null,
  message_id text not null,
  request_id uuid not null,
  forwarded_at timestamptz not null default now(),
  primary key (mailbox, message_id)
);
alter table core.leave_mail_forwarded enable row level security;

-- Intranet: zastępuje wszystkie terminy jednej skrzynki aktualną listą (po zatwierdzeniu, anulowaniu i co rano).
-- p_rows: [{request_id, owner_name, delegate_email, delegate_name, start_date, end_date}]
-- Zwraca {written, connected}: connected = skrzynka jest w bazie wiedzy (core.mailbox_owners), więc kopie pójdą.
drop function if exists mailbox_api.leave_forwards_replace(text, jsonb);
create or replace function mailbox_api.leave_forwards_replace(p_mailbox text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = core, public as $$
declare
  v_mailbox text := lower(trim(p_mailbox));
  v_count integer;
begin
  delete from core.leave_mail_forwards where mailbox = v_mailbox;
  insert into core.leave_mail_forwards (request_id, mailbox, owner_name, delegate_email, delegate_name, start_date, end_date)
  select (j->>'request_id')::uuid, v_mailbox, left(j->>'owner_name', 200), lower(trim(j->>'delegate_email')),
    left(j->>'delegate_name', 200), (j->>'start_date')::date, (j->>'end_date')::date
  from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) j
  where coalesce(j->>'delegate_email', '') <> ''
  -- Ten sam wniosek pod innym adresem (zmiana adresu logowania w User management) przechodzi na nową skrzynkę.
  on conflict (request_id) do update set mailbox = excluded.mailbox, owner_name = excluded.owner_name,
    delegate_email = excluded.delegate_email, delegate_name = excluded.delegate_name,
    start_date = excluded.start_date, end_date = excluded.end_date, updated_at = now();
  get diagnostics v_count = row_count;
  -- Podłączona w Intranecie (core.mailbox_connections) albo dodana ręcznie w n8n (tylko w core.mailbox_owners).
  return jsonb_build_object('written', v_count, 'connected',
    exists (select 1 from core.mailbox_connections c where c.mailbox = v_mailbox and c.status = 'connected')
    or (exists (select 1 from core.mailbox_owners o where lower(o.mailbox) = v_mailbox)
        and not exists (select 1 from core.mailbox_connections c where c.mailbox = v_mailbox)));
end $$;

-- n8n: czy mail do tej skrzynki trzeba dziś przekazać; jeśli tak, zapisuje go jako przekazany i zwraca kolegę.
-- Pusty wynik = nie przekazywać (brak urlopu dziś albo mail już przekazany).
create or replace function mailbox_api.leave_forward_claim(p_mailbox text, p_message_id text)
returns table (request_id uuid, owner_name text, delegate_email text, delegate_name text, end_date date)
language plpgsql security definer set search_path = core, public as $$
declare
  v_mailbox text := lower(trim(p_mailbox));
  v_today date := (now() at time zone 'Europe/Warsaw')::date;
  f core.leave_mail_forwards;
begin
  -- Kolumny z aliasem: request_id, end_date itd. to też nazwy pól wyniku funkcji.
  select lf.* into f from core.leave_mail_forwards lf
  where lf.mailbox = v_mailbox and v_today between lf.start_date and lf.end_date
  order by lf.start_date limit 1;
  if not found or coalesce(p_message_id, '') = '' then return; end if;
  insert into core.leave_mail_forwarded (mailbox, message_id, request_id) values (v_mailbox, p_message_id, f.request_id)
  on conflict do nothing;
  if not found then return; end if;
  return query select f.request_id, f.owner_name, f.delegate_email, f.delegate_name, f.end_date;
end $$;

revoke all on function mailbox_api.leave_forwards_replace(text, jsonb), mailbox_api.leave_forward_claim(text, text) from public, anon, authenticated;
grant execute on function mailbox_api.leave_forwards_replace(text, jsonb), mailbox_api.leave_forward_claim(text, text) to service_role;
revoke all on core.leave_mail_forwards, core.leave_mail_forwarded from public, anon, authenticated;

select 'ok' as wynik, (select count(*) from core.leave_mail_forwards) as terminy;
