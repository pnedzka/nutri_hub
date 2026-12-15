-- Purchase Manager: notifications of the BID BUY board (B1–B8, owner's decisions of 15.12.2026, Claude Doc
-- "Plan: powiadomienia tablicy kart BID BUY"). Replaces the hourly e-mail of n8n "Central DB - Bid sell proposals"
-- (core.take_bid_card_news, bid_card_notify.sql), which had no ticket numbers and no links.
--   B1 new card                                   bell at once, in the hourly e-mail
--   B2 a new offer in the top 5 of an open card   bell at once, in the hourly e-mail
--   B3 a card stays too long in its column        bell once per card and column; the 8:00 morning review
--   B4 a certain BID SOLD moved the card to Won   bell
--   B5 a probable BID SOLD on an open card        bell
--   B6 the BID BUY runs out in 2 days (New, Sourcing)  only the morning review
--   B7 someone else moved or wrote on a card      bell, sent by the Intranet itself (no SQL)
--   B8 the week in numbers                        e-mail to administrators on Monday 8:00
-- The Intranet (POST /api/bid-notices, called by n8n after every Apex Bid sync and every run of the cards) asks
-- purchase_api.bid_board_news(), which finds new events, keeps them in core.bid_board_notices (each goes once) and
-- returns what to ring and what to e-mail. Only production calls it: the base is shared by dev and production.
-- Overdue as on the board (shared/bidBoard.ts OVERDUE_HOURS): New 4 h, Sourcing 48 h, Offer sent 5 days.
-- Start: everything that already happened (overdue cards, sales, offers) counts as told, so the first bells are
-- about new events only. Cards not told yet by the old e-mail stay new (B1).
-- Needs bid_board.sql, bid_card_notify.sql and apex_chat_bid_board.sql. Run in the SQL Editor of nutri-central-db.
-- Safe to run again.

-- 1. What was told -----------------------------------------------------------------------------------------------

create table if not exists core.bid_board_notices (
  id bigserial primary key,
  proposal_id bigint not null references core.bid_proposals(id) on delete cascade,
  kind text not null check (kind in ('B1', 'B2', 'B3', 'B4', 'B5')),
  event_key text not null unique,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  belled_at timestamptz,
  mailed_at timestamptz
);
create index if not exists bid_board_notices_open on core.bid_board_notices(belled_at) where belled_at is null;
alter table core.bid_board_notices enable row level security;
revoke all on core.bid_board_notices from public, anon, authenticated;

-- The morning review and the weekly summary go once a day / once a week.
create table if not exists core.bid_board_digests (
  kind text not null check (kind in ('morning', 'weekly')),
  day date not null,
  sent_at timestamptz not null default now(),
  primary key (kind, day)
);
alter table core.bid_board_digests enable row level security;
revoke all on core.bid_board_digests from public, anon, authenticated;

-- 2. A card in one line ------------------------------------------------------------------------------------------

create or replace function core.bid_card_brief(p_id bigint)
returns jsonb language sql stable set search_path = core, public as $$
  select jsonb_build_object(
    'id', p.id, 'ticket', core.bid_ticket(p.id), 'stage', p.stage, 'product', pr.canonical_name,
    'trader', emp.full_name, 'stageChangedAt', p.stage_changed_at,
    'openUntil', core.bid_buy_open_until(b.offered_at, b.valid_until))
  from core.bid_proposals p
  join core.offers b on b.id = p.bid_buy_offer_id
  join core.products pr on pr.id = p.product_id
  left join core.employees emp on emp.id = b.employee_id
  where p.id = p_id
$$;

create or replace function core.bid_overdue_hours(p_stage text)
returns numeric language sql immutable set search_path = '' as $$
  select case p_stage when 'new' then 4 when 'sourcing' then 48 when 'offered' then 120 end::numeric
$$;

-- 3. New events --------------------------------------------------------------------------------------------------

create or replace function core.bid_board_collect()
returns void language plpgsql set search_path = core, public as $$
begin
  -- Cards that never were new (start in Offer sent, Won or Lost) are not news themselves; their new offers are.
  update core.bid_proposals set notified_at = now() where notified_at is null and stage not in ('new', 'sourcing');

  -- B2: an offer from the last 3 days that entered the top 5 of an open card told before (an old price list that
  -- climbs into the top 5 is not news).
  insert into core.bid_board_notices(proposal_id, kind, event_key, detail)
  select p.id, 'B2', 'B2:' || p.id || ':' || so.id,
         jsonb_build_object('rank', o.rank, 'supplier', coalesce(sc.name, so.producer_name),
                            'priceEurPerKg', o.purchase_price_eur_per_kg, 'source', so.source)
  from core.bid_proposal_options o
  join core.bid_proposals p on p.id = o.proposal_id
  join core.offers so on so.id = o.supplier_offer_id
  left join core.companies sc on sc.id = o.supplier_company_id
  where p.stage in ('new', 'sourcing', 'offered') and p.notified_at is not null and o.rank <= 5
    and so.offered_at >= now() - interval '3 days'
    and not exists (select 1 from core.bid_card_seen_offers s
                    where s.proposal_id = o.proposal_id and s.supplier_offer_id = o.supplier_offer_id)
  on conflict (event_key) do nothing;

  -- B1: new cards (cards that start in Won, because Apex already sold, are not news).
  insert into core.bid_board_notices(proposal_id, kind, event_key, detail)
  select p.id, 'B1', 'B1:' || p.id,
         jsonb_build_object('offers', (select count(*) from core.bid_proposal_options o where o.proposal_id = p.id))
  from core.bid_proposals p
  where p.notified_at is null and p.stage in ('new', 'sourcing')
  on conflict (event_key) do nothing;
  update core.bid_proposals set notified_at = now() where notified_at is null and stage in ('new', 'sourcing');

  -- Every offer of an open card counts as seen; closed cards do not need it.
  insert into core.bid_card_seen_offers(proposal_id, supplier_offer_id)
  select o.proposal_id, o.supplier_offer_id
  from core.bid_proposal_options o
  join core.bid_proposals p on p.id = o.proposal_id
  where p.stage in ('new', 'sourcing', 'offered')
  on conflict do nothing;
  delete from core.bid_card_seen_offers s using core.bid_proposals p
  where p.id = s.proposal_id and p.stage in ('won', 'lost');

  -- B3: once per card and visit to a column.
  insert into core.bid_board_notices(proposal_id, kind, event_key, detail)
  select p.id, 'B3', 'B3:' || p.id || ':' || p.stage || ':' || floor(extract(epoch from p.stage_changed_at))::bigint,
         jsonb_build_object('hours', round(extract(epoch from now() - p.stage_changed_at) / 3600))
  from core.bid_proposals p
  where p.stage in ('new', 'sourcing', 'offered')
    and p.stage_changed_at <= now() - make_interval(hours => core.bid_overdue_hours(p.stage)::int)
  on conflict (event_key) do nothing;

  -- B4: Apex Bid sold for certain, the card went to Won by itself.
  insert into core.bid_board_notices(proposal_id, kind, event_key, detail)
  select e.proposal_id, 'B4', 'B4:' || e.id, jsonb_build_object('from', e.from_stage)
  from core.bid_proposal_events e
  where e.kind = 'stage' and e.to_stage = 'won' and e.created_by = 'Apex BID SOLD'
    and e.created_at > now() - interval '7 days'
  on conflict (event_key) do nothing;

  -- B5: a sale in Apex Bid that probably belongs to an open card.
  insert into core.bid_board_notices(proposal_id, kind, event_key, detail)
  select p.id, 'B5', 'B5:' || d.id || ':' || p.id, '{}'::jsonb
  from core.deals d
  join core.bid_proposals p on p.bid_buy_offer_id = d.bid_buy_offer_id
  where d.source = 'apex_bid' and d.match_method is distinct from 'explicit'
    and p.stage in ('new', 'sourcing', 'offered')
  on conflict (event_key) do nothing;
end $$;

-- 4. What the Intranet rings and e-mails ------------------------------------------------------------------------

-- bell: every event not rung yet; mail: new cards and offers (B1, B2) not e-mailed yet, but only when the last
-- e-mail went at least p_mail_minutes ago (one e-mail an hour, owner's decision 15.12.2026).
create or replace function purchase_api.bid_board_news(p_mail_minutes int default 55)
returns jsonb
language plpgsql
security definer
set search_path = core, extensions, public
as $$
declare
  v_bell jsonb;
  v_mail jsonb := '[]'::jsonb;
  v_last timestamptz;
begin
  perform core.bid_board_collect();

  select coalesce(jsonb_agg(core.bid_card_brief(n.proposal_id) || jsonb_build_object('kind', n.kind, 'at', n.created_at)
                            || n.detail order by n.id), '[]'::jsonb)
  into v_bell
  from core.bid_board_notices n where n.belled_at is null;
  update core.bid_board_notices set belled_at = now() where belled_at is null;

  select max(mailed_at) into v_last from core.bid_board_notices where kind in ('B1', 'B2');
  if v_last is null or v_last <= now() - make_interval(mins => greatest(coalesce(p_mail_minutes, 55), 0)) then
    -- Only cards still open: a card closed within the hour is not worth an e-mail.
    select coalesce(jsonb_agg(core.bid_card_brief(n.proposal_id) || jsonb_build_object('kind', n.kind, 'at', n.created_at)
                              || n.detail order by n.proposal_id, n.id), '[]'::jsonb)
    into v_mail
    from core.bid_board_notices n
    join core.bid_proposals p on p.id = n.proposal_id
    where n.kind in ('B1', 'B2') and n.mailed_at is null and p.stage in ('new', 'sourcing', 'offered');
    update core.bid_board_notices set mailed_at = now() where kind in ('B1', 'B2') and mailed_at is null;
  end if;

  return jsonb_build_object('bell', v_bell, 'mail', v_mail);
end $$;

-- The morning review (B3 + B6) or the weekly summary (B8), once per day. Null when already taken that day.
create or replace function purchase_api.bid_board_digest(p_kind text, p_day date)
returns jsonb
language plpgsql
security definer
set search_path = core, extensions, public
as $$
begin
  if p_kind not in ('morning', 'weekly') or p_day is null then raise exception 'Nieznany przegląd %', coalesce(p_kind, ''); end if;
  insert into core.bid_board_digests(kind, day) values (p_kind, p_day) on conflict do nothing;
  if not found then return null; end if;

  if p_kind = 'weekly' then
    return apex_chat_api.bid_board_stats(7);
  end if;

  return jsonb_build_object(
    'overdue', coalesce((
      select jsonb_agg(core.bid_card_brief(p.id) || jsonb_build_object('hours', round(extract(epoch from now() - p.stage_changed_at) / 3600))
                       order by p.stage_changed_at)
      from core.bid_proposals p
      where p.stage in ('new', 'sourcing', 'offered')
        and p.stage_changed_at <= now() - make_interval(hours => core.bid_overdue_hours(p.stage)::int)), '[]'::jsonb),
    'expiring', coalesce((
      select jsonb_agg(core.bid_card_brief(p.id) order by core.bid_buy_open_until(b.offered_at, b.valid_until))
      from core.bid_proposals p
      join core.offers b on b.id = p.bid_buy_offer_id
      where p.stage in ('new', 'sourcing')
        and core.bid_buy_open_until(b.offered_at, b.valid_until) between now() and now() + interval '2 days'), '[]'::jsonb));
end $$;

revoke all on function core.bid_board_collect(), purchase_api.bid_board_news(int), purchase_api.bid_board_digest(text, date)
  from public, anon, authenticated;
grant execute on function purchase_api.bid_board_news(int), purchase_api.bid_board_digest(text, date) to service_role;

-- 5. Start: what already happened counts as told -------------------------------------------------------------------
-- New cards not told by the old e-mail stay for the first bell (B1); the rest is marked as rung and e-mailed.

do $$
declare v_fresh bigint[];
begin
  select coalesce(array_agg(id), '{}') into v_fresh from core.bid_proposals
  where notified_at is null and stage in ('new', 'sourcing');
  perform core.bid_board_collect();
  update core.bid_board_notices set belled_at = coalesce(belled_at, now()), mailed_at = coalesce(mailed_at, now())
  where not (kind = 'B1' and proposal_id = any(v_fresh));
end $$;

select kind, count(*) as told_on_start, count(*) filter (where belled_at is null) as waiting
from core.bid_board_notices group by kind order by kind;
