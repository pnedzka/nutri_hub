-- BID BUY board: a card for every BID BUY a trader posts, also one the system has not matched to a product
-- (Paweł, 16.12.2026: "Michał musi mieć tickety na wszystko co traderzy wrzucają"). Run after
-- bid_board_cards_without_offers.sql, in the SQL Editor of nutri-central-db. Safe to run again.
--   1. core.bid_buy_title: the card's name from the BID text when there is no product ("collagen (all available types)").
--   2. The card's functions read the product with a left join and fall back to that name (rewritten in place below;
--      the script stops if a function does not look as expected, and then changes nothing).
--   3. generate_bid_proposals: also BIDs without a product; when the product is matched later, the card takes it
--      over and looks for offers at the next run.

create or replace function core.bid_buy_title(p_text text)
returns text language sql immutable set search_path = '' as $$
  select coalesce(
    (select left(trim(l), 80)
       from regexp_split_to_table(coalesce(p_text, ''), E'\n') with ordinality t(l, n)
      where trim(l) <> '' and trim(l) !~* '^(info|bid)\s*buy\s*:?\s*$'
      order by n limit 1),
    'BID BUY')
$$;

do $$
declare
  f record;
  v_def text;
  v_new text;
  v_name text := 'coalesce(pr.canonical_name, core.bid_buy_title(b.raw_text))';
begin
  for f in select * from (values
      ('purchase_api.bid_board(text,integer)', 1),
      ('purchase_api.bid_proposal_list(text,integer,integer,text)', 1),
      ('core.bid_proposal_matches(bigint,text)', 1),
      ('core.bid_card_brief(bigint)', 1),
      ('core.take_bid_card_news(integer)', 2),
      ('apex_chat_api.bid_card(text)', 1)) v(fn, joins)
  loop
    v_def := pg_get_functiondef(f.fn::regprocedure);
    if (length(v_def) - length(replace(v_def, 'left join core.products pr on pr.id = p.product_id', ''))) > 0 then
      continue;  -- already done
    end if;
    if (length(v_def) - length(replace(v_def, 'join core.products pr on pr.id = p.product_id', '')))
       / length('join core.products pr on pr.id = p.product_id') <> f.joins then
      raise exception '% does not look as expected, nothing changed', f.fn;
    end if;
    v_new := replace(v_def, 'join core.products pr on pr.id = p.product_id', 'left join core.products pr on pr.id = p.product_id');
    if f.fn = 'apex_chat_api.bid_card(text)' then
      v_new := replace(v_new, 'pr.canonical_name, emp.full_name as trader', v_name || ' as canonical_name, emp.full_name as trader');
    else
      v_new := replace(v_new, 'pr.canonical_name', v_name);
    end if;
    execute v_new;
  end loop;
end $$;

create or replace function core.generate_bid_proposals(p_buy_days integer default 30, p_offer_days integer default 180, p_options integer default 3)
returns jsonb
language plpgsql
set search_path to 'public', 'extensions'
as $function$
declare
  r record;
  v_pid bigint;
  v_n int;
  v_new int := 0;
  v_no_options int := 0;
  v_refreshed int := 0;
  v_expired int;
begin
  -- 0. produkt dopasowany później: karta go przejmuje i szuka ofert w kroku 2
  update core.bid_proposals p
  set product_id = b.product_id, generated_at = now() - interval '1 day'
  from core.offers b
  where b.id = p.bid_buy_offer_id and p.product_id is null and b.product_id is not null;

  -- 1. nowe BID BUY: karta zawsze, także bez produktu i bez ofert (16.12.2026)
  for r in
    select b.* from core.offers b
    where b.direction = 'bid_buy'
      and core.bid_buy_open_until(b.offered_at, b.valid_until, p_buy_days) > now()
      and not exists (select 1 from core.bid_proposals p where p.bid_buy_offer_id = b.id)
  loop
    insert into core.bid_proposals(bid_buy_offer_id, product_id, customer_company_id, requested_quantity_kg, status, generated_by, generated_at)
    values (r.id, r.product_id, r.company_id, r.quantity_kg, 'pending_review', 'sql_v2', now())
    returning id into v_pid;
    v_n := case when r.product_id is null then 0 else core.build_bid_proposal_options(v_pid, p_offer_days, p_options) end;
    v_new := v_new + 1;
    if v_n = 0 then v_no_options := v_no_options + 1; end if;
  end loop;

  -- 2. odśwież opcje oczekujących propozycji: co ~godzinę (zmiany dopasowań) albo od razu, gdy na produkt karty
  --    doszła nowa oferta (od 18.11.2026)
  for r in select p.id from core.bid_proposals p join core.offers b on b.id = p.bid_buy_offer_id
           where p.status = 'pending_review' and p.product_id is not null
             and core.bid_buy_open_until(b.offered_at, b.valid_until, p_buy_days) > now()
             and (p.generated_at < now() - interval '50 minutes'
                  or exists (select 1 from core.offers o
                             where o.direction in ('supplier_to_us', 'bid_sell')
                               and o.product_id is not null
                               and o.created_at > p.generated_at
                               and core.product_root(o.product_id) = core.product_root(p.product_id)))
  loop
    perform core.build_bid_proposal_options(r.id, p_offer_days, p_options);
    update core.bid_proposals set generated_at = now() where id = r.id;
    v_refreshed := v_refreshed + 1;
  end loop;

  -- 3. wygaś po ważności
  update core.bid_proposals p set status = 'expired'
  from core.offers b
  where b.id = p.bid_buy_offer_id and p.status = 'pending_review'
    and core.bid_buy_open_until(b.offered_at, b.valid_until, p_buy_days) <= now();
  get diagnostics v_expired = row_count;

  return jsonb_build_object('new', v_new, 'bid_buy_without_offers', v_no_options, 'refreshed', v_refreshed, 'expired', v_expired);
end $function$;
