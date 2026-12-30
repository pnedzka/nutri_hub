-- Tables of the Nutri Partners hub (News, Leave, profiles) in the shared Supabase project
-- (nutri_documentation/db/schema.sql has the rest, including profiles).
-- Apply to nutri-dev first; to production before merging the release into main (CLAUDE.md, "Środowiska").
-- Every table has row level security on and no policies (except reading offices): only the hub's server (secret
-- key) reads and writes them, after checking who is asking (api/_lib/leave.ts, api/_lib/news.ts, api/people.ts).

-- Access: the modules are apps in profiles.apps ('news', 'leave'). Accounts that had the planned intranet get both
-- (run once; harmless to repeat).
update public.profiles
set apps = (select array_agg(distinct a order by a) from unnest(apps || array['news', 'leave']::text[]) as a)
where 'intranet' = any (apps) and not (apps @> array['news', 'leave']::text[]);

-- Leave: per-employee settings, set by administrators in Leave → Employees.
create table if not exists public.leave_settings (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  -- No longer read (24.11.2026): the manager is profiles.manager_id, set in User management.
  manager_id uuid references public.profiles (id) on delete set null,
  -- Days of annual leave for each new year, in half days.
  annual_days numeric(4, 1) not null default 26 check (annual_days >= 0 and annual_days <= 60 and annual_days * 2 = floor(annual_days * 2)),
  -- First year tracked here, and the days carried over into it from before (the old intranet).
  start_year int not null default extract(year from now())::int check (start_year between 2020 and 2100),
  carried_over numeric(5, 1) not null default 0 check (carried_over >= 0 and carried_over * 2 = floor(carried_over * 2)),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id) on delete set null,
  check (manager_id is null or manager_id <> user_id)
);

-- Leave: days of annual leave granted for a year. Written from leave_settings.annual_days when a year is first
-- used, so a later change of annual_days does not rewrite past years; administrators can adjust a year.
create table if not exists public.leave_allowances (
  user_id uuid not null references public.profiles (id) on delete cascade,
  year int not null check (year between 2020 and 2100),
  days numeric(4, 1) not null check (days >= 0 and days <= 60 and days * 2 = floor(days * 2)),
  primary key (user_id, year)
);

-- Leave: requests and leave entered by administrators. Days are counted by the server (working days, without
-- Polish public holidays); a request stays within one calendar year.
create table if not exists public.leave_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  type text not null check (type in ('vacation', 'on_demand', 'occasional', 'childcare', 'unpaid', 'sick', 'business_trip', 'remote_work')),
  start_date date not null,
  end_date date not null,
  half_day boolean not null default false,
  days numeric(4, 1) not null check (days > 0),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  note text check (char_length(note) <= 500),
  created_by uuid references public.profiles (id) on delete set null,
  decided_by uuid references public.profiles (id) on delete set null,
  decided_at timestamptz,
  decision_note text check (char_length(decision_note) <= 500),
  created_at timestamptz not null default now(),
  check (end_date >= start_date),
  check (extract(year from start_date) = extract(year from end_date)),
  check (not half_day or start_date = end_date)
);

create index if not exists leave_requests_user_start on public.leave_requests (user_id, start_date);
create index if not exists leave_requests_active_dates on public.leave_requests (start_date, end_date) where status in ('pending', 'approved');
create index if not exists leave_settings_manager on public.leave_settings (manager_id);

alter table public.leave_settings enable row level security;
alter table public.leave_allowances enable row level security;
alter table public.leave_requests enable row level security;
-- Business trips (24.11.2026) and remote work (9.12.2026): databases created before them get the wider list of types.
-- One statement (the Supabase MCP hangs on a separate "drop").
alter table public.leave_requests drop constraint if exists leave_requests_type_check,
  add constraint leave_requests_type_check check (type in ('vacation', 'on_demand', 'occasional', 'childcare', 'unpaid', 'sick', 'business_trip', 'remote_work'));

-- Leave: out of office (13.12.2026, owner's request, shared/awayMail.ts): the colleague who takes over the person's
-- e-mails and the automatic reply set in the company mail (dhosting API) once the leave is approved. Migration
-- hub_leave_away_mail.
alter table public.leave_requests
  add column if not exists delegate_id uuid references public.profiles (id) on delete set null,
  add column if not exists auto_reply boolean not null default false,
  add column if not exists auto_reply_text text check (char_length(auto_reply_text) <= 2000),
  add column if not exists auto_reply_state text check (auto_reply_state in ('set', 'failed', 'off')),
  add column if not exists auto_reply_error text;
create index if not exists leave_requests_auto_reply on public.leave_requests (user_id) where auto_reply;

-- Leave: people who approve everyone's business trips besides the manager and the administrators (24.11.2026, e.g.
-- the sales director), chosen by administrators in Leave → Employees.
create table if not exists public.leave_trip_approvers (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  added_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.leave_trip_approvers enable row level security;

-- Leave: people whose own requests need no approval (9.12.2026, owner's request: the CEO has nobody above him), set
-- by administrators in Leave → Employees ("Leave without approval"). Migration hub_leave_no_approval.
create table if not exists public.leave_no_approval (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  added_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.leave_no_approval enable row level security;

-- News: editors chosen by administrators in News → Editors (administrators always publish).
create table if not exists public.news_editors (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  added_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

-- News: posts. Body is plain text with light formatting (shared/news.ts: headings, lists, bold, links; never HTML); images are paths in the private "intranet" bucket with
-- their size, shown through signed links.
create table if not exists public.news_posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid references public.profiles (id) on delete set null,
  title text not null check (char_length(btrim(title)) between 1 and 200),
  body text not null default '' check (char_length(body) <= 20000),
  images jsonb not null default '[]' check (jsonb_typeof(images) = 'array' and jsonb_array_length(images) <= 30),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id) on delete set null
);

create table if not exists public.news_comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.news_posts (id) on delete cascade,
  author_id uuid references public.profiles (id) on delete set null,
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz
);

create table if not exists public.news_likes (
  post_id uuid not null references public.news_posts (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

create index if not exists news_posts_created on public.news_posts (created_at desc);
create index if not exists news_comments_post on public.news_comments (post_id, created_at);
create index if not exists news_likes_user on public.news_likes (user_id);

-- News Manager (23.11.2026): drafts, a separate cover and summary, the shown author chosen by the editor
-- (created_by is who wrote it), and posts imported from the old intranet (legacy_*; legacy_author is the name
-- shown when the person has no account here).
alter table public.news_posts add column if not exists status text not null default 'published';
alter table public.news_posts add column if not exists published_at timestamptz;
alter table public.news_posts add column if not exists summary text not null default '';
alter table public.news_posts add column if not exists cover jsonb;
alter table public.news_posts add column if not exists created_by uuid references public.profiles (id) on delete set null;
alter table public.news_posts add column if not exists legacy_id text;
alter table public.news_posts add column if not exists legacy_author text;
alter table public.news_comments add column if not exists legacy_author text;
-- Photos in comments (2.12.2026): a comment has text, photos or both (news/comments/<author id>/<file>.jpg).
alter table public.news_comments add column if not exists images jsonb not null default '[]'::jsonb;
alter table public.news_comments drop constraint if exists news_comments_body_check;
alter table public.news_comments add constraint news_comments_body_check
  check (char_length(body) <= 2000 and (char_length(btrim(body)) >= 1 or jsonb_array_length(images) >= 1));
update public.news_posts set published_at = created_at where status = 'published' and published_at is null;
update public.news_posts set created_by = author_id where created_by is null;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'news_posts_status_check') then
    alter table public.news_posts add constraint news_posts_status_check check (status in ('draft', 'published'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'news_posts_summary_check') then
    alter table public.news_posts add constraint news_posts_summary_check check (char_length(summary) <= 300);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'news_posts_cover_check') then
    alter table public.news_posts add constraint news_posts_cover_check check (cover is null or jsonb_typeof(cover) = 'object');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'news_posts_published_check') then
    alter table public.news_posts add constraint news_posts_published_check check (status = 'draft' or published_at is not null);
  end if;
end $$;
-- Scheduled publication (23.12.2026): a draft with a time; the server publishes it then (api/_lib/news.ts, publishDue).
alter table public.news_posts add column if not exists scheduled_at timestamptz;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'news_posts_scheduled_check') then
    alter table public.news_posts add constraint news_posts_scheduled_check check (scheduled_at is null or status = 'draft');
  end if;
end $$;
create index if not exists news_posts_scheduled on public.news_posts (scheduled_at) where scheduled_at is not null;
create unique index if not exists news_posts_legacy on public.news_posts (legacy_id) where legacy_id is not null;
create index if not exists news_posts_published on public.news_posts (published_at desc) where status = 'published';

alter table public.news_editors enable row level security;
alter table public.news_posts enable row level security;
alter table public.news_comments enable row level security;
alter table public.news_likes enable row level security;

-- Files: private bucket, the server signs uploads and downloads.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('intranet', 'intranet', false, 10485760, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

-- Profile photos (avatars/<id>/…) may be read by anyone signed in, so every app can show the person's photo in the
-- shared top bar (AppHeader) with a link it signs itself. Team already shows these photos to everyone signed in.
-- News photos and uploads stay server-only.
do $$ begin
  create policy intranet_avatars_read on storage.objects for select to authenticated
    using (bucket_id = 'intranet' and name like 'avatars/%');
exception when duplicate_object then null;
end $$;

-- Signature photos (16.12.2026, owner's decision; migration hub_signature_photos: nutri-dev 16.12.2026, production
-- with the signature generator's release): profile photo links expire after a day, so My profile
-- (src/lib/signaturePhoto.ts) puts a small public copy here, <user id>/<hash>.jpg, and
-- signatures link to it. Public bucket (mail clients load it without signing in); each person reads and writes only
-- their own folder.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('signature-photos', 'signature-photos', true, 524288, array['image/jpeg'])
on conflict (id) do nothing;

do $$ begin
  create policy signature_photos_own_read on storage.objects for select to authenticated
    using (bucket_id = 'signature-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
exception when duplicate_object then null;
end $$;

do $$ begin
  create policy signature_photos_own_insert on storage.objects for insert to authenticated
    with check (bucket_id = 'signature-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
exception when duplicate_object then null;
end $$;

do $$ begin
  create policy signature_photos_own_update on storage.objects for update to authenticated
    using (bucket_id = 'signature-photos' and (storage.foldername(name))[1] = (select auth.uid())::text)
    with check (bucket_id = 'signature-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
exception when duplicate_object then null;
end $$;

-- Profiles (User management, My profile, Team): company contact details of each account. The login e-mail is the
-- company e-mail. Only the hub's server writes these columns (profiles has no update policy); the person reads
-- their own row (profiles_read), e.g. the signature generator fills the form from it.
create table if not exists public.offices (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (char_length(btrim(name)) between 1 and 80),
  -- Full address for e-mail signatures, in English (e.g. "…, 35-021 Rzeszów, Poland").
  address text not null default '' check (char_length(address) <= 200),
  created_at timestamptz not null default now()
);

alter table public.offices enable row level security;
-- The list of offices is not secret: every signed-in person may read it (the signature generator does).
drop policy if exists offices_read on public.offices;
create policy offices_read on public.offices for select to authenticated using (true);

insert into public.offices (name, address)
-- The offices of 21.10.2026 (owner's list); administrators change them in User management → Offices.
values ('Rzeszów', 'Lwowska 114/2, Rzeszów, Poland'), ('Lublin', 'Lubelskich Olimpijczyków 1/8, Lublin, Poland')
on conflict (name) do nothing;

alter table public.profiles add column if not exists job_title text check (char_length(job_title) <= 100);
alter table public.profiles add column if not exists department text check (char_length(department) <= 100);
alter table public.profiles add column if not exists phone text check (char_length(phone) <= 30);
alter table public.profiles add column if not exists mobile text check (char_length(mobile) <= 30);
alter table public.profiles add column if not exists linkedin_url text check (char_length(linkedin_url) <= 300);
alter table public.profiles add column if not exists office_id uuid references public.offices (id) on delete set null;
-- Square photo in the private "intranet" bucket (avatars/<user id>/<random>.jpg), shown through signed links.
alter table public.profiles add column if not exists avatar_path text check (char_length(avatar_path) <= 200);
-- Deactivated accounts cannot sign in (the account is also banned in Supabase Auth) and are hidden from Team and the
-- modules; their documents, leave and posts stay. Reactivating restores access.
alter table public.profiles add column if not exists deactivated_at timestamptz;
-- The person's manager (24.11.2026): set in User management (new account and Edit), approves their leave
-- (api/_lib/leave.ts). Replaces leave_settings.manager_id, copied over once and no longer read.
alter table public.profiles add column if not exists manager_id uuid references public.profiles (id) on delete set null;
alter table public.profiles drop constraint if exists profiles_manager_not_self;
alter table public.profiles add constraint profiles_manager_not_self check (manager_id is null or manager_id <> id);
update public.profiles p set manager_id = s.manager_id
  from public.leave_settings s
  where s.user_id = p.id and s.manager_id is not null and p.manager_id is null;
-- First day at work and the colleague who helps the newcomer (25.12.2026, Add user and Edit); both optional.
alter table public.profiles add column if not exists start_date date;
alter table public.profiles add column if not exists buddy_id uuid references public.profiles (id) on delete set null;
alter table public.profiles drop constraint if exists profiles_buddy_not_self;
alter table public.profiles add constraint profiles_buddy_not_self check (buddy_id is null or buddy_id <> id);

-- Who changed an account and when (User management → Edit → History). Written by the hub's server only.
create table if not exists public.profile_events (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles (id) on delete cascade,
  actor_id uuid references public.profiles (id) on delete set null,
  action text not null check (char_length(action) <= 40),
  details jsonb not null default '{}',
  created_at timestamptz not null default now()
);

create index if not exists profile_events_profile on public.profile_events (profile_id, created_at desc);
alter table public.profile_events enable row level security;

-- Phone calls analyser (/calls, administrators only): monthly usage of the employees' phone numbers from T-Mobile
-- invoices. The browser parses the PDF (shared/tmobile.ts) and the server keeps only the numbers that match an
-- employee's profiles.mobile (api/_lib/calls.ts); other numbers on the invoice are not stored. The person is written
-- into each row at import, so a later change of a number in a profile does not rewrite past months.
-- Usage of phones is personal data (monitoring of work): no policies, only the hub's server reads and writes.
create table if not exists public.phone_invoices (
  id uuid primary key default gen_random_uuid(),
  invoice_number text not null unique check (invoice_number ~ '^[0-9]{6,20}$'),
  customer_number text check (char_length(customer_number) <= 30),
  period_start date not null,
  period_end date not null,
  issue_date date not null,
  source_file_name text check (char_length(source_file_name) <= 200),
  uploaded_by uuid references public.profiles (id) on delete set null,
  imported_at timestamptz not null default now(),
  check (period_end >= period_start)
);

-- The employees' numbers on an invoice, also those without any usage (a number without a list of calls made none;
-- a number missing from the invoice is "not on the invoice").
create table if not exists public.phone_invoice_lines (
  invoice_id uuid not null references public.phone_invoices (id) on delete cascade,
  msisdn text not null check (msisdn ~ '^[0-9]{9}$'),
  profile_id uuid not null references public.profiles (id) on delete cascade,
  primary key (invoice_id, msisdn)
);

-- Monthly totals per number and category, as T-Mobile reports them (no single calls on the invoice).
create table if not exists public.phone_usage (
  id bigint generated always as identity primary key,
  invoice_id uuid not null references public.phone_invoices (id) on delete cascade,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  msisdn text not null check (msisdn ~ '^[0-9]{9}$'),
  kind text not null check (kind in ('voice_out', 'voice_out_roaming', 'voice_in_roaming', 'sms', 'mms', 'sms_roaming', 'data', 'data_roaming', 'premium')),
  category text not null check (char_length(category) <= 200),
  roaming_operator text check (char_length(roaming_operator) <= 200),
  event_count integer not null check (event_count >= 0),
  duration_s integer,
  data_mb numeric(14, 3),
  paid_duration_s integer,
  paid_data_mb numeric(14, 3),
  paid_count integer,
  net_amount numeric(10, 2) not null default 0
);

create unique index if not exists phone_usage_uq on public.phone_usage (invoice_id, msisdn, category, coalesce(roaming_operator, ''));
create index if not exists phone_usage_profile on public.phone_usage (profile_id);
create index if not exists phone_invoice_lines_profile on public.phone_invoice_lines (profile_id);
create index if not exists phone_invoices_period on public.phone_invoices (period_start);

-- Empty for now: single calls, if T-Mobile's itemised billing is imported later.
create table if not exists public.phone_call_records (
  id bigint generated always as identity primary key,
  invoice_id uuid references public.phone_invoices (id) on delete cascade,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  msisdn text not null check (msisdn ~ '^[0-9]{9}$'),
  started_at timestamptz not null,
  direction text not null check (direction in ('out', 'in')),
  counterpart text check (char_length(counterpart) <= 40),
  network text check (char_length(network) <= 100),
  duration_s integer not null default 0 check (duration_s >= 0),
  is_roaming boolean not null default false
);

create index if not exists phone_call_records_profile on public.phone_call_records (profile_id, started_at);

alter table public.phone_invoices enable row level security;
alter table public.phone_invoice_lines enable row level security;
alter table public.phone_usage enable row level security;
alter table public.phone_call_records enable row level security;

-- Imports an invoice in one transaction (supabase-js has none): the invoice, the employees' numbers and their usage.
-- payload: { invoice: { invoice_number, customer_number, period_start, period_end, issue_date, source_file_name,
-- uploaded_by }, lines: [{ msisdn, profile_id }], usage: [{ msisdn, profile_id, kind, category, ... }] }.
-- An invoice already imported stops the import (unique_violation), unless replace_existing: then it is replaced.
create or replace function public.import_phone_invoice(payload jsonb, replace_existing boolean default false)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  head jsonb := payload -> 'invoice';
  existing uuid;
  created uuid;
begin
  select id into existing from public.phone_invoices where invoice_number = head ->> 'invoice_number' for update;
  if existing is not null then
    if not replace_existing then
      raise exception 'Invoice % is already imported.', head ->> 'invoice_number' using errcode = 'unique_violation';
    end if;
    delete from public.phone_invoices where id = existing;
  end if;

  insert into public.phone_invoices (invoice_number, customer_number, period_start, period_end, issue_date, source_file_name, uploaded_by)
  values (
    head ->> 'invoice_number',
    head ->> 'customer_number',
    (head ->> 'period_start')::date,
    (head ->> 'period_end')::date,
    (head ->> 'issue_date')::date,
    head ->> 'source_file_name',
    (head ->> 'uploaded_by')::uuid
  )
  returning id into created;

  insert into public.phone_invoice_lines (invoice_id, msisdn, profile_id)
  select created, l.msisdn, l.profile_id
  from jsonb_to_recordset(coalesce(payload -> 'lines', '[]')) as l (msisdn text, profile_id uuid);

  insert into public.phone_usage (invoice_id, profile_id, msisdn, kind, category, roaming_operator, event_count, duration_s, data_mb, paid_duration_s, paid_data_mb, paid_count, net_amount)
  select created, u.profile_id, u.msisdn, u.kind, u.category, u.roaming_operator, u.event_count, u.duration_s, u.data_mb, u.paid_duration_s, u.paid_data_mb, u.paid_count, u.net_amount
  from jsonb_to_recordset(coalesce(payload -> 'usage', '[]')) as u (
    msisdn text, profile_id uuid, kind text, category text, roaming_operator text, event_count integer, duration_s integer,
    data_mb numeric, paid_duration_s integer, paid_data_mb numeric, paid_count integer, net_amount numeric
  );

  return created;
end;
$$;

revoke execute on function public.import_phone_invoice(jsonb, boolean) from public, anon, authenticated;
grant execute on function public.import_phone_invoice(jsonb, boolean) to service_role;

-- Monthly KPIs per person, for SQL by hand (the app computes its report in shared/calls.ts). Outgoing calls without
-- "Połączenia inne" (not calls to people; NOT_COUNTED in shared/calls.ts).
create or replace view public.v_phone_monthly_kpi with (security_invoker = on) as
select u.profile_id, p.full_name, p.job_title, i.invoice_number, i.period_start, i.period_end,
       sum(u.event_count) filter (where u.kind = 'voice_out_roaming' or (u.kind = 'voice_out' and u.category <> 'Połączenia inne')) as outgoing_calls,
       round(sum(u.duration_s) filter (where u.kind = 'voice_out_roaming' or (u.kind = 'voice_out' and u.category <> 'Połączenia inne')) / 60.0, 1) as outgoing_minutes,
       round(sum(u.duration_s) filter (where u.kind = 'voice_out_roaming' or (u.kind = 'voice_out' and u.category <> 'Połączenia inne'))
             / nullif(sum(u.event_count) filter (where u.kind = 'voice_out_roaming' or (u.kind = 'voice_out' and u.category <> 'Połączenia inne')), 0), 0) as avg_call_seconds,
       sum(u.event_count) filter (where u.kind in ('sms', 'sms_roaming')) as sms_sent,
       round(sum(u.data_mb) filter (where u.kind in ('data', 'data_roaming')), 0) as data_mb,
       sum(u.net_amount) as variable_cost_net
from public.phone_invoices i
join public.phone_usage u on u.invoice_id = i.id
join public.profiles p on p.id = u.profile_id
group by u.profile_id, p.full_name, p.job_title, i.id;

revoke all on public.v_phone_monthly_kpi from anon, authenticated;

-- Sales contests (home page widget "Contest", administrators manage them in /contests; shared/contest.ts). Days are
-- Polish calendar days, both included. Only the hub's server reads and writes (RLS without policies).
create table if not exists public.contests (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  starts_on date not null,
  ends_on date not null check (ends_on >= starts_on),
  weight_count smallint not null default 70 check (weight_count between 0 and 100),
  prize text not null default '' check (char_length(prize) <= 500),
  participant_ids uuid[] not null default '{}',
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.contests enable row level security;

-- Notifications (the bell in the header and /notifications; README "Powiadomienia"). Written only by the hub's
-- server (api/_lib/notifications.ts, secret key); everyone reads their own and may only mark them as read.
-- Migration hub_notifications: nutri-dev 23.11.2026, production with the release.
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  -- Module and event, e.g. 'leave' / 'leave.approved' (shared/notifications.ts).
  module text not null check (char_length(module) <= 40),
  kind text not null check (char_length(kind) <= 60),
  title text not null check (char_length(title) <= 200),
  body text check (char_length(body) <= 1000),
  -- A path in the hub (/leave/approvals) or a full https address.
  link text check (char_length(link) <= 500),
  -- Who caused it (shown as "by …"); null for the system and n8n.
  actor_id uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  read_at timestamptz
);

create index if not exists notifications_user_created on public.notifications (user_id, created_at desc);
create index if not exists notifications_user_unread on public.notifications (user_id) where read_at is null;

alter table public.notifications enable row level security;

do $$ begin
  create policy notifications_read_own on public.notifications for select to authenticated using (user_id = (select auth.uid()));
exception when duplicate_object then null; end $$;
do $$ begin
  create policy notifications_mark_own on public.notifications for update to authenticated
    using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
exception when duplicate_object then null; end $$;

-- The browser may change only read_at; inserts and deletes stay with the server.
revoke all on public.notifications from anon, authenticated;
grant select on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;

-- Kept for 180 days (removed by the server's daily clean-up, api/_lib/notifications.ts).

-- To do and updates (9.12.2026, migration hub_notifications_todo): `action` = the person has to act (the bell counts
-- only these), `subject` = what it is about ('contract:S/2026/112'; groups updates and closes to-dos), `resolved_at` /
-- `resolved_by` = the to-do is done (by them or someone else, or ticked off). The kinds are in shared/notifications.ts
-- (isActionKind). The old rows: unread to-dos of the last 7 days stay to-dos, everything older is an update.
alter table public.notifications add column if not exists action boolean not null default false;
alter table public.notifications add column if not exists subject text check (char_length(subject) <= 120);
alter table public.notifications add column if not exists resolved_at timestamptz;
alter table public.notifications add column if not exists resolved_by text check (char_length(resolved_by) <= 120);
create index if not exists notifications_open_subject on public.notifications (subject) where action and resolved_at is null;
create index if not exists notifications_user_todo on public.notifications (user_id) where action and resolved_at is null;
grant update (read_at, resolved_at) on public.notifications to authenticated;

update public.notifications
  set subject = 'contract:' || replace(substring(link from '^/contracts/([^/?]+)'), '%2F', '/')
  where subject is null and module = 'contracts' and link ~ '^/contracts/[^/?]+' and link !~ '^/contracts/[^/?]+/packing-lists/';
update public.notifications
  set action = true
  where not action and read_at is null and created_at > now() - interval '7 days'
    and (kind like '%.turn' or kind in ('leave.submitted', 'leave.reminder', 'calendar.invited', 'contracts.transfer_requested', 'contracts.packing.submit', 'contracts.packing.return'));
-- A contract's earlier to-dos are done once a later step of it was notified.
update public.notifications n
  set resolved_at = later.at
  from (select subject, max(created_at) as at from public.notifications where subject is not null group by subject) later
  where n.action and n.resolved_at is null and n.subject = later.subject and n.created_at < later.at - interval '1 minute';

-- "Add calendar events" (calendar-events, 30.11.2026): the "Add event" button of the Calendar widget. Given once to
-- everyone of Board and Administration (administrators have it anyway); later ticked in User management.
update public.profiles
  set apps = array_append(apps, 'calendar-events')
  where lower(trim(department)) in ('board', 'administration') and not ('calendar-events' = any (apps));

-- Door codes of the offices (3.12.2026, owner's request; README "Kody do drzwi"): the PINs of the electric locks,
-- e.g. Rzeszów "Downstairs door" and "Upstairs door", Lublin "Entrance". Every active account sees them on the home
-- page after confirming with Face ID / fingerprint (a passkey, WebAuthn); administrators and people with "Manage door
-- codes" change them. RLS on and no policies: only the hub's server (secret key) reads and writes these tables.
-- Migration hub_door_codes: nutri-dev with the PR, production with the release.
create table if not exists public.office_door_codes (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices (id) on delete cascade,
  label text not null check (char_length(btrim(label)) between 1 and 40),
  code text not null check (code ~ '^[0-9A-D*#]{2,16}$'),
  position smallint not null default 0,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id) on delete set null
);
create index if not exists office_door_codes_office on public.office_door_codes (office_id, position);
alter table public.office_door_codes enable row level security;

-- Passkeys (Face ID, Touch ID, fingerprint, Windows Hello) that confirm it is the person before the codes are shown.
-- Only the public key is stored; the private key never leaves the person's device.
create table if not exists public.passkeys (
  id text primary key check (char_length(id) <= 1024),
  user_id uuid not null references public.profiles (id) on delete cascade,
  public_key text not null,
  counter bigint not null default 0,
  transports text[] not null default '{}',
  device text check (char_length(device) <= 100),
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
create index if not exists passkeys_user on public.passkeys (user_id);
alter table public.passkeys enable row level security;

-- The one-time challenge of a passkey ceremony (registration or showing the codes), valid for 5 minutes.
create table if not exists public.webauthn_challenges (
  user_id uuid not null references public.profiles (id) on delete cascade,
  purpose text not null check (purpose in ('register', 'reveal')),
  challenge text not null,
  expires_at timestamptz not null,
  primary key (user_id, purpose)
);
alter table public.webauthn_challenges enable row level security;

-- Who looked at the codes and who changed them (administrators read it in the widget, "Activity").
create table if not exists public.door_code_events (
  id bigint generated always as identity primary key,
  user_id uuid references public.profiles (id) on delete set null,
  action text not null check (action in ('viewed', 'changed')),
  office_id uuid references public.offices (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists door_code_events_created on public.door_code_events (created_at desc);
alter table public.door_code_events enable row level security;

-- Personal door codes (3.12.2026, owner's decision: every employee gets their own PIN, entered by administrators or
-- "Manage door codes"): a code with user_id belongs to that person and only they see it; user_id null = shared by
-- everyone. door_code_events.holder_id: whose personal codes were changed. Migration hub_door_codes_personal.
alter table public.office_door_codes add column if not exists user_id uuid references public.profiles (id) on delete cascade;
create index if not exists office_door_codes_user on public.office_door_codes (user_id) where user_id is not null;
alter table public.door_code_events add column if not exists holder_id uuid references public.profiles (id) on delete set null;

revoke all on public.office_door_codes, public.passkeys, public.webauthn_challenges, public.door_code_events from anon, authenticated;

-- Labels of the company calendar's events (9.12.2026, owner's decision: a name and a colour each, chosen when adding an
-- event; the list is kept by administrators and "Manage calendar labels", e.g. administration). color = the colorId of
-- Google Calendar (1–11), so the event has the same colour there. The event keeps the label's id in its private
-- properties in Google. Only the hub's server reads and writes it. Migration hub_calendar_labels.
create table if not exists public.calendar_labels (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 40),
  color text not null check (color in ('1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11')),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index if not exists calendar_labels_name on public.calendar_labels (lower(btrim(name)));
alter table public.calendar_labels enable row level security;
revoke all on public.calendar_labels from anon, authenticated;

-- Invitations to events of the company calendar (owner's request of 9.12.2026). Google guests are not possible (the
-- calendar's service account may not invite without Google Workspace), so the hub keeps who is invited: event_id = the
-- Google event (the series of a repeating one), response = their answer (Going / Not going). Invited people see the
-- event in the hub's calendar even when it is not "Visible to everyone". Only the hub's server reads and writes it.
-- Migration hub_calendar_invites.
create table if not exists public.calendar_invites (
  event_id text not null check (char_length(event_id) between 1 and 1024),
  user_id uuid not null references public.profiles (id) on delete cascade,
  response text not null default 'pending' check (response in ('pending', 'going', 'not_going')),
  invited_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  primary key (event_id, user_id)
);
create index if not exists calendar_invites_user on public.calendar_invites (user_id);
alter table public.calendar_invites enable row level security;
revoke all on public.calendar_invites from anon, authenticated;

-- Recruitment (/recruitment, owner's decision of 12.12.2026; README "Rekrutacja"): candidates' applications from
-- join@nutripartners.co (the careers form of the website) and added by hand, with the CV in the private bucket
-- "recruitment", a summary by Claude Haiku, statuses, notes, ratings and positions. Personal data (GDPR): an
-- application is deleted 6 months after its recruitment ended (12 with the consent to future recruitments, settings in
-- recruitment_state), an e-mail that is not an application after 30 days (api/_lib/recruitment.ts, the daily run).
-- RLS on and no policies: only the hub's server (secret key) reads and writes these tables and the bucket.
-- Migration hub_recruitment: nutri-dev with the PR, production with the release.
create table if not exists public.recruitment_positions (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 120),
  closed_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.recruitment_candidates (
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'application' check (kind in ('application', 'other')),
  source text not null check (source in ('join', 'manual')),
  -- The Message-ID of the e-mail to join@ (each e-mail becomes one candidate once).
  message_id text unique check (char_length(message_id) <= 998),
  full_name text check (char_length(full_name) <= 120),
  email text check (char_length(email) <= 254),
  phone text check (char_length(phone) <= 40),
  position_id uuid references public.recruitment_positions (id) on delete set null,
  applied_for text check (char_length(applied_for) <= 200),
  status text not null default 'new' check (status in ('new', 'screening', 'interview', 'offer', 'hired', 'rejected')),
  rating smallint check (rating between 1 and 5),
  future_consent boolean not null default false,
  -- A person set the consent by hand: Claude's reading of the e-mail no longer changes it.
  consent_by_person boolean not null default false,
  mail_from text check (char_length(mail_from) <= 320),
  mail_subject text check (char_length(mail_subject) <= 500),
  message text check (char_length(message) <= 20000),
  summary jsonb,
  summary_state text not null default 'pending' check (summary_state in ('pending', 'done', 'failed', 'none')),
  received_at timestamptz not null default now(),
  -- Hired or Rejected: the time to keep the data starts.
  closed_at timestamptz,
  -- The people of the module were told the data is deleted soon.
  warned_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists recruitment_candidates_received on public.recruitment_candidates (received_at desc);
create index if not exists recruitment_candidates_position on public.recruitment_candidates (position_id);

create table if not exists public.recruitment_files (
  id uuid primary key default gen_random_uuid(),
  candidate_id uuid not null references public.recruitment_candidates (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 200),
  mime text not null check (char_length(mime) <= 120),
  size integer not null check (size >= 0),
  -- candidates/<candidate id>/<random>-<name> in the bucket "recruitment".
  path text not null unique check (char_length(path) <= 300),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists recruitment_files_candidate on public.recruitment_files (candidate_id);

create table if not exists public.recruitment_notes (
  id uuid primary key default gen_random_uuid(),
  candidate_id uuid not null references public.recruitment_candidates (id) on delete cascade,
  author_id uuid references public.profiles (id) on delete set null,
  body text not null check (char_length(btrim(body)) between 1 and 4000),
  created_at timestamptz not null default now()
);
create index if not exists recruitment_notes_candidate on public.recruitment_notes (candidate_id, created_at);

-- The history of a candidate, also who opened their files (GDPR: who had access).
create table if not exists public.recruitment_events (
  id bigint generated always as identity primary key,
  candidate_id uuid not null references public.recruitment_candidates (id) on delete cascade,
  actor_id uuid references public.profiles (id) on delete set null,
  action text not null check (action in ('created', 'status', 'position', 'rating', 'consent', 'edited', 'file_added', 'file_opened', 'summary', 'note')),
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists recruitment_events_candidate on public.recruitment_events (candidate_id, created_at);

-- Deleted candidates, without their data: when, why and by whom (the proof that the data was deleted on time).
create table if not exists public.recruitment_deletions (
  id bigint generated always as identity primary key,
  reason text not null check (reason in ('retention', 'request', 'manual', 'other_mail')),
  kind text not null check (kind in ('application', 'other')),
  received_at timestamptz,
  actor_id uuid references public.profiles (id) on delete set null,
  deleted_at timestamptz not null default now()
);

-- The module's settings ('settings') and where reading join@ stopped ('mailbox': the IMAP UID of the last e-mail).
create table if not exists public.recruitment_state (
  key text primary key check (key in ('settings', 'mailbox')),
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.recruitment_positions enable row level security;
alter table public.recruitment_candidates enable row level security;
alter table public.recruitment_files enable row level security;
alter table public.recruitment_notes enable row level security;
alter table public.recruitment_events enable row level security;
alter table public.recruitment_deletions enable row level security;
alter table public.recruitment_state enable row level security;
revoke all on public.recruitment_positions, public.recruitment_candidates, public.recruitment_files, public.recruitment_notes,
  public.recruitment_events, public.recruitment_deletions, public.recruitment_state from anon, authenticated;

-- The private bucket of the CVs (only the server, with short signed links to open a file).
insert into storage.buckets (id, name, public, file_size_limit)
values ('recruitment', 'recruitment', false, 15728640)
on conflict (id) do nothing;

-- Recruitment stage 2 (owner's decision of 13.12.2026): one card per person and answers from templates.
-- Migration hub_recruitment_stage2: nutri-dev with the PR, production with the release.
-- Duplicates: the applications of one e-mail address become one card (the oldest); its files, notes and history move
-- there, `applications` counts the e-mails and `last_received_at` is the latest one (a spontaneous application is kept
-- from that day).
alter table public.recruitment_candidates add column if not exists applications smallint not null default 1 check (applications >= 1);
alter table public.recruitment_candidates add column if not exists last_received_at timestamptz;
alter table public.recruitment_events drop constraint if exists recruitment_events_action_check;
alter table public.recruitment_events add constraint recruitment_events_action_check
  check (action in ('created', 'status', 'position', 'rating', 'consent', 'edited', 'file_added', 'file_opened', 'summary', 'note', 'merged', 'mail_sent'));

-- Answers to candidates, sent from join@ (Recruitment administration keeps the templates).
create table if not exists public.recruitment_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  subject text not null check (char_length(btrim(subject)) between 1 and 200),
  body text not null check (char_length(btrim(body)) between 1 and 6000),
  -- The status the candidate gets when the e-mail is sent (e.g. Rejected), or null.
  sets_status text check (sets_status in ('screening', 'interview', 'offer', 'hired', 'rejected')),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- The e-mails sent to a candidate (deleted with the candidate).
create table if not exists public.recruitment_messages (
  id uuid primary key default gen_random_uuid(),
  candidate_id uuid not null references public.recruitment_candidates (id) on delete cascade,
  template_id uuid references public.recruitment_templates (id) on delete set null,
  to_email text not null check (char_length(to_email) <= 254),
  subject text not null check (char_length(subject) <= 200),
  body text not null check (char_length(body) <= 6000),
  sent_by uuid references public.profiles (id) on delete set null,
  sent_at timestamptz not null default now()
);
create index if not exists recruitment_messages_candidate on public.recruitment_messages (candidate_id, sent_at);

alter table public.recruitment_templates enable row level security;
alter table public.recruitment_messages enable row level security;
revoke all on public.recruitment_templates, public.recruitment_messages from anon, authenticated;

-- The first templates (Recruitment administration changes them in Settings). {first_name}, {position}, {sender}.
insert into public.recruitment_templates (name, subject, body, sets_status)
select * from (values
  ('Interview invitation (EN)', 'Your application to Nutri Partners',
   E'Hi {first_name},\n\nThank you for applying for {position} at Nutri Partners. We would like to meet you for a short interview.\n\nPlease reply to this e-mail with two or three times that suit you in the coming week, and let us know whether you prefer to meet online or at our office.\n\nBest regards,',
   'interview'),
  ('Rejection (EN)', 'Your application to Nutri Partners',
   E'Hi {first_name},\n\nThank you for your interest in Nutri Partners and for the time you spent on your application for {position}.\n\nAfter careful consideration, we have decided not to move forward with your application this time. We wish you every success in your search.\n\nBest regards,',
   'rejected'),
  ('Zaproszenie na rozmowę (PL)', 'Twoja aplikacja do Nutri Partners',
   E'Dzień dobry,\n\ndziękujemy za aplikację na stanowisko {position} w Nutri Partners. Chcielibyśmy zaprosić Panią/Pana na krótką rozmowę.\n\nProsimy o odpowiedź na tego e-maila z dwoma lub trzema terminami w najbliższym tygodniu i informacją, czy woli Pani/Pan spotkanie online, czy w naszym biurze.\n\nPozdrawiam,',
   'interview'),
  ('Odmowa (PL)', 'Twoja aplikacja do Nutri Partners',
   E'Dzień dobry,\n\ndziękujemy za zainteresowanie pracą w Nutri Partners i czas poświęcony na aplikację na stanowisko {position}.\n\nPo analizie zgłoszeń zdecydowaliśmy, że tym razem nie będziemy kontynuować rekrutacji z Pani/Pana udziałem. Życzymy powodzenia w dalszych poszukiwaniach.\n\nPozdrawiam,',
   'rejected')
) as t(name, subject, body, sets_status)
where not exists (select 1 from public.recruitment_templates);

-- Recruitment, stage 3 (13.12.2026, owner's decision): interviews. One time chosen by us (not a choice of times for
-- the candidate); the team members who take part; online (a link) or at an office (Rzeszów or Lublin). The event goes
-- to the company Google calendar (production only) with the participants in calendar_invites; a clash with their
-- other events, leave or interviews is shown as a warning, never a block. Each participant rates the interview (1–5)
-- and adds a note. Deleted with the candidate. Migration hub_recruitment_interviews.
create table if not exists public.recruitment_interviews (
  id uuid primary key default gen_random_uuid(),
  candidate_id uuid not null references public.recruitment_candidates (id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  mode text not null check (mode in ('online', 'onsite')),
  office_id uuid references public.offices (id) on delete set null,
  -- The office's address when it was saved (on site), for the e-mails.
  place text check (char_length(place) <= 300),
  meeting_url text check (char_length(meeting_url) <= 500),
  -- The event in the company Google calendar (null outside production).
  event_id text,
  status text not null default 'scheduled' check (status in ('scheduled', 'cancelled')),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at > starts_at)
);
create index if not exists recruitment_interviews_candidate on public.recruitment_interviews (candidate_id, starts_at);
create index if not exists recruitment_interviews_time on public.recruitment_interviews (starts_at) where status = 'scheduled';

create table if not exists public.recruitment_interview_people (
  interview_id uuid not null references public.recruitment_interviews (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  rating smallint check (rating between 1 and 5),
  note text check (char_length(note) <= 2000),
  rated_at timestamptz,
  primary key (interview_id, user_id)
);
create index if not exists recruitment_interview_people_user on public.recruitment_interview_people (user_id);

alter table public.recruitment_interviews enable row level security;
alter table public.recruitment_interview_people enable row level security;
revoke all on public.recruitment_interviews, public.recruitment_interview_people from anon, authenticated;

alter table public.recruitment_events drop constraint if exists recruitment_events_action_check;
alter table public.recruitment_events add constraint recruitment_events_action_check
  check (action in ('created', 'status', 'position', 'rating', 'consent', 'edited', 'file_added', 'file_opened', 'summary', 'note', 'merged', 'mail_sent',
                    'interview', 'interview_changed', 'interview_cancelled', 'interview_rated'));

-- Templates with the interview's details: {interview_date}, {interview_time}, {interview_place}.
insert into public.recruitment_templates (name, subject, body, sets_status)
select t.name, t.subject, t.body, t.sets_status from (values
  ('Interview details (EN)', 'Interview at Nutri Partners',
   E'Hi {first_name},\n\nThank you for applying for {position} at Nutri Partners. We have read your application with interest and would like to invite you to a recruitment interview:\n\nDate: {interview_date}\nTime: {interview_time} (Polish time)\nPlace: {interview_place}\n\nPlease confirm by replying to this e-mail. If the time does not suit you, let us know and we will find another one.\n\nBest regards,',
   'interview'),
  ('Szczegóły rozmowy (PL)', 'Rozmowa rekrutacyjna w Nutri Partners',
   E'Dzień dobry,\n\ndziękujemy za aplikację na stanowisko {position} w Nutri Partners. Z zainteresowaniem zapoznaliśmy się z Pani/Pana zgłoszeniem i chcielibyśmy zaprosić Panią/Pana na rozmowę rekrutacyjną:\n\nData: {interview_date}\nGodzina: {interview_time}\nMiejsce: {interview_place}\n\nProsimy o potwierdzenie w odpowiedzi na tego e-maila. Jeśli termin nie pasuje, prosimy o informację, a zaproponujemy inny.\n\nPozdrawiam,',
   'interview')
) as t(name, subject, body, sets_status)
where not exists (select 1 from public.recruitment_templates r where r.name = t.name);

-- Recruitment, stage 3b (13.12.2026, owner's decision): the candidate confirms the interview or asks for another time
-- with a link in the e-mail ({interview_confirm_link}, a public page /interview/<token>, no sign-in; it shows only the
-- time and place). Replying to the e-mail still works. A new time clears the answer. Migration hub_recruitment_confirm.
alter table public.recruitment_interviews add column if not exists candidate_token text not null
  default (replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''));
create unique index if not exists recruitment_interviews_token on public.recruitment_interviews (candidate_token);
alter table public.recruitment_interviews add column if not exists candidate_answer text check (candidate_answer in ('confirmed', 'reschedule'));
alter table public.recruitment_interviews add column if not exists candidate_note text check (char_length(candidate_note) <= 1000);
alter table public.recruitment_interviews add column if not exists candidate_answered_at timestamptz;

alter table public.recruitment_events drop constraint if exists recruitment_events_action_check;
alter table public.recruitment_events add constraint recruitment_events_action_check
  check (action in ('created', 'status', 'position', 'rating', 'consent', 'edited', 'file_added', 'file_opened', 'summary', 'note', 'merged', 'mail_sent',
                    'interview', 'interview_changed', 'interview_cancelled', 'interview_rated', 'candidate_answer'));

update public.recruitment_templates
set body = replace(body, E'Please confirm by replying to this e-mail. If the time does not suit you, let us know and we will find another one.',
                   E'Please confirm your attendance, or ask for another time, here:\n{interview_confirm_link}\n\nYou can also simply reply to this e-mail.'),
    updated_at = now()
where name = 'Interview details (EN)' and body not like '%{interview_confirm_link}%';
update public.recruitment_templates
set body = replace(body, E'Prosimy o potwierdzenie w odpowiedzi na tego e-maila. Jeśli termin nie pasuje, prosimy o informację, a zaproponujemy inny.',
                   E'Prosimy o potwierdzenie udziału albo prośbę o inny termin tutaj:\n{interview_confirm_link}\n\nMożna też po prostu odpowiedzieć na tego e-maila.'),
    updated_at = now()
where name = 'Szczegóły rozmowy (PL)' and body not like '%{interview_confirm_link}%';

-- Recruitment, stage 4 (21.12.2026, owner's request): candidates' replies to join@ ("Re:" or an answer to an e-mail
-- sent from the Intranet, found by In-Reply-To/References or by the sender's address) are saved on the card with their
-- files; the people who wrote to the candidate get a to-do. Our e-mails keep their Message-ID. Migration
-- hub_recruitment_replies.
alter table public.recruitment_messages add column if not exists direction text not null default 'out' check (direction in ('out', 'in'));
alter table public.recruitment_messages add column if not exists from_email text check (char_length(from_email) <= 254);
alter table public.recruitment_messages add column if not exists message_id text check (char_length(message_id) <= 998);
create unique index if not exists recruitment_messages_message_id on public.recruitment_messages (message_id);

alter table public.recruitment_events drop constraint if exists recruitment_events_action_check;
alter table public.recruitment_events add constraint recruitment_events_action_check
  check (action in ('created', 'status', 'position', 'rating', 'consent', 'edited', 'file_added', 'file_opened', 'summary', 'note', 'merged', 'mail_sent',
                    'interview', 'interview_changed', 'interview_cancelled', 'interview_rated', 'candidate_answer', 'mail_received'));

-- Recruitment: the sender's e-mail signature (21.12.2026, owner's request). E-mails to candidates end with the
-- signature from the sender's profile (since the same day the account's own signature, see profiles.email_signature below),
-- so the templates no longer sign with "{sender}\nNutri Partners" (only the exact ending is removed; {sender} still
-- works). Migration hub_recruitment_signature.
update public.recruitment_templates
set body = left(body, length(body) - length(E'\n{sender}\nNutri Partners')), updated_at = now()
where right(body, length(E'\n{sender}\nNutri Partners')) = E'\n{sender}\nNutri Partners';

-- Recruitment: applications from Strefa Pracuj.pl (30.12.2026, owner's decision: imported from the package a person downloads there).
-- recruitment_pracuj keeps only the numbers of the applications taken, so a person deleted under the GDPR or merged into
-- another card does not come back; `announced`: the bell about it was sent. Migration hub_recruitment_pracuj.
alter table public.recruitment_candidates drop constraint if exists recruitment_candidates_source_check;
alter table public.recruitment_candidates add constraint recruitment_candidates_source_check check (source in ('join', 'manual', 'pracuj'));
create table if not exists public.recruitment_pracuj (
  pracuj_id bigint primary key,
  announced boolean not null default false,
  taken_at timestamptz not null default now()
);
alter table public.recruitment_pracuj enable row level security;
revoke all on public.recruitment_pracuj from anon, authenticated;

-- The full text of candidates' files for the AI Assistant (30.12.2026, owner's decision): read once by the server
-- (api/_lib/recruitmentTexts.ts) and kept with the file, so it is deleted with it (GDPR). 'none' = nothing to read.
-- Migration hub_recruitment_file_text.
alter table public.recruitment_files add column if not exists text text check (char_length(text) <= 60000);
alter table public.recruitment_files add column if not exists text_state text not null default 'pending' check (text_state in ('pending', 'done', 'none', 'failed'));
create index if not exists recruitment_files_text_waiting on public.recruitment_files (created_at) where text_state in ('pending', 'failed');

-- One e-mail signature per account (21.12.2026, owner's decision): made in Add user with a preview, changed in My
-- profile and User management → Edit, used below the e-mails the Intranet sends as the person (Recruitment). Only the
-- choices are kept here (layout, colour, switches, fields corrected by hand; shared/signatureProfile.ts), the rest comes
-- from the profile each time. Written only by the hub's server; the person reads their own row (profiles_read).
-- Migration hub_profile_email_signature.
alter table public.profiles add column if not exists email_signature jsonb not null default '{}'::jsonb;

-- The separate signature generator is gone (23.12.2026, owner's decision): its permission leaves the accounts.
-- Its table email_signatures stays, nothing reads it. Migration hub_remove_signatures_app.
update public.profiles set apps = array_remove(apps, 'signatures') where 'signatures' = any(apps);

-- Company mailbox sizes (14.12.2026, owner's decision): Administration changes the size up to 10 GB; a bigger one (or
-- unlimited) waits here for a second consent from an administrator (api/_lib/companyMailbox.ts). One open request per
-- account. Only the hub's server reads and writes it. Migration hub_mailbox_size_requests.
create table if not exists public.mailbox_size_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  size text not null check (size in ('1', '2', '5', '10', '20', 'unlimited')),
  requested_by uuid references public.profiles (id) on delete set null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'replaced')),
  decided_by uuid references public.profiles (id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists mailbox_size_requests_open on public.mailbox_size_requests (user_id) where status = 'pending';
alter table public.mailbox_size_requests enable row level security;

-- Your personal Nutri APEX (14.12.2026, Paweł): the chat assistant's conversations (api/_lib/apexChat.ts). Each
-- person sees only their own; answers keep their sources, tokens and cost (daily limit per person). Conversations
-- older than 90 days are deleted by /api/daily. Only the hub's server reads and writes them. Migration hub_apex_chat.
create table if not exists public.apex_conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  title text not null,
  -- An administrator testing a trader's view ("Ask as"): the trader's e-mail; null = the person's own view.
  as_email text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists apex_conversations_user on public.apex_conversations (user_id, updated_at desc);
create table if not exists public.apex_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.apex_conversations (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  text text not null,
  sources jsonb not null default '[]'::jsonb,
  model text,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  cost_usd numeric(10, 6) not null default 0,
  rating smallint not null default 0 check (rating in (-1, 0, 1)),
  created_at timestamptz not null default now()
);
create index if not exists apex_messages_conversation on public.apex_messages (conversation_id, created_at);
create index if not exists apex_messages_user_day on public.apex_messages (user_id, created_at);
alter table public.apex_conversations enable row level security;
alter table public.apex_messages enable row level security;

-- AI Assistant Insights (21.12.2026, Paweł): Claude's review of every answer (api/_lib/apexInsights.ts,
-- shared/apexInsights.ts): outcome, satisfaction, error, risk, gap, suggestion. The question is kept (500 characters),
-- so a flagged question stays when the person deletes the conversation; reviews go after 90 days (/api/daily).
-- Only the hub's server reads and writes them (administrators, /apex/insights). Migration hub_apex_reviews.
create table if not exists public.apex_reviews (
  id uuid primary key default gen_random_uuid(),
  message_id uuid unique references public.apex_messages (id) on delete set null,
  conversation_id uuid references public.apex_conversations (id) on delete set null,
  user_id uuid not null references public.profiles (id) on delete cascade,
  question text not null default '' check (char_length(question) <= 500),
  outcome text not null check (outcome in ('answered', 'partial', 'no_data', 'refused', 'off_topic')),
  topic text not null check (char_length(topic) <= 40),
  satisfied smallint not null default 0 check (satisfied in (-1, 0, 1)),
  error boolean not null default false,
  error_note text check (char_length(error_note) <= 300),
  risk text not null default 'none' check (risk in ('none', 'low', 'high')),
  risks text[] not null default '{}',
  gap text check (char_length(gap) <= 200),
  summary text not null default '' check (char_length(summary) <= 300),
  suggestion text check (char_length(suggestion) <= 300),
  -- An administrator's decision on a flagged answer or suggestion.
  status text not null default 'open' check (status in ('open', 'done', 'dismissed')),
  decided_by uuid references public.profiles (id) on delete set null,
  decided_at timestamptz,
  model text,
  -- Cost of the review and of the reviewed answer (USD).
  cost_usd numeric(10, 6) not null default 0,
  answer_cost_usd numeric(10, 6) not null default 0,
  answered_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists apex_reviews_answered on public.apex_reviews (answered_at desc);
alter table public.apex_reviews enable row level security;

-- Microsoft 365 accounts that wait for a licence (25.12.2026, owner's request): Administration makes the account in Add
-- user, administrators buy the licence, the Intranet assigns it (api/_lib/microsoftLicenseRequests.ts). Only the hub's
-- server reads and writes it. Migration hub_microsoft_license_requests.
create table if not exists public.microsoft_license_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  -- The account in Microsoft (Graph id and login), the chosen licence (skuId and name).
  account_id text not null,
  login text not null,
  sku_id text not null,
  license text not null,
  requested_by uuid references public.profiles (id) on delete set null,
  status text not null default 'waiting' check (status in ('waiting', 'assigned', 'cancelled')),
  failed_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists microsoft_license_requests_waiting on public.microsoft_license_requests (user_id) where status = 'waiting';
alter table public.microsoft_license_requests enable row level security;

-- Onboarding and equipment (27.12.2026, Paweł: the register of equipment moves from the old intranet, a list of tasks for
-- each new person, a handover card). shared/onboarding.ts, api/_lib/onboarding.ts, README "Onboarding i sprzęt". RLS on
-- and no policies: only the hub's server reads and writes these tables. Never any passwords here. Migration hub_onboarding.
-- One list per new person; it may start before the account (user_id null until Add user makes it).
create table if not exists public.onboardings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique references public.profiles (id) on delete set null,
  full_name text not null check (char_length(btrim(full_name)) between 1 and 200),
  job_title text check (char_length(job_title) <= 120),
  department text check (char_length(department) <= 80),
  start_date date,
  laptop text not null check (laptop in ('mac', 'none')),
  -- Who leads the onboarding and does every task without a person of its own.
  lead_id uuid references public.profiles (id) on delete set null,
  -- The handover card.
  accessories text not null default '' check (char_length(accessories) <= 500),
  remarks text not null default '' check (char_length(remarks) <= 1000),
  handed_over_on date,
  closed_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.equipment (
  id uuid primary key default gen_random_uuid(),
  type text not null check (type in ('laptop', 'phone', 'monitor', 'docking', 'keyboard', 'mouse', 'headphones', 'charger', 'pc', 'other')),
  model text not null check (char_length(btrim(model)) between 1 and 120),
  -- The code on our sticker and the manufacturer's serial number.
  code text check (char_length(code) between 1 and 60),
  serial text check (char_length(serial) between 1 and 80),
  notes text check (char_length(notes) <= 500),
  status text not null default 'available' check (status in ('available', 'reserved', 'assigned', 'repair', 'retired')),
  -- Who has it; the name stays when the account is gone or never existed here.
  holder_id uuid references public.profiles (id) on delete set null,
  holder_name text check (char_length(holder_name) <= 200),
  onboarding_id uuid references public.onboardings (id) on delete set null,
  -- The id in the list a device was imported from, so an import runs once.
  legacy_id text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status in ('reserved', 'assigned')) = (holder_name is not null))
);
-- 28.12.2026: headphones (dev only, where the table was older; migration hub_equipment_headphones).
alter table public.equipment drop constraint if exists equipment_type_check;
alter table public.equipment add constraint equipment_type_check check (type in ('laptop', 'phone', 'monitor', 'docking', 'keyboard', 'mouse', 'headphones', 'charger', 'pc', 'other'));
create unique index if not exists equipment_code on public.equipment (lower(code)) where code is not null;
create index if not exists equipment_onboarding on public.equipment (onboarding_id) where onboarding_id is not null;

create table if not exists public.equipment_events (
  id bigint generated always as identity primary key,
  equipment_id uuid not null references public.equipment (id) on delete cascade,
  action text not null check (char_length(action) <= 40),
  person text check (char_length(person) <= 200),
  actor_id uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists equipment_events_item on public.equipment_events (equipment_id, created_at desc);

-- The template: administration edits it on the tab Task list; a new person's list copies the tasks that fit.
create table if not exists public.onboarding_tasks (
  id uuid primary key default gen_random_uuid(),
  stage text not null check (stage in ('equipment', 'phone', 'account', 'phone-finish', 'laptop', 'tools', 'handover')),
  title text not null check (char_length(btrim(title)) between 1 and 160),
  instructions text not null default '' check (char_length(instructions) <= 4000),
  scope text not null default 'any' check (scope in ('any', 'equipment')),
  departments text[] not null default '{}',
  offset_days smallint not null default 0 check (offset_days between -30 and 90),
  auto text check (auto in ('account', 'mailbox', 'microsoft', 'hubspot', 'handover')),
  assignee_id uuid references public.profiles (id) on delete set null,
  position integer not null default 0
);

create table if not exists public.onboarding_items (
  id uuid primary key default gen_random_uuid(),
  onboarding_id uuid not null references public.onboardings (id) on delete cascade,
  -- The task of the template it was copied from (null once that is deleted).
  task_id uuid references public.onboarding_tasks (id) on delete set null,
  stage text not null,
  title text not null,
  instructions text not null default '',
  auto text,
  offset_days smallint not null default 0,
  assignee_id uuid references public.profiles (id) on delete set null,
  position integer not null default 0,
  status text not null default 'open' check (status in ('open', 'done', 'skipped')),
  done_at timestamptz,
  done_by uuid references public.profiles (id) on delete set null
);
create index if not exists onboarding_items_list on public.onboarding_items (onboarding_id, position);

alter table public.onboardings enable row level security;
alter table public.equipment enable row level security;
alter table public.equipment_events enable row level security;
alter table public.onboarding_tasks enable row level security;
alter table public.onboarding_items enable row level security;
revoke all on public.onboardings, public.equipment, public.equipment_events, public.onboarding_tasks, public.onboarding_items from anon, authenticated;

-- The first template, from Paweł's list of 27.12.2026 (only when the table is empty; changed in the Intranet later).
-- In Polish since 28.12.2026 (migration hub_onboarding_polish renamed the English tasks by title);
-- clearer instructions the same day (data update on production, also in the list already started; nutri-dev keeps the older texts).
insert into public.onboarding_tasks (stage, scope, departments, offset_days, auto, title, instructions, position)
select v.stage, v.scope, v.departments::text[], v.offset_days, v.auto, v.title, v.instructions, 10 * row_number() over ()
from (values
  ('equipment', 'equipment', '{}', -3, null, 'Wyjmij z magazynu telefon i laptop', E'Zarezerwuj wolny telefon, laptop i akcesoria (ładowarka, mysz, słuchawki) w polu „Sprzęt dla tej osoby” na tej stronie, a potem wyjmij z magazynu dokładnie te sztuki.\nPrzygotuj też kartę SIM (albo eSIM) z nowym numerem firmowym.'),
  ('equipment', 'equipment', '{}', -3, null, 'Sprawdź naklejki z kodami', E'Kody na telefonie i laptopie muszą być czytelne i takie same jak w bazie. Zużytą naklejkę wymień od razu.'),
  ('equipment', 'equipment', '{}', -3, null, 'Sprawdź, czy używany sprzęt jest wyczyszczony', E'Tylko dla telefonu lub laptopa, który ktoś już miał. Włącz go: powinien pokazać ekran powitalny „Cześć”.\nJeśli prosi o czyjeś konto Apple, ta osoba musi się najpierw z niego wylogować albo usunąć urządzenie na icloud.com/find. Potem go wymaż: iPhone Ustawienia → Ogólne → Przenieś lub wyzeruj iPhone''a, Mac Ustawienia systemowe → Ogólne → Przenieś lub wyzeruj.\nPrzy nowym sprzęcie wybierz w menu „Niepotrzebne dla tej osoby”.'),
  ('phone', 'equipment', '{}', -2, null, 'Uruchom iPhone''a i podłącz go do sieci', E'1. Włóż kartę SIM (albo aktywuj eSIM) i włącz telefon.\n2. Połącz go z WiFi w biurze. Hasło poda administrator.\n3. Gdy zapyta o konto Apple, wybierz konfigurację później.\n4. Ustaw kod blokady. Nowa osoba zmieni go przy przekazaniu i doda Face ID.'),
  ('phone', 'equipment', '{}', -2, null, 'Zaktualizuj iPhone''a', E'Ustawienia → Ogólne → Uaktualnienia.'),
  ('phone', 'equipment', '{}', -2, null, 'Wyślij testowego SMS-a na nowy numer', E'Wyślij go z dowolnego telefonu i sprawdź, czy doszedł na nowego iPhone''a.\nDopiero wtedy przejdź do kroku „Konta”: hasło do skrzynki przychodzi na ten telefon SMS-em, zaraz po założeniu konta.'),
  ('account', 'any', '{}', -2, 'account', 'Załóż konto w Intranecie', E'Konto zakładasz w formularzu nad tą listą zadań. Ma własne części, przechodzisz między nimi przyciskiem „Dalej”:\n1. „Osoba”: wpisz dwa razy nowy adres firmowy (nie prywatny). Imię i nazwisko już tam jest.\n2. „Zespół i rola”: sprawdź dział, stanowisko i datę startu, są przepisane z wdrożenia. Uzupełnij przełożonego, biuro i nowy numer firmowy jako telefon komórkowy.\n3. „Stopka e-mailowa”: sprawdź podgląd.\n4. „Aplikacje i dostęp”: sprawdź uprawnienia, ustaw dni urlopu i zdecyduj, czy potrzebne jest konto HubSpot.\n5. „Skrzynka firmowa”: jeśli osoba ma już działający telefon firmowy, zostaw zaznaczone „Wyślij hasło do skrzynki SMS-em” i sprawdź numer.\n6. „Microsoft 365”: wybierz licencję.\n7. „Kody do drzwi”: wpisz kody albo zostaw puste, można je dodać później.\n8. „Logowanie”: zostaw „Wyślij zaproszenie e-mailem”. Zaproszenie poczeka w skrzynce do pierwszego dnia, nie otwieraj go za tę osobę.\n9. „Sprawdź i utwórz”: przejrzyj wszystko i kliknij „Wyślij zaproszenie”.\nWypełnij formularz za jednym razem: po zamknięciu strony zaczyna się od nowa. Na końcu zapisz pokazane hasła, bo widać je tylko raz.'),
  ('account', 'any', '{}', -2, 'mailbox', 'Skrzynka firmowa', E'Powstaje razem z kontem, w części „Skrzynka firmowa” formularza powyżej.\nHasło do skrzynki pokaże się raz, zaraz po założeniu konta. Będzie potrzebne w aplikacji Mail na iPhonie i w Outlooku na laptopie: zapisz je, a notatkę zniszcz po przekazaniu sprzętu.'),
  ('account', 'any', '{}', -2, 'microsoft', 'Konto Microsoft 365', E'Powstaje razem z kontem, w części „Microsoft 365” formularza powyżej.\nLogin (inny niż adres e-mail) i hasło startowe pokażą się raz, zaraz po założeniu konta. Będą potrzebne do Worda na laptopie: zapisz je, a notatkę zniszcz po przekazaniu sprzętu.'),
  ('account', 'any', '{}', -1, 'hubspot', 'Konto HubSpot', E'Tu nic nie robisz. Po założeniu konta w Intranecie zadanie dostaje osoba, która zakłada konta HubSpot, a ten punkt zaznaczy się sam rano, gdy konto będzie już w HubSpocie.\nJeśli osoba nie potrzebuje HubSpota, oznacz to zadanie jako niepotrzebne (menu „⋯”), najlepiej przed założeniem konta. Oznaczone później też działa: prośba o konto HubSpot zostanie wycofana.'),
  ('phone-finish', 'equipment', '{}', -2, null, 'Dodaj skrzynkę firmową w aplikacji Mail', E'Na nowym iPhonie:\n1. Ustawienia → Aplikacje → Mail → Konta poczty → Dodaj konto → Inne.\n2. Wpisz nowy adres firmowy i hasło do skrzynki (z SMS-a).\n3. Wybierz IMAP i wpisz ustawienia serwerów podane niżej.\n4. Wyślij wiadomość na swój adres i odpowiedz na nią, żeby sprawdzić oba kierunki.\n\nIMAP (poczta przychodząca)\nSerwer: imap.dpoczta.pl\nPort: 993, SSL\n\nSMTP (poczta wychodząca)\nSerwer: smtp.dpoczta.pl\nPort: 587, STARTTLS\n\nW obu nazwa użytkownika to cały adres e-mail, a hasło to hasło do skrzynki.'),
  ('phone-finish', 'equipment', '{}', -2, null, 'Załóż konto Apple', E'Na nowym iPhonie:\n1. Otwórz Ustawienia, na samej górze wybierz logowanie do konta Apple, a potem założenie nowego konta.\n2. Podaj prawdziwą datę urodzenia tej osoby: zapytaj o nią wcześniej.\n3. Jako e-mail wpisz jej nowy adres firmowy (nie zakładaj adresu iCloud), a jako numer telefonu nowy numer firmowy.\n4. Ustaw hasło tymczasowe. Osoba zmieni je przy przekazaniu sprzętu.\n5. Kod potwierdzający adres przyjdzie do aplikacji Mail na tym telefonie.'),
  ('phone-finish', 'equipment', '{}', -2, null, 'Zainstaluj WhatsApp', E'Na nowym iPhonie zainstaluj WhatsApp z App Store i aktywuj go nowym numerem firmowym. Kod przyjdzie SMS-em na ten telefon.'),
  ('phone-finish', 'equipment', '{}', -2, null, 'Ustaw podpis w aplikacji Mail', E'Na nowym iPhonie: Ustawienia → Aplikacje → Mail → Podpis. Wpisz dane nowej osoby, sam tekst bez obrazków: imię i nazwisko, stanowisko, Nutri Partners, numer firmowy.'),
  ('phone-finish', 'equipment', '{}', -2, null, 'Dodaj Intranet do ekranu początkowego', E'Na nowym iPhonie otwórz w Safari nutripartners.vercel.app, a potem Udostępnij → Do ekranu początkowego. Umieść ikonę obok WhatsAppa.\nWystarczy strona logowania: nie loguj się tu swoim kontem. Osoba zaloguje się sama pierwszego dnia.'),
  ('phone-finish', 'equipment', '{}', -2, null, 'Dodaj współpracowników do Kontaktów', E'1. Na swoim komputerze otwórz w Intranecie moduł Team i kliknij „Download all contacts”: jeden plik ma wszystkie osoby z firmy.\n2. Prześlij go na nowy telefon przez AirDrop albo e-mailem na nowy adres firmowy tej osoby.\n3. Otwórz plik na nowym telefonie i dodaj wszystkie kontakty.'),
  ('laptop', 'equipment', '{}', -1, null, 'Uruchom MacBooka z kontem Apple', E'1. Włącz laptop i połącz go z WiFi w biurze. Hasło poda administrator.\n2. Zaloguj się kontem Apple założonym wcześniej na iPhonie, kod pokaże się na telefonie. Nie zakładaj nowego konta Apple.\n3. Gdy laptop poprosi o konto użytkownika, wpisz imię i nazwisko nowej osoby i ustaw hasło tymczasowe. Osoba zmieni je przy przekazaniu sprzętu.'),
  ('laptop', 'equipment', '{}', -1, null, 'Zaktualizuj macOS', E'Na laptopie: Ustawienia systemowe → Ogólne → Uaktualnienia.'),
  ('laptop', 'equipment', '{}', -1, null, 'Zainstaluj Office i zaloguj się w Wordzie', E'Na nowym laptopie:\n1. Zaloguj się na office.com loginem Microsoft 365 i hasłem startowym, które pokazały się po założeniu konta w kroku „Konta”. Ten login to nie jest adres e-mail.\n2. Microsoft od razu poprosi o nowe hasło: ustaw tymczasowe i zapisz je. Osoba zmieni je przy przekazaniu sprzętu.\n3. Zainstaluj aplikacje. Jeśli nie ma czego instalować, brakuje jeszcze licencji: Intranet przypisze ją po zakupie.\n4. Otwórz Worda i zaloguj się tym samym loginem. To aktywuje cały pakiet.'),
  ('laptop', 'equipment', '{}', -1, null, 'Ustaw Outlooka ze stopką', E'Na nowym laptopie:\n1. Dodaj w Outlooku skrzynkę firmową nowej osoby jako konto IMAP, z hasłem do skrzynki (tym z SMS-a, nie do Microsoft 365). Jeśli Outlook proponuje Microsoft 365 albo Exchange, zmień dostawcę na IMAP.\n2. Wpisz ustawienia serwerów podane niżej.\n3. Stopka: zaloguj się na tym laptopie do Intranetu swoim kontem i otwórz to wdrożenie. Kliknij „Konto” na dole strony, w karcie „E-mail signature” kliknij „Copy signature” i wklej stopkę w ustawieniach podpisu w Outlooku.\n4. Wyloguj się z Intranetu.\n\nIMAP (poczta przychodząca)\nSerwer: imap.dpoczta.pl\nPort: 993, SSL\n\nSMTP (poczta wychodząca)\nSerwer: smtp.dpoczta.pl\nPort: 587, STARTTLS\n\nW obu nazwa użytkownika to cały adres e-mail, a hasło to hasło do skrzynki.'),
  ('laptop', 'equipment', '{}', -1, null, 'Dodaj klienta WireGuard dla tego laptopa', E'Dla administratora sieci: dodaj w UniFi osobnego klienta dla tego laptopa i przekaż plik osobie, która konfiguruje laptop, przez AirDrop albo pendrive.\nNie wysyłaj go e-mailem, bo zawiera klucz prywatny. Po zaimportowaniu usuń plik.'),
  ('laptop', 'equipment', '{}', -1, null, 'Skonfiguruj WireGuard', E'Potrzebny jest plik od administratora sieci (zadanie „Dodaj klienta WireGuard dla tego laptopa”).\n1. Zainstaluj na laptopie WireGuard z App Store i zaimportuj tunel z tego pliku.\n2. Edytuj tunel: włącz On-Demand dla Wi-Fi, wybierz „Except these SSIDs” i wpisz nazwę WiFi w biurze.\n3. Sprawdź oba przypadki: w biurze tunel jest wyłączony, a przez hotspot z telefonu włącza się sam.\n4. Usuń plik z laptopa, bo zawiera klucz prywatny.'),
  ('laptop', 'equipment', '{}', -1, null, 'Zainstaluj WhatsApp na laptopie', E'Zainstaluj WhatsApp na laptopie i połącz go kodem QR: na nowym iPhonie WhatsApp → Połączone urządzenia.'),
  ('laptop', 'equipment', '{}', -1, null, 'Dodaj ulubione strony w przeglądarce', E'Na nowym laptopie dodaj do ulubionych: Intranet (nutripartners.vercel.app), nutripartners.co i pocztę dpoczta.pl.\nSynology Drive dodaj tylko osobie, która dostaje konto Synology.'),
  ('laptop', 'equipment', '{}', -1, null, 'Przypnij aplikacje', E'Na nowym laptopie zostaw w Docku na stałe Worda, Excela, Outlooka i WhatsApp.'),
  ('tools', 'any', '{}', -1, null, 'Załóż konto Synology', E'Dla administratora Synology: załóż konto. Jest tam kalkulator marż handlowców. Sprawdź, czy osoba otworzy go z nowego laptopa.'),
  ('handover', 'any', '{}', 0, null, 'Pierwsze logowanie do Intranetu', E'Pierwszego dnia, razem z nową osobą:\n1. Osoba otwiera zaproszenie z Intranetu w swojej skrzynce firmowej, na nowym telefonie lub laptopie, i ustawia hasło do Intranetu. Link działa raz. Jeśli wygasł, nowy wyśle „Forgot password?” na stronie logowania.\n2. Klika swoje imię w górnym pasku: w „My profile” sprawdza dane i dodaje zdjęcie.\n3. Jeśli ma kod do drzwi, na stronie głównej otwiera „Office door codes” z Face ID.'),
  ('handover', 'equipment', '{}', 0, 'handover', 'Przekaż sprzęt', E'1. W karcie „Karta przekazania” na tej stronie kliknij „Pobierz kartę (PDF)”, wydrukuj ją i podpiszcie razem.\n2. Osoba zmienia kod blokady telefonu (i dodaje Face ID) oraz hasła do laptopa, konta Apple i Microsoft 365. Żadnego z nich nie zachowuj, zniszcz też notatki z hasłami.\n3. Na końcu osoba zmienia hasło do skrzynki w ustawieniach na dpoczta.pl (albo prosi o to administratora) i wpisuje nowe w trzech miejscach: w aplikacji Mail na iPhonie, w Outlooku i w Intranecie (My profile → Mailbox in the knowledge base → „I changed my password”). Bez tego poczta przestanie tam przychodzić.\n4. Kliknij „Oznacz jako wydany” w karcie „Karta przekazania”.')
) as v (stage, scope, departments, offset_days, auto, title, instructions)
where not exists (select 1 from public.onboarding_tasks);

-- Downloads (28.12.2026, Paweł: company files everyone may download, e.g. the letterhead). Everyone signed in downloads;
-- administrators and people with 'downloads-admin' add, replace and delete. Migration hub_downloads: nutri-dev with the
-- PR, production before the release.
create table if not exists public.download_files (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 120),
  description text not null default '' check (char_length(description) <= 500),
  -- Files with the same category are listed together; empty: "Other files".
  category text not null default '' check (char_length(category) <= 60),
  file_name text not null check (char_length(file_name) between 1 and 160),
  size_bytes bigint not null check (size_bytes > 0),
  path text not null unique,
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id) on delete set null,
  -- When the file itself was last put in (a new version), not when its name was corrected.
  file_at timestamptz not null default now(),
  file_by uuid references public.profiles (id) on delete set null
);
alter table public.download_files enable row level security;
revoke all on public.download_files from anon, authenticated;

-- The ends of documents are in the Intranet's calendar under this label (Paweł 29.12.2026).
insert into public.calendar_labels (name, color)
select 'HR', '3' where not exists (select 1 from public.calendar_labels where lower(btrim(name)) = 'hr');

-- The private bucket (only the server, with one-time upload links and short signed links to download).
insert into storage.buckets (id, name, public, file_size_limit)
values ('downloads', 'downloads', false, 52428800)
on conflict (id) do nothing;

-- Employee files (29.12.2026, Paweł: a module for HR documents: attached files, completeness, validity, alerts).
-- shared/employeeFiles.ts, api/_lib/employeeFiles.ts, README "Kartoteka pracowników". RLS on and no policies: only the
-- hub's server reads and writes these tables. Migration hub_employee_files.
create table if not exists public.employee_document_types (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  required text not null default 'optional' check (required in ('everyone', 'equipment', 'optional')),
  -- Usually has an end date.
  expires boolean not null default false,
  remind_days int not null default 30 check (remind_days between 1 and 365),
  position int not null default 0
);
create unique index if not exists employee_document_types_name on public.employee_document_types (lower(name));

create table if not exists public.employee_documents (
  id uuid primary key default gen_random_uuid(),
  -- No cascade: an account with documents is deactivated, not deleted.
  user_id uuid not null references public.profiles (id),
  type_id uuid not null references public.employee_document_types (id),
  note text not null default '' check (char_length(note) <= 200),
  signed_on date,
  -- The last day it is valid; null: no end date.
  valid_until date,
  file_name text not null check (char_length(file_name) between 1 and 160),
  size_bytes bigint not null check (size_bytes > 0),
  path text not null unique,
  added_at timestamptz not null default now(),
  added_by uuid references public.profiles (id) on delete set null,
  check (valid_until >= signed_on)
);
create index if not exists employee_documents_person on public.employee_documents (user_id);

-- Kinds a person does not need (e.g. no medical certificate with a B2B contract).
create table if not exists public.employee_documents_not_needed (
  user_id uuid not null references public.profiles (id) on delete cascade,
  type_id uuid not null references public.employee_document_types (id) on delete cascade,
  primary key (user_id, type_id)
);

-- Who added, changed, downloaded or deleted what.
create table if not exists public.employee_file_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  action text not null check (char_length(action) <= 40),
  document text not null,
  actor_id uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists employee_file_events_person on public.employee_file_events (user_id, id desc);

-- Problems already told about, so an alert comes as new once (FileAlert.key).
create table if not exists public.employee_file_alerts (
  key text primary key,
  created_at timestamptz not null default now()
);

alter table public.employee_document_types enable row level security;
alter table public.employee_documents enable row level security;
alter table public.employee_documents_not_needed enable row level security;
alter table public.employee_file_events enable row level security;
alter table public.employee_file_alerts enable row level security;
revoke all on public.employee_document_types, public.employee_documents, public.employee_documents_not_needed, public.employee_file_events, public.employee_file_alerts from anon, authenticated;

insert into public.employee_document_types (name, required, expires, remind_days, position)
select * from (values
  ('Contract', 'everyone', true, 60, 1),
  ('NDA', 'everyone', false, 30, 2),
  ('Equipment handover protocol', 'everyone', false, 30, 3),
  ('Medical certificate', 'optional', true, 45, 4),
  ('Health and safety training', 'optional', true, 45, 5),
  ('Other', 'optional', false, 30, 6)
) as v (name, required, expires, remind_days, position)
where not exists (select 1 from public.employee_document_types);

-- The private bucket (only the server, with one-time upload links and one-minute links to download).
insert into storage.buckets (id, name, public, file_size_limit)
values ('employee-files', 'employee-files', false, 26214400)
on conflict (id) do nothing;

-- Paweł 29.12.2026: administration has it from the start (once; afterwards it is ticked in User management).
update public.profiles set apps = array_append(apps, 'employee-files')
where department = 'Administration' and role <> 'admin' and deactivated_at is null and not ('employee-files' = any (apps));

-- Meetings with clients (Paweł 30.12.2026, README "Dashboard" and "My results"): added by the traders of Trade in the
-- Intranet's calendar, ticked "It took place" on the widget "My results", counted towards the monthly threshold of their
-- position. One meeting = one row, also when two traders go together (client_meeting_traders): it counts for each of
-- them. The database itself refuses overlaps, so two people saving at once cannot both succeed:
--  - a trader cannot have two meetings at the same time (client_meeting_traders_no_overlap);
--  - the same client (client_key, shared/clientMeetings.ts) cannot be in two meetings at the same time
--    (client_meetings_no_double): the second trader is told to be added to the first one's meeting instead.
-- Not copied to Google. RLS on and no policies: only the hub's server reads and writes.
-- Migration hub_client_meetings: nutri-dev and production 30.12.2026.
create extension if not exists btree_gist with schema extensions;

create table if not exists public.client_meetings (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null references public.profiles (id) on delete cascade,
  client text not null check (char_length(btrim(client)) between 1 and 200),
  client_key text not null check (char_length(client_key) between 1 and 200),
  client_people text not null check (char_length(btrim(client_people)) between 1 and 500),
  mode text not null check (mode in ('in_person', 'video')),
  place text not null check (char_length(btrim(place)) between 1 and 200),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  note text check (char_length(note) <= 2000),
  held_at timestamptz,
  held_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at > starts_at),
  constraint client_meetings_no_double exclude using gist (client_key extensions.gist_text_ops with =, tstzrange(starts_at, ends_at) with &&)
);
create index if not exists client_meetings_starts on public.client_meetings (starts_at);

create table if not exists public.client_meeting_traders (
  meeting_id uuid not null references public.client_meetings (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  during tstzrange not null,
  primary key (meeting_id, user_id),
  constraint client_meeting_traders_no_overlap exclude using gist (user_id extensions.gist_uuid_ops with =, during with &&)
);
alter table public.client_meetings enable row level security;
alter table public.client_meeting_traders enable row level security;
revoke all on public.client_meetings, public.client_meeting_traders from anon, authenticated;

-- Saves a meeting with its traders in one transaction (p_id null = a new one). p_traders always has the author.
create or replace function public.save_client_meeting(
  p_id uuid, p_actor uuid, p_client text, p_client_key text, p_client_people text, p_mode text, p_place text,
  p_starts timestamptz, p_ends timestamptz, p_note text, p_traders uuid[])
returns uuid language plpgsql security invoker set search_path = '' as $$
declare v_id uuid;
begin
  if p_id is null then
    insert into public.client_meetings (created_by, client, client_key, client_people, mode, place, starts_at, ends_at, note)
    values (p_actor, p_client, p_client_key, p_client_people, p_mode, p_place, p_starts, p_ends, p_note) returning id into v_id;
  else
    update public.client_meetings set client = p_client, client_key = p_client_key, client_people = p_client_people, mode = p_mode,
      place = p_place, starts_at = p_starts, ends_at = p_ends, note = p_note, updated_at = now()
    where id = p_id and created_by = p_actor and held_at is null returning id into v_id;
    if v_id is null then return null; end if;
    delete from public.client_meeting_traders where meeting_id = v_id;
  end if;
  insert into public.client_meeting_traders (meeting_id, user_id, during)
  select v_id, u, tstzrange(p_starts, p_ends) from (select distinct unnest(p_traders) u) x;
  return v_id;
end
$$;
revoke all on function public.save_client_meeting(uuid, uuid, text, text, text, text, text, timestamptz, timestamptz, text, uuid[]) from public, anon, authenticated;
grant execute on function public.save_client_meeting(uuid, uuid, text, text, text, text, text, timestamptz, timestamptz, text, uuid[]) to service_role;

-- ── The home page as each person arranges it (30.12.2026, api/_lib/homeLayout.ts, shared/homeLayout.ts) ──
-- One row per person and kind of screen; no row = the usual page. Only the Intranet's server reads and writes it.
create table if not exists public.home_layouts (
  user_id uuid not null references public.profiles (id) on delete cascade,
  device text not null check (device in ('phone', 'tablet', 'desktop')),
  layout jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, device)
);
alter table public.home_layouts enable row level security;
revoke all on public.home_layouts from anon, authenticated;
