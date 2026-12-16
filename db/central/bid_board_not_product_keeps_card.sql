-- BID BUY board: marking a product as "not a product" in Product review no longer closes its open cards
-- (code review 16.12.2026 after Intranet 26.57). Since 16.12.2026 every BID BUY has a ticket, also without a product,
-- but core.review_not_product still rejected the open cards of that product, so they dropped to Lost with no reason.
-- Now such a card stays in its column without a product (named from the BID text), and its offers of the
-- "not a product" are removed; the card takes over a product matched later (core.generate_bid_proposals, step 0).
-- Run in the SQL Editor of nutri-central-db. Safe to run again; stops and changes nothing if the function looks different.

do $$
declare
  v_def text := pg_get_functiondef('core.review_not_product(bigint,text)'::regprocedure);
  v_new text;
begin
  if position('bid_proposal_options o using c' in v_def) > 0 then
    return;  -- already done
  end if;
  v_new := regexp_replace(v_def,
    'update core\.bid_proposals set status = ''rejected'', reviewed_by = p_by, reviewed_at = now\(\),\s+review_note = ''Produkt oznaczony jako nie produkt''\s+where product_id = v_pid and status = ''pending_review'';',
    'with c as (update core.bid_proposals set product_id = null, chosen_option_id = null, generated_at = now()
                where product_id = v_pid and status = ''pending_review'' returning id)
    delete from core.bid_proposal_options o using c where o.proposal_id = c.id;');
  if v_new = v_def then
    raise exception 'core.review_not_product does not look as expected, nothing changed';
  end if;
  execute v_new;
end $$;
